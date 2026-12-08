import { prisma } from "@/lib/prisma";
import { FeatureAccessError } from "@/lib/errors";
import {
  INCLUDED_BRANCHES,
  branchQuota,
  getPlan,
  minimumPlanForFeature,
  planFeatureLabel,
  PLAN_FEATURES,
  type PlanCode,
  type PlanFeatureKey,
} from "@/lib/subscription";
import {
  evaluateSubscriptionUsability,
  resolveSubscriptionGraceDays,
} from "@/lib/subscription-policy";
import {
  resolvePlanCatalog,
  type ResolvedPlan,
} from "@/services/saas/plan-catalog.service";

// ============================================================
// TENANT ENTITLEMENT RESOLUTION — the ONE server-side decision.
//
// Order of precedence (documented once, used everywhere):
//
//   1. Subscription validity (`assertSubscriptionUsable` semantics). When the
//      subscription is EXPIRED/CANCELLED/past grace, paid features stay locked
//      — even if the plan row includes them.
//   2. Tenant override:
//        FORCE_ON  → open (yes, even when the subscription is unusable; this is
//                    an explicit platform grant and is audited as such)
//        FORCE_OFF → closed (wins over the plan and over a live subscription)
//        INHERIT   → continue to step 3
//   3. Plan features stored in the DB (SaaSPlan.features), managed from
//      /super-admin/pricing/plans. A key missing from an older row falls back
//      to the built-in default for that plan code.
//
// RBAC IS A SEPARATE LAYER: this module never checks roles. A feature being on
// does not let a CASHIER call an ADMIN-only API — the route still runs
// requireAdmin()/requireRoles() first.
// ============================================================

export type FeatureOverrideMode = "INHERIT" | "FORCE_ON" | "FORCE_OFF";

export interface SubscriptionSnapshot {
  planCode: PlanCode;
  billingCycle: "MONTHLY" | "YEARLY";
  status: "TRIAL" | "ACTIVE" | "PAST_DUE" | "CANCELLED" | "EXPIRED";
  extraBranchesCount: number;
  currentPeriodStart?: Date;
  currentPeriodEnd: Date;
}

export type FeatureDecisionSource = "PLAN" | "OVERRIDE" | "SUBSCRIPTION";

export interface ResolvedTenantFeature {
  key: PlanFeatureKey;
  label: string;
  group: string;
  description: string;
  enabled: boolean;
  /** Whether the tenant's plan row includes the key (ignoring overrides). */
  planIncluded: boolean;
  overrideMode: FeatureOverrideMode;
  source: FeatureDecisionSource;
  reason: string | null;
}

export interface TenantEntitlements {
  restaurantId: string;
  features: Record<PlanFeatureKey, ResolvedTenantFeature>;
  list: ResolvedTenantFeature[];
  subscription: {
    planCode: PlanCode;
    planName: string;
    status: string;
    usable: boolean;
    inGrace: boolean;
    graceEndsAt: Date;
    currentPeriodEnd: Date;
    extraBranchesCount: number;
    includedBranches: number;
    branchLimit: number;
  };
  plan: ResolvedPlan;
}

function emptyFeatureMap(): Record<PlanFeatureKey, ResolvedTenantFeature> {
  return Object.fromEntries(
    PLAN_FEATURES.map((feature) => [
      feature.key,
      {
        ...feature,
        enabled: false,
        planIncluded: false,
        overrideMode: "INHERIT" as const,
        source: "PLAN" as const,
        reason: "Fitur belum dihitung.",
      },
    ])
  ) as Record<PlanFeatureKey, ResolvedTenantFeature>;
}

async function readOverrides(
  restaurantId: string
): Promise<Map<string, { mode: FeatureOverrideMode; note: string | null }>> {
  try {
    const rows = await prisma.restaurantFeatureOverride.findMany({
      where: { restaurantId },
      select: { featureKey: true, mode: true, note: true },
    });
    return new Map(
      rows.map((row) => [
        row.featureKey,
        { mode: row.mode as FeatureOverrideMode, note: row.note },
      ])
    );
  } catch {
    // Pre-migration / transient read failure: behave as if no override exists.
    // Entitlements then follow the plan instead of failing the whole request.
    return new Map();
  }
}

/**
 * Resolve every feature for one tenant.
 *
 * `sub` lets a caller reuse the subscription row it already loaded (the guards
 * do). When omitted the row is read — a tenant without one is treated as a
 * STARTER trial, matching `getOrCreateSubscription()`, but this read path does
 * not write.
 */
export async function resolveTenantEntitlements(
  restaurantId: string,
  sub?: SubscriptionSnapshot
): Promise<TenantEntitlements> {
  const [storedSub, catalog, overrides] = await Promise.all([
    sub
      ? Promise.resolve(null)
      : prisma.restaurantSubscription.findUnique({
          where: { restaurantId },
          select: {
            planCode: true,
            billingCycle: true,
            status: true,
            extraBranchesCount: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
          },
        }),
    resolvePlanCatalog(),
    readOverrides(restaurantId),
  ]);

  const subscription: SubscriptionSnapshot = sub ??
    storedSub ?? {
      planCode: "STARTER",
      billingCycle: "MONTHLY",
      status: "TRIAL",
      extraBranchesCount: 0,
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 14 * 86_400_000),
    };

  const plan = catalog[subscription.planCode] ?? {
    ...getPlan(subscription.planCode),
    id: `default-${subscription.planCode}`,
    description: getPlan(subscription.planCode).tagline,
    monthlyStrikePrice: null,
    yearlyStrikePrice: null,
    includedBranches: INCLUDED_BRANCHES,
    maxOutlets: INCLUDED_BRANCHES,
    isActive: true,
    sortOrder: 0,
    featureList: [],
  };

  const usability = evaluateSubscriptionUsability(
    subscription,
    new Date(),
    resolveSubscriptionGraceDays()
  );

  const features = emptyFeatureMap();
  for (const definition of PLAN_FEATURES) {
    const planIncluded = plan.features[definition.key] === true;
    const override = overrides.get(definition.key);
    const overrideMode: FeatureOverrideMode = override?.mode ?? "INHERIT";

    let enabled: boolean;
    let source: FeatureDecisionSource;
    let reason: string | null = null;

    if (overrideMode === "FORCE_ON") {
      enabled = true;
      source = "OVERRIDE";
      // The platform's internal note stays in the audit trail / Super Admin
      // screen; the tenant sees a neutral explanation.
      reason = "Dibuka oleh pengelola aplikasi untuk toko ini.";
    } else if (overrideMode === "FORCE_OFF") {
      enabled = false;
      source = "OVERRIDE";
      reason = "Dinonaktifkan oleh pengelola aplikasi untuk toko ini.";
    } else if (!usability.usable) {
      enabled = false;
      source = "SUBSCRIPTION";
      reason =
        "Masa langganan telah berakhir. Data Anda tetap aman — perpanjang paket untuk membuka fitur ini.";
    } else {
      enabled = planIncluded;
      source = "PLAN";
      reason = planIncluded
        ? null
        : `Tidak termasuk paket ${plan.name}.`;
    }

    features[definition.key] = {
      ...definition,
      enabled,
      planIncluded,
      overrideMode,
      source,
      reason,
    };
  }

  const activeAddons = usability.usable
    ? Math.max(0, subscription.extraBranchesCount)
    : 0;

  return {
    restaurantId,
    features,
    list: PLAN_FEATURES.map(({ key }) => features[key]),
    subscription: {
      planCode: subscription.planCode,
      planName: plan.name,
      status: subscription.status,
      usable: usability.usable,
      inGrace: usability.inGrace,
      graceEndsAt: usability.graceEndsAt,
      currentPeriodEnd: subscription.currentPeriodEnd,
      extraBranchesCount: activeAddons,
      includedBranches: INCLUDED_BRANCHES,
      branchLimit: branchQuota(activeAddons),
    },
    plan,
  };
}

export interface TenantBranchQuota {
  includedBranches: number;
  activeAddons: number;
  limit: number;
  used: number;
  remaining: number;
  canBuyAddon: boolean;
  addonBranchMonthly: number;
  addonBranchYearly: number;
  planCode: PlanCode;
  planName: string;
  /** True when the subscription itself is unusable (add-ons are then inert). */
  subscriptionBlocked: boolean;
}

/**
 * Effective branch quota = 1 bundled branch + PAID add-ons.
 *
 * `extraBranchesCount` is only incremented when a BRANCH_ADDON invoice becomes
 * PAID (never for PENDING/FAILED/EXPIRED invoices) and is reset to 0 by the
 * lifecycle cron on downgrade, so it is the paid-add-on counter. When the
 * subscription is unusable the add-ons are inert → 0.
 *
 * Prices reported for an extra branch are the ACTIVE plan price of the same
 * cycle (1×), never the legacy add-on column and never a strike price.
 */
export async function getTenantBranchQuota(
  restaurantId: string,
  sub?: SubscriptionSnapshot
): Promise<TenantBranchQuota> {
  const [storedSub, catalog, used] = await Promise.all([
    sub
      ? Promise.resolve(null)
      : prisma.restaurantSubscription.findUnique({
          where: { restaurantId },
          select: {
            planCode: true,
            billingCycle: true,
            status: true,
            extraBranchesCount: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
          },
        }),
    resolvePlanCatalog(),
    prisma.branch.count({ where: { restaurantId } }),
  ]);

  const subscription: SubscriptionSnapshot = sub ??
    storedSub ?? {
      planCode: "STARTER",
      billingCycle: "MONTHLY",
      status: "TRIAL",
      extraBranchesCount: 0,
      currentPeriodEnd: new Date(Date.now() + 14 * 86_400_000),
    };

  const usability = evaluateSubscriptionUsability(
    subscription,
    new Date(),
    resolveSubscriptionGraceDays()
  );
  const activeAddons = usability.usable
    ? Math.max(0, subscription.extraBranchesCount)
    : 0;
  const plan = catalog[subscription.planCode] ?? getPlan(subscription.planCode);
  const limit = branchQuota(activeAddons);

  return {
    includedBranches: INCLUDED_BRANCHES,
    activeAddons,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    canBuyAddon: plan.canBuyBranchAddon,
    // Every extra branch is billed at 1× the ACTIVE plan price of the same
    // cycle. The legacy per-plan add-on tariffs are intentionally ignored.
    addonBranchMonthly: plan.monthlyPrice,
    addonBranchYearly: plan.yearlyPrice,
    planCode: subscription.planCode,
    planName: plan.name,
    subscriptionBlocked: !usability.usable,
  };
}

/**
 * Throwing gate shared by every feature API. Callers run their RBAC guard
 * FIRST; this only answers "is the feature entitled for this tenant?".
 */
export async function requireFeature(
  restaurantId: string,
  feature: PlanFeatureKey,
  sub?: SubscriptionSnapshot
): Promise<void> {
  const entitlements = await resolveTenantEntitlements(restaurantId, sub);
  const state = entitlements.features[feature];
  if (state.enabled) return;

  const label = planFeatureLabel(feature);
  let message: string;

  if (state.source === "OVERRIDE") {
    message = `Fitur ${label} sedang dinonaktifkan oleh pengelola aplikasi untuk toko Anda.`;
  } else if (state.source === "SUBSCRIPTION") {
    message =
      `Masa langganan telah berakhir sehingga fitur ${label} terkunci. ` +
      "Data Anda tetap aman — perpanjang paket di menu Paket & Billing.";
  } else {
    const minimum = minimumPlanForFeature(feature);
    message = minimum
      ? `Fitur ${label} tersedia mulai paket ${getPlan(minimum).name} ` +
        `(paket aktif: ${entitlements.subscription.planName}). Upgrade di menu Paket & Billing.`
      : `Fitur ${label} tidak tersedia pada paket ${entitlements.subscription.planName}.`;
  }

  throw new FeatureAccessError(feature, message, {
    featureLabel: label,
    source: state.source,
    overrideMode: state.overrideMode,
    planCode: entitlements.subscription.planCode,
  });
}

/** Non-throwing variant for optional/best-effort paths (e.g. WhatsApp). */
export async function isFeatureEnabled(
  restaurantId: string,
  feature: PlanFeatureKey
): Promise<boolean> {
  try {
    const entitlements = await resolveTenantEntitlements(restaurantId);
    return entitlements.features[feature]?.enabled === true;
  } catch (error) {
    console.error(
      `[Entitlement] Feature check failed for "${feature}" (restaurant ${restaurantId}); treating it as unavailable:`,
      error instanceof Error ? error.message : error
    );
    return false;
  }
}
