import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";
import { whatsappSessionManager } from "@/services/whatsapp/session-manager";

// ============================================================
// GET /api/whatsapp/status
//
// PHASE 5 — SINGLE WHATSAPP OWNER.
//
// The Next.js process (web) owns the ONLY Baileys socket. The former
// BullMQ `whatsapp` worker was removed, so this route no longer reports
// queue counters (they were always zero).
//
// Persisted tenant sessions are restored once per process: at boot when the
// instrumentation hook is active, or lazily on the first status poll after a
// restart. The session manager skips tenants that already have a provider in
// memory, and every status is read from THIS restaurant's own session.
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
      "Failed to fetch WhatsApp status",
      "INTERNAL_ERROR",
      500
    );
  }
}
