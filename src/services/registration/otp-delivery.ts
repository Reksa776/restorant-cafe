import { sendMail, otpEmailTemplate } from "@/lib/mailer";
import type { OtpChannel } from "@/lib/registration-otp";
import { sendWhatsAppNotification } from "@/services/whatsapp/whatsapp-notifier";

// ============================================================
// OTP DELIVERY — one channel per signup (email OR WhatsApp)
//
// The two channels are deliberately independent: a broken SMTP host must not
// block WhatsApp signups, and an unconnected WhatsApp number must not block
// email signups. Each sender reports the truth and the service decides whether
// the request succeeded.
//
// WhatsApp reuses the EXISTING Baileys session manager (through
// `sendWhatsAppNotification`) — no new WhatsApp library, no new socket. Because
// a signup has no tenant yet, the platform's own connected number is used:
// `WHATSAPP_OTP_SESSION_RESTAURANT_ID` names that session's restaurantId. When
// it is unset, WhatsApp delivery fails with a clear message and the UI offers
// the email channel instead.
// ============================================================

export interface RegistrationOtpMessage {
  channel: OtpChannel;
  /** Email address or `628…` number. */
  to: string;
  name: string;
  code: string;
  expiresMinutes: number;
}

export interface OtpDeliveryResult {
  delivered: boolean;
  /** true when preserved locally (no provider) — not actually sent. */
  queued: boolean;
  provider: "smtp" | "outbox" | "whatsapp" | "test";
  error?: string;
}

export function platformOtpWhatsAppSessionId(): string | null {
  const raw = (process.env.WHATSAPP_OTP_SESSION_RESTAURANT_ID || "").trim();
  return raw || null;
}

function otpWhatsAppText(message: RegistrationOtpMessage): string {
  const name = message.name || "Pemilik Usaha";
  return [
    `Halo ${name},`,
    `Kode verifikasi pendaftaran toko Anda: ${message.code}`,
    `Berlaku ${message.expiresMinutes} menit dan hanya dapat dipakai sekali.`,
    "Jangan bagikan kode ini kepada siapa pun, termasuk yang mengaku dari pihak RestoPOS.",
  ].join("\n");
}

export async function sendOtpEmail(
  message: RegistrationOtpMessage
): Promise<OtpDeliveryResult> {
  const content = otpEmailTemplate({
    name: message.name,
    code: message.code,
    expiresMinutes: message.expiresMinutes,
  });

  const result = await sendMail({
    to: message.to,
    subject: content.subject,
    html: content.html,
    text: content.text,
  });

  return {
    delivered: result.delivered,
    queued: result.queued,
    provider: result.provider,
    error: result.error,
  };
}

export async function sendOtpWhatsApp(
  message: RegistrationOtpMessage
): Promise<OtpDeliveryResult> {
  const sessionId = platformOtpWhatsAppSessionId();
  if (!sessionId) {
    return {
      delivered: false,
      queued: false,
      provider: "whatsapp",
      error:
        "Verifikasi WhatsApp belum tersedia: nomor pengirim platform belum dikonfigurasi. Silakan pilih kirim kode via Email.",
    };
  }

  const sent = await sendWhatsAppNotification(
    sessionId,
    message.to,
    otpWhatsAppText(message)
  );

  if (!sent) {
    return {
      delivered: false,
      queued: false,
      provider: "whatsapp",
      error:
        "Kode gagal dikirim ke WhatsApp. Nomor pengirim platform sedang tidak terhubung — silakan pilih kirim kode via Email.",
    };
  }

  return { delivered: true, queued: false, provider: "whatsapp" };
}

type Deliverer = (message: RegistrationOtpMessage) => Promise<OtpDeliveryResult>;

let overrides: Partial<Record<OtpChannel, Deliverer>> | null = null;

/**
 * Test hook: capture the generated code without sending anything. Refused in
 * production so it can never be used to bypass verification there.
 */
export function setOtpDeliveryOverrideForTests(
  next: Partial<Record<OtpChannel, Deliverer>> | null
): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("OTP delivery overrides are not available in production.");
  }
  overrides = next;
}

export async function deliverRegistrationOtp(
  message: RegistrationOtpMessage
): Promise<OtpDeliveryResult> {
  const override = overrides?.[message.channel];
  if (override) {
    return override(message);
  }
  return message.channel === "EMAIL"
    ? sendOtpEmail(message)
    : sendOtpWhatsApp(message);
}
