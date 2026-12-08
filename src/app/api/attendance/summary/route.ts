import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { attendanceService } from "@/services/attendance/attendance.service";

/**
 * GET /api/attendance/summary
 *
 * Admin-only monthly/date-range recap for ONE branch, aggregated per staff
 * from the existing `Attendance` rows.
 *
 *   ?branchId=<id>  (required, validated against restaurant + branch access)
 *   &from=YYYY-MM-DD&to=YYYY-MM-DD  (optional, default: current month-to-date)
 *   &userId=<id>    (optional staff filter)
 *
 * PIN data is never selected or returned.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const branchId = (searchParams.get("branchId") || "").trim();
    const ctx = await requireRoles(["ADMIN"], branchId || branchHintFrom(request));

    if (!branchId) {
      throw new ValidationError("Parameter branchId wajib diisi");
    }

    const summary = await attendanceService.getSummary(ctx, {
      branchId,
      from: searchParams.get("from"),
      to: searchParams.get("to"),
      userId: searchParams.get("userId"),
    });

    return successResponse(summary);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading attendance summary:", error);
    return errorResponse("Gagal memuat rekap absensi", "INTERNAL_ERROR", 500);
  }
}
