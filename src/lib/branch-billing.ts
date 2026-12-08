// ============================================================
// BRANCH RECURRING BILLING — pure helpers (no Prisma / no Node APIs).
//
// Policy: every plan bundles `includedBranches` (always 1) branch. Every
// ADDITIONAL active branch is billed at exactly 1× the tenant's ACTIVE plan
// price for the current cycle:
//
//   unitPlanPrice     = monthlyPrice | yearlyPrice (NEVER a strike price)
//   baseAmount        = unitPlanPrice
//   extraBranchAmount = extraBranches × unitPlanPrice
//   totalRecurring    = baseAmount + extraBranchAmount
//
// Used by the billing preview, branch add-on checkout, renewal invoices and
// both UIs. The amount is always recomputed server-side; no client number is
// ever trusted. Hardware add-ons live in a separate catalog and are NOT part
// of any total here.
// ============================================================

export interface BranchChargeInput {
  /** Bundled branches of the active plan (1 in this product). */
  includedBranches: number;
  /** Active (non-archived) branches owned by the tenant. */
  billableBranchCount: number;
  /** Active plan price for the CURRENT cycle (monthlyPrice/yearlyPrice). */
  unitPlanPrice: number;
}

export interface BranchCharges {
  includedBranches: number;
  billableBranchCount: number;
  /** Branches above the bundled quota — each one is billable. */
  extraBranches: number;
  unitPlanPrice: number;
  baseAmount: number;
  extraBranchAmount: number;
  totalRecurring: number;
}

function nonNegativeInt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

export function computeBranchCharges(input: BranchChargeInput): BranchCharges {
  const includedBranches = nonNegativeInt(input.includedBranches);
  const billableBranchCount = nonNegativeInt(input.billableBranchCount);
  const unitPlanPrice = nonNegativeInt(input.unitPlanPrice);
  const extraBranches = Math.max(0, billableBranchCount - includedBranches);
  const baseAmount = unitPlanPrice;
  const extraBranchAmount = extraBranches * unitPlanPrice;

  return {
    includedBranches,
    billableBranchCount,
    extraBranches,
    unitPlanPrice,
    baseAmount,
    extraBranchAmount,
    totalRecurring: baseAmount + extraBranchAmount,
  };
}

/**
 * Active plan price for a cycle from any plan-like row.
 *
 * Reads ONLY `monthlyPrice` / `yearlyPrice`. The compare-at strike prices are
 * display-only and must never reach a charge.
 */
export function planUnitPriceForCycle(
  plan: { monthlyPrice: number; yearlyPrice: number } | null | undefined,
  cycle: "MONTHLY" | "YEARLY"
): number {
  if (!plan) return 0;
  const raw = cycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;
  return nonNegativeInt(raw);
}
