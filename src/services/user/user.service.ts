import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { emitRealtime } from "@/lib/realtime/bus";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import { auditService } from "@/services/audit/audit.service";
import type { Role } from "@prisma/client";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Roles an owner may assign/edit. SUPER_ADMIN is NEVER accepted here. */
const EDITABLE_ROLES = ["ADMIN", "CASHIER", "KITCHEN"] as const;
type EditableRole = (typeof EDITABLE_ROLES)[number];

const STAFF_PASSWORD_MIN = 8;
const STAFF_PASSWORD_MAX = 72;
const STAFF_NAME_MAX = 80;

export class UserService {
  /**
   * Admin: list staff users of the restaurant (passwords never leave the
   * server — only a hasPassword flag is returned).
   */
  async listUsers(restaurantId: string) {
    const users = await prisma.user.findMany({
      where: { restaurantId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });
    return { items: users };
  }

  /**
   * Admin: create a staff user (Co-Admin ADMIN, CASHIER or KITCHEN) and
   * optionally assign the new account to one branch (branchId).
   */
  async createUser(input: {
    restaurantId: string;
    adminId: string;
    name: string;
    email: string;
    password: string;
    role: "ADMIN" | "CASHIER" | "KITCHEN";
    /** Optional branch assignment; null/absent = access to all branches. */
    branchId?: string | null;
  }) {
    const name = input.name?.trim();
    const email = (input.email || "").trim().toLowerCase();
    if (!name || name.length < 2) {
      throw new ValidationError("Nama minimal 2 karakter");
    }
    if (!EMAIL_RE.test(email)) {
      throw new ValidationError("Email tidak valid");
    }
    if (!input.password || input.password.length < 6) {
      throw new ValidationError("Password minimal 6 karakter");
    }
    if (
      input.role !== "ADMIN" &&
      input.role !== "CASHIER" &&
      input.role !== "KITCHEN"
    ) {
      throw new ValidationError("Role harus ADMIN, CASHIER, atau KITCHEN");
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictError("Email sudah terdaftar");
    }

    // The branch must belong to THIS tenant — a client-supplied id can never
    // attach a staff account to another restaurant's branch.
    const branchId = input.branchId?.trim() || null;
    if (branchId) {
      const branch = await prisma.branch.findFirst({
        where: { id: branchId, restaurantId: input.restaurantId },
        select: { id: true },
      });
      if (!branch) {
        throw new ValidationError("Cabang tidak ditemukan");
      }
    }

    const password = await bcrypt.hash(input.password, 12);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          restaurantId: input.restaurantId,
          name,
          email,
          password,
          role: input.role as Role,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      });

      if (branchId) {
        await tx.userBranch.create({
          data: { userId: created.id, branchId },
        });
      }

      return created;
    });

    emitRealtime(input.restaurantId, REALTIME_EVENT_TYPES.USER_CREATED, user.id, {
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    });

    await auditService.log({
      restaurantId: input.restaurantId,
      userId: input.adminId,
      action: "USER_CREATED",
      entityType: "User",
      entityId: user.id,
      details: {
        email: user.email,
        role: user.role,
        name: user.name,
        branchId,
      },
    });

    return user;
  }

  /**
   * Toggle a staff member active/inactive (admin). Never self-deactivate.
   */
  async setUserActive(input: {
    restaurantId: string;
    adminId: string;
    userId: string;
    isActive: boolean;
  }) {
    if (input.userId === input.adminId && !input.isActive) {
      throw new ValidationError("Tidak dapat menonaktifkan akun sendiri");
    }
    const user = await prisma.user.findFirst({
      where: { id: input.userId, restaurantId: input.restaurantId },
    });
    if (!user) {
      throw new NotFoundError("User tidak ditemukan");
    }
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        isActive: input.isActive,
        // Invalidate every existing session for this user (M3): JWTs carry
        // the pre-bump sessionVersion and are rejected on the next request.
        sessionVersion: { increment: 1 },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
      },
    });

    await auditService.log({
      restaurantId: input.restaurantId,
      userId: input.adminId,
      action: input.isActive ? "USER_ACTIVATED" : "USER_DEACTIVATED",
      entityType: "User",
      entityId: user.id,
      details: { email: user.email, role: user.role },
    });

    return updated;
  }

  /**
   * Admin: edit a staff account (name/email/role/branch/active) and optionally
   * reset its password.
   *
   * Security rules (all enforced server-side):
   *   - the target MUST belong to the actor's restaurant (cross-tenant → 404),
   *   - SUPER_ADMIN can never be edited or granted (403),
   *   - an admin cannot change their own role / deactivate themselves,
   *   - an admin resets their OWN password through the profile page only,
   *   - the last active ADMIN of a tenant can never be demoted/deactivated,
   *   - a branch assignment must belong to the actor's restaurant (403),
   *   - a password reset bumps `sessionVersion` (old sessions sign out).
   *
   * The returned row never contains `password`, `pin` or `pinHash`.
   */
  async updateStaffUser(input: {
    restaurantId: string;
    adminId: string;
    userId: string;
    name?: unknown;
    email?: unknown;
    role?: unknown;
    isActive?: unknown;
    /** `undefined` = leave assignments untouched; null/"" = all branches. */
    branchId?: unknown;
    /** `undefined`/""/null = password unchanged. */
    newPassword?: unknown;
  }) {
    // Fetch by id first so a SUPER_ADMIN target can be answered with an
    // explicit 403 instead of looking like a missing tenant row.
    const target = await prisma.user.findUnique({
      where: { id: input.userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        restaurantId: true,
      },
    });
    if (!target) {
      throw new NotFoundError("User tidak ditemukan");
    }
    if (target.role === "SUPER_ADMIN") {
      throw new ForbiddenError(
        "Akun Pengelola Aplikasi tidak dapat diubah dari dashboard toko"
      );
    }
    // Same 404 for another tenant's user: never confirm that the account
    // exists somewhere else.
    if (target.restaurantId !== input.restaurantId) {
      throw new NotFoundError("User tidak ditemukan");
    }

    const isSelf = target.id === input.adminId;

    // ---- name -------------------------------------------------------------
    let name: string | undefined;
    if (input.name !== undefined) {
      name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
      if (name.length < 2) {
        throw new ValidationError("Nama minimal 2 karakter");
      }
      if (name.length > STAFF_NAME_MAX) {
        throw new ValidationError(`Nama maksimal ${STAFF_NAME_MAX} karakter`);
      }
    }

    // ---- email ------------------------------------------------------------
    let email: string | undefined;
    if (input.email !== undefined) {
      email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
      if (!EMAIL_RE.test(email)) {
        throw new ValidationError("Email tidak valid");
      }
      const existing = await prisma.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existing && existing.id !== target.id) {
        throw new ConflictError("Email sudah digunakan akun lain");
      }
    }

    // ---- role -------------------------------------------------------------
    let role: EditableRole | undefined;
    if (input.role !== undefined) {
      if (input.role === "SUPER_ADMIN") {
        throw new ForbiddenError(
          "Peran Pengelola Aplikasi tidak dapat diberikan dari dashboard toko"
        );
      }
      if (
        typeof input.role !== "string" ||
        !(EDITABLE_ROLES as readonly string[]).includes(input.role)
      ) {
        throw new ValidationError("Role harus ADMIN, CASHIER, atau KITCHEN");
      }
      role = input.role as EditableRole;
    }

    // ---- isActive ---------------------------------------------------------
    let isActive: boolean | undefined;
    if (input.isActive !== undefined) {
      if (typeof input.isActive !== "boolean") {
        throw new ValidationError("Status akun tidak valid");
      }
      isActive = input.isActive;
    }

    // ---- self-protection --------------------------------------------------
    if (isSelf) {
      if (role !== undefined && role !== target.role) {
        throw new ForbiddenError("Anda tidak dapat mengubah peran akun sendiri");
      }
      if (isActive === false) {
        throw new ForbiddenError("Anda tidak dapat menonaktifkan akun sendiri");
      }
    }

    // ---- last-admin protection -------------------------------------------
    const losesAdmin =
      target.role === "ADMIN" &&
      target.isActive &&
      ((role !== undefined && role !== "ADMIN") || isActive === false);
    if (losesAdmin) {
      const otherActiveAdmins = await prisma.user.count({
        where: {
          restaurantId: input.restaurantId,
          role: "ADMIN",
          isActive: true,
          id: { not: target.id },
        },
      });
      if (otherActiveAdmins === 0) {
        throw new ForbiddenError(
          "Toko harus memiliki minimal satu Co-Admin aktif"
        );
      }
    }

    // ---- optional password reset -----------------------------------------
    const rawPassword =
      typeof input.newPassword === "string" ? input.newPassword : "";
    let passwordHash: string | undefined;
    if (rawPassword.length > 0) {
      if (isSelf) {
        throw new ForbiddenError(
          "Ubah kata sandi akun Anda sendiri melalui menu Profil Saya"
        );
      }
      // Only operational staff accounts can have their password reset by the
      // store admin (CASHIER/KITCHEN). Another ADMIN must use the profile
      // page, exactly like the owner.
      if (target.role !== "CASHIER" && target.role !== "KITCHEN") {
        throw new ForbiddenError(
          "Password akun Co-Admin hanya dapat diubah oleh pemiliknya di menu Profil Saya"
        );
      }
      if (rawPassword.length < STAFF_PASSWORD_MIN) {
        throw new ValidationError(
          `Password baru minimal ${STAFF_PASSWORD_MIN} karakter`
        );
      }
      if (rawPassword.length > STAFF_PASSWORD_MAX) {
        throw new ValidationError(
          `Password baru maksimal ${STAFF_PASSWORD_MAX} karakter`
        );
      }
      passwordHash = await bcrypt.hash(rawPassword, 12);
    }

    // ---- branch assignment ------------------------------------------------
    let branchId: string | null | undefined;
    if (input.branchId !== undefined) {
      if (input.branchId !== null && typeof input.branchId !== "string") {
        throw new ValidationError("Cabang tidak valid");
      }
      branchId = typeof input.branchId === "string" ? input.branchId.trim() : null;
      if (!branchId) branchId = null;
      if (branchId) {
        const branch = await prisma.branch.findFirst({
          where: { id: branchId, restaurantId: input.restaurantId },
          select: { id: true },
        });
        if (!branch) {
          throw new ForbiddenError("Cabang tidak ditemukan di toko ini");
        }
      }
    }

    const hasProfileChange =
      name !== undefined ||
      email !== undefined ||
      role !== undefined ||
      isActive !== undefined ||
      branchId !== undefined;
    if (!hasProfileChange && !passwordHash) {
      throw new ValidationError("Tidak ada perubahan untuk disimpan");
    }

    const data: {
      name?: string;
      email?: string;
      role?: Role;
      isActive?: boolean;
      password?: string;
      sessionVersion?: { increment: number };
    } = {};
    if (name !== undefined) data.name = name;
    if (email !== undefined) data.email = email;
    if (role !== undefined) data.role = role as Role;
    if (isActive !== undefined) data.isActive = isActive;
    if (passwordHash) data.password = passwordHash;
    // A reset password or a deactivation invalidates every existing session;
    // re-activating an account must not do so again.
    if (passwordHash || isActive === false) {
      data.sessionVersion = { increment: 1 };
    }

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: target.id },
        data,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      });

      if (branchId !== undefined) {
        await tx.userBranch.deleteMany({ where: { userId: target.id } });
        if (branchId) {
          await tx.userBranch.create({
            data: { userId: target.id, branchId },
          });
        }
      }

      return row;
    });

    emitRealtime(input.restaurantId, REALTIME_EVENT_TYPES.USER_UPDATED, updated.id, {
      userId: updated.id,
      name: updated.name,
      email: updated.email,
      role: updated.role,
    });

    const changedFields = [
      ...(name !== undefined ? ["name"] : []),
      ...(email !== undefined ? ["email"] : []),
      ...(role !== undefined ? ["role"] : []),
      ...(isActive !== undefined ? ["isActive"] : []),
      ...(branchId !== undefined ? ["branchId"] : []),
      ...(passwordHash ? ["password"] : []),
    ];

    await auditService.log({
      restaurantId: input.restaurantId,
      userId: input.adminId,
      action: "USER_UPDATED",
      entityType: "User",
      entityId: updated.id,
      // Never log the plaintext password or its hash.
      details: {
        email: updated.email,
        role: updated.role,
        fields: changedFields,
        passwordReset: Boolean(passwordHash),
        branchId: branchId ?? null,
      },
    });

    return updated;
  }

  /**
   * Current user changes their own password (requires the current password).
   */
  async changeOwnPassword(input: {
    restaurantId: string;
    userId: string;
    currentPassword: string;
    newPassword: string;
  }) {
    if (!input.currentPassword || !input.newPassword) {
      throw new ValidationError("Password wajib diisi");
    }
    if (input.newPassword.length < 6) {
      throw new ValidationError("Password baru minimal 6 karakter");
    }
    const user = await prisma.user.findFirst({
      where: { id: input.userId, restaurantId: input.restaurantId },
    });
    if (!user) {
      throw new NotFoundError("User tidak ditemukan");
    }
    const valid = await bcrypt.compare(input.currentPassword, user.password);
    if (!valid) {
      throw new ValidationError("Password saat ini salah");
    }
    const password = await bcrypt.hash(input.newPassword, 12);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password,
        // Invalidate every existing session (M3) — including the current
        // one: the client is signed out cleanly after a successful change.
        sessionVersion: { increment: 1 },
      },
    });

    await auditService.log({
      restaurantId: input.restaurantId,
      userId: input.userId,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: user.id,
    });

    return { success: true };
  }
}

export const userService = new UserService();
