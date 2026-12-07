import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { whatsappSessionManager } from "@/services/whatsapp/session-manager";

// ============================================================
// GET /api/admin/whatsapp/status
//
// WhatsApp status for THE LOGGED-IN OWNER'S restaurant only. `restaurantId`
// comes from the authenticated session (requireAdmin), never from the request,
// so a tenant can only ever read its own connection, QR and phone number.
//
// Sessions are restored once per process (boot hook or first poll), which is
// what reconnects every previously CONNECTED restaurant after a PM2 restart.
// ============================================================

export async function GET() {
  try {
    const { restaurantId } = await requireAdmin();
    await requirePlanFeature(restaurantId, "whatsappNotif");

    await whatsappSessionManager.ensureSessionsRestored();

    const status = await whatsappSessionManager.getStatus(restaurantId);

    return successResponse(status);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error fetching WhatsApp status:", error);
    return errorResponse(
      "Gagal memuat status WhatsApp toko ini",
      "INTERNAL_ERROR",
      500
    );
  }
}
