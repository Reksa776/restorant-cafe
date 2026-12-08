import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { attendanceService } from "@/services/attendance/attendance.service";

/**
 * POST /api/attendance/clock-out — Absen Pulang (PIN).
 *
 * Body: { pin: string, notes?: string }
 * Guarded by `attendancePin`; closes TODAY's open record of the signed-in
 * employee only. A record that is already closed is never rewritten.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRoles(
      ["ADMIN", "CASHIER", "KITCHEN"],
      branchHintFrom(request)
    );
    const body = (await request.json().catch(() => ({}))) as {
      pin?: unknown;
      notes?: string | null;
    };

    const record = await attendanceService.clockOutWithPin(ctx, {
      pin: body?.pin,
      notes: body?.notes ?? null,
    });
    return successResponse(record, "Absen pulang tercatat");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(
        error.message,
        error.code,
        error.statusCode,
        undefined,
        error.details
      );
    }
    console.error("Error clocking out:", error);
    return errorResponse("Gagal mencatat absen pulang", "INTERNAL_ERROR", 500);
  }
}
