import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedContext } from "@/lib/auth-helpers";
import {
  attendanceService,
  workDateOf,
} from "@/services/attendance/attendance.service";

// ============================================================
// ADMIN = MONITORING ONLY
//
// Proves against real rows that the two PIN clock endpoints
// (`POST /api/attendance` → clockInWithPin, `POST /api/attendance/clock-out`
// → clockOutWithPin) reject an ADMIN with 403 ADMIN_MONITORING_ONLY — even
// when the admin has a valid PIN configured — while staff can still clock in
// and the admin can still read the recap/monitoring log.
// ============================================================

const tag = `AttAdminMonitor${Date.now()}`;
const ADMIN_PIN = "4821";
const STAFF_PIN = "7390";
const STAFF2_PIN = "5511";

let restA = "";
let branchA = "";
let adminAId = "";
let cashierAId = "";
let cashier2AId = "";

function adminCtx(): AuthenticatedContext {
  return {
    userId: adminAId,
    restaurantId: restA,
    role: "ADMIN",
    email: null,
    branchIds: [],
    branchScoped: false,
    branchId: null,
  };
}

function staffCtx(userId: string): AuthenticatedContext {
  return {
    userId,
    restaurantId: restA,
    role: "CASHIER",
    email: null,
    branchIds: [branchA],
    branchScoped: true,
    branchId: branchA,
  };
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

function errorStatus(error: unknown): number | undefined {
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

  const branch = await prisma.branch.create({
    data: { restaurantId: restA, code: "A1", name: "Cabang A1" },
  });
  branchA = branch.id;

  const users = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Admin A",
        email: `${tag.toLowerCase()}-admin@test.local`,
        password: passwordHash,
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Kasir A",
        email: `${tag.toLowerCase()}-cashier@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Kasir B",
        email: `${tag.toLowerCase()}-cashier2@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
  ]);
  adminAId = users[0].id;
  cashierAId = users[1].id;
  cashier2AId = users[2].id;

  // The admin HAS a valid PIN at this branch: the rejection must come from the
  // role guard, not from a missing/mismatched PIN.
  await prisma.attendancePin.createMany({
    data: [
      {
        restaurantId: restA,
        branchId: branchA,
        userId: adminAId,
        pinHash: await bcrypt.hash(ADMIN_PIN, 12),
      },
      {
        restaurantId: restA,
        branchId: branchA,
        userId: cashierAId,
        pinHash: await bcrypt.hash(STAFF_PIN, 12),
      },
      {
        restaurantId: restA,
        branchId: branchA,
        userId: cashier2AId,
        pinHash: await bcrypt.hash(STAFF2_PIN, 12),
      },
    ],
  });

  // Cashier A already has today's closed row → recap has data to read.
  await prisma.attendance.create({
    data: {
      restaurantId: restA,
      branchId: branchA,
      userId: cashierAId,
      workDate: workDateOf(),
      clockInAt: new Date(Date.now() - 2 * 60 * 60_000),
      clockOutAt: new Date(Date.now() - 60 * 60_000),
      status: "PRESENT",
    },
  });
});

after(async () => {
  const restaurants = [restA].filter(Boolean);
  await prisma.auditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.attendance.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.attendancePin.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.user.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("Attendance — ADMIN is monitoring only", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && branchA && adminAId);
  });

  it("rejects ADMIN clock-in with 403 ADMIN_MONITORING_ONLY and writes nothing", async () => {
    await assert.rejects(
      () => attendanceService.clockInWithPin(adminCtx(), { pin: ADMIN_PIN }),
      (error: unknown) =>
        errorCode(error) === "ADMIN_MONITORING_ONLY" &&
        errorStatus(error) === 403
    );

    const adminRows = await prisma.attendance.count({
      where: { restaurantId: restA, userId: adminAId },
    });
    assert.equal(adminRows, 0, "no attendance row may be created for an ADMIN");
  });

  it("rejects ADMIN clock-out with 403 ADMIN_MONITORING_ONLY", async () => {
    await assert.rejects(
      () => attendanceService.clockOutWithPin(adminCtx(), { pin: ADMIN_PIN }),
      (error: unknown) =>
        errorCode(error) === "ADMIN_MONITORING_ONLY" &&
        errorStatus(error) === 403
    );
  });

  it("keeps operational staff clock-in working with their PIN", async () => {
    const record = await attendanceService.clockInWithPin(staffCtx(cashier2AId), {
      pin: STAFF2_PIN,
    });
    assert.equal(record.status, "PRESENT");
    assert.equal(record.clockOutAt, null);

    const closed = await attendanceService.clockOutWithPin(
      staffCtx(cashier2AId),
      { pin: STAFF2_PIN }
    );
    assert.ok(closed.clockOutAt, "staff clock-out still closes the open session");
  });

  it("still lets ADMIN read the recap and the branch monitoring log", async () => {
    const summary = await attendanceService.getSummary(adminCtx(), {
      branchId: branchA,
    });
    assert.equal(summary.rows.length, 2);
    assert.equal(
      summary.rows.some((row) => row.userId === adminAId),
      false,
      "the admin's rejected clock attempts must not appear in the recap"
    );

    const log = await attendanceService.getBranchLog(adminCtx(), {
      branchId: branchA,
    });
    assert.ok(log.rows.length >= 2);
    assert.equal(
      log.rows.some((row) => row.userId === cashierAId),
      true
    );
    // PIN data never leaves the server.
    assert.equal(/pin/i.test(JSON.stringify(log)), false);
  });

  it("rejects a CASHIER asking for the monitoring log", async () => {
    await assert.rejects(
      () =>
        attendanceService.getBranchLog(staffCtx(cashierAId), {
          branchId: branchA,
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );
  });
});
