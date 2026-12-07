import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { whatsappSessionManager } from "@/services/whatsapp/session-manager";

// ============================================================
// POST /api/admin/whatsapp/reconnect
//
// Force-reconnects THIS restaurant's session from scratch.
// ============================================================

export async function POST() {
  try {
    const { restaurantId } = await requireAdmin();
    await requirePlanFeature(restaurantId, "whatsappNotif");

    const sessionInfo = await whatsappSessionManager.forceReconnect(
      restaurantId
    );

    return successResponse(
      sessionInfo,
      "Menyambungkan ulang WhatsApp toko ini"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error reconnecting WhatsApp:", error);
    return errorResponse(
      "Gagal menyambungkan ulang WhatsApp toko ini",
      "INTERNAL_ERROR",
      500
    );
  }
}
