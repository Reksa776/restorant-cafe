import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { requireRestaurantContext } from "@/lib/auth-helpers";
import { resolveTenantEntitlements } from "@/services/billing/feature-entitlement.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/features
 *
 * READ-ONLY resolved entitlement for the signed-in tenant. Used by the admin
 * sidebar and page gate to show locked features as locked (with an upgrade
 * path) instead of letting them fail with a raw 403.
 *
 * Tenant owners/admins cannot change the result: writes live only under
 * /api/super-admin/tenants/[id]/features (SUPER_ADMIN).
 */
export async function GET() {
  try {
    const ctx = await requireRestaurantContext();
    const entitlements = await resolveTenantEntitlements(ctx.restaurantId);

    return successResponse({
      role: ctx.role,
      subscription: entitlements.subscription,
      features: entitlements.list.map((feature) => ({
        key: feature.key,
        label: feature.label,
        group: feature.group,
        description: feature.description,
        enabled: feature.enabled,
        planIncluded: feature.planIncluded,
        overrideMode: feature.overrideMode,
        source: feature.source,
        reason: feature.reason,
      })),
      branchQuota: {
        includedBranches: entitlements.subscription.includedBranches,
        activeAddons: entitlements.subscription.extraBranchesCount,
        limit: entitlements.subscription.branchLimit,
        // 1× active plan price per extra branch.
        addonBranchMonthly: entitlements.plan.monthlyPrice,
        addonBranchYearly: entitlements.plan.yearlyPrice,
        canBuyAddon: entitlements.plan.canBuyBranchAddon,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(
        error.message,
        error.code,
        error.statusCode,
        undefined,
        error.details
      );
    }
    console.error("Error resolving tenant features:", error);
    return errorResponse("Gagal memuat status fitur", "INTERNAL_ERROR", 500);
  }
}
