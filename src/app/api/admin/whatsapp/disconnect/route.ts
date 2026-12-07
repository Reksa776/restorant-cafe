import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, NotFoundError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { whatsappSessionManager } from "@/services/whatsapp/session-manager";

// ============================================================
// POST /api/admin/whatsapp/disconnect
//
// Logs out THIS restaurant's WhatsApp session and deletes only its own
// credential folder. Other tenants' sockets, numbers and folders stay intact.
// ============================================================

export async function POST() {
  try {
    const { restaurantId } = await requireAdmin();
    await requirePlanFeature(restaurantId, "whatsappNotif");

    const currentStatus = await whatsappSessionManager.getStatus(restaurantId);
    if (currentStatus.status === "DISCONNECTED") {
      throw new NotFoundError("WhatsApp toko ini memang sedang tidak terhubung");
    }

    const sessionInfo = await whatsappSessionManager.disconnect(restaurantId);

    return successResponse(
      sessionInfo,
      "WhatsApp toko ini berhasil diputuskan"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error disconnecting WhatsApp:", error);
    return errorResponse(
      "Gagal memutuskan WhatsApp toko ini",
      "INTERNAL_ERROR",
      500
    );
  }
}
