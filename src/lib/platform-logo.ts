// ============================================================
// PLATFORM LOGO — constants & validation helpers.
//
// PURE module (no node built-ins) so both the server upload service and unit
// tests can use it. The platform logo is restricted to PNG/WebP: SVG is
// deliberately rejected because it can execute script when a browser opens
// the file directly (stored XSS via a different origin/path).
//
// The browser-sent Content-Type and filename are never trusted: the final
// decision is made from magic bytes.
// ============================================================

import { sniffProductImageMime } from "@/lib/product-image";
import { AppError } from "@/lib/errors";

/** Logo aplikasi maksimal 2 MB. */
export const PLATFORM_LOGO_MAX_BYTES = 2 * 1024 * 1024;

export const PLATFORM_LOGO_ALLOWED_MIME = [
  "image/png",
  "image/webp",
] as const;

export type PlatformLogoMime = (typeof PLATFORM_LOGO_ALLOWED_MIME)[number];

export function isAllowedPlatformLogoMime(
  mime: string
): mime is PlatformLogoMime {
  return (PLATFORM_LOGO_ALLOWED_MIME as readonly string[]).includes(mime);
}

/** Extension derived from the DETECTED MIME, never the client filename. */
export const PLATFORM_LOGO_EXT_BY_MIME: Record<PlatformLogoMime, string> = {
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Detect the real logo MIME from magic bytes. JPEG/GIF are valid images but
 * NOT valid platform logos, so they resolve to null here.
 */
export function sniffPlatformLogoMime(
  bytes: Uint8Array
): PlatformLogoMime | null {
  const mime = sniffProductImageMime(bytes);
  return mime && isAllowedPlatformLogoMime(mime) ? mime : null;
}

export interface PlatformLogoCandidate {
  /** Untrusted Content-Type from the multipart part. */
  declaredType?: string | null;
  size: number;
  bytes: Uint8Array;
}

/**
 * Validate an uploaded platform logo. Throws AppError with a machine-readable
 * code so the API can answer 413/400 instead of a generic failure.
 */
export function validatePlatformLogo(
  candidate: PlatformLogoCandidate
): { mime: PlatformLogoMime; ext: string } {
  if (candidate.size <= 0 || candidate.bytes.byteLength === 0) {
    throw new AppError("File logo kosong.", 400, "LOGO_EMPTY");
  }

  if (candidate.size > PLATFORM_LOGO_MAX_BYTES) {
    throw new AppError(
      `Logo maksimal ${PLATFORM_LOGO_MAX_BYTES / (1024 * 1024)} MB.`,
      413,
      "LOGO_TOO_LARGE"
    );
  }

  const declared = (candidate.declaredType ?? "").trim().toLowerCase();
  if (declared && !isAllowedPlatformLogoMime(declared)) {
    throw new AppError(
      "Tipe logo tidak didukung. Gunakan PNG atau WebP.",
      400,
      "UNSUPPORTED_LOGO_TYPE"
    );
  }

  // Authoritative: magic bytes. A fake Content-Type/extension never passes.
  const mime = sniffPlatformLogoMime(candidate.bytes);
  if (!mime) {
    throw new AppError(
      "Tipe logo tidak didukung. Gunakan PNG atau WebP.",
      400,
      "UNSUPPORTED_LOGO_TYPE"
    );
  }

  return { mime, ext: PLATFORM_LOGO_EXT_BY_MIME[mime] };
}

/** Public serving URL for a stored logo (cache-busted by upload time). */
export function platformLogoUrl(
  storedUrl: string | null | undefined,
  updatedAt: Date | number | null | undefined
): string | null {
  if (!storedUrl) return null;
  const stamp =
    updatedAt instanceof Date
      ? updatedAt.getTime()
      : typeof updatedAt === "number"
        ? updatedAt
        : 0;
  return `/api/platform/logo?v=${stamp}`;
}

/** Favicon URL for metadata `<link rel="icon">` (same versioning rule). */
export function platformFaviconUrl(
  updatedAt: Date | number | null | undefined
): string {
  const stamp =
    updatedAt instanceof Date
      ? updatedAt.getTime()
      : typeof updatedAt === "number"
        ? updatedAt
        : 0;
  return `/api/platform/favicon?v=${stamp}`;
}

/**
 * Static default icon served from `public/favicon.ico`. It is deliberately NOT
 * `src/app/favicon.ico`: a file-convention favicon is prepended by Next.js to
 * every icon list, which would keep overriding the uploaded platform logo.
 */
export const DEFAULT_PLATFORM_FAVICON = "/favicon.ico";

/**
 * `<link rel="icon">` target for the current host:
 *   - platform root domain WITH an uploaded logo → versioned dynamic route;
 *   - store subdomain or no logo             → committed default icon.
 *
 * The tenant branch never receives the platform logo, so a kafe subdomain can
 * never inherit the app brand favicon.
 */
export function resolvePlatformFavicon(
  isRootDomain: boolean,
  logoVersion: number | null | undefined
): string {
  return isRootDomain && logoVersion
    ? platformFaviconUrl(logoVersion)
    : DEFAULT_PLATFORM_FAVICON;
}
