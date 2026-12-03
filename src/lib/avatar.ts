// ============================================================
// FOTO PROFIL — batasan & validasi (PURE, aman di client & server).
//
// Foto profil disimpan sebagai file lokal (bukan data URL) dengan pola yang
// sama seperti logo branding / gambar produk:
//   /uploads/avatars/<userId>/<uuid>.<png|jpg|webp>
//
// Nama file SELALU dibuat server (UUID) dan ekstensinya diturunkan dari MIME
// hasil pembacaan magic bytes — nama file kiriman pengguna tidak pernah
// dipakai. URL yang sah diverifikasi terhadap pola ketat + userId pemiliknya,
// sehingga user tidak bisa menunjuk file user lain atau URL sembarang.
// ============================================================

/** Batas ukuran foto profil (1 MB) — cukup untuk avatar, ringan di DB/disk. */
export const AVATAR_MAX_BYTES = 1 * 1024 * 1024;
export const AVATAR_MAX_MB = 1;

export const AVATAR_ALLOWED_MIME = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export type AvatarMime = (typeof AVATAR_ALLOWED_MIME)[number];

export function isAllowedAvatarMime(mime: string): mime is AvatarMime {
  return (AVATAR_ALLOWED_MIME as readonly string[]).includes(mime);
}

/** Ekstensi diturunkan dari MIME yang benar-benar terdeteksi. */
export const AVATAR_EXT_BY_MIME: Record<AvatarMime, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export const AVATAR_UPLOAD_URL_PREFIX = "/uploads/avatars/";

/**
 * True when `url` is a managed avatar belonging to `userId`:
 * `/uploads/avatars/<userId>/<uuid>.<png|jpg|webp>`.
 */
export function isValidAvatarUrl(url: string, userId: string): boolean {
  if (!/^[A-Za-z0-9]+$/.test(userId)) return false;
  const prefix = `${AVATAR_UPLOAD_URL_PREFIX}${userId}/`;
  if (!url.startsWith(prefix)) return false;
  return /^[0-9a-fA-F-]{36}\.(png|jpg|webp)$/.test(url.slice(prefix.length));
}
