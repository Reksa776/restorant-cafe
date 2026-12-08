import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import { updateSaasPlan } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FeatureSchema = z.object({
  key: z.string().trim().max(48).optional(),
  label: z.string().trim().min(1, "Nama fasilitas wajib diisi").max(120),
  included: z.boolean().optional(),
});

const PatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(500).optional().nullable(),
    monthlyPrice: z.number().int().min(0).max(1_000_000_000).optional(),
    yearlyPrice: z.number().int().min(0).max(1_000_000_000).optional(),
    // Display-only compare-at prices. null clears them; `undefined` leaves the
    // stored value untouched, so editing other fields never resets them.
    monthlyStrikePrice: z
      .number()
      .int()
      .positive("Harga coret bulanan harus lebih besar dari 0")
      .max(1_000_000_000)
      .nullable()
      .optional(),
    yearlyStrikePrice: z
      .number()
      .int()
      .positive("Harga coret tahunan harus lebih besar dari 0")
      .max(1_000_000_000)
      .nullable()
      .optional(),
    maxOutlets: z.number().int().min(0).max(10_000).optional().nullable(),
    addonBranchMonthly: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
    addonBranchYearly: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
    maxStaff: z.number().int().min(0).max(10_000).optional().nullable(),
    features: z.array(FeatureSchema).min(1).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Tidak ada perubahan yang dikirim.",
  });

/** PATCH /api/super-admin/plans/[id] — edit prices, limits and facilities. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin();
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data paket tidak valid."
      );
    }
    const plan = await updateSaasPlan(id, parsed.data, ctx.userId);
    return NextResponse.json({
      success: true,
      message: `Paket ${plan.name} berhasil diperbarui.`,
      data: { plan },
    });
  } catch (error) {
    return errorResponse(error, "PATCH /api/super-admin/plans/[id] failed:");
  }
}
