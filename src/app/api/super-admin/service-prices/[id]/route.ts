import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import { updateServicePrice } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(500).optional().nullable(),
    price: z.number().int().min(0).max(1_000_000_000).optional(),
    billingUnit: z.enum(["PER_MONTH", "ONE_TIME", "PER_UNIT"]).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Tidak ada perubahan yang dikirim.",
  });

/** PATCH /api/super-admin/service-prices/[id] — edit an add-on price. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data layanan tidak valid."
      );
    }
    const service = await updateServicePrice(id, parsed.data);
    return NextResponse.json({
      success: true,
      message: `Layanan ${service.name} berhasil diperbarui.`,
      data: { service },
    });
  } catch (error) {
    return errorResponse(
      error,
      "PATCH /api/super-admin/service-prices/[id] failed:"
    );
  }
}
