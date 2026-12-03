import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { avatarUploadService } from "@/services/upload/avatar-upload.service";

export const dynamic = "force-dynamic";

function isMultipartRequest(request: NextRequest): boolean {
  const contentType = request.headers.get("content-type") ?? "";
  return contentType.startsWith("multipart/form-data");
}

/**
 * POST /api/profile/avatar
 *
 * Unggah/ganti foto profil MILIK SENDIRI (multipart, field `file`).
 * Validasi ukuran + MIME asli (magic bytes) di server, simpan ke direktori
 * privat user, lalu simpan URL-nya ke `User.avatarUrl`. File lama dihapus
 * best-effort setelah baris database berhasil diperbarui.
 *
 * URL yang disimpan selalu berbentuk /uploads/avatars/<userId>/<uuid>.<ext>,
 * sehingga tidak ada user yang bisa menunjuk file user lain.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRoles(["ADMIN", "CASHIER", "KITCHEN"]);

    if (!isMultipartRequest(request)) {
      return errorResponse(
        "Permintaan harus berupa multipart/form-data",
        "INVALID_CONTENT_TYPE",
        400
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!file || typeof file === "string") {
      throw new ValidationError("Pilih file foto profil terlebih dahulu");
    }

    const previous = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { avatarUrl: true },
    });

    const uploaded = await avatarUploadService.upload(file, ctx.userId);

    await prisma.user.update({
      where: { id: ctx.userId },
      data: { avatarUrl: uploaded.url },
    });

    if (previous?.avatarUrl && previous.avatarUrl !== uploaded.url) {
      await avatarUploadService.deleteByUrl(previous.avatarUrl, ctx.userId);
    }

    return successResponse(
      { avatarUrl: uploaded.url, mime: uploaded.mime, size: uploaded.size },
      "Foto profil berhasil diperbarui",
      201
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error uploading profile avatar:", error);
    return errorResponse("Gagal mengunggah foto profil", "UPLOAD_FAILED", 500);
  }
}

/**
 * DELETE /api/profile/avatar
 *
 * Hapus foto profil milik sendiri (kembali ke inisial nama). Idempoten.
 */
export async function DELETE() {
  try {
    const ctx = await requireRoles(["ADMIN", "CASHIER", "KITCHEN"]);

    const current = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { avatarUrl: true },
    });

    if (current?.avatarUrl) {
      await prisma.user.update({
        where: { id: ctx.userId },
        data: { avatarUrl: null },
      });
      await avatarUploadService.deleteByUrl(current.avatarUrl, ctx.userId);
    }

    return successResponse({ avatarUrl: null }, "Foto profil dihapus");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error removing profile avatar:", error);
    return errorResponse("Gagal menghapus foto profil", "INTERNAL_ERROR", 500);
  }
}
