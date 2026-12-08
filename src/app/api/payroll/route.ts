import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { branchHintFrom, requireRoles } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { payrollService } from "@/services/payroll/payroll.service";

/**
 * GET /api/payroll?branchId=&periodStart=YYYY-MM-DD&periodEnd=YYYY-MM-DD
 *
 * ADMIN-only payroll board for ONE branch + period. The `payroll` entitlement
 * is enforced at the route AND inside the service, so a locked slot (or a
 * FORCE_OFF) returns 403 FEATURE_LOCKED even when called directly by URL.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const branchId = (searchParams.get("branchId") || "").trim();
    const ctx = await requireRoles(["ADMIN"], branchId || branchHintFrom(request));
    await requireFeature(ctx.restaurantId, "payroll");

    const board = await payrollService.getBoard(ctx, {
      branchId,
      periodStart: searchParams.get("periodStart"),
      periodEnd: searchParams.get("periodEnd"),
    });
    return successResponse(board);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading payroll board:", error);
    return errorResponse("Gagal memuat payroll", "INTERNAL_ERROR", 500);
  }
}

/**
 * POST /api/payroll
 * Body: { branchId, periodStart, periodEnd }
 * Creates/refreshes the DRAFT snapshot from attendance + rate cards.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as {
      branchId?: string;
      periodStart?: string;
      periodEnd?: string;
    } | null;
    const branchId = (body?.branchId || "").trim();
    const ctx = await requireRoles(["ADMIN"], branchId || branchHintFrom(request));
    await requireFeature(ctx.restaurantId, "payroll");

    const board = await payrollService.saveDraft(ctx, {
      branchId,
      periodStart: body?.periodStart ?? null,
      periodEnd: body?.periodEnd ?? null,
    });
    return successResponse(board, "Draft payroll tersimpan");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error saving payroll draft:", error);
    return errorResponse("Gagal menyimpan draft payroll", "INTERNAL_ERROR", 500);
  }
}
