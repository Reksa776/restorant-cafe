import nodemailer, { type Transporter } from "nodemailer";

// ============================================================
// SMTP MAILER (nodemailer)
//
// The single sender for OTP / account emails. Configuration is read from the
// environment exactly once per send:
//
//   SMTP_HOST, SMTP_PORT (default 587), SMTP_SECURE,
//   SMTP_USER, SMTP_PASS (or SMTP_PASSWORD), SMTP_FROM (or EMAIL_FROM)
//
// Guards:
//   * SMTP_HOST missing → nothing is transmitted; the message is written to the
//     same `.runtime-data/email-outbox` folder the rest of the app uses and the
//     caller receives `delivered: false` with a clear reason. Development can
//     therefore run without a provider, and the caller NEVER reports a false
//     success.
//   * Errors never include credentials: only the provider's own message is
//     surfaced, and SMTP_PASS is never logged.
// ============================================================

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MailResult {
  /** true only when the SMTP server accepted the message. */
  delivered: boolean;
  /** true when written to the local outbox instead of being sent. */
  queued: boolean;
  provider: "smtp" | "outbox";
  error?: string;
}

function env(name: string): string {
  return (process.env[name] || "").trim();
}

function smtpConfig() {
  const host = env("SMTP_HOST");
  const portRaw = Number.parseInt(env("SMTP_PORT") || "587", 10);
  const port = Number.isFinite(portRaw) ? portRaw : 587;
  const secureRaw = env("SMTP_SECURE").toLowerCase();
  const secure = secureRaw
    ? secureRaw === "true" || secureRaw === "1" || secureRaw === "yes"
    : port === 465;

  return {
    host,
    port,
    secure,
    user: env("SMTP_USER"),
    // SMTP_PASS is preferred; SMTP_PASSWORD keeps older deployments working.
    password: env("SMTP_PASS") || env("SMTP_PASSWORD"),
    from:
      env("SMTP_FROM") || env("EMAIL_FROM") || "RestoPOS Cloud <no-reply@localhost>",
  };
}

/** True when a real SMTP provider can be used. */
export function isSmtpConfigured(): boolean {
  return smtpConfig().host.length > 0;
}

let cached: { key: string; transporter: Transporter } | null = null;

function transporterFor(config: ReturnType<typeof smtpConfig>): Transporter {
  // Credentials are part of the cache key only as a boolean; the password is
  // never used in logs or error messages.
  const key = [
    config.host,
    config.port,
    config.secure ? "secure" : "plain",
    config.user ? "auth" : "anon",
  ].join("|");

  if (cached?.key === key) return cached.transporter;

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user
      ? { user: config.user, pass: config.password }
      : undefined,
    // Keep a short timeout so an unreachable provider cannot hang a signup.
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });

  cached = { key, transporter };
  return transporter;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function otpEmailTemplate(input: {
  name: string;
  code: string;
  expiresMinutes: number;
}): { subject: string; html: string; text: string } {
  const subject = `Kode verifikasi pendaftaran: ${input.code}`;
  const name = escapeHtml(input.name || "Pemilik Usaha");
  const text = [
    `Halo ${input.name || "Pemilik Usaha"},`,
    "",
    `Kode verifikasi pendaftaran toko Anda adalah: ${input.code}`,
    "",
    `Kode ini berlaku ${input.expiresMinutes} menit dan hanya dapat dipakai sekali.`,
    "Jangan bagikan kode ini kepada siapa pun, termasuk yang mengaku dari pihak RestoPOS.",
    "",
    "Jika Anda tidak merasa mendaftar, abaikan email ini.",
  ].join("\n");

  const html = `<!doctype html>
<html lang="id"><body style="margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    <div style="background:#0f172a;color:#fff;padding:20px 24px">
      <strong style="font-size:18px">RestoPOS Cloud</strong>
    </div>
    <div style="padding:24px">
      <h1 style="font-size:20px;margin:0 0 12px">Kode verifikasi pendaftaran</h1>
      <p>Halo <strong>${name}</strong>,</p>
      <p>Masukkan kode 6 digit berikut untuk menyelesaikan pendaftaran toko Anda:</p>
      <p style="margin:20px 0;padding:14px 0;text-align:center;background:#f1f5f9;border-radius:10px;font-size:30px;letter-spacing:8px;font-weight:bold;font-family:monospace">${escapeHtml(input.code)}</p>
      <p style="font-size:13px;color:#475569">Kode ini berlaku <strong>${input.expiresMinutes} menit</strong> dan hanya dapat dipakai sekali.</p>
      <p style="margin-top:20px;padding:12px 14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;font-size:13px;color:#9a3412">
        Jangan bagikan kode ini kepada siapa pun, termasuk yang mengaku sebagai pihak RestoPOS. Tim kami tidak pernah meminta kode verifikasi.
      </p>
      <p style="margin-top:24px;font-size:12px;color:#64748b">Jika Anda tidak merasa mendaftar, abaikan email ini.</p>
    </div>
  </div>
</body></html>`;

  return { subject, html, text };
}

/**
 * Send one transactional email. Never throws: the caller must branch on
 * `delivered` (a failure is reported, not hidden).
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  const config = smtpConfig();

  if (!config.host) {
    // Development/test guard: no provider configured. Preserve the message for
    // inspection without pretending it was sent.
    const { promises: fs } = await import("fs");
    const path = await import("path");
    const crypto = await import("crypto");
    try {
      const dir = path.resolve(
        env("EMAIL_OUTBOX_DIR") || ".runtime-data/email-outbox"
      );
      await fs.mkdir(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = path.join(dir, `${stamp}-${crypto.randomUUID().slice(0, 8)}.json`);
      await fs.writeFile(
        file,
        JSON.stringify(
          {
            queuedAt: new Date().toISOString(),
            to: message.to,
            from: config.from,
            subject: message.subject,
            text: message.text,
            note: "OUTBOX — SMTP_HOST belum diisi, email TIDAK dikirim.",
          },
          null,
          2
        ),
        "utf8"
      );
      return {
        delivered: false,
        queued: true,
        provider: "outbox",
        error:
          "SMTP_HOST belum diisi — email tidak dikirim, hanya disimpan di outbox development.",
      };
    } catch {
      return {
        delivered: false,
        queued: false,
        provider: "outbox",
        error: "SMTP_HOST belum diisi dan outbox development tidak dapat ditulis.",
      };
    }
  }

  try {
    const info = await transporterFor(config).sendMail({
      from: config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    return {
      delivered: true,
      queued: false,
      provider: "smtp",
      // Accepted recipients prove the server took the message.
      ...(Array.isArray(info.accepted) && info.accepted.length === 0
        ? { delivered: false, error: "SMTP tidak menerima alamat tujuan." }
        : {}),
    };
  } catch (error) {
    // Only the provider message is surfaced; it carries no SMTP password.
    const reason = error instanceof Error ? error.message : "unknown error";
    console.error(`[Mailer] SMTP delivery failed (${config.host}): ${reason}`);
    return {
      delivered: false,
      queued: false,
      provider: "smtp",
      error: "Pengiriman email gagal. Periksa konfigurasi SMTP server.",
    };
  }
}
