import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  createHardwareAddon,
  getPublicHardwareAddons,
  listHardwareAddons,
  updateHardwareAddon,
} from "@/services/saas/hardware-addon.service";
import { getBranchBillingBreakdown } from "@/services/billing/branch-billing.service";

// ============================================================
// ADD-ON HARDWARE — katalog sekali beli, terpisah dari langganan.
//
// Proves:
//   1. only SUPER_ADMIN (verified in the DB) may write the catalog (403);
//   2. price <= 0 is refused with a 400 validation error;
//   3. the public query returns ONLY isActive rows, ordered by
//      sortOrder ASC (then createdAt ASC);
//   4. hardware never changes the recurring subscription total.
// ============================================================

const tag = `Hw${Date.now()}`;
let restaurantId = "";
let superAdminId = "";
let tenantAdminId = "";
const slugs = [`${tag}-a`, `${tag}-b`, `${tag}-c`].map((slug) =>
  slug.toLowerCase()
);

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}
function statusCode(error: unknown): number | undefined {
  return (error as { statusCode?: number } | null)?.statusCode;
}

before(async () => {
  const passwordHash = await bcrypt.hash("TestPass-123", 10);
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
        restaurantId,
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
  const ids = [restaurantId].filter(Boolean);
  await prisma.hardwareAddon.deleteMany({
    where: { slug: { in: slugs } },
  });
  await prisma.platformAuditLog.deleteMany({
    where: { entityType: "HardwareAddon" },
  });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: ids } },
  });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: ids } } });
  await prisma.user.deleteMany({
    where: { email: { contains: tag.toLowerCase() } },
  });
  await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe("Hardware add-on catalog", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(superAdminId && tenantAdminId);
  });

  it("rejects a non-SUPER_ADMIN writer with 403", async () => {
    await assert.rejects(
      () =>
        createHardwareAddon(
          { name: "Tablet Kasir", price: 2_500_000 },
          tenantAdminId
        ),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );
  });

  it("rejects price <= 0 with a 400 validation error", async () => {
    for (const price of [0, -1, 1.5]) {
      await assert.rejects(
        () =>
          createHardwareAddon(
            { name: "Printer Struk", price, slug: `${tag}-bad` },
            superAdminId
          ),
        (error: unknown) =>
          errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400
      );
    }
  });

  it("creates rows and publishes only active ones, ordered by sortOrder", async () => {
    const second = await createHardwareAddon(
      {
        name: "Printer Struk",
        slug: slugs[0],
        price: 1_200_000,
        unitLabel: "unit",
        sortOrder: 20,
      },
      superAdminId
    );
    await createHardwareAddon(
      {
        name: "Tablet Kasir",
        slug: slugs[1],
        price: 3_500_000,
        unitLabel: "unit",
        sortOrder: 10,
      },
      superAdminId
    );
    await createHardwareAddon(
      {
        name: "Laci Uang (nonaktif)",
        slug: slugs[2],
        price: 900_000,
        isActive: false,
        sortOrder: 0,
      },
      superAdminId
    );

    const publicRows = await getPublicHardwareAddons();
    const ours = publicRows.filter((row) => slugs.includes(row.slug));
    assert.equal(ours.length, 2);
    assert.deepEqual(
      ours.map((row) => row.slug),
      [slugs[1], slugs[0]]
    );
    assert.ok(ours.every((row) => row.isActive));

    const all = (await listHardwareAddons()).filter((row) =>
      slugs.includes(row.slug)
    );
    assert.equal(all.length, 3);
    assert.ok(second.id);

    await updateHardwareAddon(second.id, { price: 1_300_000 }, superAdminId);
    const updated = await prisma.hardwareAddon.findUniqueOrThrow({
      where: { id: second.id },
    });
    assert.equal(updated.price, 1_300_000);
  });

  it("stays outside the recurring subscription total", async () => {
    const before = await getBranchBillingBreakdown(restaurantId);
    await createHardwareAddon(
      {
        name: "Kiosk Stand",
        slug: `${tag}-d`,
        price: 750_000,
      },
      superAdminId
    );
    const after = await getBranchBillingBreakdown(restaurantId);
    slugs.push(`${tag}-d`.toLowerCase());

    assert.equal(after.totalRecurring, before.totalRecurring);
    assert.equal(after.baseAmount, before.baseAmount);
    assert.equal(after.extraBranchAmount, before.extraBranchAmount);
  });
});
