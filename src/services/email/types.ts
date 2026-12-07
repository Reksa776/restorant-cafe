export type EmailProviderName = "smtp" | "resend" | "outbox";

export interface EmailMessage {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

export interface EmailSendResult {
  /** true only when a real provider accepted the message. */
  delivered: boolean;
  /** false for the outbox fallback — the message was NOT sent. */
  queued: boolean;
  provider: EmailProviderName;
  messageId?: string;
  outboxPath?: string;
  error?: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
}

export interface EmailConfig {
  provider: EmailProviderName;
  from: string;
  replyTo: string | null;
  outboxDir: string;
  resendApiKey: string;
  smtp: SmtpConfig | null;
  /** Why a configured provider was rejected (missing FROM etc.). */
  configurationError: string | null;
}

export interface EmailAdapter {
  readonly name: EmailProviderName;
  send(message: EmailMessage, config: EmailConfig): Promise<EmailSendResult>;
}
