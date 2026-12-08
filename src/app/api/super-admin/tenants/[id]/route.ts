import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AppError, ValidationError } from "@/lib/errors";
import {
  getTenantDetail,
  PLAN_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
  updateTenant,
} from "@/lib/super-admin-data";
import { requireSuperAdmin } from "@/lib/superadmin";
import { deleteTenantPermanently } from "@/services/privacy/tenant-delete.service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DeleteTenantSchema = z.object({
  // Must match Restaurant.slug exactly (server compares again).
  confirmSlug: z.string().trim().min(1, "Ketik slug tenant untuk konfirmasi"),
  // Password of the currently signed-in SUPER_ADMIN. Never logged/stored.
  password: z.string().min(1, "Password akun Super Admin wajib diisi"),
});

const PatchTenantSchema = z
  .object({
    isActive: z.boolean().optional(),
    planCode: z.enum(["STARTER", "BASIC", "PRO", "ENTERPRISE"]).optional(),
    billingCycle: z.enum(["MONTHLY", "YEARLY"]).optional(),
    subscriptionStatus: z
      .enum(["TRIAL", "ACTIVE", "PAST_DUE", "CANCELLED", "EXPIRED"])
      .optional(),
    // HTML date input value (`YYYY-MM-DD`) or an ISO timestamp.
    currentPeriodEnd: z.string().trim().min(1).optional(),
    // Panel catatan & label marketing (CRM internal).
    marketingNotes: z.string().trim().max(5000).nullable().optional(),
    marketingTags: z
      .array(z.string().trim().min(1).max(60))
      .max(20)
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Tidak ada perubahan yang dikirim",
  });

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError("Tanggal masa aktif tidak valid");
  }
  return date;
}

async function handleError(error: unknown, context: string) {
  if (error instanceof AppError) {
    return NextResponse.json(
      { success: false, message: error.message, error: error.code },
      { status: error.statusCode }
    );
  }
  console.error(context, error);
  return NextResponse.json(
    {
      success: false,
      message: "Terjadi gangguan sementara, silakan coba beberapa saat lagi.",
      error: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}

/** GET /api/super-admin/tenants/[id] — owner, staff, branches + revenue. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await params;
    const detail = await getTenantDetail(id);

    if (!detail) {
      return NextResponse.json(
        { success: false, message: "Toko tidak ditemukan", error: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const owner = detail.owner;
    const marketingTags = Array.isArray(detail.restaurant.marketingTags)
      ? detail.restaurant.marketingTags.filter(
          (tag): tag is string => typeof tag === "string"
        )
      : [];
    return NextResponse.json({
      success: true,
      data: {
        tenant: {
          id: detail.restaurant.id,
          name: detail.restaurant.name,
          slug: detail.restaurant.slug,
          email: detail.restaurant.email,
          phone: detail.restaurant.phone,
          address: detail.restaurant.address,
          city: detail.restaurant.city,
          businessType: detail.restaurant.businessType,
          referralSource: detail.restaurant.referralSource,
          marketingNotes: detail.restaurant.marketingNotes,
          marketingTags,
          isActive: detail.restaurant.isActive,
          createdAt: detail.restaurant.createdAt,
          branchCount: detail.restaurant._count.branches,
          staffCount: detail.restaurant._count.users,
          productCount: detail.restaurant._count.products,
          orderCount: detail.restaurant._count.orders,
        },
        owner: owner
          ? {
              id: owner.id,
              name: owner.name,
              email: owner.email,
              isActive: owner.isActive,
            }
          : null,
        users: detail.users.map((user) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          isActive: user.isActive,
          createdAt: user.createdAt,
        })),
        subscription: detail.restaurant.subscription
          ? {
              planCode: detail.restaurant.subscription.planCode,
              planLabel:
                PLAN_LABELS[detail.restaurant.subscription.planCode] ??
                detail.restaurant.subscription.planCode,
              status: detail.restaurant.subscription.status,
              statusLabel:
                SUBSCRIPTION_STATUS_LABELS[
                  detail.restaurant.subscription.status
                ] ?? detail.restaurant.subscription.status,
              billingCycle: detail.restaurant.subscription.billingCycle,
              currentPeriodStart:
                detail.restaurant.subscription.currentPeriodStart,
              currentPeriodEnd: detail.restaurant.subscription.currentPeriodEnd,
              extraBranchesCount:
                detail.restaurant.subscription.extraBranchesCount,
            }
          : null,
        activity: detail.activity,
        invoices: detail.invoices,
        transactions: detail.transactions,
        revenue: detail.revenue,
      },
    });
  } catch (error) {
    return handleError(error, "GET /api/super-admin/tenants/[id] failed:");
  }
}

/** PATCH /api/super-admin/tenants/[id] — activate/deactivate + subscription. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = PatchTenantSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message:
            parsed.error.issues[0]?.message ?? "Data perubahan tidak valid",
          error: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const updated = await updateTenant(id, {
      ...(parsed.data.isActive !== undefined
        ? { isActive: parsed.data.isActive }
        : {}),
      ...(parsed.data.planCode !== undefined
        ? { planCode: parsed.data.planCode }
        : {}),
      ...(parsed.data.billingCycle !== undefined
        ? { billingCycle: parsed.data.billingCycle }
        : {}),
      ...(parsed.data.subscriptionStatus !== undefined
        ? { subscriptionStatus: parsed.data.subscriptionStatus }
        : {}),
      ...(parsed.data.currentPeriodEnd !== undefined
        ? { currentPeriodEnd: parseDate(parsed.data.currentPeriodEnd) }
        : {}),
      ...(parsed.data.marketingNotes !== undefined
        ? { marketingNotes: parsed.data.marketingNotes }
        : {}),
      ...(parsed.data.marketingTags !== undefined
        ? { marketingTags: parsed.data.marketingTags }
        : {}),
    });

    if (!updated) {
      return NextResponse.json(
        { success: false, message: "Toko tidak ditemukan", error: "NOT_FOUND" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Data toko berhasil diperbarui",
      data: updated,
    });
  } catch (error) {
    return handleError(error, "PATCH /api/super-admin/tenants/[id] failed:");
  }
}

/**
 * DELETE /api/super-admin/tenants/[id] — PERMANENT tenant deletion.
 *
 * Body: { confirmSlug: string, password: string }
 *
 * `confirmSlug` must equal Restaurant.slug and `password` is re-verified
 * against the signed-in SUPER_ADMIN's bcrypt hash. This endpoint is for
 * cleaning up test accounts; production tenants should use
 * POST /api/super-admin/tenants/[id]/close instead (which preserves finance).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const platform = await requireSuperAdmin();
    const { id } = await params;

    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = DeleteTenantSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message:
            parsed.error.issues[0]?.message ?? "Data konfirmasi tidak valid",
          error: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const result = await deleteTenantPermanently({
      restaurantId: id,
      actorUserId: platform.userId,
      confirmSlug: parsed.data.confirmSlug,
      password: parsed.data.password,
    });

    return NextResponse.json({
      success: true,
      message: `Tenant ${result.name} beserta seluruh datanya berhasil dihapus permanen.`,
      data: result,
    });
  } catch (error) {
    return handleError(error, "DELETE /api/super-admin/tenants/[id] failed:");
  }
}
