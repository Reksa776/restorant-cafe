import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  createSaasPlan,
  updateSaasPlan,
} from "@/lib/super-admin-saas";
import {
  getPublicPlans,
  priceFromCatalog,
  resolvePlanCatalog,
} from "@/services/saas/plan-catalog.service";

// ============================================================
// HARGA CORET PAKET (display-only compare-at price).
//
// Proves:
//   1. a strike price must be a positive integer STRICTLY greater than the
//      active price of the same cycle (monthly vs monthly, yearly vs yearly);
//   2. null/omitted is valid and clears/leaves the field;
//   3. editing a plan without touch  strike fields preserves them AND the
//      feature/entitlement list;
//   4. only SUPER_ADMIN may write the plan catalog;
//   5. the billing price resolver keeps using the ACTIVE price — the strike
//      price never reaches checkout/invoice/proration.
// ============================================================

const tag = `Strike${Date.now()}`;
const CODE = `STRK${Date.now().toString(36).toUpperCase()}`;
const SECOND_CODE = `${CODE}X`;

let restA = "";
let superAdminId = "";
let tenantAdminId = "";
let planId = "";
let secondPlanId = "";

const FEATURES = [
  { key: "payroll", label: "Payroll & Gaji Staf", included: true },
  { key: "attendancePin", label: "Absensi PIN Staf", included: true },
  { key: "attendanceFace", label: "Absensi Wajah", included: false },
];

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

function statusCode(error: unknown): number | undefined {
  return (error as { statusCode?: number } | null)?.statusCode;
}

before(async () => {
  const passwordHash = await bcrypt.hash("TestPass-123", 10);
  const restaurant = await prisma.restaurant.create({
    data: {
      slug: `${tag}-a`.toLowerCase(),
      name: `${tag} A`,
      email: `${tag.toLowerCase()}-a@test.local`,
    },
  });
  restA = restaurant.id;

  const users = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: null,
        name: "Platform Owner",
        email: `${tag.toLowerCase()}-super@test.local`,
        password: passwordHash,
        role: "SUPER_ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Tenant Admin",
        email: `${tag.toLowerCase()}-admin@test.local`,
        password: passwordHash,
        role: "ADMIN",
      },
    }),
  ]);
  superAdminId = users[0].id;
  tenantAdminId = users[1].id;
});

after(async () => {
  const plans = [planId, secondPlanId].filter(Boolean);
  await prisma.platformAuditLog.deleteMany({
    where: { entityId: { in: plans } },
  });
  await prisma.saaSPlan.deleteMany({
    where: { code: { in: [CODE, SECOND_CODE] } },
  });
  const restaurants = [restA].filter(Boolean);
  await prisma.user.deleteMany({ where: { email: { contains: tag.toLowerCase() } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("Plan strike price", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(superAdminId && tenantAdminId);
  });

  it("accepts a plan without strike prices (null / omitted)", async () => {
    const plan = await createSaasPlan(
      {
        code: SECOND_CODE,
        name: "Strike Test Plain",
        monthlyPrice: 100_000,
        yearlyPrice: 1_000_000,
        features: FEATURES,
      },
      superAdminId
    );
    secondPlanId = plan.id;
    assert.equal(plan.monthlyStrikePrice, null);
    assert.equal(plan.yearlyStrikePrice, null);
  });

  it("rejects a strike price that is not strictly above the active price", async () => {
    for (const strike of [100_000, 90_000, 0, -5_000]) {
      await assert.rejects(
        () =>
          createSaasPlan(
            {
              code: CODE,
              name: "Strike Test",
              monthlyPrice: 100_000,
              yearlyPrice: 1_000_000,
              monthlyStrikePrice: strike,
              features: FEATURES,
            },
            superAdminId
          ),
        (error: unknown) =>
          errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400,
        `monthly strike ${strike} must be refused`
      );
    }

    await assert.rejects(
      () =>
        createSaasPlan(
          {
            code: CODE,
            name: "Strike Test",
            monthlyPrice: 100_000,
            yearlyPrice: 1_000_000,
            yearlyStrikePrice: 1_000_000,
            features: FEATURES,
          },
          superAdminId
        ),
      (error: unknown) =>
        errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400
    );
  });

  it("accepts strike prices above the active price of the same cycle", async () => {
    const plan = await createSaasPlan(
      {
        code: CODE,
        name: "Strike Test",
        monthlyPrice: 100_000,
        yearlyPrice: 1_000_000,
        monthlyStrikePrice: 150_000,
        yearlyStrikePrice: 1_600_000,
        features: FEATURES,
      },
      superAdminId
    );
    planId = plan.id;
    assert.equal(plan.monthlyStrikePrice, 150_000);
    assert.equal(plan.yearlyStrikePrice, 1_600_000);

    const publicPlans = await getPublicPlans();
    const publicPlan = publicPlans.find((row) => row.code === CODE);
    assert.ok(publicPlan, "the plan must be published");
    assert.equal(publicPlan.monthlyStrikePrice, 150_000);
    assert.equal(publicPlan.yearlyStrikePrice, 1_600_000);
  });

  it("rejects any non-SUPER_ADMIN write to the plan catalog", async () => {
    await assert.rejects(
      () =>
        createSaasPlan(
          {
            code: `${CODE}Z`,
            name: "Hijack Plan",
            monthlyPrice: 1,
            yearlyPrice: 1,
            features: FEATURES,
          },
          tenantAdminId
        ),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );

    await assert.rejects(
      () =>
        updateSaasPlan(
          planId,
          { monthlyStrikePrice: 200_000 },
          tenantAdminId
        ),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );
  });

  it("preserves strike prices and entitlements when editing other fields", async () => {
    const before = await prisma.saaSPlan.findUniqueOrThrow({
      where: { id: planId },
      select: { features: true },
    });

    const updated = await updateSaasPlan(
      planId,
      { name: "Strike Test Renamed" },
      superAdminId
    );

    assert.equal(updated.name, "Strike Test Renamed");
    assert.equal(updated.monthlyStrikePrice, 150_000);
    assert.equal(updated.yearlyStrikePrice, 1_600_000);

    const afterRow = await prisma.saaSPlan.findUniqueOrThrow({
      where: { id: planId },
      select: { features: true },
    });
    assert.deepEqual(afterRow.features, before.features);

    const featureKeys = (afterRow.features as Array<{ key?: string }>).map(
      (row) => row.key
    );
    assert.ok(featureKeys.includes("payroll"));
    assert.ok(featureKeys.includes("attendancePin"));
    assert.ok(featureKeys.includes("attendanceFace"));
  });

  it("validates a PATCH strike price against the stored active price", async () => {
    await assert.rejects(
      () =>
        updateSaasPlan(planId, { monthlyStrikePrice: 100_000 }, superAdminId),
      (error: unknown) =>
        errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400
    );
    await assert.rejects(
      () =>
        updateSaasPlan(planId, { yearlyStrikePrice: 999_999 }, superAdminId),
      (error: unknown) =>
        errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400
    );

    const raised = await updateSaasPlan(
      planId,
      { monthlyPrice: 120_000 },
      superAdminId
    );
    // The existing strike still beats the new active price.
    assert.equal(raised.monthlyPrice, 120_000);
    assert.equal(raised.monthlyStrikePrice, 150_000);

    // Raising the active price above the stored strike is refused.
    await assert.rejects(
      () => updateSaasPlan(planId, { monthlyPrice: 200_000 }, superAdminId),
      (error: unknown) =>
        errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400
    );
  });

  it("clears a strike price with null and never uses it for billing", async () => {
    const catalog = await resolvePlanCatalog();
    assert.equal(catalog[CODE].monthlyStrikePrice, 150_000);

    // The exact resolver used by checkout/invoice ignores the strike price.
    assert.equal(priceFromCatalog(catalog, CODE, "MONTHLY"), 120_000);
    assert.equal(priceFromCatalog(catalog, CODE, "YEARLY"), 1_000_000);

    const cleared = await updateSaasPlan(
      planId,
      { monthlyStrikePrice: null, yearlyStrikePrice: null },
      superAdminId
    );
    assert.equal(cleared.monthlyStrikePrice, null);
    assert.equal(cleared.yearlyStrikePrice, null);

    const publicPlans = await getPublicPlans();
    const publicPlan = publicPlans.find((row) => row.code === CODE);
    assert.ok(publicPlan);
    assert.equal(publicPlan.monthlyStrikePrice, null);
    assert.equal(publicPlan.yearlyStrikePrice, null);
  });
});
