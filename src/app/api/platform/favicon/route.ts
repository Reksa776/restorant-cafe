import { NextResponse } from "next/server";
import { readDefaultPlatformIcon } from "@/lib/platform-icon";
import { readPlatformLogo } from "@/services/upload/platform-logo.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// ============================================================
// GET /api/platform/favicon
//
// Dynamic favicon so an uploaded platform logo appears in the browser tab
// without a rebuild. `?v=<logoUpdatedAt>` busts the browser cache after each
// upload. Falls back to the committed default icon (HTTP 200) when no logo is
// configured or the DB/file is unavailable — favicons must never 404.
// ============================================================

const FAVICON_CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

export async function GET() {
  let bytes: Uint8Array<ArrayBuffer>;
  let contentType = "image/x-icon";

  try {
    const logo = await readPlatformLogo();
    if (logo) {
      bytes = Uint8Array.from(logo.bytes);
      contentType = logo.contentType;
    } else {
      bytes = Uint8Array.from(await readDefaultPlatformIcon());
    }
  } catch (error) {
    console.error("Error serving platform favicon, using default:", error);
    try {
      bytes = Uint8Array.from(await readDefaultPlatformIcon());
    } catch (fallbackError) {
      console.error("Default favicon unavailable:", fallbackError);
      return new NextResponse(null, { status: 204 });
    }
  }

  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": FAVICON_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
