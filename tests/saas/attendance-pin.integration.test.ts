import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedContext } from "@/lib/auth-helpers";
import { ensureDefaultPlans } from "@/services/saas/plan-catalog.service";
import { getPlan } from "@/lib/subscription";
import {
  requireFeature,
  resolveTenantEntitlements,
} from "@/services/billing/feature-entitlement.service";
import { upsertTenantFeatureOverride } from "@/services/saas/feature-override.service";
import { attendanceService } from "@/services/attendance/attendance.service";

// ============================================================
// ABSENSI PIN per cabang + slot wajah (isolated test DB).
//
// Proves against real rows:
//   1. `attendancePin` on + `attendanceFace` off → PIN clock-in works, the
//      face endpoint/page is 403 FEATURE_LOCKED.
//   2. FORCE_OFF on `attendancePin` blocks the PIN endpoint even with the
//      correct PIN (the guard runs before verification).
//   3. a wrong PIN is rejected and creates no attendance row; 5 wrong PINs
//      lock the throttle; tenant A staff/PIN cannot clock in at tenant B.
//   4. opening `attendanceFace` never fakes a biometric match — it reports
//      NOT_AVAILABLE honestly.
// ============================================================

const tag = `AttendancePin${Date.now()}`;
const PIN_A = "4821";
const PIN_B = "7390";

let restA = "";
let restB = "";
let branchA = "";
let branchB = "";
let pinStaffId = "";
let forceOffStaffId = "";
let wrongPinStaffId = "";
let throttleStaffId = "";
let faceStaffId = "";
let staffBId = "";

function staffCtx(
  userId: string,
  restaurantId: string,
  branchId: string
): AuthenticatedContext {
  return {
    userId,
    restaurantId,
    role: "CASHIER",
    email: null,
    branchIds: [branchId],
    branchScoped: true,
    branchId,
  };
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

before(async () => {
  await ensureDefaultPlans();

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

  // STARTER defaults include the core `attendancePin` key and never include
  // `attendanceFace`, so the test exercises the shipped default matrix.
  await prisma.restaurantSubscription.create({
    data: {
      restaurantId: restA,
      planCode: "STARTER",
      status: "ACTIVE",
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    },
  });

  const passwordHash = await bcrypt.hash("TestPass-123", 10);
  const staff = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Pin Staff",
        email: `${tag.toLowerCase()}-pin@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Force Off Staff",
        email: `${tag.toLowerCase()}-force@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Wrong Pin Staff",
        email: `${tag.toLowerCase()}-wrong@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Throttle Staff",
        email: `${tag.toLowerCase()}-throttle@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Face Staff",
        email: `${tag.toLowerCase()}-face@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restB,
        name: "Staff B",
        email: `${tag.toLowerCase()}-staff-b@test.local`,
        password: passwordHash,
        role: "CASHIER",
      },
    }),
  ]);
  pinStaffId = staff[0].id;
  forceOffStaffId = staff[1].id;
  wrongPinStaffId = staff[2].id;
  throttleStaffId = staff[3].id;
  faceStaffId = staff[4].id;
  staffBId = staff[5].id;

  // One PIN per employee per branch. The plaintext never touches the DB.
  await attendanceService.setPin({
    restaurantId: restA,
    actorId: staff[0].id,
    userId: pinStaffId,
    branchId: branchA,
    pin: PIN_A,
  });
  await attendanceService.setPin({
    restaurantId: restA,
    actorId: staff[1].id,
    userId: forceOffStaffId,
    branchId: branchA,
    pin: PIN_A,
  });
  await attendanceService.setPin({
    restaurantId: restA,
    actorId: staff[2].id,
    userId: wrongPinStaffId,
    branchId: branchA,
    pin: PIN_A,
  });
  await attendanceService.setPin({
    restaurantId: restA,
    actorId: staff[3].id,
    userId: throttleStaffId,
    branchId: branchA,
    pin: PIN_A,
  });
  await attendanceService.setPin({
    restaurantId: restB,
    actorId: staffBId,
    userId: staffBId,
    branchId: branchB,
    pin: PIN_B,
  });
});

after(async () => {
  const restaurants = [restA, restB].filter(Boolean);
  await prisma.platformAuditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.auditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.attendance.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.attendancePin.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurantFeatureOverride.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.user.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("Attendance PIN entitlement", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && restB && branchA && branchB);
  });

  it("opens PIN attendance while the face slot stays locked", async () => {
    // The face slot is locked on EVERY built-in plan by default, including
    // Enterprise (which otherwise includes every catalog key).
    assert.equal(getPlan("ENTERPRISE").features.attendanceFace, false);
    assert.equal(getPlan("ENTERPRISE").features.attendancePin, true);

    const entitlements = await resolveTenantEntitlements(restA);
    assert.equal(entitlements.features.attendancePin.enabled, true);
    assert.equal(entitlements.features.attendancePin.planIncluded, true);
    assert.equal(entitlements.features.attendanceFace.enabled, false);
    assert.equal(entitlements.features.attendanceFace.planIncluded, false);

    await requireFeature(restA, "attendancePin");
    await assert.rejects(
      () => requireFeature(restA, "attendanceFace"),
      (error: unknown) => errorCode(error) === "FEATURE_LOCKED"
    );

    const ctx = staffCtx(pinStaffId, restA, branchA);
    // The face surface itself (the service behind GET /api/attendance/face)
    // is 403 FEATURE_LOCKED, exactly like every other locked entitlement.
    await assert.rejects(
      () => attendanceService.faceStatus(ctx),
      (error: unknown) => errorCode(error) === "FEATURE_LOCKED"
    );
    const record = await attendanceService.clockInWithPin(ctx, {
      pin: PIN_A,
      notes: "Shift pagi",
    });

    assert.equal(record.branch?.id, branchA);
    assert.ok(record.clockInAt);
    assert.ok(
      Math.abs(Date.now() - new Date(record.clockInAt).getTime()) < 60_000,
      "clock-in time must come from the server clock"
    );

    const row = await prisma.attendance.findUniqueOrThrow({
      where: { id: record.id },
    });
    assert.equal(row.restaurantId, restA);
    assert.equal(row.branchId, branchA);
    assert.equal(row.userId, pinStaffId);

    const stored = await prisma.attendancePin.findFirstOrThrow({
      where: { restaurantId: restA, branchId: branchA, userId: pinStaffId },
    });
    assert.notEqual(stored.pinHash, PIN_A);
    assert.match(stored.pinHash, /^\$2[aby]\$/);
  });

  it("FORCE_OFF on attendancePin blocks the PIN endpoint even with the right PIN", async () => {
    await upsertTenantFeatureOverride({
      restaurantId: restA,
      featureKey: "attendancePin",
      mode: "FORCE_OFF",
      note: "Uji pemblokiran absensi PIN",
      actorId: null,
    });

    const ctx = staffCtx(forceOffStaffId, restA, branchA);
    await assert.rejects(
      () => attendanceService.clockInWithPin(ctx, { pin: PIN_A }),
      (error: unknown) => errorCode(error) === "FEATURE_LOCKED"
    );

    const rows = await prisma.attendance.count({
      where: { userId: forceOffStaffId },
    });
    assert.equal(rows, 0, "a locked feature must not write attendance");

    await upsertTenantFeatureOverride({
      restaurantId: restA,
      featureKey: "attendancePin",
      mode: "INHERIT",
      actorId: null,
    });
  });

  it("rejects a wrong PIN without writing attendance", async () => {
    const ctx = staffCtx(wrongPinStaffId, restA, branchA);
    await assert.rejects(
      () => attendanceService.clockInWithPin(ctx, { pin: "0000" }),
      (error: unknown) => errorCode(error) === "INVALID_PIN"
    );

    const rows = await prisma.attendance.count({
      where: { userId: wrongPinStaffId },
    });
    assert.equal(rows, 0);
  });

  it("throttles repeated wrong PINs at the staff + branch scope", async () => {
    const ctx = staffCtx(throttleStaffId, restA, branchA);
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await assert.rejects(
        () => attendanceService.clockInWithPin(ctx, { pin: "1111" }),
        (error: unknown) =>
          attempt < 5
            ? errorCode(error) === "INVALID_PIN"
            : errorCode(error) === "PIN_LOCKED"
      );
    }

    // Even the CORRECT PIN stays blocked while the lock is active.
    await assert.rejects(
      () => attendanceService.clockInWithPin(ctx, { pin: PIN_A }),
      (error: unknown) => errorCode(error) === "PIN_LOCKED"
    );
  });

  it("never lets tenant A staff/PIN clock in at tenant B", async () => {
    // A forged cross-tenant context (tenant B + branch B + staff A) must not
    // find tenant A's PIN row: every lookup filters restaurantId.
    const forged = staffCtx(pinStaffId, restB, branchB);
    await assert.rejects(
      () => attendanceService.clockInWithPin(forged, { pin: PIN_A }),
      (error: unknown) => errorCode(error) === "PIN_NOT_SET"
    );

    // Tenant B's own staff/PIN works only in tenant B.
    await assert.rejects(
      () =>
        attendanceService.clockInWithPin(
          staffCtx(staffBId, restB, branchA),
          { pin: PIN_B }
        ),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    const crossTenantRows = await prisma.attendance.count({
      where: { restaurantId: restB, userId: pinStaffId },
    });
    assert.equal(crossTenantRows, 0);

    // Tenant A's record from the first test is untouched by the forgery.
    const rowsA = await prisma.attendance.count({
      where: { restaurantId: restA, userId: pinStaffId },
    });
    assert.equal(rowsA, 1);
  });

  it("keeps the face slot honest when a Super Admin opens it", async () => {
    await upsertTenantFeatureOverride({
      restaurantId: restA,
      featureKey: "attendanceFace",
      mode: "FORCE_ON",
      note: "Uji slot wajah",
      actorId: null,
    });

    const status = await attendanceService.faceStatus(
      staffCtx(faceStaffId, restA, branchA)
    );
    assert.equal(status.status, "NOT_AVAILABLE");
    assert.equal(status.available, false);
    assert.match(status.message, /belum tersedia/i);

    // No attendance row is ever created by the face slot.
    assert.equal(
      await prisma.attendance.count({ where: { userId: faceStaffId } }),
      0
    );
  });

  it("stores no plaintext PIN in the audit trail", async () => {
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { restaurantId: restA, action: "ATTENDANCE_PIN_SET" },
      orderBy: { createdAt: "desc" },
    });
    const serialized = JSON.stringify(audit.details ?? {});
    assert.equal(serialized.includes(PIN_A), false);
    assert.equal(
      (audit.details as { pinHash?: unknown } | null)?.pinHash,
      undefined
    );
  });
});
