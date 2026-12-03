import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { profileService } from "@/services/profile/profile.service";
import { signIn } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/profile/password
 *
 * Body: { currentPassword, newPassword, confirmPassword? }
 *
 * Alur:
 *   1. verifikasi kata sandi LAMA (bcrypt.compare),
 *   2. validasi kekuatan kata sandi baru (min 8, huruf + angka, beda dari lama),
 *   3. simpan hash bcrypt (cost 12) + naikkan `sessionVersion` sehingga semua
 *      JWT lama mati (perangkat lain otomatis keluar),
 *   4. terbitkan sesi baru untuk browser ini lewat `signIn("credentials")`
 *      dengan kata sandi baru — pengguna TIDAK terlempar ke halaman login.
 *
 * Jika penerbitan sesi baru gagal, perubahan kata sandi tetap tersimpan dan
 * respons meminta pengguna masuk kembali (`reauthenticated: false`).
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRoles(["ADMIN", "CASHIER", "KITCHEN"]);
    const body = (await request.json().catch(() => null)) as
      | {
          currentPassword?: unknown;
          newPassword?: unknown;
          confirmPassword?: unknown;
        }
      | null;

    if (!body || typeof body !== "object") {
      return errorResponse("Data kata sandi tidak valid", "VALIDATION_ERROR", 400);
    }

    if (
      typeof body.confirmPassword === "string" &&
      body.confirmPassword !== body.newPassword
    ) {
      return errorResponse(
        "Konfirmasi kata sandi baru tidak sama",
        "VALIDATION_ERROR",
        400
      );
    }

    const { email } = await profileService.changeOwnPassword(ctx, {
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    });

    let reauthenticated = false;
    try {
      await signIn("credentials", {
        email,
        password: String(body.newPassword),
        redirect: false,
      });
      reauthenticated = true;
    } catch (error) {
      // Bukan kegagalan perubahan kata sandi — hanya sesi browser ini yang
      // perlu dibuat ulang secara manual.
      console.error("Profile password: re-authentication failed:", error);
    }

    return successResponse(
      { success: true, reauthenticated },
      reauthenticated
        ? "Kata sandi berhasil diubah"
        : "Kata sandi diubah. Silakan masuk kembali."
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error changing own password:", error);
    return errorResponse("Gagal mengubah kata sandi", "INTERNAL_ERROR", 500);
  }
}
