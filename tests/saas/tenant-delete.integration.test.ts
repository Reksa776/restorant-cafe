import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { prisma } from "@/lib/prisma";
import { deleteTenantPermanently } from "@/services/privacy/tenant-delete.service";
import { resetTenantDeleteThrottleForTests } from "@/lib/tenant-delete-throttle";

// ============================================================
// PERMANENT TENANT DELETE (Super Admin clean-up)
//
// Proves against a real Prisma/MariaDB schema:
//   1. a non-SUPER_ADMIN actor is rejected with 403 and nothing is deleted;
//   2. a wrong confirmSlug is rejected with 400 and the tenant survives;
//   3. a wrong SUPER_ADMIN password is rejected without touching data;
//   4. the correct slug + password removes the tenant AND every related row
//      (orders/menu/branches/staff/feature overrides/invoices), writes a
//      PlatformAuditLog record, leaves tenant B untouched, and detaches —
//      never deletes — a platform SUPER_ADMIN linked to the tenant.
// ============================================================

const tag = `TenantDelete${Date.now()}`;
const PASSWORD = "SuperAdminPass-123";

let restA = "";
let restB = "";
let branchA = "";
let branchB = "";
let actorId = "";
let tenantSuperId = "";
let ownerAId = "";
let staffAId = "";
let ownerBId = "";
let productAId = "";
let orderAId = "";
let orderBId = "";
let invoiceAId = "";
let uploadDir = "";
let imagePath = "";

before(async () => {
  process.env.STORAGE_DRIVER = "local";
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "tenant-delete-uploads-"));
  process.env.PRODUCT_UPLOAD_DIR = uploadDir;
  resetTenantDeleteThrottleForTests();

  const passwordHash = await bcrypt.hash(PASSWORD, 10);

  const [a, b] = await Promise.all([
    prisma.restaurant.create({
      data: {
        slug: `${tag}-a`.toLowerCase(),
        name: `${tag} A`,
        email: `${tag.toLowerCase()}-a@test.local`,
      },
    }),
    prisma.restaurant.create({
      data: {
        slug: `${tag}-b`.toLowerCase(),
        name: `${tag} B`,
        email: `${tag.toLowerCase()}-b@test.local`,
      },
    }),
  ]);
  restA = a.id;
  restB = b.id;

  const [brA, brB] = await Promise.all([
    prisma.branch.create({
      data: { restaurantId: restA, code: "A1", name: "Cabang A" },
    }),
    prisma.branch.create({
      data: { restaurantId: restB, code: "B1", name: "Cabang B" },
    }),
  ]);
  branchA = brA.id;
  branchB = brB.id;

  const [actor, tenantSuper, ownerA, staffA, ownerB] = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: null,
        name: "Platform Actor",
        email: `${tag.toLowerCase()}-actor@test.local`,
        password: passwordHash,
        role: "SUPER_ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Tenant Super",
        email: `${tag.toLowerCase()}-super@test.local`,
        password: passwordHash,
        role: "SUPER_ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Owner A",
        email: `${tag.toLowerCase()}-owner-a@test.local`,
        password: "x",
        role: "ADMIN",
        avatarUrl: `/uploads/avatars/${ownerAId}/avatar.png`,
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Kasir A",
        email: `${tag.toLowerCase()}-staff-a@test.local`,
        password: "x",
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restB,
        name: "Owner B",
        email: `${tag.toLowerCase()}-owner-b@test.local`,
        password: "x",
        role: "ADMIN",
      },
    }),
  ]);
  actorId = actor.id;
  tenantSuperId = tenantSuper.id;
  ownerAId = ownerA.id;
  staffAId = staffA.id;
  ownerBId = ownerB.id;

  // The avatar URL is scoped to the final owner id; write it back so the
  // deletion fixture has a legitimate tenant avatar reference.
  await prisma.user.update({
    where: { id: ownerAId },
    data: { avatarUrl: `/uploads/avatars/${ownerAId}/avatar.png` },
  });

  // --- Tenant A menu + branch inventory --------------------------------
  const categoryA = await prisma.category.create({
    data: { restaurantId: restA, name: "Makanan" },
  });
  const productA = await prisma.product.create({
    data: {
      restaurantId: restA,
      categoryId: categoryA.id,
      name: "Nasi Uji",
      price: 25000,
      imageUrl: `/uploads/products/${restA}/foto-produk.png`,
    },
  });
  productAId = productA.id;

  imagePath = path.join(uploadDir, restA, "foto-produk.png");
  await fs.mkdir(path.dirname(imagePath), { recursive: true });
  await fs.writeFile(imagePath, Buffer.from("tenant-a-product-image"));

  await prisma.branchProduct.create({
    data: { branchId: branchA, productId: productA.id, stock: 10 },
  });

  const supplierA = await prisma.supplier.create({
    data: { restaurantId: restA, name: "Pemasok A" },
  });
  const ingredientA = await prisma.ingredient.create({
    data: { restaurantId: restA, name: "Beras A", baseUnit: "GRAM" },
  });
  await prisma.branchIngredient.create({
    data: { branchId: branchA, ingredientId: ingredientA.id, stock: 5000 },
  });
  const recipeA = await prisma.recipe.create({
    data: { restaurantId: restA, productId: productA.id },
  });
  await prisma.recipeItem.create({
    data: {
      recipeId: recipeA.id,
      ingredientId: ingredientA.id,
      quantity: 150,
      unit: "GRAM",
    },
  });

  const purchaseA = await prisma.purchase.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      supplierId: supplierA.id,
      status: "RECEIVED",
      total: 100000,
    },
  });
  await prisma.purchaseItem.create({
    data: {
      purchaseId: purchaseA.id,
      productId: productA.id,
      quantity: 1,
      unitCost: 100000,
      lineTotal: 100000,
    },
  });
  await prisma.purchaseIngredient.create({
    data: {
      purchaseId: purchaseA.id,
      ingredientId: ingredientA.id,
      quantity: 1000,
      unit: "GRAM",
      unitCost: 100,
      lineTotal: 100000,
    },
  });
  await prisma.stockMovement.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      productId: productA.id,
      type: "IN",
      quantity: 10,
      balanceAfter: 10,
      userId: staffAId,
    },
  });
  await prisma.ingredientStockMovement.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      ingredientId: ingredientA.id,
      type: "IN",
      quantity: 5000,
      balanceAfter: 5000,
      userId: staffAId,
    },
  });

  // --- Tenant A order graph --------------------------------------------
  const customerA = await prisma.customer.create({
    data: { restaurantId: restA, name: "Pelanggan A", phone: "081200000011" },
  });
  const orderA = await prisma.order.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      orderNumber: `${tag}-OA`,
      customerId: customerA.id,
      status: "COMPLETED",
      paymentStatus: "PAID",
      subtotal: 25000,
      grandTotal: 25000,
    },
  });
  orderAId = orderA.id;

  const orderItemA = await prisma.orderItem.create({
    data: {
      orderId: orderA.id,
      productId: productA.id,
      quantity: 1,
      unitPrice: 25000,
      totalPrice: 25000,
    },
  });
  await prisma.orderItemCostSnapshot.create({
    data: {
      restaurantId: restA,
      orderId: orderA.id,
      orderItemId: orderItemA.id,
      branchId: branchA,
      productId: productA.id,
      quantity: 1,
      hppUnit: 10000,
      hppTotal: 10000,
      status: "SNAPSHOTTED",
    },
  });
  await prisma.orderStatusHistory.create({
    data: {
      orderId: orderA.id,
      status: "COMPLETED",
      changedBy: staffAId,
    },
  });

  const shiftA = await prisma.cashierShift.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      userId: staffAId,
      shiftNumber: `${tag}-S1`,
      openingCash: 100000,
      status: "CLOSED",
      closedAt: new Date(),
    },
  });
  await prisma.shiftOverride.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      shiftId: shiftA.id,
      requestedByCashierId: staffAId,
      reason: "Selisih laci uji",
    },
  });

  const paymentA = await prisma.payment.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      orderId: orderA.id,
      shiftId: shiftA.id,
      status: "PAID",
      amount: 25000,
      method: "CASH",
      paidAt: new Date(),
    },
  });
  await prisma.paymentTransaction.create({
    data: {
      paymentId: paymentA.id,
      provider: "CASH",
      type: "PAYMENT",
      status: "SUCCESS",
      amount: 25000,
    },
  });
  const refundA = await prisma.refund.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      orderId: orderA.id,
      paymentId: paymentA.id,
      shiftId: shiftA.id,
      amount: 5000,
      reason: "Refund uji",
      refundMethod: "CASH",
      requestedByCashierId: staffAId,
      status: "APPROVED",
      approvedByAdminId: ownerAId,
    },
  });
  await prisma.refundItem.create({
    data: {
      refundId: refundA.id,
      orderItemId: orderItemA.id,
      quantity: 1,
      amount: 5000,
      reversedCogs: 2000,
    },
  });
  await prisma.cancellationRequest.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      orderId: orderA.id,
      reason: "Batal uji",
      requestedByCashierId: staffAId,
    },
  });
  await prisma.orderShipment.create({
    data: {
      restaurantId: restA,
      orderId: orderA.id,
      provider: "MOCK",
      courierCode: "MOCK",
      serviceType: "INSTANT",
      status: "DELIVERED",
    },
  });

  await prisma.attendance.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      userId: staffAId,
      workDate: new Date(new Date().toISOString().slice(0, 10)),
      status: "PRESENT",
    },
  });

  // --- Tenant A payroll (rate card + finalized-looking snapshot) -----------
  await prisma.staffCompensation.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      userId: staffAId,
      scheme: "MONTHLY",
      baseRate: 3_100_000,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    },
  });
  await prisma.payrollRun.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      periodStart: new Date("2026-01-01T00:00:00.000Z"),
      periodEnd: new Date("2026-01-31T00:00:00.000Z"),
      status: "FINALIZED",
      items: [],
      createdByUserId: ownerAId,
      finalizedByUserId: ownerAId,
      finalizedAt: new Date(),
    },
  });

  // --- Tenant A accounting ---------------------------------------------
  const expenseCategoryA = await prisma.expenseCategory.create({
    data: { restaurantId: restA, name: "Operasional" },
  });
  await prisma.expense.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      categoryId: expenseCategoryA.id,
      amount: 50000,
      spentAt: new Date(),
      method: "CASH",
      createdByUserId: ownerAId,
    },
  });

  // --- Tenant A SaaS / entitlement / settings --------------------------
  await prisma.restaurantSettings.create({
    data: {
      restaurantId: restA,
      siteName: `${tag} A`,
      logoUrl: `/uploads/branding/${restA}/logo.png`,
    },
  });
  await prisma.restaurantSubscription.create({
    data: {
      restaurantId: restA,
      planCode: "PRO",
      status: "ACTIVE",
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  const invoiceA = await prisma.saasInvoice.create({
    data: {
      invoiceNumber: `INV-${tag}-A`,
      restaurantId: restA,
      type: "RENEWAL",
      targetPlanCode: "PRO",
      billingCycle: "MONTHLY",
      amount: 169000,
      status: "PAID",
      paidAt: new Date(),
    },
  });
  invoiceAId = invoiceA.id;
  await prisma.saaSSubscriptionTransaction.create({
    data: {
      invoiceNumber: `SUB-${tag}-A`,
      restaurantId: restA,
      planName: "Pro",
      billingCycle: "MONTHLY",
      amount: 169000,
      status: "PAID",
      paidAt: new Date(),
      periodStart: new Date(),
      periodEnd: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  await prisma.restaurantFeatureOverride.create({
    data: {
      restaurantId: restA,
      featureKey: "customBranding",
      mode: "FORCE_ON",
      note: "Uji hapus",
    },
  });

  const walletA = await prisma.restaurantWallet.create({
    data: { restaurantId: restA, availableBalance: 10000 },
  });
  await prisma.walletLedger.create({
    data: {
      restaurantId: restA,
      restaurantWalletId: walletA.id,
      type: "ORDER_CREDIT",
      amount: 10000,
      balanceAfter: 10000,
      description: "Kredit uji",
    },
  });
  await prisma.withdrawalRequest.create({
    data: {
      withdrawalCode: `WD-${tag}-A`,
      restaurantId: restA,
      restaurantWalletId: walletA.id,
      amount: 10000,
      feeAmount: 0,
      netAmount: 10000,
      bankName: "BCA",
      bankAccountNumber: "1234567890",
      bankAccountHolder: "Owner A",
      status: "PENDING",
    },
  });

  // --- Tenant A non-relational rows ------------------------------------
  await prisma.auditLog.create({
    data: {
      restaurantId: restA,
      userId: ownerAId,
      action: "TEST_SEED",
      entityType: "Restaurant",
      entityId: restA,
    },
  });
  await prisma.reservation.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      code: `${tag}-R1`,
      guestName: "Tamu A",
      guestPhone: "081200000012",
      partySize: 2,
      reservationDate: new Date(new Date().toISOString().slice(0, 10)),
      startMinutes: 720,
    },
  });
  await prisma.notification.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      type: "ORDER_RECEIVED",
      title: "Pesanan baru",
      message: "Uji hapus tenant",
    },
  });
  await prisma.whatsAppMessage.create({
    data: {
      restaurantId: restA,
      direction: "OUTGOING",
      from: "081200000000",
      content: "Uji hapus tenant",
    },
  });
  await prisma.whatsAppSession.create({
    data: {
      restaurantId: restA,
      sessionId: `${tag}-wa`,
      status: "CONNECTED",
    },
  });

  // --- Tenant B stays alive --------------------------------------------
  const categoryB = await prisma.category.create({
    data: { restaurantId: restB, name: "Makanan B" },
  });
  const productB = await prisma.product.create({
    data: {
      restaurantId: restB,
      categoryId: categoryB.id,
      name: "Nasi B",
      price: 30000,
    },
  });
  const customerB = await prisma.customer.create({
    data: { restaurantId: restB, name: "Pelanggan B", phone: "081200000021" },
  });
  const orderB = await prisma.order.create({
    data: {
      restaurantId: restB,
      branchId: branchB,
      orderNumber: `${tag}-OB`,
      customerId: customerB.id,
      subtotal: 30000,
      grandTotal: 30000,
    },
  });
  orderBId = orderB.id;
  assert.ok(productB && productAId);
});

after(async () => {
  resetTenantDeleteThrottleForTests();

  // A is gone; clean B explicitly (it was intentionally left untouched).
  if (restB) {
    await prisma.order.deleteMany({ where: { restaurantId: restB } });
    await prisma.customer.deleteMany({ where: { restaurantId: restB } });
    await prisma.product.deleteMany({ where: { restaurantId: restB } });
    await prisma.category.deleteMany({ where: { restaurantId: restB } });
    await prisma.user.deleteMany({ where: { restaurantId: restB } });
    await prisma.branch.deleteMany({ where: { restaurantId: restB } });
    await prisma.restaurant.deleteMany({ where: { id: restB } });
  }

  await prisma.platformAuditLog.deleteMany({
    where: {
      OR: [
        { restaurantId: { in: [restA, restB].filter(Boolean) } },
        { entityId: { in: [restA, restB].filter(Boolean) } },
      ],
    },
  });
  await prisma.user.deleteMany({
    where: { id: { in: [actorId, tenantSuperId, ownerBId].filter(Boolean) } },
  });

  if (uploadDir) {
    await fs.rm(uploadDir, { recursive: true, force: true });
  }
  delete process.env.PRODUCT_UPLOAD_DIR;

  await prisma.$disconnect();
});

describe("Permanent tenant delete integration", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && restB && branchA && branchB);
  });

  it("rejects a non-SUPER_ADMIN actor with 403 and keeps the tenant", async () => {
    await assert.rejects(
      () =>
        deleteTenantPermanently({
          restaurantId: restA,
          actorUserId: ownerAId,
          confirmSlug: `${tag}-a`.toLowerCase(),
          password: PASSWORD,
        }),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { statusCode?: number }).statusCode === 403
    );

    assert.ok(await prisma.restaurant.findUnique({ where: { id: restA } }));
    assert.equal(await prisma.order.count({ where: { restaurantId: restA } }), 1);
  });

  it("rejects a mismatched confirmSlug with 400 and keeps the tenant", async () => {
    await assert.rejects(
      () =>
        deleteTenantPermanently({
          restaurantId: restA,
          actorUserId: actorId,
          confirmSlug: "slug-yang-salah",
          password: PASSWORD,
        }),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { statusCode?: number }).statusCode === 400 &&
        (error as { code?: string }).code === "VALIDATION_ERROR"
    );

    assert.ok(await prisma.restaurant.findUnique({ where: { id: restA } }));
    assert.equal(await prisma.branch.count({ where: { restaurantId: restA } }), 1);
  });

  it("rejects a wrong SUPER_ADMIN password with INVALID_PASSWORD and touches nothing", async () => {
    await assert.rejects(
      () =>
        deleteTenantPermanently({
          restaurantId: restA,
          actorUserId: actorId,
          confirmSlug: `${tag}-a`.toLowerCase(),
          password: "password-salah",
        }),
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        (error as { statusCode?: number }).statusCode === 403 &&
        (error as { code?: string }).code === "INVALID_PASSWORD"
    );

    assert.ok(await prisma.restaurant.findUnique({ where: { id: restA } }));
    assert.equal(await prisma.product.count({ where: { restaurantId: restA } }), 1);
    assert.equal(await prisma.user.count({ where: { restaurantId: restA } }), 3);
  });

  it("deletes tenant A with all relations, audits it, and leaves tenant B intact", async () => {
    const result = await deleteTenantPermanently({
      restaurantId: restA,
      actorUserId: actorId,
      confirmSlug: `${tag}-a`.toLowerCase(),
      password: PASSWORD,
    });

    assert.equal(result.tenantId, restA);
    assert.equal(result.detachedPlatformUsers, 1);
    assert.equal(result.counts.orders, 1);
    assert.equal(result.counts.orderItems, 1);
    assert.equal(result.counts.payments, 1);
    assert.equal(result.counts.products, 1);
    assert.equal(result.counts.branches, 1);
    assert.equal(result.counts.users, 3);
    assert.equal(result.counts.customers, 1);
    assert.equal(result.counts.featureOverrides, 1);
    assert.equal(result.counts.saasInvoices, 1);
    assert.equal(result.counts.reservations, 1);
    assert.equal(result.counts.payrollRuns, 1);
    assert.equal(result.counts.staffCompensations, 1);

    // Tenant row and every related row are gone.
    assert.equal(
      await prisma.restaurant.findUnique({ where: { id: restA } }),
      null
    );
    assert.equal(
      await prisma.order.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(
      await prisma.product.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(
      await prisma.branch.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(await prisma.user.count({ where: { restaurantId: restA } }), 0);
    assert.equal(
      await prisma.restaurantFeatureOverride.count({
        where: { restaurantId: restA },
      }),
      0
    );
    assert.equal(
      await prisma.saasInvoice.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(
      await prisma.reservation.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(
      await prisma.auditLog.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(
      await prisma.payrollRun.count({ where: { restaurantId: restA } }),
      0
    );
    assert.equal(
      await prisma.staffCompensation.count({ where: { restaurantId: restA } }),
      0
    );

    // Platform audit survives (no FK) and records what was removed.
    const audit = await prisma.platformAuditLog.findFirst({
      where: {
        action: "TENANT_PERMANENTLY_DELETED",
        restaurantId: restA,
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit);
    assert.equal(audit.actorId, actorId);
    assert.equal(audit.entityType, "Restaurant");
    assert.equal(audit.entityId, restA);
    const details = audit.details as {
      tenantId: string;
      slug: string;
      name: string;
      detachedPlatformUsers: number;
      counts: { orders: number; products: number; branches: number };
    };
    assert.equal(details.tenantId, restA);
    assert.equal(details.slug, `${tag}-a`.toLowerCase());
    assert.equal(details.name, `${tag} A`);
    assert.equal(details.detachedPlatformUsers, 1);
    assert.equal(details.counts.orders, 1);
    assert.equal(details.counts.products, 1);
    assert.equal(details.counts.branches, 1);

    // The platform SUPER_ADMIN linked to A is detached, never deleted.
    const tenantSuper = await prisma.user.findUnique({
      where: { id: tenantSuperId },
    });
    assert.ok(tenantSuper);
    assert.equal(tenantSuper.restaurantId, null);
    assert.equal(tenantSuper.role, "SUPER_ADMIN");
    assert.equal(tenantSuper.isActive, true);

    // The acting platform account itself is untouched.
    const actor = await prisma.user.findUnique({ where: { id: actorId } });
    assert.ok(actor);
    assert.equal(actor.restaurantId, null);
    assert.equal(actor.role, "SUPER_ADMIN");

    // Tenant A's owner/staff are gone; tenant B is fully intact.
    assert.equal(
      await prisma.user.findUnique({ where: { id: ownerAId } }),
      null
    );
    assert.equal(
      await prisma.user.findUnique({ where: { id: staffAId } }),
      null
    );
    assert.ok(await prisma.restaurant.findUnique({ where: { id: restB } }));
    assert.ok(await prisma.user.findUnique({ where: { id: ownerBId } }));
    assert.equal(await prisma.order.count({ where: { restaurantId: restB } }), 1);
    assert.equal(
      await prisma.product.count({ where: { restaurantId: restB } }),
      1
    );
    assert.equal(
      await prisma.branch.count({ where: { restaurantId: restB } }),
      1
    );
    const orderB = await prisma.order.findUnique({ where: { id: orderBId } });
    assert.equal(Number(orderB?.grandTotal), 30000);

    // Uploaded product image is cleaned up after the DB commit.
    await assert.rejects(() => fs.access(imagePath));
    assert.ok(invoiceAId);
    assert.ok(orderAId);
  });
});
