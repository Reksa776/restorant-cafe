import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { userService } from "@/services/user/user.service";
import { authenticateLogin, type LoginScope } from "@/lib/login-scope";

// ============================================================
// ADMIN TOKO — edit data dasar + reset password karyawan.
//
// Proves against real rows:
//   1. ADMIN toko A edits name/branch of a CASHIER and resets a KITCHEN
//      password; the employee can log in with the new password (old fails).
//   2. ADMIN toko A cannot edit/reset a user of toko B (404) nor move a staff
//      member into toko B's branch (403).
//   3. A SUPER_ADMIN target (or promoting someone to SUPER_ADMIN) is 403.
//   4. Editing the name WITHOUT `newPassword` keeps the existing hash.
//   5. Self role change / self deactivation / self password reset are 403.
//   6. A password reset and a deactivation bump `sessionVersion`; reactivation
//      does not. Audit rows never contain the plaintext password.
// ============================================================

const tag = `UserEdit${Date.now()}`;
const OLD_PASSWORD = "StaffPass-123";

let restA = "";
let restB = "";
let branchA1 = "";
let branchA2 = "";
let branchB = "";
let adminAId = "";
let adminA2Id = "";
let cashierAId = "";
let kitchenAId = "";
let deactivateAId = "";
let adminBId = "";
let cashierBId = "";
let superAdminId = "";

const unscopedScope: LoginScope = {
  kind: "unscoped",
  host: null,
  rootDomain: null,
  tenantSlug: null,
};

const email = (suffix: string) =>
  `${tag.toLowerCase()}-${suffix}@test.local`;

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

async function login(emailAddress: string, password: string) {
  return authenticateLogin({
    email: emailAddress,
    password,
    scope: unscopedScope,
    headers: new Headers(),
  });
}

before(async () => {
  const [a, b] = await Promise.all([
    prisma.restaurant.create({
      data: {
        slug: `${tag}-a`.toLowerCase(),
        name: `${tag} A`,
        email: email("a"),
      },
    }),
    prisma.restaurant.create({
      data: {
        slug: `${tag}-b`.toLowerCase(),
        name: `${tag} B`,
        email: email("b"),
      },
    }),
  ]);
  restA = a.id;
  restB = b.id;

  const [brA1, brA2, brB] = await Promise.all([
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
  branchB = brB.id;

  const passwordHash = await bcrypt.hash(OLD_PASSWORD, 10);
  const created = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Admin A",
        email: email("admin-a"),
        password: passwordHash,
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Admin A2",
        email: email("admin-a2"),
        password: passwordHash,
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Kasir A",
        email: email("cashier-a"),
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Dapur A",
        email: email("kitchen-a"),
        password: passwordHash,
        role: "KITCHEN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restA,
        name: "Nonaktif A",
        email: email("inactive-a"),
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restB,
        name: "Admin B",
        email: email("admin-b"),
        password: passwordHash,
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId: restB,
        name: "Kasir B",
        email: email("cashier-b"),
        password: passwordHash,
        role: "CASHIER",
      },
    }),
    prisma.user.create({
      data: {
        name: "Super Admin",
        email: email("super"),
        password: passwordHash,
        role: "SUPER_ADMIN",
      },
    }),
  ]);

  adminAId = created[0].id;
  adminA2Id = created[1].id;
  cashierAId = created[2].id;
  kitchenAId = created[3].id;
  deactivateAId = created[4].id;
  adminBId = created[5].id;
  cashierBId = created[6].id;
  superAdminId = created[7].id;
});

after(async () => {
  const restaurants = [restA, restB].filter(Boolean);
  await prisma.platformAuditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.auditLog.deleteMany({
    where: { restaurantId: { in: restaurants } },
  });
  await prisma.userBranch.deleteMany({
    where: { userId: { in: [cashierAId, kitchenAId, adminA2Id].filter(Boolean) } },
  });
  await prisma.user.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.user.deleteMany({ where: { id: superAdminId || "none" } });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: restaurants } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  await prisma.$disconnect();
});

describe("Admin store — edit staff account & reset password", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(restA && restB && branchA1 && branchB);
  });

  it("edits name/branch of a CASHIER without touching the password", async () => {
    const beforeRow = await prisma.user.findUniqueOrThrow({
      where: { id: cashierAId },
    });

    const updated = await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: cashierAId,
      name: "  Kasir  Baru ",
      branchId: branchA1,
    });

    assert.equal(updated.name, "Kasir Baru");
    assert.equal(
      (updated as Record<string, unknown>).password,
      undefined,
      "the API projection must never include the password hash"
    );

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: cashierAId },
    });
    assert.equal(row.name, "Kasir Baru");
    assert.equal(row.email, beforeRow.email);
    assert.equal(row.password, beforeRow.password, "hash must stay untouched");
    assert.equal(row.sessionVersion, beforeRow.sessionVersion);

    const assignments = await prisma.userBranch.findMany({
      where: { userId: cashierAId },
      select: { branchId: true },
    });
    assert.deepEqual(
      assignments.map((a) => a.branchId),
      [branchA1]
    );

    // A second edit replaces (not appends) the assignment, and null clears it.
    await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: cashierAId,
      branchId: branchA2,
    });
    const replaced = await prisma.userBranch.findMany({
      where: { userId: cashierAId },
      select: { branchId: true },
    });
    assert.deepEqual(
      replaced.map((a) => a.branchId),
      [branchA2]
    );

    await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: cashierAId,
      branchId: null,
    });
    assert.equal(
      await prisma.userBranch.count({ where: { userId: cashierAId } }),
      0
    );
  });

  it("resets a KITCHEN password; the new one logs in, the old one does not", async () => {
    const beforeRow = await prisma.user.findUniqueOrThrow({
      where: { id: kitchenAId },
    });

    const updated = await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: kitchenAId,
      newPassword: "BaruPass-456",
    });

    assert.equal(updated.id, kitchenAId);
    assert.equal(
      (updated as Record<string, unknown>).password,
      undefined,
      "the API projection must never include the password hash"
    );

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: kitchenAId },
    });
    assert.notEqual(row.password, beforeRow.password);
    assert.notEqual(row.password, "BaruPass-456", "never store plaintext");
    assert.match(row.password, /^\$2[aby]\$/, "bcrypt hash, same helper");
    assert.equal(await bcrypt.compare("BaruPass-456", row.password), true);
    assert.equal(await bcrypt.compare(OLD_PASSWORD, row.password), false);
    assert.equal(
      row.sessionVersion,
      beforeRow.sessionVersion + 1,
      "old sessions must be invalidated"
    );

    const fresh = await login(row.email, "BaruPass-456");
    assert.equal(fresh.ok, true);
    if (fresh.ok) {
      assert.equal(fresh.user.id, kitchenAId);
      assert.equal(fresh.user.sessionVersion, row.sessionVersion);
    }

    const stale = await login(row.email, OLD_PASSWORD);
    assert.equal(stale.ok, false);
    if (!stale.ok) {
      assert.equal(stale.status, 401);
    }

    // Audit row exists and never stores the plaintext password.
    const audit = await prisma.auditLog.findFirst({
      where: {
        restaurantId: restA,
        action: "USER_UPDATED",
        entityId: kitchenAId,
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit, "a USER_UPDATED audit row must be written");
    const serialized = JSON.stringify(audit?.details ?? {});
    assert.equal(serialized.includes("BaruPass-456"), false);
    assert.equal(serialized.includes(row.password), false);
    assert.equal(serialized.includes("passwordHash"), false);
    assert.equal(
      (audit?.details as { passwordReset?: unknown } | null)?.passwordReset,
      true
    );
  });

  it("rejects editing or resetting a user of another tenant", async () => {
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: cashierBId },
    });

    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: cashierBId,
          name: "Dibajak",
        }),
      (error: unknown) => errorCode(error) === "NOT_FOUND"
    );

    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: adminBId,
          newPassword: "Hacked-999",
        }),
      (error: unknown) => errorCode(error) === "NOT_FOUND"
    );

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: cashierBId },
    });
    assert.equal(after.name, before.name);
    assert.equal(after.password, before.password);
    assert.equal(await bcrypt.compare(OLD_PASSWORD, after.password), true);
  });

  it("never moves a staff member into another tenant's branch", async () => {
    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: kitchenAId,
          branchId: branchB,
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    // Also reject a branch id that does not exist at all.
    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: kitchenAId,
          branchId: "branch-yang-tidak-ada",
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    assert.equal(
      await prisma.userBranch.count({ where: { userId: kitchenAId } }),
      0
    );
  });

  it("rejects touching a SUPER_ADMIN or promoting anyone to SUPER_ADMIN", async () => {
    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: superAdminId,
          name: "Diubah",
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: cashierAId,
          role: "SUPER_ADMIN",
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    const superRow = await prisma.user.findUniqueOrThrow({
      where: { id: superAdminId },
    });
    assert.equal(superRow.name, "Super Admin");
    assert.equal(superRow.role, "SUPER_ADMIN");

    const cashier = await prisma.user.findUniqueOrThrow({
      where: { id: cashierAId },
    });
    assert.equal(cashier.role, "CASHIER");
  });

  it("lets an admin edit another ADMIN's profile but not reset its password", async () => {
    const updated = await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: adminA2Id,
      name: "Co-Admin Diperbarui",
    });
    assert.equal(updated.name, "Co-Admin Diperbarui");

    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: adminA2Id,
          newPassword: "CoAdminPass-1",
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: adminA2Id },
    });
    assert.equal(await bcrypt.compare(OLD_PASSWORD, row.password), true);
  });

  it("blocks role change, deactivation and password reset on the acting admin", async () => {
    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: adminAId,
          role: "CASHIER",
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: adminAId,
          isActive: false,
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: adminAId,
          newPassword: "AdminPass-999",
        }),
      (error: unknown) => errorCode(error) === "FORBIDDEN"
    );

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: adminAId },
    });
    assert.equal(row.role, "ADMIN");
    assert.equal(row.isActive, true);
    assert.equal(await bcrypt.compare(OLD_PASSWORD, row.password), true);
  });

  it("deactivation bumps sessionVersion; reactivation keeps it stable", async () => {
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: deactivateAId },
    });

    const disabled = await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: deactivateAId,
      isActive: false,
    });
    assert.equal(disabled.isActive, false);

    const afterDisable = await prisma.user.findUniqueOrThrow({
      where: { id: deactivateAId },
    });
    assert.equal(afterDisable.sessionVersion, before.sessionVersion + 1);

    // A disabled account cannot log in even with the right password.
    const blocked = await login(afterDisable.email, OLD_PASSWORD);
    assert.equal(blocked.ok, false);

    await userService.updateStaffUser({
      restaurantId: restA,
      adminId: adminAId,
      userId: deactivateAId,
      isActive: true,
    });
    const afterEnable = await prisma.user.findUniqueOrThrow({
      where: { id: deactivateAId },
    });
    assert.equal(afterEnable.isActive, true);
    assert.equal(afterEnable.sessionVersion, afterDisable.sessionVersion);

    const allowed = await login(afterEnable.email, OLD_PASSWORD);
    assert.equal(allowed.ok, true);
  });

  it("rejects an email already used by another account with 409", async () => {
    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: cashierAId,
          email: email("admin-b"),
        }),
      (error: unknown) => errorCode(error) === "CONFLICT"
    );

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: cashierAId },
    });
    assert.equal(row.email, email("cashier-a"));
  });

  it("rejects an empty update", async () => {
    await assert.rejects(
      () =>
        userService.updateStaffUser({
          restaurantId: restA,
          adminId: adminAId,
          userId: cashierAId,
        }),
      (error: unknown) => errorCode(error) === "VALIDATION_ERROR"
    );
  });
});
