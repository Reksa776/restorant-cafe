import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedContext } from "@/lib/auth-helpers";
import { payrollService } from "@/services/payroll/payroll.service";

// ============================================================
// PAYROLL v1 — isolation, RBAC, entitlement, snapshot immutability, CSV.
//
// Proves against real rows that:
//   1. the board reads ONLY the requested restaurant + branch (tenant B and
//      another branch of tenant A never leak in);
//   2. CASHIER/KITCHEN and the cross-tenant SUPER_ADMIN are rejected 403;
//   3. a locked `payroll` entitlement rejects 403 FEATURE_LOCKED;
//   4. open sessions produce an explicit warning and add no minutes;
//   5. a FINALIZED run is immune to later baseRate/attendance changes;
//   6. the CSV guards formulas and contains no PIN data.
// ============================================================

const tag = `Payroll${Date.now()}`;
const PIN = "7531";
const PERIOD_START = "2026-01-01";
const PERIOD_END = "2026-01-31";

let restA = "";
let restB = "";
let branchA1 = "";
let branchA2 = "";
let branchB1 = "";
let adminAId = "";
let cashierAId = "";
let kitchenAId = "";
let staffA1Id = "";
let staffA2Id = "";
let staffBId = "";
let pinHash = "";

function ctx(
  userId: string,
  restaurantId: string,
  role: AuthenticatedContext["role"]
): AuthenticatedContext {
  return {
    userId,
    restaurantId,
    role,
    email: null,
    branchIds: [],
    branchScoped: false,
    branchId: null,
  };
}

const adminCtx = () => ctx(adminAId, restA, "ADMIN");

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

function statusCode(error: unknown): number | undefined {
  return (error as { statusCode?: number } | null)?.statusCode;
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
        name: "Dapur A",
        email: `${tag.toLowerCase()}-kitchen@test.local`,
        password: passwordHash,
        role: "KITCHEN",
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
        name: "Sari Harian",
        email: `${tag.toLowerCase()}-sari@test.local`,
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
  kitchenAId = users[2].id;
  staffA1Id = users[3].id;
  staffA2Id = users[4].id;
  staffBId = users[5].id;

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
      // Budi — two closed sessions + one open session at branch A1.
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
      // Sari — one closed session and one ON_LEAVE row (never counted).
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA2Id,
        workDate: new Date("2026-01-06T00:00:00.000Z"),
        clockInAt: new Date("2026-01-06T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-06T12:00:00.000Z"),
        status: "PRESENT",
      },
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA2Id,
        workDate: new Date("2026-01-07T00:00:00.000Z"),
        clockInAt: new Date("2026-01-07T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-07T12:00:00.000Z"),
        status: "ON_LEAVE",
      },
      // Same tenant, OTHER branch: must never appear in branch A1's run.
      {
        restaurantId: restA,
        branchId: branchA2,
        userId: staffA1Id,
        workDate: new Date("2026-01-08T00:00:00.000Z"),
        clockInAt: new Date("2026-01-08T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-08T17:00:00.000Z"),
        status: "PRESENT",
      },
      // Tenant B row: must never appear for tenant A.
      {
        restaurantId: restB,
        branchId: branchB1,
        userId: staffBId,
        workDate: new Date("2026-01-09T00:00:00.000Z"),
        clockInAt: new Date("2026-01-09T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-09T16:00:00.000Z"),
        status: "PRESENT",
      },
    ],
  });

  await prisma.staffCompensation.createMany({
    data: [
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        scheme: "MONTHLY",
        baseRate: 3_100_000,
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA2Id,
        scheme: "HOURLY",
        baseRate: 25_000,
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      },
      // Another branch of tenant A: must not be used for branch A1.
      {
        restaurantId: restA,
        branchId: branchA2,
        userId: staffA1Id,
        scheme: "DAILY",
        baseRate: 999_999,
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        restaurantId: restB,
        branchId: branchB1,
        userId: staffBId,
        scheme: "MONTHLY",
        baseRate: 7_000_000,
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
  });

  // Entitlement is granted explicitly so this suite does not depend on the
  // global plan rows other suites may edit.
  await prisma.restaurantFeatureOverride.create({
    data: {
      restaurantId: restA,
      featureKey: "payroll",
      mode: "FORCE_ON",
      note: "payroll integration test",
    },
  });
});

after(async () => {
  const restaurants = [restA, restB].filter(Boolean);
  await prisma.payrollRun.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.staffCompensation.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.attendancePin.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.attendance.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurantFeatureOverride.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.auditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.user.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.branch.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("Payroll v1", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && restB && branchA1 && branchA2 && branchB1);
  });

  it("previews ONLY the requested tenant branch, with open-session warnings", async () => {
    const board = await payrollService.getBoard(adminCtx(), {
      branchId: branchA1,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
    });

    assert.equal(board.status, "PREVIEW");
    assert.equal(board.runId, null);
    assert.equal(board.items.length, 2, "only branch A1 staff");

    const budi = board.items.find((item) => item.userId === staffA1Id);
    const sari = board.items.find((item) => item.userId === staffA2Id);
    assert.ok(budi && sari);

    // Two closed sessions (480 + 270 minutes) + one open session.
    assert.equal(budi.presentDays, 3);
    assert.equal(budi.totalWorkedMinutes, 750);
    assert.equal(budi.openSessions, 1);
    // MONTHLY 3.100.000 × 3/31 hari = 300.000 (branch A2's DAILY row ignored).
    assert.equal(budi.scheme, "MONTHLY");
    assert.equal(budi.baseRate, 3_100_000);
    assert.equal(budi.grossAmount, 300_000);
    assert.equal(budi.netAmount, 300_000);

    // HOURLY 25.000 × 240/60 = 100.000; ON_LEAVE adds nothing.
    assert.equal(sari.presentDays, 1);
    assert.equal(sari.totalWorkedMinutes, 240);
    assert.equal(sari.openSessions, 0);
    assert.equal(sari.grossAmount, 100_000);

    assert.equal(board.totals.openSessions, 1);
    assert.equal(board.totals.netAmount, 400_000);
    assert.ok(
      board.warnings.some((warning) => /belum absen pulang/i.test(warning)),
      "open sessions must be surfaced explicitly"
    );

    const serialized = JSON.stringify(board);
    assert.equal(serialized.includes(PIN), false);
    assert.equal(serialized.includes(pinHash), false);
    assert.equal(/pin/i.test(serialized), false);
    assert.equal(board.items.some((item) => item.userId === staffBId), false);
  });

  it("rejects non-ADMIN roles and a cross-tenant branch with 403", async () => {
    for (const [role, userId] of [
      ["CASHIER", cashierAId],
      ["KITCHEN", kitchenAId],
    ] as const) {
      await assert.rejects(
        () =>
          payrollService.getBoard(ctx(userId, restA, role), {
            branchId: branchA1,
            periodStart: PERIOD_START,
            periodEnd: PERIOD_END,
          }),
        (error: unknown) =>
          errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
      );
    }

    // The platform SUPER_ADMIN has no tenant context and is rejected too.
    await assert.rejects(
      () =>
        payrollService.getBoard(ctx("super-admin-id", restA, "SUPER_ADMIN"), {
          branchId: branchA1,
          periodStart: PERIOD_START,
          periodEnd: PERIOD_END,
        }),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );

    // Tenant A cannot read tenant B's branch.
    await assert.rejects(
      () =>
        payrollService.getBoard(adminCtx(), {
          branchId: branchB1,
          periodStart: PERIOD_START,
          periodEnd: PERIOD_END,
        }),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );

    // Same tenant, other branch is allowed and stays isolated.
    const branch2 = await payrollService.getBoard(adminCtx(), {
      branchId: branchA2,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
    });
    assert.equal(branch2.items.length, 1);
    assert.equal(branch2.items[0].userId, staffA1Id);
    assert.equal(branch2.items[0].scheme, "DAILY");
    assert.equal(branch2.items[0].grossAmount, 999_999);
  });

  it("rejects a locked payroll entitlement with 403 FEATURE_LOCKED", async () => {
    await prisma.restaurantFeatureOverride.update({
      where: {
        restaurantId_featureKey: { restaurantId: restA, featureKey: "payroll" },
      },
      data: { mode: "FORCE_OFF" },
    });
    try {
      await assert.rejects(
        () =>
          payrollService.getBoard(adminCtx(), {
            branchId: branchA1,
            periodStart: PERIOD_START,
            periodEnd: PERIOD_END,
          }),
        (error: unknown) =>
          errorCode(error) === "FEATURE_LOCKED" && statusCode(error) === 403
      );
    } finally {
      await prisma.restaurantFeatureOverride.update({
        where: {
          restaurantId_featureKey: { restaurantId: restA, featureKey: "payroll" },
        },
        data: { mode: "FORCE_ON" },
      });
    }
  });

  it("freezes a FINALIZED snapshot against later rate and attendance changes", async () => {
    const draft = await payrollService.saveDraft(adminCtx(), {
      branchId: branchA1,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
    });
    assert.equal(draft.status, "DRAFT");
    assert.ok(draft.runId);

    const adjusted = await payrollService.updateAdjustments(adminCtx(), {
      runId: draft.runId!,
      adjustments: [
        {
          userId: staffA1Id,
          bonus: 100_000,
          deduction: 25_000,
          note: "=SUM(A1:A2)",
        },
      ],
    });
    const budiAdjusted = adjusted.items.find(
      (item) => item.userId === staffA1Id
    );
    assert.ok(budiAdjusted);
    assert.equal(budiAdjusted.netAmount, 375_000);
    assert.equal(adjusted.totals.netAmount, 475_000);

    const finalized = await payrollService.finalize(adminCtx(), draft.runId!);
    assert.equal(finalized.status, "FINALIZED");
    assert.ok(finalized.finalizedAt);
    assert.equal(finalized.totals.netAmount, 475_000);

    // Change the rate card and add attendance AFTER finalization.
    await prisma.staffCompensation.updateMany({
      where: {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      },
      data: { baseRate: 10_000_000 },
    });
    await prisma.attendance.create({
      data: {
        restaurantId: restA,
        branchId: branchA1,
        userId: staffA1Id,
        workDate: new Date("2026-01-25T00:00:00.000Z"),
        clockInAt: new Date("2026-01-25T08:00:00.000Z"),
        clockOutAt: new Date("2026-01-25T12:00:00.000Z"),
        status: "PRESENT",
      },
    });

    const locked = await payrollService.getBoard(adminCtx(), {
      branchId: branchA1,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
    });
    assert.equal(locked.status, "FINALIZED");
    const budiLocked = locked.items.find((item) => item.userId === staffA1Id);
    assert.ok(budiLocked);
    assert.equal(budiLocked.baseRate, 3_100_000);
    assert.equal(budiLocked.grossAmount, 300_000);
    assert.equal(budiLocked.netAmount, 375_000);
    assert.equal(budiLocked.presentDays, 3);
    assert.equal(locked.totals.netAmount, 475_000);

    // No further recalculation or adjustment is possible.
    await assert.rejects(
      () =>
        payrollService.saveDraft(adminCtx(), {
          branchId: branchA1,
          periodStart: PERIOD_START,
          periodEnd: PERIOD_END,
        }),
      (error: unknown) =>
        errorCode(error) === "PAYROLL_FINALIZED" && statusCode(error) === 409
    );
    await assert.rejects(
      () =>
        payrollService.updateAdjustments(adminCtx(), {
          runId: draft.runId!,
          adjustments: [
            { userId: staffA1Id, bonus: 1, deduction: 0, note: null },
          ],
        }),
      (error: unknown) =>
        errorCode(error) === "PAYROLL_FINALIZED" && statusCode(error) === 409
    );
  });

  it("exports the snapshot as guarded CSV with zero PIN data", async () => {
    const board = await payrollService.getBoard(adminCtx(), {
      branchId: branchA1,
      periodStart: PERIOD_START,
      periodEnd: PERIOD_END,
    });
    assert.ok(board.runId);

    const exported = await payrollService.exportRun(adminCtx(), board.runId!);
    assert.ok(exported.csv.startsWith("\uFEFF"));
    assert.ok(exported.csv.includes("\r\n"));
    assert.ok(exported.csv.includes("Gaji Bersih"));
    assert.ok(exported.csv.includes("FINALIZED"));
    // The stored formula-like note is neutralised for spreadsheets.
    assert.ok(exported.csv.includes("'=SUM(A1:A2)"));
    assert.equal(/pin/i.test(exported.csv), false);
    assert.equal(exported.csv.includes(PIN), false);
    assert.equal(exported.csv.includes(pinHash), false);
    assert.match(exported.fileName, /^payroll-A1-2026-01-01-2026-01-31\.csv$/);
  });

  it("lists rate cards for the branch only and upserts integer Rupiah", async () => {
    const comp = await payrollService.listCompensations(adminCtx(), branchA1);
    assert.equal(comp.rows.length, 2);
    assert.equal(
      comp.rows.some((row) => row.userId === staffBId),
      false
    );
    assert.ok(comp.staff.some((member) => member.id === staffA1Id));

    const updated = await payrollService.upsertCompensation(adminCtx(), {
      branchId: branchA1,
      userId: staffA2Id,
      scheme: "DAILY",
      baseRate: 175_000,
      effectiveFrom: "2026-02-01",
    });
    assert.equal(updated.scheme, "DAILY");
    assert.equal(updated.baseRate, 175_000);

    await assert.rejects(
      () =>
        payrollService.upsertCompensation(adminCtx(), {
          branchId: branchA1,
          userId: staffA1Id,
          scheme: "HOURLY",
          baseRate: 12_500.5,
          effectiveFrom: "2026-02-01",
        }),
      (error: unknown) => errorCode(error) === "VALIDATION_ERROR"
    );

    await assert.rejects(
      () =>
        payrollService.upsertCompensation(
          ctx(cashierAId, restA, "CASHIER"),
          {
            branchId: branchA1,
            userId: staffA1Id,
            scheme: "HOURLY",
            baseRate: 10_000,
            effectiveFrom: "2026-02-01",
          }
        ),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );
  });
});
