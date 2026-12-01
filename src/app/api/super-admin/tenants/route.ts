import { NextRequest, NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { listTenants, PLAN_LABELS, SUBSCRIPTION_STATUS_LABELS } from "@/lib/super-admin-data";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/super-admin/tenants?q=...
 *
 * Every registered store with its owner, branch/staff counts and subscription
 * state. `q` searches the store name, store address (slug), owner email and
 * the store's contact email.
 */
export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin();
    const q = request.nextUrl.searchParams.get("q") ?? "";
    const rows = await listTenants(q);

    const data = rows.map((row) => {
      const owner = row.users[0] ?? null;
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        email: row.email,
        phone: row.phone,
        address: row.address,
        city: row.city,
        businessType: row.businessType,
        referralSource: row.referralSource,
        isActive: row.isActive,
        createdAt: row.createdAt,
        owner: owner
          ? {
              id: owner.id,
              name: owner.name,
              email: owner.email,
              isActive: owner.isActive,
            }
          : null,
        branchCount: row._count.branches,
        staffCount: row._count.users,
        orderCount: row._count.orders,
        subscription: row.subscription
          ? {
              planCode: row.subscription.planCode,
              planLabel:
                PLAN_LABELS[row.subscription.planCode] ??
                row.subscription.planCode,
              status: row.subscription.status,
              statusLabel:
                SUBSCRIPTION_STATUS_LABELS[row.subscription.status] ??
                row.subscription.status,
              billingCycle: row.subscription.billingCycle,
              currentPeriodEnd: row.subscription.currentPeriodEnd,
              extraBranchesCount: row.subscription.extraBranchesCount,
            }
          : null,
      };
    });

    return NextResponse.json({ success: true, data: { items: data } });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error("GET /api/super-admin/tenants failed:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi gangguan sementara, silakan coba beberapa saat lagi.",
        error: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
