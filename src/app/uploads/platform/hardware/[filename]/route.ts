import { NextRequest, NextResponse } from "next/server";
import { HARDWARE_ADDON_IMAGE_URL_PREFIX } from "@/lib/hardware-addon-image";
import { createStorageAdapter, storageTarget } from "@/services/storage/storage";

/**
 * GET /uploads/platform/hardware/:filename
 *
 * Public read-only serving of the OPTIONAL add-on hardware catalog picture.
 * Storage is the SAME private runtime directory as the platform logo (NOT
 * Next's public/ folder), read through the storage adapter so local uploads
 * and S3 work behind the same URL.
 *
 * Security:
 *  - the filename must match the server-generated `<uuid>.<ext>` shape;
 *  - the object is read through the adapter, which confines paths to the
 *    upload root / this key prefix;
 *  - content-type comes from the stored extension, never the client;
 *  - never lists, mutates or executes anything.
 */
const FILENAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

let storage: ReturnType<typeof createStorageAdapter> | null = null;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ filename: string }> }
) {
  try {
    const { filename } = await params;
    if (!FILENAME_PATTERN.test(filename)) {
      return notFound();
    }

    storage ??= createStorageAdapter(storageTarget("platform"));
    const object = await storage.readByUrl(
      `${HARDWARE_ADDON_IMAGE_URL_PREFIX}${filename}`
    );
    if (!object) return notFound();

    return new NextResponse(new Uint8Array(object.bytes), {
      status: 200,
      headers: {
        "Content-Type": object.contentType,
        "Content-Length": String(object.bytes.byteLength),
        // Filenames are content-unique UUIDs → safe to cache forever.
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    console.error("Error serving hardware add-on image:", error);
    return notFound();
  }
}

function notFound() {
  return new NextResponse("Not found", { status: 404 });
}
