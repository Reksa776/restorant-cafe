import { NextRequest } from "next/server";
import {
  successResponse,
  errorResponse,
} from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { attendanceService } from "@/services/attendance/attendance.service";

/**
 * GET /api/attendance/face
 *
 * Entitlement-gated face attendance slot:
 *   - `attendanceFace` locked → 403 FEATURE_LOCKED (the UI shows the usual
 *     locked/upgrade panel, exactly like other paid features);
 *   - open → 200 with an HONEST `NOT_AVAILABLE` status. This endpoint never
 *     accepts a photo or pretends a biometric match happened.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await requireRoles(
      ["ADMIN", "CASHIER", "KITCHEN"],
      branchHintFrom(request)
    );
    const status = await attendanceService.faceStatus(ctx);
    return successResponse(status, "Status absensi wajah");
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
    console.error("Error reading face attendance status:", error);
    return errorResponse(
      "Gagal memuat status absensi wajah",
      "INTERNAL_ERROR",
      500
    );
  }
}
