import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import {
  requireRoles,
  branchHintFrom,
  authorizedBranches,
} from "@/lib/auth-helpers";
import { deliveryService } from "@/services/delivery/delivery.service";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";

// ============================================================
// POST /api/admin/orders/[id]/track-courier
//
// Cashier/ADMIN "refresh" for one courier booking: pulls the latest status,
// driver name/phone/plate and waybill from Biteship (GET /v1/trackings/:id)
// and applies it through the same pipeline as the webhook — including
// completing the order when the courier reports DELIVERED.
//
// Tenant + branch scoped exactly like the dispatch endpoint.
// ============================================================
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const branchId = branchHintFrom(request);
    const ctx = await requireRoles(["ADMIN", "CASHIER"], branchId);
    const { id } = await params;
    await requirePlanFeature(ctx.restaurantId, "delivery");

    const shipment = await deliveryService.refreshShipmentTracking(
      id,
      ctx.restaurantId,
      { branchFilters: authorizedBranches(ctx) }
    );

    return successResponse(shipment, "Status kurir berhasil diperbarui");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
    }
    console.error("Error tracking courier:", error);
    return errorResponse(
      "Gagal memperbarui status kurir",
      "INTERNAL_ERROR",
      500
    );
  }
}
