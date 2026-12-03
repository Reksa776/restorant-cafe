import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { profileService } from "@/services/profile/profile.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/profile
 *
 * Profil MILIK SESI yang sedang login (ADMIN, CASHIER, KITCHEN). Tidak ada
 * parameter userId — server selalu memakai `ctx.userId`, sehingga endpoint ini
 * tidak dapat dipakai untuk membaca profil akun lain.
 *
 * Respons berisi:
 *   - identitas akun (nama, email, telepon, foto, peran, tanggal bergabung),
 *   - `assignedBranches` + `activeBranchId` (cabang penugasan),
 *   - `restaurant` (nama usaha, alamat web toko, jumlah cabang aktif, paket &
 *     status langganan),
 *   - `staff` untuk CASHIER/KITCHEN (shift terbuka & absensi hari ini).
 */
export async function GET() {
  try {
    const ctx = await requireRoles(["ADMIN", "CASHIER", "KITCHEN"]);
    const profile = await profileService.getOwnProfile(ctx);
    const response = successResponse(profile);
    // Lapisan kedua setelah `fetch(..., { cache: "no-store" })` di klien:
    // proxy/CDN di depan VPS pun tidak boleh menyimpan badan profil, karena
    // nama & foto berubah tepat setelah PATCH/upload.
    response.headers.set(
      "Cache-Control",
      "no-store, max-age=0, must-revalidate"
    );
    return response;
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading profile:", error);
    return errorResponse("Gagal memuat profil", "INTERNAL_ERROR", 500);
  }
}

/**
 * PATCH /api/profile
 *
 * Body: { name?, phone?, avatarUrl? }
 *
 * Hanya nama lengkap, nomor WhatsApp/HP, dan foto profil milik sendiri.
 * Email, peran, penugasan cabang, dan status akun sengaja tidak dapat diubah
 * dari sini — itu wewenang pemilik usaha di /admin/users.
 */
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireRoles(["ADMIN", "CASHIER", "KITCHEN"]);
    const body = (await request.json().catch(() => null)) as
      | { name?: unknown; phone?: unknown; avatarUrl?: unknown }
      | null;

    if (!body || typeof body !== "object") {
      return errorResponse("Data profil tidak valid", "VALIDATION_ERROR", 400);
    }

    const user = await profileService.updateOwnProfile(ctx, {
      name: body.name,
      phone: body.phone,
      avatarUrl: body.avatarUrl,
    });

    return successResponse(user, "Profil berhasil diperbarui");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error updating profile:", error);
    return errorResponse("Gagal menyimpan profil", "INTERNAL_ERROR", 500);
  }
}
