import { NextResponse } from "next/server";
import { readPlatformLogo } from "@/services/upload/platform-logo.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// ============================================================
// GET /api/platform/logo
//
// Public, cache-busted (`?v=<upload time>`) platform logo. Reads the bytes
// through the storage adapter so BOTH local uploads and S3 work behind the
// same URL. No logo / unavailable DB -> 404 and the UI falls back to text or
// the built-in icon. The response is an image only: never HTML/SVG.
// ============================================================

const IMAGE_CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

export async function GET() {
  try {
    const logo = await readPlatformLogo();
    if (!logo) {
      return new NextResponse(null, {
        status: 404,
        headers: { "Cache-Control": "public, max-age=0, s-maxage=30" },
      });
    }

    return new NextResponse(new Uint8Array(logo.bytes), {
      status: 200,
      headers: {
        "Content-Type": logo.contentType,
        "Content-Length": String(logo.bytes.byteLength),
        "Cache-Control": IMAGE_CACHE_CONTROL,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Error serving platform logo:", error);
    return new NextResponse(null, { status: 404 });
  }
}

