import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@/lib/prisma";
import { orderService } from "@/services/order/order.service";
import type { GetOrdersInput } from "@/services/order/order.types";

// ============================================================
// KDS ORDER LOADER
//
// Proves that the query behind the kitchen screen returns ONLY unfinished
// orders (PENDING / CONFIRMED / PROCESSING / READY), ordered longest-waiting
// first (createdAt ASC), and that it can never leak another tenant or another
// branch. `serverTime` is returned so the board's wait timer uses server time.
// ============================================================

const tag = `KdsOrders${Date.now()}`;

let restA = "";
let restB = "";
let branchA1 = "";
let branchA2 = "";
let branchB1 = "";
let customerAId = "";
let customerBId = "";

const KDS_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "READY"] as const;

function kdsInput(): GetOrdersInput {
  return {
    page: 1,
    limit: 100,
    sort: "oldest",
    statuses: [...KDS_STATUSES],
  };
}

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000);

before(async () => {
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

  const [a1, a2, b1] = await Promise.all([
    prisma.branch.create({
      data: { restaurantId: restA, code: "A1", name: "Cabang A1" },
    }),
    prisma.branch.create({
      data: { restaurantId: restA, code: "A2", name: "Cabang A2" },
    }),
    prisma.branch.create({
      data: { restaurantId: restB, code: "B1", name: "Cabang B1" },
    }),
  ]);
  branchA1 = a1.id;
  branchA2 = a2.id;
  branchB1 = b1.id;

  const [custA, custB] = await Promise.all([
    prisma.customer.create({
      data: { restaurantId: restA, name: "Tamu A", phone: `${Date.now()}1` },
    }),
    prisma.customer.create({
      data: { restaurantId: restB, name: "Tamu B", phone: `${Date.now()}2` },
    }),
  ]);
  customerAId = custA.id;
  customerBId = custB.id;

  const base = (restaurantId: string, branchId: string, customerId: string) => ({
    restaurantId,
    branchId,
    customerId,
    subtotal: 10_000,
    grandTotal: 10_000,
  });

  await prisma.order.createMany({
    data: [
      // Branch A1 — active, deliberately inserted out of chronological order.
      {
        ...base(restA, branchA1, customerAId),
        orderNumber: `${tag}-A1-NEW`,
        status: "PROCESSING",
        createdAt: minutesAgo(2),
      },
      {
        ...base(restA, branchA1, customerAId),
        orderNumber: `${tag}-A1-OLD`,
        status: "PENDING",
        createdAt: minutesAgo(25),
      },
      {
        ...base(restA, branchA1, customerAId),
        orderNumber: `${tag}-A1-MID`,
        status: "READY",
        createdAt: minutesAgo(10),
      },
      // Finished / cancelled rows must never reach the kitchen board.
      {
        ...base(restA, branchA1, customerAId),
        orderNumber: `${tag}-A1-DONE`,
        status: "COMPLETED",
        createdAt: minutesAgo(30),
      },
      {
        ...base(restA, branchA1, customerAId),
        orderNumber: `${tag}-A1-CANCELLED`,
        status: "CANCELLED",
        createdAt: minutesAgo(1),
      },
      // Same tenant, other branch.
      {
        ...base(restA, branchA2, customerAId),
        orderNumber: `${tag}-A2-PENDING`,
        status: "PENDING",
        createdAt: minutesAgo(5),
      },
      // Other tenant.
      {
        ...base(restB, branchB1, customerBId),
        orderNumber: `${tag}-B1-PENDING`,
        status: "PENDING",
        createdAt: minutesAgo(40),
      },
    ],
  });
});

after(async () => {
  const restaurants = [restA, restB].filter(Boolean);
  await prisma.order.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.customer.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("KDS order loader", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && restB && branchA1 && branchA2 && branchB1);
  });

  it("returns unfinished orders of ONE tenant branch, oldest first", async () => {
    const result = await orderService.getOrders(kdsInput(), restA, [branchA1]);

    assert.deepEqual(
      result.items.map((order) => order.orderNumber),
      [`${tag}-A1-OLD`, `${tag}-A1-MID`, `${tag}-A1-NEW`],
      "createdAt ASC — longest waiting order first"
    );
    assert.equal(
      result.items.some(
        (order) => order.status === "COMPLETED" || order.status === "CANCELLED"
      ),
      false,
      "finished/cancelled orders must not reach the KDS"
    );
    assert.equal(
      result.items.some((order) => order.branchId !== branchA1),
      false,
      "another branch must never leak"
    );
    assert.equal(
      result.items.some(
        (order) =>
          order.orderNumber.startsWith(`${tag}-A2`) ||
          order.orderNumber.startsWith(`${tag}-B1`)
      ),
      false,
      "another branch / tenant must never leak"
    );
    assert.ok(result.serverTime, "server clock is returned for wait badges");
    assert.ok(
      Math.abs(Date.parse(result.serverTime!) - Date.now()) < 60_000,
      "serverTime is the actual server clock"
    );
  });

  it("scopes to all authorized branches without crossing tenants", async () => {
    const result = await orderService.getOrders(kdsInput(), restA, [
      branchA1,
      branchA2,
    ]);
    const numbers = result.items.map((order) => order.orderNumber);

    assert.equal(numbers[0], `${tag}-A1-OLD`, "globally oldest active first");
    assert.ok(numbers.includes(`${tag}-A2-PENDING`));
    assert.equal(
      numbers.some((n) => n.startsWith(`${tag}-B1`)),
      false,
      "tenant B is never included"
    );
  });
});
