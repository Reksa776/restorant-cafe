import crypto from "crypto";
import { promises as fs } from "fs";
import path from "path";
import type {
  EmailAdapter,
  EmailConfig,
  EmailMessage,
  EmailSendResult,
} from "../types";

export function maskEmailAddress(value: string): string {
  const [local, domain] = value.split("@");
  if (!domain) return "***";
  const visible = local.slice(0, 2);
  return `${visible}${"*".repeat(Math.max(1, local.length - 2))}@${domain}`;
}

function recipients(message: EmailMessage): string[] {
  return (Array.isArray(message.to) ? message.to : [message.to])
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Filesystem outbox used whenever no real provider is configured (or the
 * configured provider fails). `delivered` is deliberately FALSE: writing a
 * file is not sending an email, and callers must not tell users otherwise.
 */
export const outboxAdapter: EmailAdapter = {
  name: "outbox",
  async send(message: EmailMessage, config: EmailConfig): Promise<EmailSendResult> {
    const to = recipients(message);
    if (to.length === 0) {
      return {
        delivered: false,
        queued: false,
        provider: "outbox",
        error: "No recipient",
      };
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `${stamp}-${crypto.randomUUID().slice(0, 8)}`;
    const htmlPath = path.join(config.outboxDir, `${filename}.html`);
    const jsonPath = path.join(config.outboxDir, `${filename}.json`);

    try {
      await fs.mkdir(config.outboxDir, { recursive: true });
      await fs.writeFile(htmlPath, message.html, "utf8");
      await fs.writeFile(
        jsonPath,
        JSON.stringify(
          {
            queuedAt: new Date().toISOString(),
            to,
            from: config.from,
            subject: message.subject,
            replyTo: message.replyTo ?? config.replyTo,
            text: message.text ?? null,
            note: "OUTBOX — not delivered. Configure SMTP_* or RESEND_API_KEY.",
          },
          null,
          2
        ),
        "utf8"
      );
    } catch (error) {
      console.error(
        "[Email] outbox write failed:",
        error instanceof Error ? error.message : error
      );
      return {
        delivered: false,
        queued: false,
        provider: "outbox",
        error: "outbox write failed",
      };
    }

    console.info(
      `[Email] OUTBOX (not sent) to ${to
        .map(maskEmailAddress)
        .join(", ")} — ${message.subject}`
    );

    return {
      delivered: false,
      queued: true,
      provider: "outbox",
      outboxPath: jsonPath,
    };
  },
};
