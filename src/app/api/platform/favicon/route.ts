import { NextResponse } from "next/server";
import { readDefaultPlatformIcon } from "@/lib/platform-icon";
import { readPlatformLogo } from "@/services/upload/platform-logo.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// ============================================================
// GET /api/platform/favicon[?v=<logoUpdatedAt>]
//
// Dynamic favicon so an uploaded platform logo appears in the browser tab
// without a rebuild. `?v=<logoUpdatedAt>` busts the browser cache after each
// upload: a versioned URL is immutable (the bytes for that stamp never change),
// while an unversioned hit is revalidated so it can never stick to an old file.
//
// Falls back to the committed default icon (HTTP 200) when no logo is
// configured or the DB/file/storage is unavailable — favicons must never 404,
// including during a build/first boot where the database is not ready yet.
// ============================================================

const VERSIONED_CACHE_CONTROL = "public, max-age=31536000, immutable";
const UNVERSIONED_CACHE_CONTROL = "no-cache, must-revalidate";

export async function GET(request?: Request) {
  let versioned = false;
  try {
    versioned = Boolean(
      request && new URL(request.url).searchParams.get("v")
    );
  } catch {
    // Relative/invalid URL in an unusual caller: treat it as unversioned.
    versioned = false;
  }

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
      "Cache-Control": versioned
        ? VERSIONED_CACHE_CONTROL
        : UNVERSIONED_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
