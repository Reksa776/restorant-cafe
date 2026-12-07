import path from "path";
import crypto from "crypto";
import {
  createStorageAdapter,
  storageTarget,
  type StorageAdapter,
} from "@/services/storage/storage";
import { AppError, ValidationError } from "@/lib/errors";
import {
  PRODUCT_IMAGE_EXT_BY_MIME,
  PRODUCT_IMAGE_MAX_BYTES,
  isAllowedImageMime,
  sniffProductImageMime,
  type ProductImageMime,
} from "@/lib/product-image";

// ============================================================
// Local filesystem storage for product images.
//
// Files live under PRODUCT_UPLOAD_ROOT/<restaurantId>/ — a PRIVATE runtime
// directory, NOT <public>. Next.js production servers index the public/
// folder at boot, so files written there at runtime would not be served
// until a restart. Instead the app serves these assets through the route
// handler at `src/app/uploads/products/[restaurantId]/[filename]/route.ts`
// which maps the public URL `/uploads/products/<restaurantId>/<uuid>.<ext>`
// to the storage file on every request.
//
// Runtime data must be persisted OUTSIDE the build/deploy artifact (docker
// volume / host dir mounted at <app>/uploads), never copied into an image.
//
// IMPORTANT (dev mode): the default root resolves INSIDE the project tree,
// which `next dev` (Turbopack) watches — a runtime upload there triggers a
// FULL browser reload of every open tab. Local development should point
// PRODUCT_UPLOAD_DIR at a path outside the watched globs, e.g.
//   PRODUCT_UPLOAD_DIR=".runtime-data/uploads/products"
// (gitignored; resolved against the project root). Production/Docker keeps
// the default (<cwd>/uploads/products — a mounted volume), so behavior and
// the public URL prefix are unchanged everywhere.
//
// Security invariants:
//  - filenames are server-generated (UUID + extension from detected
//    magic bytes) — the user-supplied filename is NEVER used, so path
//    traversal / extension spoofing is impossible;
//  - MIME is validated by magic-byte sniffing, not the Content-Type;
//  - deletes are confined to the upload root (defense in depth);
//  - the serving route only streams files whose restaurant id + filename
//    match strict safe patterns under the upload root.
// ============================================================

// Resolved to an absolute path so the confinement checks below (and in the
// serving route) can safely prefix-match even when PRODUCT_UPLOAD_DIR is a
// relative path like ".runtime-data/uploads/products". An empty/blank value
// falls back to the default (avoids path.resolve("") → cwd).
function resolveProductUploadRoot(): string {
  const configured = process.env.PRODUCT_UPLOAD_DIR?.trim();
  if (!configured) {
    return path.join(process.cwd(), "uploads", "products");
  }
  return path.resolve(configured);
}

export const PRODUCT_UPLOAD_ROOT = resolveProductUploadRoot();

export const PRODUCT_UPLOAD_URL_PREFIX = "/uploads/products/";

let productStorage: StorageAdapter | null = null;
function getProductStorage(): StorageAdapter {
  productStorage ??= createStorageAdapter(storageTarget("products"));
  return productStorage;
}

export class ProductImageUploadService {
  /**
   * Validate a web `File` and persist it to the local upload directory.
   * Returns the publicly reachable URL plus metadata.
   * Throws AppError subclasses for consistent error responses.
   */
  async save(
    file: File,
    restaurantId: string
  ): Promise<{ url: string; mime: string; size: number }> {
    if (!file) {
      throw new ValidationError("No image file provided");
    }

    // 1. Size check FIRST — before reading the whole payload into memory.
    if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
      throw new AppError(
        "Image exceeds maximum size",
        413,
        "IMAGE_TOO_LARGE"
      );
    }

    // 2. MIME from the (untrusted) Content-Type as a first cheap gate.
    if (!isAllowedImageMime(file.type)) {
      throw new AppError(
        "Unsupported image type",
        400,
        "UNSUPPORTED_IMAGE_TYPE"
      );
    }

    // Buffer is accepted by Node's fs.writeFile overload across the Node 20/24
    // type definitions; a web Uint8Array can be typed as ArrayBufferLike.
    const bytes = Buffer.from(await file.arrayBuffer());

    // 3. Authoritative MIME check — sniff magic bytes.
    const mime = sniffProductImageMime(bytes);
    if (!mime || !isAllowedImageMime(mime)) {
      throw new AppError(
        "Unsupported image type",
        400,
        "UNSUPPORTED_IMAGE_TYPE"
      );
    }

    // 4. Generate a safe, unique filename.
    const ext = PRODUCT_IMAGE_EXT_BY_MIME[mime as ProductImageMime];
    const filename = `${crypto.randomUUID()}.${ext}`;

    const { url } = await getProductStorage().save({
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
   * Best-effort removal of a locally stored product image. Only files under
   * our managed upload root are ever touched — external URLs (remote
   * hosting) are never deleted. Path-traversal is guarded twice.
   */
  async deleteByUrl(
    url: string | null | undefined,
    restaurantId: string
  ): Promise<boolean> {
    // The storage adapter confines local deletes to the upload root and S3
    // deletes to this tenant's key prefix; an orphaned file never fails the
    // business write.
    return getProductStorage().deleteByUrl(url, restaurantId);
  }
}

export const productImageUploadService = new ProductImageUploadService();
