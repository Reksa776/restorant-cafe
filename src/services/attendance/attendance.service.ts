import { prisma } from "@/lib/prisma";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import {
  effectiveWriteBranchId,
  type AuthenticatedContext,
} from "@/lib/auth-helpers";

// ============================================================
// ABSENSI KARYAWAN (server-side)
//
// Time is SERVER time, never a client-supplied timestamp: "Absen Masuk" cannot
// be back-dated or forward-dated by editing the browser clock.
//
// One record per employee per calendar day (`workDate`, unique with userId), so
// the day is the unit of attendance — clocking in twice is impossible and
// clocking out always targets the open record of TODAY.
// ============================================================

/** Maximum length for the optional note. */
const MAX_NOTE_LENGTH = 500;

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

export const attendanceService = {
  /** Today's record of the signed-in employee, or null. */
  async getToday(ctx: AuthenticatedContext): Promise<AttendanceDto | null> {
    const row = await prisma.attendance.findUnique({
      where: {
        userId_workDate: { userId: ctx.userId, workDate: workDateOf() },
      },
      include: includeBranch,
    });
    return row ? toDto(row as AttendanceRow) : null;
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

    const branchId = effectiveWriteBranchId(ctx);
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
    const workDate = workDateOf();
    const existing = await prisma.attendance.findUnique({
      where: { userId_workDate: { userId: ctx.userId, workDate } },
      include: includeBranch,
    });

    if (!existing) {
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

    const note = normalizeNote(notes);
    const row = await prisma.attendance.update({
      where: { id: existing.id },
      data: {
        clockOutAt: new Date(),
        // The clock-out note is appended, never used to erase the clock-in one.
        notes: note
          ? [existing.notes, note].filter(Boolean).join(" · ").slice(0, MAX_NOTE_LENGTH)
          : existing.notes,
      },
      include: includeBranch,
    });

    return toDto(row as AttendanceRow);
  },
};
