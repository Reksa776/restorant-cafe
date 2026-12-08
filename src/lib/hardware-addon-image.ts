// ============================================================
// ADD-ON HARDWARE IMAGE — constants & validation helpers.
//
// PURE module (no node built-ins) so the server upload service, the SaaS
// service and unit tests can all share it.
//
// A hardware add-on picture is OPTIONAL. It is one illustrative image per
// catalog row, stored through the existing platform storage adapter and
// served from `/uploads/platform/hardware/<uuid>.<ext>` — the SAME private
// runtime directory + serving route as the platform logo, never `public/`.
//
// Security invariants:
//  - only JPEG/PNG/WebP are accepted, decided from MAGIC BYTES (a fake
//    Content-Type or extension never passes);
//  - SVG is refused: it can execute script when opened directly (stored XSS);
//  - max 2 MB, checked before buffering the payload;
//  - `imageUrl` may only be NULL or one of OUR generated upload URLs, so a
//    caller can never store `javascript:`, `data:` or a foreign URL.
// ============================================================

import { AppError } from "@/lib/errors";
import { sniffProductImageMime } from "@/lib/product-image";

/** Satu gambar katalog maksimal 2 MB. */
export const HARDWARE_ADDON_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export const HARDWARE_ADDON_IMAGE_ALLOWED_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type HardwareAddonImageMime =
  (typeof HARDWARE_ADDON_IMAGE_ALLOWED_MIME)[number];

export function isAllowedHardwareAddonImageMime(
  mime: string
): mime is HardwareAddonImageMime {
  return (HARDWARE_ADDON_IMAGE_ALLOWED_MIME as readonly string[]).includes(mime);
}

/** Extension derived from the DETECTED MIME, never the client filename. */
export const HARDWARE_ADDON_IMAGE_EXT_BY_MIME: Record<
  HardwareAddonImageMime,
  string
> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Directory scope inside the platform upload root. */
export const HARDWARE_ADDON_IMAGE_STORAGE_SCOPE = "hardware";

/** Public URL prefix served by `src/app/uploads/platform/hardware/[filename]`. */
export const HARDWARE_ADDON_IMAGE_URL_PREFIX = "/uploads/platform/hardware/";

/**
 * The ONLY shape ever stored in `HardwareAddon.imageUrl`: our serving route +
 * a server-generated UUID filename with an allow-listed extension.
 */
const STORED_IMAGE_URL =
  /^\/uploads\/platform\/hardware\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function isStoredHardwareAddonImageUrl(value: string): boolean {
  return STORED_IMAGE_URL.test(value);
}

/**
 * Normalize an `imageUrl` coming from the Super Admin form/API.
 * Empty/null clears the image; anything that is not one of our own upload
 * URLs is refused with a 400 (never silently dropped).
 */
export function parseHardwareAddonImageUrl(
  value: string | null | undefined
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (!isStoredHardwareAddonImageUrl(trimmed)) {
    throw new AppError(
      "URL gambar add-on tidak valid. Unggah gambar lewat form add-on hardware.",
      400,
      "INVALID_IMAGE_URL"
    );
  }
  return trimmed;
}

export interface HardwareAddonImageCandidate {
  /** Untrusted Content-Type from the multipart part. */
  declaredType?: string | null;
  size: number;
  bytes: Uint8Array;
}

/**
 * Validate an uploaded add-on image. Throws AppError with a machine-readable
 * code so the API can answer 400 instead of a generic failure.
 */
export function validateHardwareAddonImage(
  candidate: HardwareAddonImageCandidate
): { mime: HardwareAddonImageMime; ext: string } {
  if (candidate.size <= 0 || candidate.bytes.byteLength === 0) {
    throw new AppError("File gambar kosong.", 400, "IMAGE_EMPTY");
  }

  if (candidate.size > HARDWARE_ADDON_IMAGE_MAX_BYTES) {
    throw new AppError(
      `Gambar maksimal ${HARDWARE_ADDON_IMAGE_MAX_BYTES / (1024 * 1024)} MB.`,
      400,
      "IMAGE_TOO_LARGE"
    );
  }

  const declared = (candidate.declaredType ?? "").trim().toLowerCase();
  if (declared && !isAllowedHardwareAddonImageMime(declared)) {
    throw new AppError(
      "Tipe gambar tidak didukung. Gunakan JPEG, PNG, atau WebP.",
      400,
      "UNSUPPORTED_IMAGE_TYPE"
    );
  }

  // Authoritative: magic bytes. A fake Content-Type/extension never passes.
  const sniffed = sniffProductImageMime(candidate.bytes);
  if (!sniffed || !isAllowedHardwareAddonImageMime(sniffed)) {
    throw new AppError(
      "Tipe gambar tidak didukung. Gunakan JPEG, PNG, atau WebP.",
      400,
      "UNSUPPORTED_IMAGE_TYPE"
    );
  }

  return { mime: sniffed, ext: HARDWARE_ADDON_IMAGE_EXT_BY_MIME[sniffed] };
}
