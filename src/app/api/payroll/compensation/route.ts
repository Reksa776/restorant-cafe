import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { branchHintFrom, requireRoles } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { payrollService } from "@/services/payroll/payroll.service";

/**
 * GET /api/payroll/compensation?branchId=
 * ADMIN-only rate cards for ONE branch + the tenant staff picker.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const branchId = (searchParams.get("branchId") || "").trim();
    const ctx = await requireRoles(["ADMIN"], branchId || branchHintFrom(request));
    await requireFeature(ctx.restaurantId, "payroll");

    const board = await payrollService.listCompensations(ctx, branchId);
    return successResponse(board);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading payroll compensations:", error);
    return errorResponse("Gagal memuat skema gaji", "INTERNAL_ERROR", 500);
  }
}

/**
 * POST /api/payroll/compensation
 * Body: { branchId, userId, scheme, baseRate, weeklyOffDay, effectiveFrom }
 * Upserts one integer-Rupiah rate card. Validated server-side.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as {
      branchId?: string;
      userId?: string;
      scheme?: string;
      baseRate?: number;
      weeklyOffDay?: number | null;
      effectiveFrom?: string;
    } | null;
    const branchId = (body?.branchId || "").trim();
    const ctx = await requireRoles(["ADMIN"], branchId || branchHintFrom(request));
    await requireFeature(ctx.restaurantId, "payroll");

    const row = await payrollService.upsertCompensation(ctx, {
      branchId,
      userId: body?.userId ?? null,
      scheme: body?.scheme ?? null,
      baseRate: body?.baseRate ?? null,
      weeklyOffDay: body?.weeklyOffDay ?? null,
      effectiveFrom: body?.effectiveFrom ?? null,
    });
    return successResponse(row, "Skema gaji tersimpan");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error saving payroll compensation:", error);
    return errorResponse("Gagal menyimpan skema gaji", "INTERNAL_ERROR", 500);
  }
}
