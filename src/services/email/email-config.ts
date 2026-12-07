import path from "path";
import type { EmailConfig, EmailProviderName } from "./types";

function env(name: string): string {
  return (process.env[name] || "").trim();
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = env(name).toLowerCase();
  if (!raw) return fallback;
  return raw === "true" || raw === "1" || raw === "yes";
}

const DEFAULT_FROM = "RestoPOS Cloud <no-reply@localhost>";
const DEFAULT_OUTBOX = ".runtime-data/email-outbox";

/**
 * Provider selection:
 *   EMAIL_PROVIDER=resend | smtp | outbox  (explicit)
 *   otherwise RESEND_API_KEY → Resend, SMTP_HOST → SMTP, else outbox.
 *
 * No provider is ever treated as "sent" unless it accepted the message. A
 * misconfigured real provider falls back to the outbox with an explicit error.
 */
export function resolveEmailConfig(): EmailConfig {
  const explicit = env("EMAIL_PROVIDER").toLowerCase();
  const resendApiKey = env("RESEND_API_KEY");
  const smtpHost = env("SMTP_HOST");
  const smtpUser = env("SMTP_USER");
  const smtpPassword = env("SMTP_PASSWORD") || env("SMTP_PASS");
  const smtpPortRaw = Number.parseInt(env("SMTP_PORT") || "587", 10);

  let provider: EmailProviderName;
  if (explicit === "resend" || explicit === "smtp" || explicit === "outbox") {
    provider = explicit;
  } else if (resendApiKey) {
    provider = "resend";
  } else if (smtpHost) {
    provider = "smtp";
  } else {
    provider = "outbox";
  }

  const from = env("EMAIL_FROM") || DEFAULT_FROM;
  const outboxDir = path.resolve(env("EMAIL_OUTBOX_DIR") || DEFAULT_OUTBOX);
  let configurationError: string | null = null;

  if (provider === "resend" && !resendApiKey) {
    configurationError =
      "EMAIL_PROVIDER=resend tetapi RESEND_API_KEY belum diisi.";
  }
  if (provider === "smtp" && !smtpHost) {
    configurationError = "EMAIL_PROVIDER=smtp tetapi SMTP_HOST belum diisi.";
  }
  if (provider !== "outbox" && !env("EMAIL_FROM")) {
    configurationError =
      "EMAIL_FROM belum diisi — email tidak akan dikirim, hanya masuk outbox.";
  }

  const secure = envBool("SMTP_SECURE", smtpPortRaw === 465);
  const smtp =
    provider === "smtp" && smtpHost
      ? {
          host: smtpHost,
          port: Number.isFinite(smtpPortRaw) ? smtpPortRaw : 587,
          secure,
          user: smtpUser,
          password: smtpPassword,
        }
      : null;

  return {
    provider,
    from,
    replyTo: env("EMAIL_REPLY_TO") || null,
    outboxDir,
    resendApiKey,
    smtp,
    configurationError,
  };
}

export function isRealEmailProviderConfigured(): boolean {
  const config = resolveEmailConfig();
  return (
    config.configurationError === null &&
    (config.provider === "resend" || config.provider === "smtp")
  );
}
