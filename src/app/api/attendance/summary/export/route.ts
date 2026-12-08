import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles, branchHintFrom } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import {
  attendanceService,
  buildAttendanceSummaryCsv,
} from "@/services/attendance/attendance.service";

/**
 * GET /api/attendance/summary/export
 *
 * Same filters and authorization as GET /api/attendance/summary, returned as
 * a CSV download. The shared CSV helper prefixes text cells starting with
 * `=`, `+`, `-` or `@` so Excel never evaluates them as formulas. PIN data is
 * not part of the summary and therefore cannot appear in the export.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const branchId = (searchParams.get("branchId") || "").trim();
    const ctx = await requireRoles(["ADMIN"], branchId || branchHintFrom(request));
    // The CSV is the same recap data: enforce the page's entitlement too, so
    // the export URL cannot bypass a locked `attendancePin` module.
    await requireFeature(ctx.restaurantId, "attendancePin");

    if (!branchId) {
      throw new ValidationError("Parameter branchId wajib diisi");
    }

    const summary = await attendanceService.getSummary(ctx, {
      branchId,
      from: searchParams.get("from"),
      to: searchParams.get("to"),
      userId: searchParams.get("userId"),
    });

    const fileName = `rekap-absensi-${summary.branch.code}-${summary.from}-${summary.to}.csv`;

    return new NextResponse(buildAttendanceSummaryCsv(summary), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName.replace(/[^a-zA-Z0-9._-]/g, "-")}"`,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error exporting attendance summary:", error);
    return errorResponse("Gagal mengekspor rekap absensi", "INTERNAL_ERROR", 500);
  }
}
