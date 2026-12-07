import { NextRequest } from "next/server";
import { tableService } from "@/services/table/table.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles, branchHintFrom, authorizedBranches } from "@/lib/auth-helpers";
import { requirePlanFeature } from "@/services/billing/plan-guard.service";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const branchId = branchHintFrom(request);
    const ctx = await requireRoles(["ADMIN", "CASHIER"], branchId);
    // Phase 4 — QR self-order meja is a PRO+ feature.
    await requirePlanFeature(ctx.restaurantId, "qrOrder");

    const { id } = await params;
    // Optional baseUrl from the client (current origin) keeps the QR payload
    // identical to the customer link shown in the admin UI.
    let body: { baseUrl?: string } = {};
    try {
      body = await request.json();
    } catch {
      // no body — fall back to NEXT_PUBLIC_APP_URL
    }
    const result = await tableService.generateQrCode(
      id,
      ctx.restaurantId,
      typeof body?.baseUrl === "string" ? body.baseUrl : undefined,
      authorizedBranches(ctx)
    );

    return successResponse(result, "QR code generated successfully");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode, undefined, error.details);
    }
    console.error("Error generating QR code:", error);
    return errorResponse("Failed to generate QR code", "INTERNAL_ERROR", 500);
  }
}
