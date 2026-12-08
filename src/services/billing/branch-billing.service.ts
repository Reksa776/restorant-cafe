import { prisma } from "@/lib/prisma";
import {
  INCLUDED_BRANCHES,
  getPlan,
  type BillingCycleCode,
  type PlanCode,
} from "@/lib/subscription";
import {
  computeBranchCharges,
  planUnitPriceForCycle,
  type BranchCharges,
} from "@/lib/branch-billing";
import { resolvePlanCatalog } from "@/services/saas/plan-catalog.service";
import {
  evaluateSubscriptionUsability,
  resolveSubscriptionGraceDays,
} from "@/lib/subscription-policy";
import { getOrCreateSubscription } from "./plan-guard.service";

// ============================================================
// BRANCH RECURRING BILLING — server-side breakdown.
//
// ONE helper is the source of truth for "how much does this tenant owe per
// cycle": the active plan price plus 1× that price for every ACTIVE branch
// above the bundled quota. Inactive/archived branches are excluded because
// they are not operating. `monthlyStrikePrice` / `yearlyStrikePrice` are
// never read here.
// ============================================================

export interface BranchBillingBreakdown extends BranchCharges {
  planCode: PlanCode;
  planName: string;
  billingCycle: BillingCycleCode;
  subscriptionUsable: boolean;
  activeBranchCount: number;
  inactiveBranchCount: number;
}

/** Billable branches = active outlets only (archived ones are excluded). */
export async function getBranchBillingBreakdown(
  restaurantId: string
): Promise<BranchBillingBreakdown> {
  const [sub, catalog, activeBranchCount, inactiveBranchCount] =
    await Promise.all([
      getOrCreateSubscription(restaurantId),
      resolvePlanCatalog(),
      prisma.branch.count({ where: { restaurantId, isActive: true } }),
      prisma.branch.count({ where: { restaurantId, isActive: false } }),
    ]);

  const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
  const unitPlanPrice = planUnitPriceForCycle(plan, sub.billingCycle);
  const charges = computeBranchCharges({
    includedBranches: INCLUDED_BRANCHES,
    billableBranchCount: activeBranchCount,
    unitPlanPrice,
  });
  const usability = evaluateSubscriptionUsability(
    sub,
    new Date(),
    resolveSubscriptionGraceDays()
  );

  return {
    ...charges,
    planCode: sub.planCode,
    planName: plan.name,
    billingCycle: sub.billingCycle,
    subscriptionUsable: usability.usable,
    activeBranchCount,
    inactiveBranchCount,
  };
}
