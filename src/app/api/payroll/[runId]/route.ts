import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { payrollService } from "@/services/payroll/payroll.service";
import type { PayrollAdjustment } from "@/lib/payroll";

type Params = { params: Promise<{ runId: string }> };

/**
 * PATCH /api/payroll/[runId]
 * Body: { adjustments: [{ userId, bonus, deduction, note }] }
 * Manual bonus/deduction/note on a DRAFT run only. A FINALIZED run is frozen.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireRoles(["ADMIN"]);
    await requireFeature(ctx.restaurantId, "payroll");
    const { runId } = await params;

    const body = (await request.json().catch(() => null)) as {
      adjustments?: unknown;
    } | null;
    if (!Array.isArray(body?.adjustments)) {
      throw new ValidationError("Data penyesuaian payroll tidak valid");
    }

    const adjustments: PayrollAdjustment[] = [];
    for (const entry of body.adjustments) {
      if (entry === null || typeof entry !== "object") {
        throw new ValidationError("Data penyesuaian payroll tidak valid");
      }
      const row = entry as Record<string, unknown>;
      if (typeof row.userId !== "string") {
        throw new ValidationError("Staf pada penyesuaian payroll tidak valid");
      }
      adjustments.push({
        userId: row.userId,
        bonus: typeof row.bonus === "number" ? row.bonus : 0,
        deduction: typeof row.deduction === "number" ? row.deduction : 0,
        note: typeof row.note === "string" ? row.note : null,
      });
    }

    const board = await payrollService.updateAdjustments(ctx, {
      runId,
      adjustments,
    });
    return successResponse(board, "Penyesuaian payroll tersimpan");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error updating payroll adjustments:", error);
    return errorResponse(
      "Gagal menyimpan penyesuaian payroll",
      "INTERNAL_ERROR",
      500
    );
  }
}
