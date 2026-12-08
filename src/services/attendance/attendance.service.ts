import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import {
  assertBranchInScope,
  effectiveWriteBranchId,
  type AuthenticatedContext,
} from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { auditService } from "@/services/audit/audit.service";
import { buildCsv } from "@/lib/csv";

// ============================================================
// ABSENSI KARYAWAN (server-side)
//
// Time is SERVER time, never a client-supplied timestamp: "Absen Masuk" cannot
// be back-dated or forward-dated by editing the browser clock.
//
// One record per employee per calendar day (`workDate`, unique with userId), so
// the day is the unit of attendance — clocking in twice is impossible and
// clocking out always targets the open record of TODAY.
//
// PIN attendance (feature `attendancePin`) is server-authoritative too:
//   - the PIN is stored ONLY as a bcrypt hash, one row per employee + branch;
//   - every lookup is filtered by restaurantId + branchId + userId, so a PIN
//     from tenant A can never authenticate an employee of tenant B;
//   - 5 wrong PINs lock that employee at that branch for 15 minutes (stored in
//     the DB, so it survives restarts and works across instances).
//
// Face attendance (`attendanceFace`) is a SLOT only. This module never fakes a
// biometric match: when the slot is open it reports NOT_AVAILABLE until real
// verification and PDP consent exist.
// ============================================================

/** Maximum length for the optional note. */
const MAX_NOTE_LENGTH = 500;

/** PIN is 4–6 digits; leading zeroes are meaningful (`0123`). */
const PIN_PATTERN = /^\d{4,6}$/;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MS = 15 * 60_000;

/**
 * Local calendar day as a DATE-only value.
 *
 * Prisma maps `@db.Date` to a JS Date, and MySQL DATE has no timezone. Storing
 * the day as UTC midnight of the LOCAL calendar day keeps the value stable
 * regardless of server TZ, and `toISOString().slice(0, 10)` then reads back
 * exactly the day the employee worked.
 */
export function workDateOf(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/** `YYYY-MM-DD` of a DATE-only column value. */
function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function normalizeNote(notes?: string | null): string | null {
  const trimmed = typeof notes === "string" ? notes.trim() : "";
  if (!trimmed) return null;
  if (trimmed.length > MAX_NOTE_LENGTH) {
    throw new ValidationError(
      `Catatan absensi maksimal ${MAX_NOTE_LENGTH} karakter`
    );
  }
  return trimmed;
}

function normalizePin(pin: unknown): string {
  const value = typeof pin === "string" ? pin.trim() : "";
  if (!PIN_PATTERN.test(value)) {
    throw new ValidationError("PIN absensi harus 4–6 digit angka");
  }
  return value;
}

/**
 * Resolve the branch the employee is clocking in/out at — server-side, never
 * from an unvalidated body field — and prove it belongs to THIS tenant.
 */
async function resolvePinBranch(ctx: AuthenticatedContext): Promise<string> {
  const branchId = effectiveWriteBranchId(ctx);
  if (!branchId) {
    throw new ValidationError(
      "Pilih cabang terlebih dahulu untuk absensi PIN."
    );
  }
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, restaurantId: ctx.restaurantId },
    select: { id: true },
  });
  if (!branch) {
    throw new ForbiddenError("Cabang tidak ditemukan");
  }
  return branchId;
}

/**
 * Verify the PIN for exactly this employee + tenant + branch.
 *
 * Every failure is deliberate and machine-readable:
 *   PIN_NOT_SET  (409) — no PIN configured for this branch yet;
 *   PIN_LOCKED   (429) — throttle active, with `retryAt`;
 *   INVALID_PIN  (403) — wrong PIN (403, not 401, so the axios client does not
 *                        treat it as an expired session and sign the user out).
 */
async function assertPinMatches(input: {
  restaurantId: string;
  branchId: string;
  userId: string;
  pin: string;
}): Promise<void> {
  const row = await prisma.attendancePin.findFirst({
    where: {
      restaurantId: input.restaurantId,
      branchId: input.branchId,
      userId: input.userId,
    },
    select: {
      id: true,
      pinHash: true,
      failedAttempts: true,
      lockedUntil: true,
    },
  });

  if (!row) {
    throw new AppError(
      "PIN absensi belum diatur untuk cabang ini. Minta pemilik/admin membuatkannya.",
      409,
      "PIN_NOT_SET"
    );
  }

  const now = new Date();
  if (row.lockedUntil && row.lockedUntil > now) {
    const minutes = Math.max(
      1,
      Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 60_000)
    );
    throw new AppError(
      `Terlalu banyak PIN salah. Coba lagi dalam ${minutes} menit.`,
      429,
      "PIN_LOCKED",
      { retryAt: row.lockedUntil.toISOString() }
    );
  }

  const valid = await bcrypt.compare(input.pin, row.pinHash);
  if (!valid) {
    // An expired lock starts a fresh attempt window.
    const attempts =
      (row.lockedUntil && row.lockedUntil <= now ? 0 : row.failedAttempts) + 1;
    const locked = attempts >= MAX_PIN_ATTEMPTS;

    await prisma.attendancePin.update({
      where: { id: row.id },
      data: locked
        ? { failedAttempts: 0, lockedUntil: new Date(now.getTime() + PIN_LOCK_MS) }
        : { failedAttempts: attempts, lockedUntil: null },
    });

    if (locked) {
      throw new AppError(
        `PIN salah ${MAX_PIN_ATTEMPTS} kali. Absensi PIN dikunci 15 menit.`,
        429,
        "PIN_LOCKED",
        { retryAt: new Date(now.getTime() + PIN_LOCK_MS).toISOString() }
      );
    }

    throw new AppError(
      `PIN absensi salah. Sisa percobaan: ${
        MAX_PIN_ATTEMPTS - attempts
      }.`,
      403,
      "INVALID_PIN",
      { remainingAttempts: MAX_PIN_ATTEMPTS - attempts }
    );
  }

  // Successful verification clears the throttle for the next shift.
  if (row.failedAttempts !== 0 || row.lockedUntil) {
    await prisma.attendancePin.update({
      where: { id: row.id },
      data: { failedAttempts: 0, lockedUntil: null },
    });
  }
}

/** Public-safe shape returned to the client — no tenant internals. */
export interface AttendanceDto {
  id: string;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  status: "PRESENT" | "LATE" | "ABSENT" | "ON_LEAVE";
  notes: string | null;
  branch: { id: string; name: string; code: string } | null;
}

/** Admin-facing PIN status. The hash never leaves the server. */
export interface AttendancePinDto {
  branchId: string;
  lockedUntil: string | null;
  updatedAt: string;
}

/** One staff member's aggregate for a branch + date range. */
export interface AttendanceSummaryRow {
  userId: string;
  userName: string;
  userRole: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  /** Days with status PRESENT or LATE (ABSENT/ON_LEAVE never count). */
  presentDays: number;
  /** Closed sessions only — an open session contributes no minutes. */
  totalWorkedMinutes: number;
  /** Sessions with a clock-in but no clock-out (PRESENT/LATE only). */
  openSessions: number;
}

export interface AttendanceSummary {
  from: string;
  to: string;
  branch: { id: string; name: string; code: string };
  rows: AttendanceSummaryRow[];
  totals: {
    staffCount: number;
    presentDays: number;
    totalWorkedMinutes: number;
    openSessions: number;
  };
}

/** One raw row of the admin monitoring log (no PIN field exists here). */
export interface AttendanceLogRow {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  status: string;
  notes: string | null;
}

export interface AttendanceLog {
  from: string;
  to: string;
  branch: { id: string; name: string; code: string };
  rows: AttendanceLogRow[];
}

const includeBranch = {
  branch: { select: { id: true, name: true, code: true } },
} as const;

type AttendanceRow = {
  id: string;
  workDate: Date;
  clockInAt: Date;
  clockOutAt: Date | null;
  status: string;
  notes: string | null;
  branch: { id: string; name: string; code: string } | null;
};

function toDto(row: AttendanceRow): AttendanceDto {
  return {
    id: row.id,
    workDate: dateKey(row.workDate),
    clockInAt: row.clockInAt.toISOString(),
    clockOutAt: row.clockOutAt ? row.clockOutAt.toISOString() : null,
    status: row.status as AttendanceDto["status"],
    notes: row.notes,
    branch: row.branch,
  };
}

// ============================================================
// REKAP ABSENSI (admin, per branch + date range)
//
// Reads the EXISTING Attendance rows only — no summary table is created and
// the clock-in/clock-out paths above are untouched. Every query is filtered
// by restaurantId AND by the requested branchId (validated against the user's
// branch access), so a tenant can never read another tenant's attendance.
// PIN data is never joined, selected, returned or exported.
// ============================================================

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SUMMARY_DAYS = 366;

function parseDateOnly(value: string, label: string): Date {
  if (!DATE_ONLY_RE.test(value)) {
    throw new ValidationError(`${label} harus berformat YYYY-MM-DD`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new ValidationError(`${label} bukan tanggal yang valid`);
  }
  return date;
}

/** Default range = current month to date (server local calendar). */
export function defaultAttendanceSummaryRange(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const firstOfMonth = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), 1)
  );
  return { from: dateKey(firstOfMonth), to: dateKey(workDateOf(now)) };
}

function isPresentStatus(status: string): boolean {
  return status === "PRESENT" || status === "LATE";
}

/**
 * Clock-in/out is for OPERATIONAL staff only.
 *
 * ADMIN (and the cross-tenant SUPER_ADMIN) monitors attendance — it never
 * clocks itself in. A clear 403 `ADMIN_MONITORING_ONLY` is returned BEFORE any
 * PIN parsing/verification, so an owner never sees a misleading
 * "PIN salah / PIN belum diatur" error when they try to use the staff form.
 */
function assertClockableRole(ctx: AuthenticatedContext): void {
  if (ctx.role === "ADMIN" || ctx.role === "SUPER_ADMIN") {
    throw new AppError(
      "Admin hanya memantau absensi. Absen masuk/pulang dilakukan staf operasional dengan PIN.",
      403,
      "ADMIN_MONITORING_ONLY"
    );
  }
}

/** Max rows returned by the admin monitoring log for one filter request. */
const MAX_LOG_ROWS = 500;

/**
 * CSV text for a summary. Uses the shared `buildCsv` helper, so text cells
 * starting with `=`, `+`, `-` or `@` are prefixed with `'` (formula-injection
 * guard) and Excel receives a UTF-8 BOM + CRLF. No PIN field is included.
 */
export function buildAttendanceSummaryCsv(summary: AttendanceSummary): string {
  const header = [
    "Cabang",
    "Kode Cabang",
    "Staf",
    "Peran",
    "Hadir (hari)",
    "Total Jam Kerja",
    "Sesi Belum Pulang",
  ];
  const rows = summary.rows.map((row) => [
    row.branchName,
    row.branchCode,
    row.userName,
    row.userRole,
    row.presentDays,
    (row.totalWorkedMinutes / 60).toFixed(2),
    row.openSessions,
  ]);
  return buildCsv(header, rows);
}

async function createClockIn(
  ctx: AuthenticatedContext,
  branchId: string | null,
  notes?: string | null
): Promise<AttendanceDto> {
  const workDate = workDateOf();

  const existing = await prisma.attendance.findUnique({
    where: { userId_workDate: { userId: ctx.userId, workDate } },
    include: includeBranch,
  });
  if (existing) {
    throw new ConflictError(
      "Anda sudah absen masuk hari ini. Absen pulang saat selesai bertugas.",
      "ALREADY_CLOCKED_IN"
    );
  }

  const note = normalizeNote(notes);

  const row = await prisma.attendance.create({
    data: {
      restaurantId: ctx.restaurantId,
      branchId,
      userId: ctx.userId,
      workDate,
      clockInAt: new Date(),
      status: "PRESENT",
      notes: note,
    },
    include: includeBranch,
  });

  return toDto(row as AttendanceRow);
}

async function closeClockOut(
  ctx: AuthenticatedContext,
  notes?: string | null,
  expectedBranchId?: string | null
): Promise<AttendanceDto> {
  const workDate = workDateOf();
  const existing = await prisma.attendance.findUnique({
    where: { userId_workDate: { userId: ctx.userId, workDate } },
    include: includeBranch,
  });

  if (!existing || existing.restaurantId !== ctx.restaurantId) {
    throw new NotFoundError(
      "Anda belum absen masuk hari ini. Silakan absen masuk terlebih dahulu."
    );
  }
  if (existing.clockOutAt) {
    throw new ConflictError(
      "Anda sudah absen pulang hari ini.",
      "ALREADY_CLOCKED_OUT"
    );
  }
  if (
    expectedBranchId &&
    existing.branchId &&
    existing.branchId !== expectedBranchId
  ) {
    throw new ForbiddenError(
      "Absensi hari ini tercatat di cabang lain. Absen pulang di cabang tersebut."
    );
  }

  const note = normalizeNote(notes);
  const row = await prisma.attendance.update({
    where: { id: existing.id },
    data: {
      clockOutAt: new Date(),
      // The clock-out note is appended, never used to erase the clock-in one.
      notes: note
        ? [existing.notes, note]
            .filter(Boolean)
            .join(" · ")
            .slice(0, MAX_NOTE_LENGTH)
        : existing.notes,
    },
    include: includeBranch,
  });

  return toDto(row as AttendanceRow);
}

export const attendanceService = {
  /** Today's record of the signed-in employee, or null. */
  async getToday(ctx: AuthenticatedContext): Promise<AttendanceDto | null> {
    const row = await prisma.attendance.findUnique({
      where: {
        userId_workDate: { userId: ctx.userId, workDate: workDateOf() },
      },
      include: includeBranch,
    });
    if (!row || row.restaurantId !== ctx.restaurantId) return null;
    return toDto(row as AttendanceRow);
  },

  /** The employee's own attendance history (newest first). */
  async listMine(
    ctx: AuthenticatedContext,
    limit = 30
  ): Promise<AttendanceDto[]> {
    const take = Math.min(Math.max(limit, 1), 100);
    const rows = await prisma.attendance.findMany({
      where: { userId: ctx.userId, restaurantId: ctx.restaurantId },
      include: includeBranch,
      orderBy: [{ workDate: "desc" }, { clockInAt: "desc" }],
      take,
    });
    return rows.map((row) => toDto(row as AttendanceRow));
  },

  /**
   * Admin recap for ONE branch and a date range, aggregated per staff.
   *
   * - `branchId` is REQUIRED and validated with `assertBranchInScope`, which
   *   proves it belongs to the caller's restaurant and (for branch-scoped
   *   staff) to their assignments.
   * - `from`/`to` default to the current month; `to` is inclusive.
   * - Only closed sessions add to `totalWorkedMinutes`; open sessions are
   *   counted separately so they are never silently reported as 0 hours.
   * - No `attendancePin` join/select exists here: PIN and pinHash cannot leak.
   */
  async getSummary(
    ctx: AuthenticatedContext,
    input: {
      branchId: string;
      from?: string | null;
      to?: string | null;
      userId?: string | null;
    }
  ): Promise<AttendanceSummary> {
    if (ctx.role !== "ADMIN") {
      throw new ForbiddenError("Rekap absensi hanya dapat dibuka oleh admin");
    }

    const branchId = (input.branchId || "").trim();
    if (!branchId) {
      throw new ValidationError("Cabang wajib dipilih untuk rekap absensi");
    }
    await assertBranchInScope(ctx, branchId);

    const defaults = defaultAttendanceSummaryRange();
    const from = parseDateOnly(input.from || defaults.from, "Tanggal mulai");
    const to = parseDateOnly(input.to || defaults.to, "Tanggal akhir");
    if (from > to) {
      throw new ValidationError("Tanggal mulai tidak boleh setelah tanggal akhir");
    }
    if ((to.getTime() - from.getTime()) / 86_400_000 + 1 > MAX_SUMMARY_DAYS) {
      throw new ValidationError(
        `Rentang rekap maksimal ${MAX_SUMMARY_DAYS} hari`
      );
    }

    const userId = input.userId?.trim() || null;
    if (userId) {
      const staff = await prisma.user.findFirst({
        where: { id: userId, restaurantId: ctx.restaurantId },
        select: { id: true },
      });
      if (!staff) throw new NotFoundError("Staf tidak ditemukan");
    }

    const [branch, rows] = await Promise.all([
      prisma.branch.findFirst({
        where: { id: branchId, restaurantId: ctx.restaurantId },
        select: { id: true, name: true, code: true },
      }),
      prisma.attendance.findMany({
        where: {
          restaurantId: ctx.restaurantId,
          branchId,
          workDate: { gte: from, lte: to },
          ...(userId ? { userId } : {}),
        },
        select: {
          userId: true,
          status: true,
          clockInAt: true,
          clockOutAt: true,
          user: { select: { name: true, role: true } },
        },
      }),
    ]);
    if (!branch) throw new ForbiddenError("Cabang tidak ditemukan");

    const byUser = new Map<string, AttendanceSummaryRow>();
    for (const row of rows) {
      let acc = byUser.get(row.userId);
      if (!acc) {
        acc = {
          userId: row.userId,
          userName: row.user.name,
          userRole: row.user.role,
          branchId: branch.id,
          branchName: branch.name,
          branchCode: branch.code,
          presentDays: 0,
          totalWorkedMinutes: 0,
          openSessions: 0,
        };
        byUser.set(row.userId, acc);
      }

      if (isPresentStatus(row.status)) {
        acc.presentDays += 1;
        if (row.clockOutAt) {
          const minutes = Math.round(
            (row.clockOutAt.getTime() - row.clockInAt.getTime()) / 60_000
          );
          acc.totalWorkedMinutes += Math.max(0, minutes);
        } else {
          acc.openSessions += 1;
        }
      }
    }

    const summaryRows = [...byUser.values()].sort((a, b) =>
      a.userName.localeCompare(b.userName, "id")
    );

    return {
      from: dateKey(from),
      to: dateKey(to),
      branch,
      rows: summaryRows,
      totals: {
        staffCount: summaryRows.length,
        presentDays: summaryRows.reduce((sum, row) => sum + row.presentDays, 0),
        totalWorkedMinutes: summaryRows.reduce(
          (sum, row) => sum + row.totalWorkedMinutes,
          0
        ),
        openSessions: summaryRows.reduce(
          (sum, row) => sum + row.openSessions,
          0
        ),
      },
    };
  },

  /**
   * Admin monitoring log: the raw attendance rows of ONE branch and a date
   * range, newest day first. Same authorization as `getSummary` (ADMIN only,
   * branch proven inside the tenant), and no PIN column is ever selected.
   */
  async getBranchLog(
    ctx: AuthenticatedContext,
    input: {
      branchId: string;
      from?: string | null;
      to?: string | null;
      userId?: string | null;
    }
  ): Promise<AttendanceLog> {
    if (ctx.role !== "ADMIN") {
      throw new ForbiddenError("Log absensi hanya dapat dibuka oleh admin");
    }

    const branchId = (input.branchId || "").trim();
    if (!branchId) {
      throw new ValidationError("Cabang wajib dipilih untuk log absensi");
    }
    await assertBranchInScope(ctx, branchId);

    const defaults = defaultAttendanceSummaryRange();
    const from = parseDateOnly(input.from || defaults.from, "Tanggal mulai");
    const to = parseDateOnly(input.to || defaults.to, "Tanggal akhir");
    if (from > to) {
      throw new ValidationError("Tanggal mulai tidak boleh setelah tanggal akhir");
    }
    if ((to.getTime() - from.getTime()) / 86_400_000 + 1 > MAX_SUMMARY_DAYS) {
      throw new ValidationError(
        `Rentang log maksimal ${MAX_SUMMARY_DAYS} hari`
      );
    }

    const userId = input.userId?.trim() || null;
    if (userId) {
      const staff = await prisma.user.findFirst({
        where: { id: userId, restaurantId: ctx.restaurantId },
        select: { id: true },
      });
      if (!staff) throw new NotFoundError("Staf tidak ditemukan");
    }

    const [branch, rows] = await Promise.all([
      prisma.branch.findFirst({
        where: { id: branchId, restaurantId: ctx.restaurantId },
        select: { id: true, name: true, code: true },
      }),
      prisma.attendance.findMany({
        where: {
          restaurantId: ctx.restaurantId,
          branchId,
          workDate: { gte: from, lte: to },
          ...(userId ? { userId } : {}),
        },
        select: {
          id: true,
          userId: true,
          workDate: true,
          clockInAt: true,
          clockOutAt: true,
          status: true,
          notes: true,
          user: { select: { name: true, role: true } },
        },
        orderBy: [{ workDate: "desc" }, { clockInAt: "desc" }],
        take: MAX_LOG_ROWS,
      }),
    ]);
    if (!branch) throw new ForbiddenError("Cabang tidak ditemukan");

    return {
      from: dateKey(from),
      to: dateKey(to),
      branch,
      rows: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        userName: row.user.name,
        userRole: row.user.role,
        workDate: dateKey(row.workDate),
        clockInAt: row.clockInAt.toISOString(),
        clockOutAt: row.clockOutAt ? row.clockOutAt.toISOString() : null,
        status: row.status,
        notes: row.notes,
      })),
    };
  },

  /**
   * Absen Masuk.
   *
   * Writes the branch the employee is ACTUALLY working in — resolved
   * server-side by `effectiveWriteBranchId` (validated header branch or the
   * single assigned branch), never a client-supplied id. A branch-scoped
   * employee with several branches and no selection is rejected there, so an
   * attendance row can never land in the wrong outlet.
   */
  async clockIn(
    ctx: AuthenticatedContext,
    notes?: string | null
  ): Promise<AttendanceDto> {
    return createClockIn(ctx, effectiveWriteBranchId(ctx), notes);
  },

  /**
   * Absen Pulang.
   *
   * Only today's OPEN record can be closed; a closed record is never rewritten
   * (payroll/history must stay immutable — corrections belong to the owner).
   */
  async clockOut(
    ctx: AuthenticatedContext,
    notes?: string | null
  ): Promise<AttendanceDto> {
    return closeClockOut(ctx, notes);
  },

  /**
   * Absen Masuk with the `attendancePin` entitlement.
   *
   * Guard order matters: the feature is checked FIRST (a FORCE_OFF blocks the
   * endpoint even with a correct PIN), then the branch is resolved inside the
   * tenant, then the PIN is verified for exactly that staff + branch.
   */
  async clockInWithPin(
    ctx: AuthenticatedContext,
    input: { pin: unknown; notes?: string | null }
  ): Promise<AttendanceDto> {
    assertClockableRole(ctx);
    await requireFeature(ctx.restaurantId, "attendancePin");
    const pin = normalizePin(input.pin);
    const branchId = await resolvePinBranch(ctx);
    await assertPinMatches({
      restaurantId: ctx.restaurantId,
      branchId,
      userId: ctx.userId,
      pin,
    });

    return createClockIn(ctx, branchId, input.notes);
  },

  /** Absen Pulang with the attendancePin entitlement (same guard order). */
  async clockOutWithPin(
    ctx: AuthenticatedContext,
    input: { pin: unknown; notes?: string | null }
  ): Promise<AttendanceDto> {
    assertClockableRole(ctx);
    await requireFeature(ctx.restaurantId, "attendancePin");
    const pin = normalizePin(input.pin);
    const branchId = await resolvePinBranch(ctx);
    await assertPinMatches({
      restaurantId: ctx.restaurantId,
      branchId,
      userId: ctx.userId,
      pin,
    });

    return closeClockOut(ctx, input.notes, branchId);
  },

  /**
   * Admin: create/replace one employee's PIN FOR ONE BRANCH.
   * The plaintext PIN is hashed immediately and never logged or returned.
   */
  async setPin(input: {
    restaurantId: string;
    actorId: string;
    userId: string;
    branchId: string;
    pin: unknown;
  }): Promise<AttendancePinDto> {
    const pin = normalizePin(input.pin);

    const [target, branch] = await Promise.all([
      prisma.user.findFirst({
        where: { id: input.userId, restaurantId: input.restaurantId },
        select: { id: true, role: true },
      }),
      prisma.branch.findFirst({
        where: { id: input.branchId, restaurantId: input.restaurantId },
        select: { id: true },
      }),
    ]);
    if (!target) throw new NotFoundError("User tidak ditemukan");
    if (!branch) throw new ValidationError("Cabang tidak ditemukan");

    const pinHash = await bcrypt.hash(pin, 12);
    const row = await prisma.attendancePin.upsert({
      where: {
        userId_branchId: { userId: target.id, branchId: branch.id },
      },
      create: {
        restaurantId: input.restaurantId,
        branchId: branch.id,
        userId: target.id,
        pinHash,
      },
      update: {
        pinHash,
        failedAttempts: 0,
        lockedUntil: null,
      },
      select: { branchId: true, lockedUntil: true, updatedAt: true },
    });

    await auditService.log({
      restaurantId: input.restaurantId,
      userId: input.actorId,
      action: "ATTENDANCE_PIN_SET",
      entityType: "User",
      entityId: target.id,
      // Never record the PIN or its hash.
      details: { branchId: branch.id, role: target.role },
    });

    return {
      branchId: row.branchId,
      lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  },

  /** Admin: which branches already have a PIN for this employee. */
  async listPins(
    restaurantId: string,
    userId: string
  ): Promise<AttendancePinDto[]> {
    const user = await prisma.user.findFirst({
      where: { id: userId, restaurantId },
      select: { id: true },
    });
    if (!user) throw new NotFoundError("User tidak ditemukan");

    const rows = await prisma.attendancePin.findMany({
      where: { restaurantId, userId: user.id },
      select: { branchId: true, lockedUntil: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    return rows.map((row) => ({
      branchId: row.branchId,
      lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    }));
  },

  /** Admin: remove one employee's PIN at one branch. */
  async removePin(input: {
    restaurantId: string;
    actorId: string;
    userId: string;
    branchId: string;
  }): Promise<{ removed: true }> {
    const result = await prisma.attendancePin.deleteMany({
      where: {
        restaurantId: input.restaurantId,
        userId: input.userId,
        branchId: input.branchId,
      },
    });
    if (result.count === 0) {
      throw new NotFoundError("PIN absensi untuk cabang ini belum diatur");
    }

    await auditService.log({
      restaurantId: input.restaurantId,
      userId: input.actorId,
      action: "ATTENDANCE_PIN_REMOVED",
      entityType: "User",
      entityId: input.userId,
      details: { branchId: input.branchId },
    });

    return { removed: true };
  },

  /**
   * Face attendance slot (`attendanceFace`).
   *
   * Locked → requireFeature throws 403 FEATURE_LOCKED (same as every other
   * entitlement). Open → an HONEST not-available status. No photo is ever
   * accepted as a match, because biometric verification + PDP consent are not
   * implemented yet.
   */
  async faceStatus(ctx: AuthenticatedContext): Promise<{
    status: "NOT_AVAILABLE";
    available: false;
    message: string;
  }> {
    await requireFeature(ctx.restaurantId, "attendanceFace");
    return {
      status: "NOT_AVAILABLE",
      available: false,
      message:
        "Absensi wajah belum tersedia. Verifikasi biometrik dan persetujuan UU PDP belum aktif, jadi tidak ada foto yang dinilai cocok secara otomatis.",
    };
  },
};
