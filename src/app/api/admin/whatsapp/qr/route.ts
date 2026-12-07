import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { whatsappSessionManager } from "@/services/whatsapp/session-manager";

// ============================================================
// GET /api/admin/whatsapp/qr
//
// QR code for the logged-in restaurant's pending pairing only.
// ============================================================

export async function GET() {
  try {
    const { restaurantId } = await requireAdmin();
    await requirePlanFeature(restaurantId, "whatsappNotif");

    const status = await whatsappSessionManager.getStatus(restaurantId);

    if (status.status !== "QR_REQUIRED") {
      return successResponse({
        qrCode: null,
        status: status.status,
        message:
          status.status === "CONNECTED"
            ? "WhatsApp toko ini sudah terhubung."
            : "Klik Hubungkan untuk membuat QR code.",
      });
    }

    const qrCode = whatsappSessionManager.getQrCode(restaurantId);

    return successResponse({
      qrCode,
      status: status.status,
      message: qrCode
        ? "Pindai QR code ini dengan WhatsApp di ponsel Anda."
        : "QR code sedang dibuat, mohon tunggu sebentar...",
    });
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error fetching QR code:", error);
    return errorResponse("Gagal memuat QR code", "INTERNAL_ERROR", 500);
  }
}
