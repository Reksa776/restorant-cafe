import { NextRequest, NextResponse } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireAdmin } from "@/lib/auth-helpers";
import { auditService } from "@/services/audit/audit.service";
import {
  buildTenantExport,
  datasetCsv,
  parseDataset,
} from "@/services/privacy/tenant-data.service";

// GET /api/admin/privacy/export
//   ?format=json                    → full export (customers/orders/staff/audit)
//   ?format=csv&dataset=customers   → one dataset as CSV
//
// OWNER (tenant ADMIN) only; restaurantId comes from the session, never the
// query. Every export writes an audit log entry.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAdmin();
    const format = (request.nextUrl.searchParams.get("format") || "json").toLowerCase();
    const data = await buildTenantExport(ctx.restaurantId);

    await auditService.log({
      restaurantId: ctx.restaurantId,
      userId: ctx.userId,
      action: "TENANT_DATA_EXPORTED",
      entityType: "Restaurant",
      entityId: ctx.restaurantId,
      details: {
        format,
        dataset: request.nextUrl.searchParams.get("dataset"),
        counts: data.counts,
        actorRole: ctx.role,
      },
    });

    if (format === "csv") {
      const dataset = parseDataset(request.nextUrl.searchParams.get("dataset"));
      const filename = `tenant-${data.restaurant.slug}-${dataset}-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;
      return new NextResponse(datasetCsv(data, dataset), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format !== "json") {
      return errorResponse(
        "Format harus json atau csv.",
        "VALIDATION_ERROR",
        400
      );
    }

    return successResponse(data);
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error exporting tenant data:", error);
    return errorResponse("Gagal mengekspor data tenant", "INTERNAL_ERROR", 500);
  }
}
