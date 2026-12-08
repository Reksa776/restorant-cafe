import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { requireRoles } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { payrollService } from "@/services/payroll/payroll.service";

/**
 * GET /api/payroll/export?runId=
 *
 * CSV of a stored payroll snapshot, via the shared `buildCsv` helper (UTF-8
 * BOM, CRLF, formula-prefix guard). A payroll item has no PIN field, so no
 * pin/pinHash can appear in the export.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const runId = (searchParams.get("runId") || "").trim();
    if (!runId) throw new ValidationError("Parameter runId wajib diisi");

    const ctx = await requireRoles(["ADMIN"]);
    await requireFeature(ctx.restaurantId, "payroll");

    const result = await payrollService.exportRun(ctx, runId);
    return new NextResponse(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.fileName.replace(
          /[^a-zA-Z0-9._-]/g,
          "-"
        )}"`,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error exporting payroll:", error);
    return errorResponse("Gagal mengekspor payroll", "INTERNAL_ERROR", 500);
  }
}
