import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";
import { AppError, ValidationError } from "@/lib/errors";
import {
  AVATAR_EXT_BY_MIME,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_MB,
  AVATAR_UPLOAD_URL_PREFIX,
  isAllowedAvatarMime,
  isValidAvatarUrl,
  type AvatarMime,
} from "@/lib/avatar";
import { sniffProductImageMime } from "@/lib/product-image";

// ============================================================
// Penyimpanan foto profil di filesystem lokal.
//
// File disimpan di AVATAR_UPLOAD_ROOT/<userId>/ dan disajikan lewat route
// `src/app/uploads/avatars/[userId]/[filename]/route.ts`, sehingga URL publik
// `/uploads/avatars/<userId>/<uuid>.<ext>` tetap bekerja pada dev, `next
// start`, PM2 maupun standalone tanpa bergantung pada folder public/.
//
// Runtime data harus berada di luar artefak build/deploy. Default produksi
// (<cwd>/uploads/avatars) adalah volume ter-mount pada deployment Docker;
// pengembangan lokal dapat mengarahkan AVATAR_UPLOAD_DIR ke path gitignored.
//
// Invarian keamanan (sama seperti logo branding):
//  - nama file dibuat server (UUID), ekstensi dari magic bytes;
//  - MIME diperiksa dari isi file, bukan header Content-Type;
//  - hapus hanya URL milik user tersebut, dikurung di dalam upload root.
// ============================================================

function resolveAvatarUploadRoot(): string {
  const configured = process.env.AVATAR_UPLOAD_DIR?.trim();
  if (!configured) {
    return path.join(process.cwd(), "uploads", "avatars");
  }
  return path.resolve(configured);
}

export const AVATAR_UPLOAD_ROOT = resolveAvatarUploadRoot();

export class AvatarUploadService {
  /**
   * Simpan foto profil baru. Mengembalikan URL publik untuk disimpan pada
   * User.avatarUrl (pemanggil yang menghapus file lama).
   */
  async upload(
    file: File,
    userId: string
  ): Promise<{ url: string; mime: string; size: number }> {
    if (!file) {
      throw new ValidationError("File foto profil tidak ditemukan");
    }

    // Ukuran diperiksa lebih dulu — sebelum seluruh payload dibaca ke memori.
    if (file.size > AVATAR_MAX_BYTES) {
      throw new AppError(
        `Foto profil maksimal ${AVATAR_MAX_MB} MB`,
        413,
        "AVATAR_TOO_LARGE"
      );
    }

    if (!isAllowedAvatarMime(file.type)) {
      throw new AppError(
        "Format foto harus PNG, JPG, atau WebP",
        400,
        "UNSUPPORTED_AVATAR_TYPE"
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());

    // Pemeriksaan otoritatif — sniff magic bytes, bukan Content-Type.
    const mime = sniffProductImageMime(bytes);
    if (!mime || !isAllowedAvatarMime(mime)) {
      throw new AppError(
        "Format foto harus PNG, JPG, atau WebP",
        400,
        "UNSUPPORTED_AVATAR_TYPE"
      );
    }

    const ext = AVATAR_EXT_BY_MIME[mime as AvatarMime];
    const filename = `${crypto.randomUUID()}.${ext}`;
    const absoluteDir = path.join(
      /* turbopackIgnore: true */ AVATAR_UPLOAD_ROOT,
      userId
    );

    try {
      await fs.mkdir(absoluteDir, { recursive: true });
      // FileHandle dipakai agar Turbopack tidak menganggap path dinamis
      // (userId/UUID) sebagai file glob saat build.
      const handle = await fs.open(
        path.join(/* turbopackIgnore: true */ absoluteDir, filename),
        "wx"
      );
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
    } catch (error) {
      console.error("Failed to save uploaded avatar:", error);
      throw new AppError("Gagal menyimpan foto profil", 500, "UPLOAD_FAILED");
    }

    return {
      url: `${AVATAR_UPLOAD_URL_PREFIX}${userId}/${filename}`,
      mime,
      size: bytes.byteLength,
    };
  }

  /**
   * Hapus file avatar milik user ini. Best-effort: file yatim tidak boleh
   * menggagalkan perubahan profil. Hanya path di dalam upload root yang
   * pernah disentuh.
   */
  async deleteByUrl(
    url: string | null | undefined,
    userId: string
  ): Promise<boolean> {
    if (!url || !isValidAvatarUrl(url, userId)) {
      return false;
    }

    const relativePart = url.slice(AVATAR_UPLOAD_URL_PREFIX.length);
    const absolute = path.resolve(AVATAR_UPLOAD_ROOT, relativePart);
    const rootWithSep = AVATAR_UPLOAD_ROOT.endsWith(path.sep)
      ? AVATAR_UPLOAD_ROOT
      : `${AVATAR_UPLOAD_ROOT}${path.sep}`;

    if (absolute !== AVATAR_UPLOAD_ROOT && !absolute.startsWith(rootWithSep)) {
      console.warn(`Refusing to delete avatar outside upload root: ${url}`);
      return false;
    }

    try {
      await fs.unlink(absolute);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        console.warn(`Failed to delete old avatar ${url}:`, error);
      }
      return false;
    }
  }
}

export const avatarUploadService = new AvatarUploadService();
