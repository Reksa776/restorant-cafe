import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@/lib/prisma";
import { billingService } from "@/services/billing/billing.service";
import {
  assertCanCreateBranch,
  assertCanCreateStaff,
} from "@/services/billing/plan-guard.service";
import { processSaasBillingLifecycle } from "@/services/billing/subscription-lifecycle.service";
import { checkDatabaseHealth } from "@/services/health/health.service";
import {
  buildTenantExport,
  closeTenant,
} from "@/services/privacy/tenant-data.service";

// ============================================================
// SaaS readiness integration suite (isolated test DB only)
//
// Proves the behaviors that need a real Prisma transaction:
//   - webhook amount mismatch is rejected + audited, idempotency preserved;
//   - an EXPIRED subscription blocks new branches and staff;
//   - the lifecycle cron downgrades a past-grace tenant without deleting data;
//   - /api/health's probe succeeds on the real connection;
//   - tenant export works and close anonymizes PII but keeps order totals.
// ============================================================

const tag = `SaaS${Date.now()}`;
let restA = "";
let restB = "";
let restC = "";
let branchA = "";
let branchB = "";
let branchC = "";
let userA = "";
let userB = "";
let userC = "";
let customerA = "";
let customerB = "";
let customerC = "";
let orderB = "";
let orderC = "";
let invoiceA = "";
let invoiceC = "";
let subC = "";

before(async () => {
  process.env.EMAIL_PROVIDER = "outbox";
  process.env.EMAIL_OUTBOX_DIR = "/tmp/resto-saas-test-outbox";

  const a = await prisma.restaurant.create({
    data: { slug: `${tag}-a`.toLowerCase(), name: `${tag} A` },
  });
  const b = await prisma.restaurant.create({
    data: {
      slug: `${tag}-b`.toLowerCase(),
      name: `${tag} B`,
      email: `${tag.toLowerCase()}-b@test.local`,
      phone: "081200000002",
      address: "Jl Rahasia 2",
    },
  });
  const c = await prisma.restaurant.create({
    data: { slug: `${tag}-c`.toLowerCase(), name: `${tag} C` },
  });
  restA = a.id;
  restB = b.id;
  restC = c.id;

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

  const users = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Owner A",
        email: `${tag.toLowerCase()}-a@test.local`,
        password: "x",
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restB,
        name: "Owner B",
        email: `${tag.toLowerCase()}-b@test.local`,
        password: "x",
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restC,
        name: "Owner C",
        email: `${tag.toLowerCase()}-c@test.local`,
        password: "x",
        role: "ADMIN",
      },
    }),
  ]);
  userA = users[0].id;
  userB = users[1].id;
  userC = users[2].id;

  const customers = await Promise.all([
    prisma.customer.create({
      data: {
        restaurantId: restA,
        name: "Pelanggan A",
        phone: "081200000001",
      },
    }),
    prisma.customer.create({
      data: {
        restaurantId: restB,
        name: "Budi Rahasia",
        phone: "081200000003",
        email: "budi@test.local",
      },
    }),
    prisma.customer.create({
      data: {
        restaurantId: restC,
        name: "Pelanggan C",
        phone: "081200000004",
      },
    }),
  ]);
  customerA = customers[0].id;
  customerB = customers[1].id;
  customerC = customers[2].id;

  const orderRows = await Promise.all([
    prisma.order.create({
      data: {
        restaurantId: restA,
        branchId: branchA,
        orderNumber: `${tag}-OA`,
        customerId: customerA,
        subtotal: 100000,
        grandTotal: 100000,
      },
    }),
    prisma.order.create({
      data: {
        restaurantId: restB,
        branchId: branchB,
        orderNumber: `${tag}-OB`,
        customerId: customerB,
        subtotal: 200000,
        grandTotal: 200000,
        deliveryAddress: "Jl Rahasia 9",
        notes: "catatan PII",
      },
    }),
    prisma.order.create({
      data: {
        restaurantId: restC,
        branchId: branchC,
        orderNumber: `${tag}-OC`,
        customerId: customerC,
        subtotal: 300000,
        grandTotal: 300000,
      },
    }),
  ]);
  orderB = orderRows[1].id;
  orderC = orderRows[2].id;

  const subs = await Promise.all([
    prisma.restaurantSubscription.create({
      data: {
        restaurantId: restA,
        planCode: "STARTER",
        status: "EXPIRED",
        currentPeriodEnd: new Date(Date.now() + 7 * 86_400_000),
      },
    }),
    prisma.restaurantSubscription.create({
      data: {
        restaurantId: restC,
        planCode: "PRO",
        status: "ACTIVE",
        extraBranchesCount: 2,
        currentPeriodEnd: new Date(Date.now() - 5 * 86_400_000),
      },
    }),
  ]);
  subC = subs[1].id;

  const invoices = await Promise.all([
    prisma.saasInvoice.create({
      data: {
        invoiceNumber: `INV-${tag}-A`,
        restaurantId: restA,
        type: "PLAN_UPGRADE",
        targetPlanCode: "PRO",
        billingCycle: "MONTHLY",
        amount: 169000,
        status: "PENDING",
        externalRef: `IPAYMU-${tag}-A`,
      },
    }),
    prisma.saasInvoice.create({
      data: {
        invoiceNumber: `INV-${tag}-C`,
        restaurantId: restC,
        type: "RENEWAL",
        targetPlanCode: "PRO",
        billingCycle: "MONTHLY",
        amount: 169000,
        status: "PENDING",
        externalRef: `IPAYMU-${tag}-C`,
        createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
      },
    }),
  ]);
  invoiceA = invoices[0].id;
  invoiceC = invoices[1].id;

  await prisma.auditLog.create({
    data: {
      restaurantId: restB,
      userId: userB,
      action: "TEST_SEED",
      entityType: "Restaurant",
      entityId: restB,
    },
  });
});

after(async () => {
  const restaurants = [restA, restB, restC].filter(Boolean);
  await prisma.auditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.saasInvoice.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.order.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.customer.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.user.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.branch.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  // Close the Prisma pool so the node:test process exits cleanly.
  await prisma.$disconnect();
});

describe("SaaS readiness integration", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
  });

  it("blocks branch and staff creation for an EXPIRED subscription", async () => {
    await assert.rejects(
      () => assertCanCreateBranch(restA),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { code?: string }).code === "UPGRADE_REQUIRED"
    );
    await assert.rejects(
      () => assertCanCreateStaff(restA),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { code?: string }).code === "UPGRADE_REQUIRED"
    );
    assert.equal(await prisma.branch.count({ where: { restaurantId: restA } }), 1);
  });

  it("rejects a webhook whose paid amount differs from the invoice and audits it", async () => {
    await assert.rejects(
      () =>
        billingService.handleWebhook({
          invoiceNumber: `INV-${tag}-A`,
          externalRef: `IPAYMU-${tag}-A`,
          status: "SUCCESS",
          amount: 1000,
        }),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { statusCode?: number }).statusCode === 400
    );

    const invoice = await prisma.saasInvoice.findUniqueOrThrow({
      where: { id: invoiceA },
    });
    assert.equal(invoice.status, "PENDING");

    const audit = await prisma.auditLog.findFirst({
      where: {
        restaurantId: restA,
        action: "SAAS_WEBHOOK_AMOUNT_MISMATCH",
        entityId: invoiceA,
      },
    });
    assert.ok(audit);
    assert.equal((audit.details as { expectedAmount: number }).expectedAmount, 169000);
    assert.equal((audit.details as { receivedAmount: number }).receivedAmount, 1000);
  });

  it("settles the invoice for the exact amount and is idempotent", async () => {
    const paid = await billingService.handleWebhook({
      invoiceNumber: `INV-${tag}-A`,
      externalRef: `IPAYMU-${tag}-A`,
      status: "SUCCESS",
      amount: 169000,
    });
    assert.ok(paid);
    assert.equal(paid.status, "PAID");

    const sub = await prisma.restaurantSubscription.findUniqueOrThrow({
      where: { restaurantId: restA },
    });
    assert.equal(sub.planCode, "PRO");
    assert.equal(sub.status, "ACTIVE");

    // Re-delivery: already PAID → no double entitlement/receipt.
    const again = await billingService.handleWebhook({
      invoiceNumber: `INV-${tag}-A`,
      externalRef: `IPAYMU-${tag}-A`,
      status: "SUCCESS",
      amount: 1,
    });
    assert.ok(again);
    assert.equal(again.status, "PAID");
    const subAfter = await prisma.restaurantSubscription.findUniqueOrThrow({
      where: { restaurantId: restA },
    });
    assert.equal(subAfter.extraBranchesCount, sub.extraBranchesCount);
  });

  it("downgrades a past-grace tenant and expires stale invoices without deleting data", async () => {
    const beforeCount = await prisma.order.count({ where: { restaurantId: restC } });
    const result = await processSaasBillingLifecycle({
      now: new Date(),
      graceDays: 3,
      invoiceExpiryHours: 24,
    });

    const sub = await prisma.restaurantSubscription.findUniqueOrThrow({
      where: { id: subC },
    });
    assert.equal(sub.status, "EXPIRED");
    assert.equal(sub.planCode, "STARTER");
    assert.equal(sub.extraBranchesCount, 0);

    const staleInvoice = await prisma.saasInvoice.findUniqueOrThrow({
      where: { id: invoiceC },
    });
    assert.equal(staleInvoice.status, "EXPIRED");

    assert.equal(
      await prisma.order.count({ where: { restaurantId: restC } }),
      beforeCount
    );
    assert.ok(result.subscriptions.downgraded >= 1);
    assert.ok(result.invoices.expired >= 1);
  });

  it("reports DB health as up on the live test connection", async () => {
    const health = await checkDatabaseHealth();
    assert.equal(health.ok, true);
  });

  it("exports tenant data and anonymizes PII on close while preserving totals", async () => {
    const exported = await buildTenantExport(restB);
    assert.equal(exported.restaurant.id, restB);
    assert.equal(exported.counts.customers, 1);
    assert.equal(exported.counts.orders, 1);
    assert.equal(exported.counts.staff, 1);
    assert.ok(exported.counts.audit >= 1);
    assert.equal(exported.customers[0].name, "Budi Rahasia");

    const closed = await closeTenant({
      restaurantId: restB,
      actorUserId: userB,
      reason: "test close",
    });
    assert.equal(closed.deactivatedUsers, 1);
    assert.equal(closed.anonymizedCustomers, 1);
    assert.equal(closed.sanitizedOrders, 1);

    const customer = await prisma.customer.findUniqueOrThrow({
      where: { id: customerB },
    });
    assert.equal(customer.name, "Pelanggan Anonim");
    assert.equal(customer.phone, null);
    assert.equal(customer.email, null);
    assert.equal(customer.isActive, false);

    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderB } });
    assert.equal(Number(order.grandTotal), 200000);
    assert.equal(order.deliveryAddress, null);
    assert.equal(order.notes, null);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userB } });
    assert.equal(user.isActive, false);
    assert.equal(user.sessionVersion, 2);

    const restaurant = await prisma.restaurant.findUniqueOrThrow({
      where: { id: restB },
    });
    assert.equal(restaurant.isActive, false);
    assert.equal(restaurant.phone, null);

    const audit = await prisma.auditLog.findFirst({
      where: { restaurantId: restB, action: "TENANT_CLOSED_ANONYMIZED" },
    });
    assert.ok(audit);

    // Unused fixture ids keep the cleanup explicit and avoid lint noise.
    assert.ok(branchB && customerA && userA && userC && orderC);
  });
});
