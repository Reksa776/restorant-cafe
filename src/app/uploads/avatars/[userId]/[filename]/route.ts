import { promises as fs } from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { AVATAR_UPLOAD_ROOT } from "@/services/upload/avatar-upload.service";

/**
 * GET /uploads/avatars/:userId/:filename
 *
 * Penyajian publik foto profil. File TIDAK berada di folder `public/` Next,
 * melainkan di runtime directory privat, sehingga tetap tersedia pada dev,
 * `next start`, PM2 dan standalone.
 *
 * Keamanan:
 *  - kedua parameter divalidasi dengan pola ketat;
 *  - path hasil resolve dikurung di bawah AVATAR_UPLOAD_ROOT;
 *  - content-type diturunkan dari ekstensi (png/jpg/webp saja);
 *  - tidak pernah melakukan listing, mutasi, atau eksekusi.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ userId: string; filename: string }> }
) {
  try {
    const { userId, filename } = await params;

    if (!/^[A-Za-z0-9]+$/.test(userId)) {
      return notFound();
    }
    const match = /^([0-9a-fA-F-]{36})\.(png|jpg|webp)$/.exec(filename);
    if (!match) {
      return notFound();
    }

    const absolute = path.resolve(AVATAR_UPLOAD_ROOT, userId, filename);
    const rootWithSep = AVATAR_UPLOAD_ROOT.endsWith(path.sep)
      ? AVATAR_UPLOAD_ROOT
      : `${AVATAR_UPLOAD_ROOT}${path.sep}`;
    if (!absolute.startsWith(rootWithSep)) {
      return notFound();
    }

    const mimeByExt: Record<string, string> = {
      jpg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
    };
    const contentType = mimeByExt[match[2]];
    if (!contentType) return notFound();

    const file = await fs.readFile(absolute);

    return new NextResponse(new Uint8Array(file), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(file.byteLength),
        // Nama file unik berbasis konten → aman di-cache selamanya.
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      },
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return notFound();
    }
    console.error("Error serving avatar:", error);
    return new NextResponse("Internal server error", { status: 500 });
  }
}

function notFound() {
  return new NextResponse("Not found", { status: 404 });
}
