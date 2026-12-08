import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBranchCharges,
  planUnitPriceForCycle,
} from "@/lib/branch-billing";

// ============================================================
// CABANG TAMBAHAN = 1× HARGA PAKET AKTIF (pure arithmetic).
//
// 0 extra branches → 1× harga paket
// 1 extra branch  → 2× harga paket
// 2 extra branch  → 3× harga paket
//
// The unit price is ALWAYS monthlyPrice / yearlyPrice — never a strike price.
// ============================================================

const MONTHLY = 169_000;
const YEARLY = 1_690_000;

describe("branch recurring billing", () => {
  it("bills 1×, 2× and 3× the plan price for 0, 1 and 2 extra branches", () => {
    for (const [extra, multiplier] of [
      [0, 1],
      [1, 2],
      [2, 3],
    ] as const) {
      const charges = computeBranchCharges({
        includedBranches: 1,
        billableBranchCount: 1 + extra,
        unitPlanPrice: MONTHLY,
      });
      assert.equal(charges.extraBranches, extra);
      assert.equal(charges.baseAmount, MONTHLY);
      assert.equal(charges.extraBranchAmount, extra * MONTHLY);
      assert.equal(charges.totalRecurring, MONTHLY * multiplier);
    }
  });

  it("uses the yearly active price for a yearly cycle, never the strike price", () => {
    // A plan row can carry display-only strike prices; they are not part of
    // the input type and must never be selected.
    const plan = {
      monthlyPrice: MONTHLY,
      yearlyPrice: YEARLY,
      monthlyStrikePrice: 999_000,
      yearlyStrikePrice: 9_990_000,
    };
    const unit = planUnitPriceForCycle(plan, "YEARLY");
    assert.equal(unit, YEARLY);

    const charges = computeBranchCharges({
      includedBranches: 1,
      billableBranchCount: 3,
      unitPlanPrice: unit,
    });
    assert.equal(charges.totalRecurring, YEARLY * 3);
    assert.notEqual(charges.totalRecurring, 9_990_000 * 3);
  });

  it("follows the active plan price when the tenant changes plan A → B", () => {
    const branchCount = 3; // 2 extra
    const planA = { monthlyPrice: 99_000, yearlyPrice: 990_000 };
    const planB = { monthlyPrice: 249_000, yearlyPrice: 2_490_000 };

    const a = computeBranchCharges({
      includedBranches: 1,
      billableBranchCount: branchCount,
      unitPlanPrice: planUnitPriceForCycle(planA, "MONTHLY"),
    });
    const b = computeBranchCharges({
      includedBranches: 1,
      billableBranchCount: branchCount,
      unitPlanPrice: planUnitPriceForCycle(planB, "MONTHLY"),
    });

    assert.equal(a.totalRecurring, 99_000 * 3);
    assert.equal(b.totalRecurring, 249_000 * 3);
    assert.equal(b.extraBranchAmount, 2 * 249_000);
  });

  it("never produces a negative charge from bad input", () => {
    const charges = computeBranchCharges({
      includedBranches: -2,
      billableBranchCount: -5,
      unitPlanPrice: Number.NaN,
    });
    assert.equal(charges.includedBranches, 0);
    assert.equal(charges.billableBranchCount, 0);
    assert.equal(charges.extraBranches, 0);
    assert.equal(charges.totalRecurring, 0);
  });
});
