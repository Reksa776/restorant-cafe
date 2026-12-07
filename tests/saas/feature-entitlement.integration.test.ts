import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  CORE_FEATURE_KEYS,
  PLAN_FEATURES,
  planFeatureLabel,
  type PlanFeatureKey,
} from "@/lib/subscription";
import { ensureDefaultPlans } from "@/services/saas/plan-catalog.service";
import {
  getTenantBranchQuota,
  requireFeature,
  resolveTenantEntitlements,
} from "@/services/billing/feature-entitlement.service";
import { upsertTenantFeatureOverride } from "@/services/saas/feature-override.service";
import { assertCanCreateBranch } from "@/services/billing/plan-guard.service";
import { billingService } from "@/services/billing/billing.service";
import { roleIsAllowed } from "@/lib/auth-helpers";

// ============================================================
// Feature entitlement + 1-branch base quota (isolated test DB).
//
// Proves, against real Prisma rows:
//   - plan features stored in the DB drive access without a code change;
//   - FORCE_OFF blocks even when the plan includes the key;
//   - FORCE_ON opens even when the plan does not include it;
//   - overrides never leak across restaurants;
//   - an unusable subscription locks plan features, while an explicit
//     FORCE_ON still opens them;
//   - RBAC remains a separate layer (CASHIER never becomes ADMIN);
//   - every plan is capped at 1 branch until a BRANCH_ADDON invoice is PAID.
// ============================================================

const tag = `Entitlement${Date.now()}`;
let restA = "";
let restB = "";
let restC = "";
let branchA = "";
let branchB = "";
let branchC = "";
let invoiceA = "";

function featureList(included: (key: PlanFeatureKey) => boolean) {
  return PLAN_FEATURES.map(({ key, label }) => ({
    key,
    label,
    included: included(key),
  }));
}

async function setPlanFeatures(
  code: "BASIC" | "PRO",
  included: (key: PlanFeatureKey) => boolean
) {
  await prisma.saaSPlan.update({
    where: { code },
    data: {
      features: featureList(included) as unknown as Prisma.InputJsonValue,
    },
  });
}

async function setPlanFeature(
  code: "BASIC" | "PRO",
  key: PlanFeatureKey,
  included: boolean
) {
  const row = await prisma.saaSPlan.findUniqueOrThrow({ where: { code } });
  const current = Array.isArray(row.features)
    ? (row.features as Array<Record<string, unknown>>)
    : [];
  const next = current.filter((item) => item.key !== key);
  next.push({ key, label: planFeatureLabel(key), included });
  await prisma.saaSPlan.update({
    where: { code },
    data: { features: next as unknown as Prisma.InputJsonValue },
  });
}

before(async () => {
  process.env.EMAIL_PROVIDER = "outbox";
  process.env.EMAIL_OUTBOX_DIR = "/tmp/resto-entitlement-test-outbox";

  await ensureDefaultPlans();

  // Deterministic catalog rows: PRO has every feature, BASIC only the core
  // operational modules. Also set an unrealistic maxOutlets=10 explicitly to
  // prove the branch quota ignores that legacy column.
  await setPlanFeatures("PRO", () => true);
  await prisma.saaSPlan.update({
    where: { code: "PRO" },
    data: { maxOutlets: 10, includedBranches: 1 },
  });
  await setPlanFeatures("BASIC", (key) => CORE_FEATURE_KEYS.includes(key));
  await prisma.saaSPlan.update({
    where: { code: "BASIC" },
    data: { maxOutlets: 10, includedBranches: 1 },
  });

  const restaurants = await Promise.all([
    prisma.restaurant.create({
      data: { slug: `${tag}-a`.toLowerCase(), name: `${tag} A` },
    }),
    prisma.restaurant.create({
      data: { slug: `${tag}-b`.toLowerCase(), name: `${tag} B` },
    }),
    prisma.restaurant.create({
      data: { slug: `${tag}-c`.toLowerCase(), name: `${tag} C` },
    }),
  ]);
  restA = restaurants[0].id;
  restB = restaurants[1].id;
  restC = restaurants[2].id;

  const branches = await Promise.all([
    prisma.branch.create({
      data: { restaurantId: restA, code: "A1", name: "A1" },
    }),
    prisma.branch.create({
      data: { restaurantId: restB, code: "B1", name: "B1" },
    }),
    prisma.branch.create({
      data: { restaurantId: restC, code: "C1", name: "C1" },
    }),
  ]);
  branchA = branches[0].id;
  branchB = branches[1].id;
  branchC = branches[2].id;

  await prisma.restaurantSubscription.createMany({
    data: [
      {
        restaurantId: restA,
        planCode: "PRO",
        status: "ACTIVE",
        extraBranchesCount: 0,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
      {
        restaurantId: restB,
        planCode: "BASIC",
        status: "ACTIVE",
        extraBranchesCount: 0,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
      {
        restaurantId: restC,
        planCode: "PRO",
        status: "EXPIRED",
        extraBranchesCount: 0,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    ],
  });
});

after(async () => {
  const restaurants = [restA, restB, restC].filter(Boolean);
  await prisma.platformAuditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurantFeatureOverride.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.saasInvoice.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.branch.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("Feature entitlement resolution", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(branchA && branchB && branchC);
  });

  it("changes access immediately when the plan feature is edited in the DB", async () => {
    const beforeState = await resolveTenantEntitlements(restA);
    assert.equal(beforeState.features.reservations.enabled, true);
    assert.equal(beforeState.features.reservations.source, "PLAN");

    await setPlanFeature("PRO", "reservations", false);

    const locked = await resolveTenantEntitlements(restA);
    assert.equal(locked.features.reservations.enabled, false);
    assert.equal(locked.features.reservations.planIncluded, false);
    await assert.rejects(
      () => requireFeature(restA, "reservations"),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { code?: string }).code === "FEATURE_LOCKED" &&
        (error as { details?: { featureKey?: string } }).details?.featureKey ===
          "reservations"
    );

    await setPlanFeature("PRO", "reservations", true);
    await requireFeature(restA, "reservations");
  });

  it("FORCE_OFF blocks a feature the plan includes, without leaking to another tenant", async () => {
    // `delivery` is a core key: included in BOTH the PRO and BASIC rows, so
    // the only difference between A and B is the override below.
    await upsertTenantFeatureOverride({
      restaurantId: restA,
      featureKey: "delivery",
      mode: "FORCE_OFF",
      note: "Uji override",
      actorId: null,
    });

    const a = await resolveTenantEntitlements(restA);
    assert.equal(a.features.delivery.enabled, false);
    assert.equal(a.features.delivery.overrideMode, "FORCE_OFF");
    assert.equal(a.features.delivery.source, "OVERRIDE");
    await assert.rejects(() => requireFeature(restA, "delivery"));

    // Tenant B has the same key in its plan but no override → untouched.
    const b = await resolveTenantEntitlements(restB);
    assert.equal(b.features.delivery.overrideMode, "INHERIT");
    assert.equal(b.features.delivery.enabled, true);
    await requireFeature(restB, "delivery");

    await upsertTenantFeatureOverride({
      restaurantId: restA,
      featureKey: "delivery",
      mode: "INHERIT",
      actorId: null,
    });
  });

  it("FORCE_ON opens a feature the plan does not include, and is audited", async () => {
    const before = await resolveTenantEntitlements(restB);
    assert.equal(before.features.customBranding.planIncluded, false);
    assert.equal(before.features.customBranding.enabled, false);
    await assert.rejects(() => requireFeature(restB, "customBranding"));

    await upsertTenantFeatureOverride({
      restaurantId: restB,
      featureKey: "customBranding",
      mode: "FORCE_ON",
      note: "Kompensasi promo",
      actorId: null,
    });

    const afterState = await resolveTenantEntitlements(restB);
    assert.equal(afterState.features.customBranding.enabled, true);
    assert.equal(afterState.features.customBranding.source, "OVERRIDE");
    await requireFeature(restB, "customBranding");

    const audit = await prisma.platformAuditLog.findFirst({
      where: {
        restaurantId: restB,
        action: "TENANT_FEATURE_OVERRIDE_UPDATED",
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit);
    assert.equal(
      (audit.details as { featureKey?: string }).featureKey,
      "customBranding"
    );
    assert.equal((audit.details as { toMode?: string }).toMode, "FORCE_ON");
  });

  it("locks plan features on an unusable subscription, except explicit FORCE_ON", async () => {
    const state = await resolveTenantEntitlements(restC);
    assert.equal(state.subscription.usable, false);
    assert.equal(state.features.qrOrder.planIncluded, true);
    assert.equal(state.features.qrOrder.enabled, false);
    assert.equal(state.features.qrOrder.source, "SUBSCRIPTION");
    await assert.rejects(() => requireFeature(restC, "qrOrder"));

    await upsertTenantFeatureOverride({
      restaurantId: restC,
      featureKey: "qrOrder",
      mode: "FORCE_ON",
      note: "Akses sementara",
      actorId: null,
    });
    const forced = await resolveTenantEntitlements(restC);
    assert.equal(forced.features.qrOrder.enabled, true);
    await requireFeature(restC, "qrOrder");
  });

  it("keeps RBAC separate: an open feature does not promote a CASHIER", async () => {
    // customBranding is FORCE_ON for tenant B at this point.
    const state = await resolveTenantEntitlements(restB);
    assert.equal(state.features.customBranding.enabled, true);
    assert.equal(roleIsAllowed("CASHIER", ["ADMIN"]), false);
    assert.equal(roleIsAllowed("ADMIN", ["ADMIN"]), true);
  });
});

describe("Branch quota: 1 bundled branch + paid add-ons", () => {
  it("rejects the 2nd branch on any plan until an add-on invoice is PAID", async () => {
    // PRO's legacy maxOutlets is 10 in the DB; quota must still be 1.
    const quota = await getTenantBranchQuota(restA);
    assert.equal(quota.includedBranches, 1);
    assert.equal(quota.activeAddons, 0);
    assert.equal(quota.limit, 1);
    assert.equal(quota.used, 1);

    await assert.rejects(
      () => assertCanCreateBranch(restA),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { code?: string }).code === "PLAN_LIMIT_REACHED" &&
        (error as { details?: { code?: string; limit?: number } }).details
          ?.code === "BRANCH_QUOTA_EXCEEDED" &&
        (error as { details?: { limit?: number } }).details?.limit === 1
    );

    // A PENDING invoice is not an entitlement.
    const invoice = await prisma.saasInvoice.create({
      data: {
        invoiceNumber: `INV-${tag}-ADDON`,
        restaurantId: restA,
        type: "BRANCH_ADDON",
        targetPlanCode: "PRO",
        billingCycle: "MONTHLY",
        addonBranchesQty: 1,
        amount: 89000,
        status: "PENDING",
      },
    });
    invoiceA = invoice.id;

    const pending = await getTenantBranchQuota(restA);
    assert.equal(pending.activeAddons, 0);
    assert.equal(pending.limit, 1);
    await assert.rejects(() => assertCanCreateBranch(restA));

    // Paying the invoice raises the quota in the same transaction.
    await billingService.confirmInvoicePaid(invoice.id);

    const paid = await getTenantBranchQuota(restA);
    assert.equal(paid.activeAddons, 1);
    assert.equal(paid.limit, 2);
    await assertCanCreateBranch(restA);

    await prisma.branch.create({
      data: { restaurantId: restA, code: "A2", name: "A2" },
    });

    const full = await getTenantBranchQuota(restA);
    assert.equal(full.used, 2);
    await assert.rejects(() => assertCanCreateBranch(restA));
    assert.ok(invoiceA);
  });

  it("counts zero add-ons while the subscription is unusable", async () => {
    const quota = await getTenantBranchQuota(restC);
    assert.equal(quota.subscriptionBlocked, true);
    assert.equal(quota.activeAddons, 0);
    assert.equal(quota.limit, 1);
  });
});
