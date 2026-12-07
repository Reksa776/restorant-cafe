import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, validationResponse } from "@/lib/super-admin-http";
import { requireSuperAdmin } from "@/lib/superadmin";
import {
  getTenantFeatureState,
  upsertTenantFeatureOverride,
} from "@/services/saas/feature-override.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PatchSchema = z.object({
  featureKey: z.string().trim().min(1).max(48),
  mode: z.enum(["INHERIT", "FORCE_ON", "FORCE_OFF"]),
  note: z.string().trim().max(2000).nullable().optional(),
});

/**
 * GET /api/super-admin/tenants/[id]/features
 * Resolved entitlement + source (plan/override/subscription) + branch quota.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await params;
    const state = await getTenantFeatureState(id);
    return NextResponse.json({ success: true, data: state });
  } catch (error) {
    return errorResponse(
      error,
      "GET /api/super-admin/tenants/[id]/features failed:"
    );
  }
}

/**
 * PATCH /api/super-admin/tenants/[id]/features
 * SUPER_ADMIN only. INHERIT / FORCE_ON / FORCE_OFF per feature, audited.
 */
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
        parsed.error.issues[0]?.message ?? "Data override tidak valid."
      );
    }

    const state = await upsertTenantFeatureOverride({
      restaurantId: id,
      featureKey: parsed.data.featureKey,
      mode: parsed.data.mode,
      note: parsed.data.note ?? null,
      actorId: ctx.userId,
    });

    return NextResponse.json({
      success: true,
      message: "Pengaturan fitur toko berhasil disimpan.",
      data: state,
    });
  } catch (error) {
    return errorResponse(
      error,
      "PATCH /api/super-admin/tenants/[id]/features failed:"
    );
  }
}
