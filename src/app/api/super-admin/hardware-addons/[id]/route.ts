import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import { requireSuperAdmin } from "@/lib/superadmin";
import {
  deleteHardwareAddon,
  updateHardwareAddon,
} from "@/services/saas/hardware-addon.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    slug: z.string().trim().max(64).nullable().optional(),
    price: z.number().int().positive().max(1_000_000_000).optional(),
    unitLabel: z.string().trim().min(1).max(24).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    // Hanya path upload internal atau null — bentuknya divalidasi di service.
    imageUrl: z.string().trim().max(191).nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Tidak ada perubahan yang dikirim.",
  });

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
        parsed.error.issues[0]?.message ?? "Data add-on hardware tidak valid."
      );
    }
    const addon = await updateHardwareAddon(id, parsed.data, ctx.userId);
    return NextResponse.json({
      success: true,
      message: `Add-on ${addon.name} berhasil diperbarui.`,
      data: { addon },
    });
  } catch (error) {
    return errorResponse(error, "PATCH /api/super-admin/hardware-addons/[id] failed:");
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin();
    const { id } = await params;
    await deleteHardwareAddon(id, ctx.userId);
    return NextResponse.json({
      success: true,
      message: "Add-on hardware dihapus.",
    });
  } catch (error) {
    return errorResponse(
      error,
      "DELETE /api/super-admin/hardware-addons/[id] failed:"
    );
  }
}
