import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ValidationError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type { AuthenticatedContext } from "@/lib/auth-helpers";
import { auditService } from "@/services/audit/audit.service";
import { workDateOf } from "@/services/attendance/attendance.service";
import { buildTenantPublicUrl } from "@/lib/tenant-url";
import { isValidAvatarUrl } from "@/lib/avatar";
import { normalizePhone, isValidIndonesianPhone } from "@/lib/phone";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_NAME_MIN_LENGTH,
  isPasswordAcceptable,
  isStaffRole,
  profileRoleLabel,
} from "@/lib/profile";
import {
  PLAN_CATALOG,
  daysRemaining,
  type PlanCode,
} from "@/lib/subscription";

// ============================================================
// PROFIL AKUN (server-side)
//
// Satu service untuk GET/PATCH /api/profile dan POST /api/profile/password.
//
// Batas kepemilikan: SEMUA operasi memakai `ctx.userId` dari sesi. Tidak ada
// parameter userId pada endpoint mana pun, sehingga akun ini mustahil dipakai
// untuk membaca atau mengubah profil orang lain. `restaurantId` juga berasal
// dari sesi (requireRoles), bukan dari body/query.
// ============================================================

const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  TRIAL: "Masa Percobaan",
  ACTIVE: "Aktif",
  PAST_DUE: "Menunggu Pembayaran",
  CANCELLED: "Dibatalkan",
  EXPIRED: "Berakhir",
};

const ATTENDANCE_STATUS_LABEL: Record<string, string> = {
  PRESENT: "Hadir",
  LATE: "Terlambat",
  ABSENT: "Tidak Hadir",
  ON_LEAVE: "Izin / Cuti",
};

export interface ProfileBranchDto {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

export interface ProfileDto {
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    avatarUrl: string | null;
    role: string;
    roleLabel: string;
    joinedAt: string;
  };
  /** Cabang yang boleh diakses user ini (pemilik = seluruh cabang). */
  assignedBranches: ProfileBranchDto[];
  /** Cabang konteks aktif (dipakai label "Kasir · Cabang X"). */
  activeBranchId: string | null;
  restaurant: {
    id: string;
    name: string;
    slug: string;
    /** Alamat web toko: https://<slug>.<ROOT_DOMAIN> (atau /r/<slug>). */
    storeUrl: string;
    activeBranchCount: number;
    planCode: string;
    planName: string;
    billingCycle: string;
    status: string;
    statusLabel: string;
    currentPeriodEnd: string | null;
    daysRemaining: number | null;
  } | null;
  /** Hanya untuk CASHIER/KITCHEN — null untuk pemilik usaha. */
  staff: {
    openShift: {
      id: string;
      shiftNumber: string;
      openedAt: string;
      openingCash: string;
      branchName: string | null;
    } | null;
    todayAttendance: {
      id: string;
      clockInAt: string;
      clockOutAt: string | null;
      status: string;
      statusLabel: string;
      branchName: string | null;
    } | null;
  } | null;
}

function normalizeName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (name.length < PROFILE_NAME_MIN_LENGTH) {
    throw new ValidationError("Nama lengkap minimal 2 karakter");
  }
  if (name.length > PROFILE_NAME_MAX_LENGTH) {
    throw new ValidationError(
      `Nama lengkap maksimal ${PROFILE_NAME_MAX_LENGTH} karakter`
    );
  }
  return name;
}

/** `null` = kosongkan nomor; selain itu harus nomor Indonesia yang sah. */
function normalizeProfilePhone(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ValidationError("Nomor WhatsApp/HP tidak valid");
  }
  const normalized = normalizePhone(raw);
  if (!normalized || !isValidIndonesianPhone(normalized)) {
    throw new ValidationError(
      "Nomor WhatsApp/HP tidak valid. Contoh: 0812 3456 7890"
    );
  }
  return normalized;
}

export class ProfileService {
  async getOwnProfile(ctx: AuthenticatedContext): Promise<ProfileDto> {
    const user = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new NotFoundError("Akun tidak ditemukan");
    }

    const restaurant = await prisma.restaurant.findUnique({
      where: { id: ctx.restaurantId },
      select: {
        id: true,
        name: true,
        slug: true,
        subscription: {
          select: {
            planCode: true,
            billingCycle: true,
            status: true,
            currentPeriodEnd: true,
          },
        },
      },
    });

    // Pemilik usaha selalu melihat seluruh cabang; staf dibatasi ke
    // penugasannya (UserBranch) dan hanya melihat cabang aktif.
    const branchWhere = {
      restaurantId: ctx.restaurantId,
      ...(ctx.role !== "ADMIN" && ctx.branchScoped
        ? { id: { in: ctx.branchIds } }
        : {}),
    };
    const branches = await prisma.branch.findMany({
      where: branchWhere,
      orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
      select: { id: true, name: true, code: true, isActive: true },
    });

    const activeBranchId =
      (ctx.branchId && branches.find((b) => b.id === ctx.branchId)?.id) ||
      branches[0]?.id ||
      null;

    const staff = isStaffRole(user.role)
      ? await this.loadStaffContext(ctx)
      : null;

    const subscription = restaurant?.subscription ?? null;
    const planCode = (subscription?.planCode ?? "STARTER") as PlanCode;
    const periodEnd = subscription?.currentPeriodEnd ?? null;

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        role: user.role,
        roleLabel: profileRoleLabel(user.role),
        joinedAt: user.createdAt.toISOString(),
      },
      assignedBranches: branches,
      activeBranchId,
      restaurant: restaurant
        ? {
            id: restaurant.id,
            name: restaurant.name,
            slug: restaurant.slug,
            storeUrl: buildTenantPublicUrl(restaurant.slug),
            activeBranchCount: branches.filter((b) => b.isActive).length,
            planCode,
            planName: PLAN_CATALOG[planCode]?.name ?? planCode,
            billingCycle: subscription?.billingCycle ?? "MONTHLY",
            status: subscription?.status ?? "TRIAL",
            statusLabel:
              SUBSCRIPTION_STATUS_LABEL[subscription?.status ?? "TRIAL"] ??
              "Masa Percobaan",
            currentPeriodEnd: periodEnd ? periodEnd.toISOString() : null,
            daysRemaining: periodEnd ? daysRemaining(periodEnd) : null,
          }
        : null,
      staff,
    };
  }

  /**
   * Shift terbuka & absensi hari ini — hanya untuk CASHIER/KITCHEN.
   *
   * Shift dicari untuk SEMUA cabang penugasan user (bukan hanya cabang pertama)
   * supaya kartu profil tidak pernah berkata "Belum Buka Shift" padahal kasir
   * sedang membuka shift di cabang lain. Nama cabangnya ikut dikembalikan.
   */
  private async loadStaffContext(
    ctx: AuthenticatedContext
  ): Promise<NonNullable<ProfileDto["staff"]>> {
    const [shift, attendance] = await Promise.all([
      prisma.cashierShift.findFirst({
        where: {
          restaurantId: ctx.restaurantId,
          userId: ctx.userId,
          status: "OPEN",
        },
        orderBy: { openedAt: "desc" },
        select: {
          id: true,
          shiftNumber: true,
          openedAt: true,
          openingCash: true,
          branch: { select: { name: true } },
        },
      }),
      prisma.attendance.findUnique({
        where: {
          userId_workDate: { userId: ctx.userId, workDate: workDateOf() },
        },
        select: {
          id: true,
          clockInAt: true,
          clockOutAt: true,
          status: true,
          branch: { select: { name: true } },
        },
      }),
    ]);

    return {
      openShift: shift
        ? {
            id: shift.id,
            shiftNumber: shift.shiftNumber,
            openedAt: shift.openedAt.toISOString(),
            openingCash: shift.openingCash.toString(),
            branchName: shift.branch?.name ?? null,
          }
        : null,
      todayAttendance: attendance
        ? {
            id: attendance.id,
            clockInAt: attendance.clockInAt.toISOString(),
            clockOutAt: attendance.clockOutAt
              ? attendance.clockOutAt.toISOString()
              : null,
            status: attendance.status,
            statusLabel:
              ATTENDANCE_STATUS_LABEL[attendance.status] ?? attendance.status,
            branchName: attendance.branch?.name ?? null,
          }
        : null,
    };
  }

  /**
   * Perbarui profil MILIK SENDIRI. Hanya nama, nomor HP, dan foto profil —
   * email, peran, cabang, dan status akun tidak dapat diubah dari sini
   * (perubahan itu wewenang pemilik usaha di /admin/users).
   */
  async updateOwnProfile(
    ctx: AuthenticatedContext,
    input: { name?: unknown; phone?: unknown; avatarUrl?: unknown }
  ) {
    const data: {
      name?: string;
      phone?: string | null;
      avatarUrl?: string | null;
    } = {};

    if (input.name !== undefined) {
      data.name = normalizeName(input.name);
    }

    if (input.phone !== undefined) {
      data.phone = normalizeProfilePhone(input.phone);
    }

    if (input.avatarUrl !== undefined) {
      if (input.avatarUrl === null || input.avatarUrl === "") {
        data.avatarUrl = null;
      } else if (
        typeof input.avatarUrl === "string" &&
        isValidAvatarUrl(input.avatarUrl, ctx.userId)
      ) {
        data.avatarUrl = input.avatarUrl;
      } else {
        throw new ForbiddenError("Foto profil tidak valid");
      }
    }

    if (Object.keys(data).length === 0) {
      throw new ValidationError("Tidak ada perubahan untuk disimpan");
    }

    const updated = await prisma.user.update({
      where: { id: ctx.userId },
      data,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        avatarUrl: true,
        role: true,
        createdAt: true,
      },
    });

    await auditService.log({
      restaurantId: ctx.restaurantId,
      userId: ctx.userId,
      action: "PROFILE_UPDATED",
      entityType: "User",
      entityId: ctx.userId,
      details: { fields: Object.keys(data) },
    });

    return {
      ...updated,
      roleLabel: profileRoleLabel(updated.role),
      joinedAt: updated.createdAt.toISOString(),
    };
  }

  /**
   * Ganti kata sandi milik sendiri.
   *
   * `sessionVersion` dinaikkan (seluruh JWT lama mati — perangkat lain ikut
   * keluar). Route memanggil ulang `signIn("credentials")` dengan kata sandi
   * baru agar browser yang sedang dipakai TETAP masuk dengan token versi baru.
   */
  async changeOwnPassword(
    ctx: AuthenticatedContext,
    input: { currentPassword?: unknown; newPassword?: unknown }
  ): Promise<{ email: string }> {
    const currentPassword =
      typeof input.currentPassword === "string" ? input.currentPassword : "";
    const newPassword =
      typeof input.newPassword === "string" ? input.newPassword : "";

    if (!currentPassword) {
      throw new ValidationError("Kata sandi lama wajib diisi");
    }
    if (!newPassword) {
      throw new ValidationError("Kata sandi baru wajib diisi");
    }
    if (newPassword.length > PASSWORD_MAX_LENGTH) {
      throw new ValidationError(
        `Kata sandi baru maksimal ${PASSWORD_MAX_LENGTH} karakter`
      );
    }
    if (!isPasswordAcceptable(newPassword)) {
      throw new ValidationError(
        `Kata sandi baru minimal ${PASSWORD_MIN_LENGTH} karakter dan harus mengandung huruf serta angka`
      );
    }

    const user = await prisma.user.findFirst({
      where: { id: ctx.userId, restaurantId: ctx.restaurantId },
      select: { id: true, email: true, password: true },
    });
    if (!user) {
      throw new NotFoundError("Akun tidak ditemukan");
    }

    const valid = await bcrypt.compare(currentPassword, user.password);
    if (!valid) {
      throw new ValidationError("Kata sandi lama tidak sesuai");
    }

    const sameAsOld = await bcrypt.compare(newPassword, user.password);
    if (sameAsOld) {
      throw new ValidationError(
        "Kata sandi baru harus berbeda dari kata sandi lama"
      );
    }

    const password = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({
      where: { id: user.id },
      data: { password, sessionVersion: { increment: 1 } },
    });

    await auditService.log({
      restaurantId: ctx.restaurantId,
      userId: ctx.userId,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: user.id,
    });

    return { email: user.email };
  }
}

export const profileService = new ProfileService();
