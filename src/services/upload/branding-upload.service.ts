import path from "path";
import crypto from "crypto";
import { AppError, ValidationError } from "@/lib/errors";
import {
  BRANDING_LOGO_MAX_BYTES,
  BRANDING_LOGO_EXT_BY_MIME,
  isAllowedBrandingLogoMime,
  sniffBrandingLogoMime,
  type BrandingLogoMime,
} from "@/lib/branding";
import {
  createStorageAdapter,
  storageTarget,
  type StorageAdapter,
} from "@/services/storage/storage";

// ============================================================
// Local filesystem storage for restaurant branding logos.
//
// Files live under BRANDING_UPLOAD_ROOT/<restaurantId>/ — a PRIVATE runtime
// directory, served through the route handler at
// `src/app/uploads/branding/[restaurantId]/[filename]/route.ts` which maps
// the public URL `/uploads/branding/<restaurantId>/<uuid>.<ext>` to the
// storage file on every request (same pattern as product images, but in a
// separate directory so logos never collide with product files).
//
// Runtime data must be persisted OUTSIDE the build/deploy artifact. Local
// development should point BRANDING_UPLOAD_DIR at a gitignored path, e.g.
//   BRANDING_UPLOAD_DIR=".runtime-data/uploads/branding"
// Production/Docker keeps the default (<cwd>/uploads/branding — a mounted
// volume), so uploads survive PM2/Next restarts and builds.
//
// Security invariants (same as product images):
//  - filenames are server-generated (UUID + extension from detected magic
//    bytes) — the user-supplied filename is never used;
//  - MIME is validated by magic-byte sniffing, not the Content-Type;
//  - deletes require the exact tenant's managed URL and are confined to the
//    upload root (path traversal impossible);
//  - the serving route only streams files whose restaurant id + filename
//    match strict safe patterns under the upload root.
// ============================================================

function resolveBrandingUploadRoot(): string {
  const configured = process.env.BRANDING_UPLOAD_DIR?.trim();
  if (!configured) {
    return path.join(process.cwd(), "uploads", "branding");
  }
  return path.resolve(configured);
}

export const BRANDING_UPLOAD_ROOT = resolveBrandingUploadRoot();

export const BRANDING_UPLOAD_URL_PREFIX = "/uploads/branding/";

let brandingStorage: StorageAdapter | null = null;
function getBrandingStorage(): StorageAdapter {
  brandingStorage ??= createStorageAdapter(storageTarget("branding"));
  return brandingStorage;
}

export class BrandingUploadService {
  /**
   * Upload a logo (multipart). Returns the public URL to store in
   * RestaurantSettings.logoUrl. Only ADMIN sessions are authorized.
   */
  async upload(
    file: File,
    restaurantId: string
  ): Promise<{ url: string; mime: string; size: number }> {
    if (!file) {
      throw new ValidationError("No logo file provided");
    }

    // Size check FIRST — before reading the whole payload into memory.
    if (file.size > BRANDING_LOGO_MAX_BYTES) {
      throw new AppError(
        `Logo exceeds maximum size of ${BRANDING_LOGO_MAX_BYTES / (1024 * 1024)} MB`,
        413,
        "LOGO_TOO_LARGE"
      );
    }

    // MIME from the (untrusted) Content-Type as a first cheap gate.
    if (!isAllowedBrandingLogoMime(file.type)) {
      throw new AppError(
        "Unsupported logo type. Use PNG, JPEG, or WebP.",
        400,
        "UNSUPPORTED_LOGO_TYPE"
      );
    }

    // Buffer is accepted by Node's fs.writeFile overload across the Node 20/24
    // type definitions; a web Uint8Array can be typed as ArrayBufferLike.
    const bytes = Buffer.from(await file.arrayBuffer());

    // Authoritative MIME check — sniff magic bytes.
    const mime = sniffBrandingLogoMime(bytes);
    if (!mime || !isAllowedBrandingLogoMime(mime)) {
      throw new AppError(
        "Unsupported logo type. Use PNG, JPEG, or WebP.",
        400,
        "UNSUPPORTED_LOGO_TYPE"
      );
    }

    // Generate a safe, unique filename.
    const ext = BRANDING_LOGO_EXT_BY_MIME[mime as BrandingLogoMime];
    const filename = `${crypto.randomUUID()}.${ext}`;

    const { url } = await getBrandingStorage().save({
      scopeId: restaurantId,
      filename,
      bytes,
      contentType: mime,
    });

    return {
      url,
      mime,
      size: bytes.byteLength,
    };
  }

  /**
   * Best-effort removal of a stored logo. The adapter confines local deletes
   * to the upload root and S3 deletes to this tenant's key prefix; a failed
   * delete never fails the branding update.
   */
  async deleteByUrl(
    url: string | null | undefined,
    restaurantId: string
  ): Promise<boolean> {
    return getBrandingStorage().deleteByUrl(url, restaurantId);
  }
}

export const brandingUploadService = new BrandingUploadService();
