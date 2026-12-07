import crypto from "crypto";
import net from "net";
import os from "os";
import tls from "tls";
import type {
  EmailAdapter,
  EmailConfig,
  EmailMessage,
  EmailSendResult,
} from "../types";

// ============================================================
// Minimal SMTP client (no nodemailer dependency)
//
// Supports:
//   - implicit TLS (SMTP_SECURE=true / port 465)
//   - STARTTLS upgrade (default 587)
//   - AUTH LOGIN when SMTP_USER + SMTP_PASSWORD are set
//   - multipart/alternative text + HTML, UTF-8 subject
//
// It deliberately implements only what transactional mail needs; provider
// quirks are handled by the outbox fallback in email.service.ts rather than
// silently claiming delivery.
// ============================================================

const COMMAND_TIMEOUT_MS = 20_000;

function safeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function encodeHeader(value: string): string {
  // Encode non-ASCII subjects as RFC 2047 Base64.
  if (/^[\x20-\x7E]*$/.test(value)) return safeHeader(value);
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function base64Lines(value: string): string {
  return Buffer.from(value, "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trimEnd();
}

function envelopeAddress(value: string): string {
  const match = /<([^>]+)>/.exec(value);
  const address = (match ? match[1] : value).trim();
  if (!/^[^@\s<>]+@[^@\s<>]+$/.test(address)) {
    throw new Error("Invalid sender address");
  }
  return address;
}

function recipients(message: EmailMessage): string[] {
  const list = Array.isArray(message.to) ? message.to : [message.to];
  const cleaned = list
    .map((entry) => entry.trim().replace(/^.*<([^>]+)>.*$/, "$1"))
    .filter((entry) => /^[^@\s<>]+@[^@\s<>]+$/.test(entry));
  if (cleaned.length === 0) throw new Error("No valid recipient");
  return cleaned;
}

function buildMime(message: EmailMessage, config: EmailConfig): {
  mime: string;
  from: string;
  to: string[];
} {
  const from = safeHeader(config.from);
  const to = recipients(message);
  const boundary = `resto-${crypto.randomUUID()}`;
  const text = message.text || message.html.replace(/<[^>]+>/g, " ");

  const headers = [
    `From: ${from}`,
    `To: ${to.join(", ")}`,
    `Subject: ${encodeHeader(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const replyTo = message.replyTo ?? config.replyTo;
  if (replyTo) headers.push(`Reply-To: ${safeHeader(replyTo)}`);

  const body = [
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(message.html),
    `--${boundary}--`,
    "",
  ];

  return {
    mime: `${headers.join("\r\n")}\r\n${body.join("\r\n")}`,
    from: envelopeAddress(config.from),
    to,
  };
}

interface SmtpResponse {
  code: number;
  text: string;
}

class SmtpSession {
  private buffer = "";
  private lines: string[] = [];
  private pending:
    | { resolve: (line: string) => void; reject: (error: Error) => void }
    | null = null;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private socket: net.Socket | tls.TLSSocket) {
    this.attach(socket);
  }

  private attach(socket: net.Socket | tls.TLSSocket): void {
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index = this.buffer.indexOf("\r\n");
      while (index >= 0) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 2);
        if (this.pending) {
          const { resolve } = this.pending;
          this.pending = null;
          if (this.timer) clearTimeout(this.timer);
          resolve(line);
        } else {
          this.lines.push(line);
        }
        index = this.buffer.indexOf("\r\n");
      }
    });
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => this.fail(new Error("SMTP connection closed")));
  }

  private fail(error: Error): void {
    this.closed = true;
    if (this.pending) {
      const { reject } = this.pending;
      this.pending = null;
      if (this.timer) clearTimeout(this.timer);
      reject(error);
    }
  }

  private nextLine(): Promise<string> {
    if (this.lines.length > 0) return Promise.resolve(this.lines.shift()!);
    if (this.closed) return Promise.reject(new Error("SMTP connection closed"));
    return new Promise<string>((resolve, reject) => {
      this.pending = { resolve, reject };
      this.timer = setTimeout(() => {
        this.fail(new Error("SMTP command timed out"));
        this.socket.destroy();
      }, COMMAND_TIMEOUT_MS);
    });
  }

  async readResponse(): Promise<SmtpResponse> {
    let text = "";
    for (;;) {
      const line = await this.nextLine();
      text += `${line}\n`;
      const match = /^(\d{3})([ -])/.exec(line);
      if (match && match[2] === " ") {
        return { code: Number(match[1]), text };
      }
    }
  }

  async command(value: string): Promise<SmtpResponse> {
    this.socket.write(`${value}\r\n`);
    return this.readResponse();
  }

  async data(value: string): Promise<SmtpResponse> {
    this.socket.write(value);
    return this.readResponse();
  }

  expect(response: SmtpResponse, code: number, context: string): void {
    if (response.code !== code) {
      throw new Error(
        `SMTP ${context} failed: ${response.text.trim().slice(0, 200)}`
      );
    }
  }

  async startTls(host: string): Promise<SmtpSession> {
    // Detach this session before wrapping the socket; the TLS socket owns the
    // same underlying connection and must be the only listener afterwards.
    this.socket.removeAllListeners("data");
    this.socket.removeAllListeners("error");
    this.socket.removeAllListeners("close");
    const secured = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const socket = tls.connect(
        { socket: this.socket, servername: host },
        () => resolve(socket)
      );
      socket.once("error", reject);
    });
    return new SmtpSession(secured);
  }

  close(): void {
    this.socket.end();
  }
}

function openSocket(config: EmailConfig): Promise<net.Socket | tls.TLSSocket> {
  if (!config.smtp) throw new Error("SMTP is not configured");
  const { host, port, secure } = config.smtp;
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect({ host, port, servername: host }, () => resolve(socket))
      : net.connect({ host, port }, () => resolve(socket));
    socket.setTimeout(COMMAND_TIMEOUT_MS, () => {
      socket.destroy();
      reject(new Error("SMTP connection timed out"));
    });
    socket.once("error", reject);
  });
}

export const smtpAdapter: EmailAdapter = {
  name: "smtp",
  async send(message: EmailMessage, config: EmailConfig): Promise<EmailSendResult> {
    if (!config.smtp) throw new Error("SMTP is not configured");

    const { mime, from, to } = buildMime(message, config);
    const socket = await openSocket(config);
    socket.setTimeout(0);
    let session = new SmtpSession(socket);

    const greeting = await session.readResponse();
    session.expect(greeting, 220, "greeting");

    const ehloHost = safeHeader(process.env.SMTP_EHLO_HOSTNAME || os.hostname());
    let ehlo = await session.command(`EHLO ${ehloHost}`);
    session.expect(ehlo, 250, "EHLO");

    if (!config.smtp.secure && /STARTTLS/i.test(ehlo.text)) {
      const startTls = await session.command("STARTTLS");
      session.expect(startTls, 220, "STARTTLS");
      session = await session.startTls(config.smtp.host);
      socket.setTimeout(0);
      ehlo = await session.command(`EHLO ${ehloHost}`);
      session.expect(ehlo, 250, "EHLO after STARTTLS");
    } else if (!config.smtp.secure && config.smtp.user) {
      // Never send credentials over a plaintext connection.
      throw new Error(
        "SMTP authentication requires STARTTLS or SMTP_SECURE=true"
      );
    }

    if (config.smtp.user) {
      const auth = await session.command("AUTH LOGIN");
      session.expect(auth, 334, "AUTH LOGIN");
      const user = await session.command(
        Buffer.from(config.smtp.user, "utf8").toString("base64")
      );
      session.expect(user, 334, "AUTH username");
      const password = await session.command(
        Buffer.from(config.smtp.password, "utf8").toString("base64")
      );
      session.expect(password, 235, "AUTH password");
    }

    const mailFrom = await session.command(`MAIL FROM:<${from}>`);
    session.expect(mailFrom, 250, "MAIL FROM");

    for (const recipient of to) {
      const rcpt = await session.command(`RCPT TO:<${recipient}>`);
      if (rcpt.code !== 250 && rcpt.code !== 251) {
        throw new Error(`SMTP RCPT TO failed: ${rcpt.text.trim().slice(0, 200)}`);
      }
    }

    const data = await session.command("DATA");
    session.expect(data, 354, "DATA");
    // Dot-stuff any line that begins with a period, then terminate.
    const dotStuffed = mime.replace(/(^|\r\n)\./g, "$1..");
    const accepted = await session.data(`${dotStuffed}\r\n.\r\n`);
    session.expect(accepted, 250, "message body");

    try {
      await session.command("QUIT");
    } catch {
      // A provider may close immediately after accepting the message.
    }
    session.close();

    return {
      delivered: true,
      queued: false,
      provider: "smtp",
      messageId: crypto.randomUUID(),
    };
  },
};
