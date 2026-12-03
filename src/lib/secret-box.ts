import crypto from "crypto";

// ============================================================
// SECRET BOX — enkripsi kredensial platform (server-only).
//
// Dipakai untuk `PlatformSetting.biteshipApiKey` dan
// `PlatformSetting.biteshipWebhookSecret` di /super-admin/settings.
//
// - AES-256-GCM (authenticated): ciphertext tidak bisa diubah tanpa terdeteksi.
// - Kunci diturunkan dari PLATFORM_SECRETS_KEY, dengan fallback NEXTAUTH_SECRET
//   / AUTH_SECRET agar deployment yang sudah ada langsung bekerja.
// - Format tersimpan: `enc:v1:<iv>:<tag>:<ciphertext>` (base64url).
// - Nilai lama yang belum berawalan `enc:v1:` dikembalikan apa adanya
//   (kompatibilitas data plaintext/env), tetapi semua penulisan baru selalu
//   terenkripsi.
//
// PENTING: mengganti secret akan membuat ciphertext lama tidak bisa dibaca.
// Rotasi harus disertai pengisian ulang kredensial di panel Super Admin.
// ============================================================

const PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_SALT = "saji:platform-secrets:v1";

function resolveSecretMaterial(): string {
  const secret = (
    process.env.PLATFORM_SECRETS_KEY ||
    process.env.NEXTAUTH_SECRET ||
    process.env.AUTH_SECRET ||
    ""
  ).trim();
  if (!secret) {
    throw new Error(
      "PLATFORM_SECRETS_KEY (atau NEXTAUTH_SECRET) belum diset — kredensial platform tidak dapat dienkripsi."
    );
  }
  return secret;
}

function deriveKey(): Buffer {
  // scrypt menormalkan panjang secret apa pun menjadi 32 byte.
  return crypto.scryptSync(resolveSecretMaterial(), KEY_SALT, 32);
}

/** True when a stored value was produced by `encryptSecret`. */
export function isEncryptedSecret(
  value: string | null | undefined
): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/**
 * Encrypt one secret for storage. Empty/blank input → null. A value that is
 * already encrypted is returned unchanged (idempotent upserts). The plaintext
 * is never logged.
 */
export function encryptSecret(
  value: string | null | undefined
): string | null {
  const plain = (value ?? "").trim();
  if (!plain) return null;
  if (isEncryptedSecret(plain)) return plain;

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, deriveKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${[
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":")}`;
}

/**
 * Decrypt one stored secret. NULL/empty → null. A legacy plaintext value is
 * returned as-is so a pre-encryption row keeps working. A corrupted value or a
 * rotated key yields null (treated as "not configured") instead of throwing —
 * the caller can then fall back to the environment variable.
 */
export function decryptSecret(
  stored: string | null | undefined
): string | null {
  const value = (stored ?? "").trim();
  if (!value) return null;
  if (!isEncryptedSecret(value)) return value;

  try {
    const [ivPart, tagPart, dataPart] = value.slice(PREFIX.length).split(":");
    if (!ivPart || !tagPart || !dataPart) return null;

    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      deriveKey(),
      Buffer.from(ivPart, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");

    return plain.trim() ? plain : null;
  } catch (error) {
    console.warn(
      "[secret-box] Gagal mendekripsi kredensial platform — kemungkinan secret berubah:",
      error instanceof Error ? error.message : String(error)
    );
    return null;
  }
}
