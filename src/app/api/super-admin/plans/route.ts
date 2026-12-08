import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import { createSaasPlan, listSaasPlans } from "@/lib/super-admin-saas";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FeatureSchema = z.object({
  key: z.string().trim().max(48).optional(),
  label: z.string().trim().min(1, "Nama fasilitas wajib diisi").max(120),
  included: z.boolean().optional(),
});

const PlanSchema = z.object({
  code: z.string().trim().min(2, "Kode paket minimal 2 karakter").max(24),
  name: z.string().trim().min(2, "Nama paket minimal 2 karakter").max(80),
  description: z.string().trim().max(500).optional().nullable(),
  monthlyPrice: z.number().int().min(0).max(1_000_000_000),
  yearlyPrice: z.number().int().min(0).max(1_000_000_000),
  // Display-only compare-at prices. Empty/null is valid; a provided value must
  // be a positive integer and strictly greater than the SAME cycle's active
  // price (also enforced in the service against the stored row on PATCH).
  monthlyStrikePrice: z
    .number()
    .int()
    .positive("Harga coret bulanan harus lebih besar dari 0")
    .max(1_000_000_000)
    .nullish(),
  yearlyStrikePrice: z
    .number()
    .int()
    .positive("Harga coret tahunan harus lebih besar dari 0")
    .max(1_000_000_000)
    .nullish(),
  maxOutlets: z.number().int().min(0).max(10_000).optional().nullable(),
  addonBranchMonthly: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
  addonBranchYearly: z.number().int().min(0).max(1_000_000_000).optional().nullable(),
  maxStaff: z.number().int().min(0).max(10_000).optional().nullable(),
  features: z.array(FeatureSchema).min(1, "Isi minimal satu fasilitas paket"),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
}).superRefine((value, ctx) => {
  if (
    value.monthlyStrikePrice != null &&
    value.monthlyStrikePrice <= value.monthlyPrice
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["monthlyStrikePrice"],
      message: "Harga coret bulanan harus lebih besar dari harga bulanan aktif",
    });
  }
  if (
    value.yearlyStrikePrice != null &&
    value.yearlyStrikePrice <= value.yearlyPrice
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["yearlyStrikePrice"],
      message: "Harga coret tahunan harus lebih besar dari harga tahunan aktif",
    });
  }
});

/** GET /api/super-admin/plans — full price list (incl. hidden plans). */
export async function GET() {
  try {
    await requireSuperAdmin();
    const plans = await listSaasPlans();
    return NextResponse.json({ success: true, data: { plans } });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/plans failed:");
  }
}

/** POST /api/super-admin/plans — add a plan to the public price list. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = PlanSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data paket tidak valid."
      );
    }
    const plan = await createSaasPlan(parsed.data, ctx.userId);
    return NextResponse.json({
      success: true,
      message: `Paket ${plan.name} berhasil ditambahkan.`,
      data: { plan },
    });
  } catch (error) {
    return errorResponse(error, "POST /api/super-admin/plans failed:");
  }
}
