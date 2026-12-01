import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  errorResponse,
  parseOptionalDate,
  parseStartDate,
  validationResponse,
} from "@/lib/super-admin-http";
import { updatePromo } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchSchema = z
  .object({
    title: z.string().trim().min(2).max(80).optional(),
    discountType: z.enum(["PERCENT", "FIXED"]).optional(),
    discountValue: z.number().int().min(1).optional(),
    validFrom: z.string().trim().optional().nullable(),
    validUntil: z.string().trim().optional().nullable(),
    maxUsage: z.number().int().min(0).max(1_000_000).optional(),
    targetPlanCode: z.string().trim().max(24).optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Tidak ada perubahan yang dikirim.",
  });

/** PATCH /api/super-admin/promos/[id] — edit or (de)activate a promo code. */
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
        parsed.error.issues[0]?.message ?? "Data promo tidak valid."
      );
    }
    const input = parsed.data;
    const promo = await updatePromo(id, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.discountType !== undefined
        ? { discountType: input.discountType }
        : {}),
      ...(input.discountValue !== undefined
        ? { discountValue: input.discountValue }
        : {}),
      ...(input.validFrom !== undefined
        ? { validFrom: parseStartDate(input.validFrom, "Tanggal mulai promo") }
        : {}),
      ...(input.validUntil !== undefined
        ? {
            validUntil: parseOptionalDate(
              input.validUntil,
              "Tanggal berakhir promo"
            ),
          }
        : {}),
      ...(input.maxUsage !== undefined ? { maxUsage: input.maxUsage } : {}),
      ...(input.targetPlanCode !== undefined
        ? { targetPlanCode: input.targetPlanCode }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    });
    return NextResponse.json({
      success: true,
      message: `Kode promo ${promo.code} berhasil diperbarui.`,
      data: { promo },
    });
  } catch (error) {
    return errorResponse(error, "PATCH /api/super-admin/promos/[id] failed:");
  }
}
