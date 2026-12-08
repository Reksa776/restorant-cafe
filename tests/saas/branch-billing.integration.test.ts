import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@/lib/prisma";
import { getBranchBillingBreakdown } from "@/services/billing/branch-billing.service";
import { billingService } from "@/services/billing/billing.service";
import { resolvePlanCatalog } from "@/services/saas/plan-catalog.service";

// ============================================================
// CABANG TAMBAHAN = 1× HARGA PAKET AKTIF + sinkron tagihan PENDING.
//
// Proves, against real rows:
//   1. 0/1/2 extra branches → 1×/2×/3× the ACTIVE monthly price;
//   2. a yearly cycle uses yearlyPrice (never a strike price);
//   3. changing plan A → B changes the extra-branch cost to B's price;
//   4. a PENDING invoice is refreshed when the branch count changes, while a
//      PAID invoice stays untouched.
// ============================================================

const tag = `BranchBill${Date.now()}`;
let restaurantId = "";

before(async () => {
  const catalog = await resolvePlanCatalog();
  assert.ok(catalog.PRO && catalog.BASIC, "plan catalog must be seeded");

  const restaurant = await prisma.restaurant.create({
    data: { slug: `${tag}-tenant`.toLowerCase(), name: `${tag} Tenant` },
  });
  restaurantId = restaurant.id;

  await prisma.branch.create({
    data: { restaurantId, code: "MAIN", name: "Main" },
  });
  await prisma.restaurantSubscription.create({
    data: {
      restaurantId,
      planCode: "PRO",
      billingCycle: "MONTHLY",
      status: "ACTIVE",
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    },
  });
});

after(async () => {
  const ids = [restaurantId].filter(Boolean);
  await prisma.saasInvoice.deleteMany({
    where: { restaurantId: { in: ids } },
  });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: ids } },
  });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: ids } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe("Branch recurring billing", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restaurantId);
  });

  it("bills 1× / 2× / 3× the active monthly plan price", async () => {
    const catalog = await resolvePlanCatalog();
    const monthly = catalog.PRO.monthlyPrice;

    const zero = await getBranchBillingBreakdown(restaurantId);
    assert.equal(zero.extraBranches, 0);
    assert.equal(zero.totalRecurring, monthly);

    await prisma.branch.create({
      data: { restaurantId, code: "B2", name: "B2" },
    });
    const one = await getBranchBillingBreakdown(restaurantId);
    assert.equal(one.extraBranches, 1);
    assert.equal(one.extraBranchAmount, monthly);
    assert.equal(one.totalRecurring, monthly * 2);

    await prisma.branch.create({
      data: { restaurantId, code: "B3", name: "B3" },
    });
    const two = await getBranchBillingBreakdown(restaurantId);
    assert.equal(two.extraBranches, 2);
    assert.equal(two.extraBranchAmount, monthly * 2);
    assert.equal(two.totalRecurring, monthly * 3);
  });

  it("uses the yearly active price on a yearly cycle (not a strike price)", async () => {
    const catalog = await resolvePlanCatalog();
    const proPlan = catalog.PRO;
    await prisma.restaurantSubscription.update({
      where: { restaurantId },
      data: { billingCycle: "YEARLY" },
    });

    const yearly = await getBranchBillingBreakdown(restaurantId);
    assert.equal(yearly.billingCycle, "YEARLY");
    assert.equal(yearly.unitPlanPrice, proPlan.yearlyPrice);
    assert.equal(yearly.totalRecurring, proPlan.yearlyPrice * 3);
    assert.notEqual(yearly.totalRecurring, proPlan.yearlyStrikePrice);
  });

  it("follows the new plan price when the tenant switches A → B", async () => {
    const catalog = await resolvePlanCatalog();
    await prisma.restaurantSubscription.update({
      where: { restaurantId },
      data: { planCode: "BASIC", billingCycle: "MONTHLY" },
    });

    const switched = await getBranchBillingBreakdown(restaurantId);
    assert.equal(switched.planCode, "BASIC");
    assert.equal(switched.unitPlanPrice, catalog.BASIC.monthlyPrice);
    assert.equal(
      switched.extraBranchAmount,
      catalog.BASIC.monthlyPrice * 2
    );
    assert.equal(
      switched.totalRecurring,
      catalog.BASIC.monthlyPrice * 3
    );
  });

  it("refreshes a PENDING invoice and leaves a PAID one untouched", async () => {
    const catalog = await resolvePlanCatalog();
    const unit = catalog.BASIC.monthlyPrice;

    const stale = await prisma.saasInvoice.create({
      data: {
        invoiceNumber: `INV-${tag}-PENDING`,
        restaurantId,
        type: "BRANCH_ADDON",
        targetPlanCode: "BASIC",
        billingCycle: "MONTHLY",
        addonBranchesQty: 1,
        amount: 1,
        status: "PENDING",
      },
    });
    const paid = await prisma.saasInvoice.create({
      data: {
        invoiceNumber: `INV-${tag}-PAID`,
        restaurantId,
        type: "BRANCH_ADDON",
        targetPlanCode: "PRO",
        billingCycle: "MONTHLY",
        addonBranchesQty: 1,
        amount: 42_000,
        status: "PAID",
        paidAt: new Date(),
      },
    });

    const result = await billingService.syncPendingBranchInvoices(restaurantId);
    assert.equal(result.cancelled, 1);
    assert.equal(result.recreated, true);

    const staleAfter = await prisma.saasInvoice.findUniqueOrThrow({
      where: { id: stale.id },
    });
    assert.equal(staleAfter.status, "EXPIRED");

    const fresh = await prisma.saasInvoice.findFirstOrThrow({
      where: { restaurantId, status: "PENDING", type: "BRANCH_ADDON" },
      orderBy: { createdAt: "desc" },
    });
    assert.equal(fresh.amount, unit * 2);
    assert.equal(fresh.addonBranchesQty, 2);

    const paidAfter = await prisma.saasInvoice.findUniqueOrThrow({
      where: { id: paid.id },
    });
    assert.equal(paidAfter.status, "PAID");
    assert.equal(paidAfter.amount, 42_000);
  });
});
