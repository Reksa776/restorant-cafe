import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { attendanceService } from "@/services/attendance/attendance.service";

/**
 * GET /api/attendance/log
 *
 * Admin monitoring log for ONE branch: the raw clock-in/clock-out rows of all
 * operational staff, newest day first. This is the read-only counterpart of
 * the staff PIN form — ADMIN never clocks in/out, it only monitors.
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
    // The log belongs to the `attendancePin` module, same as the page and the
    // recap/export: a FORCE_OFF blocks the data even by URL.
    await requireFeature(ctx.restaurantId, "attendancePin");

    if (!branchId) {
      throw new ValidationError("Parameter branchId wajib diisi");
    }

    const log = await attendanceService.getBranchLog(ctx, {
      branchId,
      from: searchParams.get("from"),
      to: searchParams.get("to"),
      userId: searchParams.get("userId"),
    });

    return successResponse(log);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error loading attendance log:", error);
    return errorResponse("Gagal memuat log absensi", "INTERNAL_ERROR", 500);
  }
}
