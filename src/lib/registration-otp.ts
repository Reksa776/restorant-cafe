import crypto from "crypto";
import { isValidIndonesianPhone, normalizePhone } from "./phone";

// ============================================================
// REGISTRATION OTP — pure helpers (no Prisma, no network)
//
// Registration of a NEW merchant is verified with a 6-digit code delivered by
// email (SMTP) or WhatsApp. Two secrets-at-rest rules hold here:
//
//   1. The code is never stored. `hashOtpCode()` is an HMAC-SHA256 over the
//      channel + identifier + code, and `otpCodeMatches()` compares two
//      equal-length digests with `crypto.timingSafeEqual`.
//   2. The signup form (which contains the password) is stored in a single
//      AES-256-GCM ciphertext. A database dump can neither replay a code nor
//      read the pending password.
//
// Key material: `REGISTRATION_OTP_SECRET` (falls back to AUTH_SECRET /
// NEXTAUTH_SECRET). Production REFUSES to run without one; dev/test use a
// deterministic local key so onboarding works out of the box.
// ============================================================

export type OtpChannel = "EMAIL" | "WHATSAPP";

/** Verified code is valid for 10 minutes (shown in the email/message). */
export const OTP_TTL_MS = 10 * 60_000;
/** A resend on the SAME channel is rejected for 60 seconds. */
export const OTP_RESEND_COOLDOWN_MS = 60_000;
/** Maximum OTP requests per identifier per hour (any channel). */
export const OTP_MAX_REQUESTS_PER_HOUR = 5;
/** Wrong guesses allowed before the code is burned. */
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_CODE_LENGTH = 6;

const OTP_SECRET_ENV_NAMES = [
  "REGISTRATION_OTP_SECRET",
  "AUTH_SECRET",
  "NEXTAUTH_SECRET",
] as const;

function configuredSecret(): string {
  for (const name of OTP_SECRET_ENV_NAMES) {
    const value = (process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

/** True when a production-grade secret is configured. */
export function isOtpSecretConfigured(): boolean {
  return configuredSecret().length > 0;
}

function otpKey(): Buffer {
  const secret = configuredSecret();
  if (secret) {
    return crypto.createHash("sha256").update(secret, "utf8").digest();
  }
  if (process.env.NODE_ENV === "production") {
    // Fail closed: never derive a production key from public/possibly stable
    // values (that would make every OTP hash forgeable).
    throw new Error(
      "REGISTRATION_OTP_SECRET belum diisi. Verifikasi OTP pendaftaran tidak dapat dijalankan."
    );
  }
  // Dev/test only — deterministic so a restart does not invalidate a code that
  // is still inside its 10-minute window.
  return crypto
    .createHash("sha256")
    .update(`resto-dev-registration-otp:${process.env.DATABASE_URL ?? "local"}`)
    .digest();
}

/**
 * Normalize the OTP destination for a channel.
 * EMAIL → trimmed lowercase; WHATSAPP → Indonesian `628…` digits.
 * Returns null when the value is not a usable destination.
 */
export function normalizeOtpIdentifier(
  channel: OtpChannel,
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string") return null;
  if (channel === "EMAIL") {
    const value = raw.trim().toLowerCase();
    if (value.length < 5 || value.length > 190) return null;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
  }
  const phone = normalizePhone(raw);
  return phone && isValidIndonesianPhone(phone) ? phone : null;
}

/** 6-digit numeric code, uniformly distributed across 100000–999999. */
export function generateOtpCode(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

export function isSixDigitCode(value: unknown): value is string {
  return typeof value === "string" && /^\d{6}$/.test(value);
}

/** HMAC-SHA256 of the code, bound to the destination and channel. */
export function hashOtpCode(input: {
  identifier: string;
  channel: OtpChannel;
  code: string;
}): string {
  return crypto
    .createHmac("sha256", otpKey())
    .update(`${input.channel}:${input.identifier}:${input.code}`, "utf8")
    .digest("hex");
}

/** Constant-time check of a submitted code against the stored hash. */
export function otpCodeMatches(
  storedHash: string,
  input: { identifier: string; channel: OtpChannel; code: string }
): boolean {
  const stored = Buffer.from(storedHash, "hex");
  const candidate = Buffer.from(hashOtpCode(input), "hex");
  if (stored.length === 0 || stored.length !== candidate.length) return false;
  return crypto.timingSafeEqual(stored, candidate);
}

export interface RegistrationPayload {
  name: string;
  restaurantName: string;
  branchName?: string;
  email: string;
  phone: string;
  password: string;
  address?: string;
  city?: string;
  businessType?: string;
  referralSource?: string;
}

/** AES-256-GCM envelope stored in `RegistrationOtp.payloadJson`. */
export interface EncryptedPayloadEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export function encryptRegistrationPayload(
  payload: RegistrationPayload
): EncryptedPayloadEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", otpKey(), iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

/**
 * Decrypt a stored envelope. Returns null for anything malformed, tampered or
 * encrypted with a different key — the caller treats that as an invalid code
 * rather than crashing.
 */
export function decryptRegistrationPayload(
  value: unknown
): RegistrationPayload | null {
  if (!value || typeof value !== "object") return null;
  const envelope = value as Partial<EncryptedPayloadEnvelope>;
  if (
    envelope.v !== 1 ||
    typeof envelope.iv !== "string" ||
    typeof envelope.tag !== "string" ||
    typeof envelope.data !== "string"
  ) {
    return null;
  }

  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      otpKey(),
      Buffer.from(envelope.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plain) as Partial<RegistrationPayload>;
    if (
      typeof parsed.name !== "string" ||
      typeof parsed.restaurantName !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.phone !== "string" ||
      typeof parsed.password !== "string"
    ) {
      return null;
    }
    return parsed as RegistrationPayload;
  } catch {
    return null;
  }
}

/** `budi@example.com` → `bu***@example.com`; `628123456789` → `6281***89`. */
export function maskOtpIdentifier(
  channel: OtpChannel,
  identifier: string
): string {
  if (channel === "EMAIL") {
    const [local, domain] = identifier.split("@");
    if (!domain) return "***";
    const visible = local.slice(0, 2);
    return `${visible}${"*".repeat(Math.max(2, local.length - 2))}@${domain}`;
  }
  if (identifier.length <= 6) return `${identifier.slice(0, 2)}***`;
  return `${identifier.slice(0, 4)}${"*".repeat(
    Math.max(2, identifier.length - 6)
  )}${identifier.slice(-2)}`;
}
