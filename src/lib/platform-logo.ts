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
 * Static fallback icon served from `public/platform-fallback-icon.ico`.
 *
 * It is a committed BRAND icon (espresso/cream receipt mark), never the Next.js
 * / Vercel triangle. It deliberately is NOT `src/app/favicon.ico`: a
 * file-convention favicon is prepended by Next.js to every icon list, which
 * would keep overriding the uploaded platform logo. Using a distinct path also
 * sidesteps browsers that cached the old `/favicon.ico` for a long time.
 */
export const DEFAULT_PLATFORM_FAVICON = "/platform-fallback-icon.ico";

export interface PlatformFaviconOptions {
  /** true only on the platform root domain. */
  isRootDomain: boolean;
  /** Platform logo upload timestamp (ms) — favicon cache-buster on root. */
  logoVersion?: number | null;
  /** The store's own uploaded logo (tenant host only). */
  tenantLogoUrl?: string | null;
}

/**
 * `<link rel="icon">` target for the current host:
 *
 *   root domain + platform logo   → versioned dynamic route;
 *   tenant + own uploaded logo    → the tenant's logo (never the platform's);
 *   tenant without own logo       → platform logo via the dynamic route,
 *                                   then the committed brand fallback;
 *   root without platform logo    → the committed brand fallback.
 *
 * Nothing here can ever fall back to the Next.js triangle icon.
 */
export function resolvePlatformFavicon({
  isRootDomain,
  logoVersion,
  tenantLogoUrl,
}: PlatformFaviconOptions): string {
  if (!isRootDomain) {
    const tenantLogo = tenantLogoUrl?.trim();
    if (tenantLogo) return tenantLogo;
  }
  if (logoVersion) return platformFaviconUrl(logoVersion);
  return DEFAULT_PLATFORM_FAVICON;
}
