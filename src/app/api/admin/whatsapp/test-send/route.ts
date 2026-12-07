import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { sendWhatsAppNotification } from "@/services/whatsapp/whatsapp-notifier";
import { whatsappSessionManager } from "@/services/whatsapp/session-manager";

// ============================================================
// POST /api/admin/whatsapp/test-send
//
// Sends a test message through THIS restaurant's own Baileys session.
// `restaurantId` is resolved from the ADMIN session, so a tenant can only
// ever send from (and prove) its own number. A restaurant without a connected
// session gets a clear, friendly 409 — never a crash or a fake success.
// ============================================================

/** `0812-3456 7890` / `+62 812...` → `6281234567890`. */
function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.startsWith("62")) return digits;
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

export async function POST(request: NextRequest) {
  try {
    const { restaurantId } = await requireAdmin();
    await requirePlanFeature(restaurantId, "whatsappNotif");

    const body = (await request.json().catch(() => null)) as {
      to?: unknown;
    } | null;

    const to = normalizePhone(typeof body?.to === "string" ? body.to : "");
    if (to.length < 9 || to.length > 15) {
      throw new ValidationError(
        "Nomor WhatsApp tujuan belum valid. Contoh: 081234567890."
      );
    }

    if (!whatsappSessionManager.isConnected(restaurantId)) {
      return errorResponse(
        "WhatsApp toko ini belum terhubung. Hubungkan nomor toko dulu, lalu kirim pesan uji coba.",
        "WHATSAPP_NOT_CONNECTED",
        409
      );
    }

    const restaurant = await prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { name: true },
    });

    const message =
      `Halo! Ini pesan uji coba dari ${restaurant?.name ?? "toko Anda"}. ` +
      "Jika pesan ini Anda terima, notifikasi otomatis (struk, reservasi, dan " +
      "status pesanan) sudah siap dikirim ke pelanggan.";

    const sent = await sendWhatsAppNotification(restaurantId, to, message);

    if (!sent) {
      return errorResponse(
        "Pesan uji coba gagal dikirim. Pastikan WhatsApp toko masih terhubung, lalu coba lagi.",
        "WHATSAPP_SEND_FAILED",
        502
      );
    }

    return successResponse(
      { to },
      "Pesan uji coba berhasil dikirim. Silakan cek WhatsApp tujuan."
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error sending WhatsApp test message:", error);
    return errorResponse(
      "Gagal mengirim pesan uji coba",
      "INTERNAL_ERROR",
      500
    );
  }
}
