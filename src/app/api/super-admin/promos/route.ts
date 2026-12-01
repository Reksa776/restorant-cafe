import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseOptionalDate,
  parseStartDate,
  validationResponse,
} from "@/lib/super-admin-http";
import { createPromo, listPromos } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PromoSchema = z.object({
  code: z.string().trim().min(3, "Kode promo minimal 3 karakter").max(32),
  title: z.string().trim().min(2, "Nama promo minimal 2 karakter").max(80),
  discountType: z.enum(["PERCENT", "FIXED"]),
  discountValue: z.number().int().min(1, "Nilai diskon harus lebih dari 0"),
  validFrom: z.string().trim().optional().nullable(),
  validUntil: z.string().trim().optional().nullable(),
  maxUsage: z.number().int().min(0).max(1_000_000).optional(),
  targetPlanCode: z.string().trim().max(24).optional().nullable(),
  isActive: z.boolean().optional(),
});

/** GET /api/super-admin/promos — every promo code with its usage counter. */
export async function GET() {
  try {
    await requireSuperAdmin();
    const promos = await listPromos();
    return NextResponse.json({ success: true, data: { promos } });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/promos failed:");
  }
}

/** POST /api/super-admin/promos — create a discount code. */
export async function POST(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = PromoSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data promo tidak valid."
      );
    }
    const input = parsed.data;
    const promo = await createPromo({
      code: input.code,
      title: input.title,
      discountType: input.discountType,
      discountValue: input.discountValue,
      validFrom: parseStartDate(input.validFrom, "Tanggal mulai promo"),
      validUntil: parseOptionalDate(input.validUntil, "Tanggal berakhir promo"),
      maxUsage: input.maxUsage,
      targetPlanCode: input.targetPlanCode,
      isActive: input.isActive,
    });
    return NextResponse.json({
      success: true,
      message: `Kode promo ${promo.code} berhasil dibuat.`,
      data: { promo },
    });
  } catch (error) {
    return errorResponse(error, "POST /api/super-admin/promos failed:");
  }
}
