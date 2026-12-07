import { NextRequest, NextResponse } from "next/server";
import { successResponse } from "@/lib/api-response";
import { requireSuperAdmin } from "@/lib/superadmin";
import { errorResponse } from "@/lib/super-admin-http";
import { auditService } from "@/services/audit/audit.service";
import {
  buildTenantExport,
  datasetCsv,
  parseDataset,
} from "@/services/privacy/tenant-data.service";

// GET /api/super-admin/tenants/[id]/export?format=json|csv&dataset=...
// Platform-owner only. The target restaurant is the URL id; the audit row
// records the platform actor.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const platform = await requireSuperAdmin();
    const { id } = await params;
    const format = (request.nextUrl.searchParams.get("format") || "json").toLowerCase();
    const data = await buildTenantExport(id);

    await auditService.log({
      restaurantId: id,
      userId: platform.userId,
      action: "TENANT_DATA_EXPORTED",
      entityType: "Restaurant",
      entityId: id,
      details: {
        format,
        dataset: request.nextUrl.searchParams.get("dataset"),
        counts: data.counts,
        actorRole: platform.role,
        platformAccess: true,
      },
    });

    if (format === "csv") {
      const dataset = parseDataset(request.nextUrl.searchParams.get("dataset"));
      return new NextResponse(datasetCsv(data, dataset), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="tenant-${data.restaurant.slug}-${dataset}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return successResponse(data);
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/tenants/[id]/export failed");
  }
}
