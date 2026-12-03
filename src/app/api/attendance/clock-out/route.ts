import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { attendanceService } from "@/services/attendance/attendance.service";

/**
 * POST /api/attendance/clock-out — Absen Pulang.
 *
 * Body: { notes?: string }
 * Closes TODAY's open record of the signed-in employee only. A record that is
 * already closed is never rewritten (409 ALREADY_CLOCKED_OUT).
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRoles(
      ["ADMIN", "CASHIER", "KITCHEN"],
      branchHintFrom(request)
    );
    const body = (await request.json().catch(() => ({}))) as {
      notes?: string | null;
    };

    const record = await attendanceService.clockOut(ctx, body?.notes ?? null);
    return successResponse(record, "Absen pulang tercatat");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error clocking out:", error);
    return errorResponse("Gagal mencatat absen pulang", "INTERNAL_ERROR", 500);
  }
}
