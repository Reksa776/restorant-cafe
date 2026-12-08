import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import { requireSuperAdmin } from "@/lib/superadmin";
import {
  createHardwareAddon,
  listHardwareAddons,
} from "@/services/saas/hardware-addon.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * /api/super-admin/hardware-addons
 *
 * SUPER_ADMIN only. A hardware add-on is sold one-time and is deliberately
 * separate from subscription billing (never in `totalRecurring` / SaasInvoice).
 */
const AddonSchema = z.object({
  name: z.string().trim().min(2, "Nama add-on minimal 2 karakter").max(80),
  slug: z.string().trim().max(64).optional().nullable(),
  price: z
    .number()
    .int("Harga harus bilangan bulat")
    .positive("Harga harus lebih besar dari 0")
    .max(1_000_000_000),
  unitLabel: z.string().trim().min(1).max(24).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  // Hanya path upload internal atau null — bentuknya divalidasi di service.
  imageUrl: z.string().trim().max(191).nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const addons = await listHardwareAddons();
    return NextResponse.json({ success: true, data: { addons } });
  } catch (error) {
    return errorResponse(error, "GET /api/super-admin/hardware-addons failed:");
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = AddonSchema.safeParse(body);
    if (!parsed.success) {
      return validationResponse(
        parsed.error.issues[0]?.message ?? "Data add-on hardware tidak valid."
      );
    }
    const addon = await createHardwareAddon(parsed.data, ctx.userId);
    return NextResponse.json({
      success: true,
      message: `Add-on ${addon.name} berhasil ditambahkan.`,
      data: { addon },
    });
  } catch (error) {
    return errorResponse(error, "POST /api/super-admin/hardware-addons failed:");
  }
}
