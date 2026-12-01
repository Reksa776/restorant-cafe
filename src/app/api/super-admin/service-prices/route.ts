import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import {
  createServicePrice,
  listServicePrices,
} from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ServiceSchema = z.object({
  code: z.string().trim().min(2, "Kode layanan minimal 2 karakter").max(32),
  name: z.string().trim().min(2, "Nama layanan minimal 2 karakter").max(80),
  description: z.string().trim().max(500).optional().nullable(),
  price: z.number().int().min(0).max(1_000_000_000),
  billingUnit: z.enum(["PER_MONTH", "ONE_TIME", "PER_UNIT"]),
  isActive: z.boolean().optional(),
});

/** GET /api/super-admin/service-prices — add-on price list. */
export async function GET() {
  try {
    await requireSuperAdmin();
    const services = await listServicePrices();
    return NextResponse.json({ success: true, data: { services } });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/service-prices failed:");
  }
}

/** POST /api/super-admin/service-prices — add a new add-on service. */
export async function POST(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = ServiceSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data layanan tidak valid."
      );
    }
    const service = await createServicePrice(parsed.data);
    return NextResponse.json({
      success: true,
      message: `Layanan ${service.name} berhasil ditambahkan.`,
      data: { service },
    });
  } catch (error) {
    return errorResponse(error, "POST /api/super-admin/service-prices failed:");
  }
}
