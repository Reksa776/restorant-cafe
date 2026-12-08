import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedContext } from "@/lib/auth-helpers";
import {
  attendanceService,
  buildAttendanceSummaryCsv,
  workDateOf,
  type AttendanceSummary,
} from "@/services/attendance/attendance.service";

// ============================================================
// REKAP ABSENSI (admin) — isolation + aggregation + CSV safety.
//
// Proves against real rows that:
//   1. the recap reads ONLY the requested restaurant + branch (tenant B and
//      another branch of tenant A never leak into the result);
//   2. per-staff aggregation counts present days, closed-session minutes and
//      open sessions correctly (open sessions add no minutes);
//   3. a cross-tenant branchId/userId is rejected;
//   4. the CSV export guards formula prefixes and never contains PIN data.
// ============================================================

const tag = `AttSummary${Date.now()}`;
const PIN = "8642";

let restA = "";
let restB = "";
let branchA1 = "";
let branchA2 = "";
let branchB1 = "";
let adminAId = "";
let cashierAId = "";
let staffA1Id = "";
let staffA2Id = "";
let staffBId = "";
let pinHash = "";

function adminCtx(userId: string, restaurantId: string): AuthenticatedContext {
  return {
    userId,
    restaurantId,
    role: "ADMIN",
    email: null,
    branchIds: [],
    branchScoped: false,
    branchId: null,
  };
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

before(async () => {
  const passwordHash = await bcrypt.hash("TestPass-123", 10);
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

  const [brA1, brA2, brB1] = await Promise.all([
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
  branchA1 = brA1.id;
  branchA2 = brA2.id;
  branchB1 = brB1.id;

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
        name: "Budi Staff",
        email: `${tag.toLowerCase()}-budi@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        // Formula-injection payload as a real staff name.
        name: "=SUM(A1:A2)",
        email: `${tag.toLowerCase()}-formula@test.local`,
        password: passwordHash,
        role: "KITCHEN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restB,
        name: "Staff B",
        email: `${tag.toLowerCase()}-staffb@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
  ]);
  adminAId = users[0].id;
  cashierAId = users[1].id;
  staffA1Id = users[2].id;
  staffA2Id = users[3].id;
  staffBId = users[4].id;

  pinHash = await bcrypt.hash(PIN, 12);
  await prisma.attendancePin.create({
    data: {
      restaurantId: restA,
      branchId: branchA1,
      userId: staffA1Id,
      pinHash,
    },
  });

  await prisma.attendance.createMany({
    data: [
      // staffA1 — closed + open sessions in January.
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        workDate: new Date("2026-01-05T00:00:00.000Z"),
        clockInAt: new Date("2026-01-05T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-05T16:00:00.000Z"),
        status: "PRESENT",
      },
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        workDate: new Date("2026-01-12T00:00:00.000Z"),
        clockInAt: new Date("2026-01-12T09:00:00.000Z"),
        clockOutAt: new Date("2026-01-12T13:30:00.000Z"),
        status: "LATE",
      },
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        workDate: new Date("2026-01-20T00:00:00.000Z"),
        clockInAt: new Date("2026-01-20T08:00:00.000Z"),
        clockOutAt: null,
        status: "PRESENT",
      },
      // Outside the requested range: must never be counted.
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        workDate: new Date("2025-12-31T00:00:00.000Z"),
        clockInAt: new Date("2025-12-31T08:00:00.000Z"),
        clockOutAt: new Date("2025-12-31T09:00:00.000Z"),
        status: "PRESENT",
      },
      // Another branch of the SAME tenant: excluded by branchId.
      {
        restaurantId: restA,
        branchId: branchA2,
        userId: staffA1Id,
        workDate: new Date("2026-01-15T00:00:00.000Z"),
        clockInAt: new Date("2026-01-15T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-15T10:00:00.000Z"),
        status: "PRESENT",
      },
      // staffA2 — leave/absent rows must not count as present, open, or
      // worked minutes even when both timestamps exist.
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA2Id,
        workDate: new Date("2026-01-07T00:00:00.000Z"),
        clockInAt: new Date("2026-01-07T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-07T12:00:00.000Z"),
        status: "ON_LEAVE",
      },
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA2Id,
        workDate: new Date("2026-01-08T00:00:00.000Z"),
        clockInAt: new Date("2026-01-08T08:00:00.000Z"),
        clockOutAt: null,
        status: "ABSENT",
      },
      // A current-month row for the default-range test.
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA2Id,
        workDate: workDateOf(),
        clockInAt: new Date(Date.now() - 30 * 60_000),
        clockOutAt: new Date(),
        status: "PRESENT",
      },
      // Tenant B row: must never appear for tenant A.
      {
        restaurantId: restB,
        branchId: branchB1,
        userId: staffBId,
        workDate: new Date("2026-01-06T00:00:00.000Z"),
        clockInAt: new Date("2026-01-06T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-06T13:00:00.000Z"),
        status: "PRESENT",
      },
    ],
  });
});

after(async () => {
  const restaurants = [restA, restB].filter(Boolean);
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

describe("Attendance summary (admin)", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && restB && branchA1 && branchA2 && branchB1);
  });

  it("aggregates per staff inside ONE tenant branch only", async () => {
    const summary = await attendanceService.getSummary(
      adminCtx(adminAId, restA),
      { branchId: branchA1, from: "2026-01-01", to: "2026-01-31" }
    );

    assert.equal(summary.rows.length, 2, "only the two staff of branch A1");
    const budi = summary.rows.find((row) => row.userId === staffA1Id);
    const formulaStaff = summary.rows.find((row) => row.userId === staffA2Id);
    assert.ok(budi && formulaStaff);

    // 2 closed sessions (480 + 270) + 1 open session; December/branch A2
    // rows are outside the filter.
    assert.equal(budi.presentDays, 3);
    assert.equal(budi.totalWorkedMinutes, 750);
    assert.equal(budi.openSessions, 1);

    // ON_LEAVE and ABSENT never count as present/open.
    assert.equal(formulaStaff.presentDays, 0);
    assert.equal(formulaStaff.totalWorkedMinutes, 0);
    assert.equal(formulaStaff.openSessions, 0);

    assert.deepEqual(summary.totals, {
      staffCount: 2,
      presentDays: 3,
      totalWorkedMinutes: 750,
      openSessions: 1,
    });
    assert.equal(
      summary.rows.some((row) => row.userId === staffBId),
      false,
      "tenant B staff must never leak into tenant A"
    );
  });

  it("filters by optional userId and defaults to the current month", async () => {
    const filtered = await attendanceService.getSummary(
      adminCtx(adminAId, restA),
      {
        branchId: branchA1,
        from: "2026-01-01",
        to: "2026-01-31",
        userId: staffA2Id,
      }
    );
    assert.equal(filtered.rows.length, 1);
    assert.equal(filtered.rows[0].userId, staffA2Id);

    const currentMonth = await attendanceService.getSummary(
      adminCtx(adminAId, restA),
      { branchId: branchA1 }
    );
    assert.equal(currentMonth.from, `${currentMonth.from.slice(0, 7)}-01`);
    assert.equal(currentMonth.to, workDateOf().toISOString().slice(0, 10));
    assert.equal(currentMonth.rows.length, 1);
    assert.equal(currentMonth.rows[0].userId, staffA2Id);
    assert.ok(currentMonth.rows[0].totalWorkedMinutes >= 29);
  });

  it("rejects a branch/user outside the admin's restaurant", async () => {
    const ctx = adminCtx(adminAId, restA);

    await assert.rejects(
      () => attendanceService.getSummary(ctx, { branchId: branchB1 }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    await assert.rejects(
      () =>
        attendanceService.getSummary(ctx, {
          branchId: branchA1,
          userId: staffBId,
        }),
      (error: unknown) => errorCode(error) === "NOT_FOUND"
    );

    // A same-tenant admin can read another branch when explicitly selected.
    const branch2 = await attendanceService.getSummary(ctx, {
      branchId: branchA2,
      from: "2026-01-01",
      to: "2026-01-31",
    });
    assert.equal(branch2.rows.length, 1);
    assert.equal(branch2.rows[0].userId, staffA1Id);
    assert.equal(branch2.rows[0].branchId, branchA2);
  });

  it("rejects a non-admin and an inverted/invalid date range", async () => {
    const cashierCtx: AuthenticatedContext = {
      ...adminCtx(cashierAId, restA),
      role: "CASHIER",
    };
    await assert.rejects(
      () => attendanceService.getSummary(cashierCtx, { branchId: branchA1 }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    const admin = adminCtx(adminAId, restA);
    await assert.rejects(
      () =>
        attendanceService.getSummary(admin, {
          branchId: branchA1,
          from: "2026-02-01",
          to: "2026-01-01",
        }),
      (error: unknown) => errorCode(error) === "VALIDATION_ERROR"
    );
    await assert.rejects(
      () =>
        attendanceService.getSummary(admin, {
          branchId: branchA1,
          from: "2026-13-01",
          to: "2026-12-31",
        }),
      (error: unknown) => errorCode(error) === "VALIDATION_ERROR"
    );
  });

  it("never includes PIN data in the summary or CSV", async () => {
    const summary = await attendanceService.getSummary(
      adminCtx(adminAId, restA),
      { branchId: branchA1, from: "2026-01-01", to: "2026-01-31" }
    );
    const serialized = JSON.stringify(summary);
    assert.equal(serialized.includes(PIN), false);
    assert.equal(serialized.includes(pinHash), false);
    assert.equal(/pin/i.test(serialized), false);
    assert.equal(
      summary.rows.some((row) =>
        Object.keys(row).some((key) => /pin/i.test(key))
      ),
      false
    );

    const csv = buildAttendanceSummaryCsv(summary);
    assert.equal(csv.includes(PIN), false);
    assert.equal(csv.includes(pinHash), false);
    assert.equal(/pin/i.test(csv), false);

    // The staff name "=SUM(A1:A2)" is neutralised for Excel.
    assert.match(csv, /'=SUM\(A1:A2\)/);
  });

  it("escapes every spreadsheet formula prefix in CSV cells", () => {
    const baseRow = {
      userId: "u1",
      branchId: branchA1,
      branchName: "Cabang A1",
      branchCode: "A1",
      userRole: "CASHIER",
      presentDays: 1,
      totalWorkedMinutes: 60,
      openSessions: 0,
    };
    const summary: AttendanceSummary = {
      from: "2026-01-01",
      to: "2026-01-31",
      branch: { id: branchA1, name: "Cabang A1", code: "A1" },
      rows: ["=1+1", "+1+1", "-1+1", "@SUM(A1)"].map((userName, index) => ({
        ...baseRow,
        userId: `u${index}`,
        userName,
      })),
      totals: {
        staffCount: 4,
        presentDays: 4,
        totalWorkedMinutes: 240,
        openSessions: 0,
      },
    };

    const csv = buildAttendanceSummaryCsv(summary);
    for (const prefix of ["=", "+", "-", "@"]) {
      assert.ok(
        csv.includes(`'${prefix}`),
        `CSV must prefix ${prefix} cells with a single quote`
      );
    }
  });
});
