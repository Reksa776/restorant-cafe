import bcrypt from "bcryptjs";
import { requireAuth } from "@/lib/auth-helpers";
import {
  AppError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { prisma } from "@/lib/prisma";

// ============================================================
// SUPER ADMIN (Pengelola Aplikasi) GUARD
//
// Two independent ways to be the platform owner:
//   1. User.role = SUPER_ADMIN  — the canonical platform role. This account is
//      NOT bound to a restaurant (restaurantId = null) and only exists for
//      /super-admin + /api/super-admin.
//   2. SUPERADMIN_EMAILS allow-list — legacy cross-tenant payout access for a
//      normal ADMIN account. Kept so existing deployments do not break.
//
// SECURITY NOTES
// - The user is resolved from the AUTHENTICATED session/DB row, never from a
//   header or body, so a client cannot claim to be the platform owner.
// - The DB row is re-read on every request: role changes and session
//   revocation (sessionVersion) take effect immediately.
// - An inactive account is always rejected.
// ============================================================

export interface SuperAdminContext {
  userId: string;
  /** null for the platform role — a SUPER_ADMIN belongs to no tenant. */
  restaurantId: string | null;
  email: string;
  role: string;
}

/** Parsed allow-list of super admin emails (lower-case, no blanks). */
export function getSuperAdminEmails(): string[] {
  return (process.env.SUPERADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.length > 0);
}

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return getSuperAdminEmails().includes(email.trim().toLowerCase());
}

/** True when the DB role grants the platform dashboard. */
export function isSuperAdminRole(role?: string | null): boolean {
  return role === "SUPER_ADMIN";
}

/**
 * Resolve the authenticated user and require platform-owner access.
 * Throws UnauthorizedError (401) when there is no session and ForbiddenError
 * (403) when the account is neither SUPER_ADMIN nor on SUPERADMIN_EMAILS.
 */
export async function requireSuperAdmin(): Promise<SuperAdminContext> {
  const session = await requireAuth();
  if (!session.user.email) {
    throw new UnauthorizedError("Sesi tidak memiliki email");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      email: true,
      role: true,
      restaurantId: true,
      isActive: true,
      sessionVersion: true,
    },
  });

  if (
    !user ||
    !user.isActive ||
    user.sessionVersion !== session.user.sessionVersion
  ) {
    throw new UnauthorizedError("Sesi sudah berakhir, silakan masuk kembali");
  }

  if (!isSuperAdminRole(user.role) && !isSuperAdminEmail(user.email)) {
    throw new ForbiddenError(
      "Akun Anda tidak memiliki akses ke Dashboard Pengelola Aplikasi"
    );
  }

  return {
    userId: user.id,
    restaurantId: user.restaurantId,
    email: user.email,
    role: user.role,
  };
}

/**
 * Re-verify the currently signed-in SUPER_ADMIN's password.
 *
 * Sensitive platform actions (permanent tenant deletion) must not rely on the
 * session cookie alone. The hash is read from the DB row identified by the
 * SESSION user id — never from the request body — and compared with the same
 * bcrypt helper the login flow uses.
 *
 * Missing password  → 400 VALIDATION_ERROR
 * Wrong password    → 403 INVALID_PASSWORD (does not touch tenant data)
 * Non-platform role → 403 FORBIDDEN
 */
export async function verifySuperAdminPassword(
  sessionUserId: string,
  password?: string
): Promise<void> {
  if (!password) {
    throw new ValidationError("Password akun Super Admin wajib diisi");
  }

  const user = await prisma.user.findUnique({
    where: { id: sessionUserId },
    select: { password: true, role: true, isActive: true },
  });

  if (!user || !user.isActive) {
    throw new UnauthorizedError("Sesi sudah berakhir, silakan masuk kembali");
  }

  if (!isSuperAdminRole(user.role)) {
    throw new ForbiddenError(
      "Hanya akun SUPER_ADMIN yang dapat melakukan tindakan ini"
    );
  }

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) {
    throw new AppError(
      "Password akun Super Admin salah",
      403,
      "INVALID_PASSWORD"
    );
  }
}
