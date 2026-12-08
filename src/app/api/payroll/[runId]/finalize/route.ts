import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { payrollService } from "@/services/payroll/payroll.service";

type Params = { params: Promise<{ runId: string }> };

/**
 * POST /api/payroll/[runId]/finalize
 * Locks the DRAFT snapshot. Once FINALIZED, baseRate/attendance changes can no
 * longer alter the run.
 */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireRoles(["ADMIN"]);
    await requireFeature(ctx.restaurantId, "payroll");
    const { runId } = await params;

    const board = await payrollService.finalize(ctx, runId);
    return successResponse(board, "Payroll difinalisasi");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error finalizing payroll:", error);
    return errorResponse("Gagal finalisasi payroll", "INTERNAL_ERROR", 500);
  }
}
