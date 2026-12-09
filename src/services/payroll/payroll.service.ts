import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { assertBranchInScope, type AuthenticatedContext } from "@/lib/auth-helpers";
import { requireFeature } from "@/services/billing/feature-entitlement.service";
import { attendanceService } from "@/services/attendance/attendance.service";
import { auditService } from "@/services/audit/audit.service";
import {
  MAX_PAYROLL_AMOUNT,
  MAX_PAYROLL_NOTE_LENGTH,
  applyPayrollAdjustments,
  buildPayrollCsv,
  computeGrossAmount,
  computePaidDays,
  defaultPayrollPeriod,
  isPayrollScheme,
  parseHolidayDatesJson,
  parseStoredPayrollItems,
  payrollTotals,
  type PayrollAdjustment,
  type PayrollHolidayDate,
  type PayrollHolidaySource,
  type PayrollItem,
  type PayrollSchemeCode,
  type PayrollTotals,
} from "@/lib/payroll";
import { getIndonesianNationalHolidaysForPeriod } from "@/lib/indonesian-holidays";

// ============================================================
// PAYROLL v1 (minimal) — server-side only.
//
// Rules:
//   - ADMIN only. CASHIER/KITCHEN are rejected here, independent of the route
//     guard, and the SUPER_ADMIN platform account has no tenant context so it
//     can never read a tenant's payroll.
//   - The `payroll` entitlement is enforced here too, so every caller (API,
//     service, script) sees the same 403 FEATURE_LOCKED when the slot is off.
//   - presentDays / totalWorkedMinutes / openSessions come from the attendance
//     recap (`attendanceService.getSummary`), i.e. the SAME rules as the
//     Absensi screen: only PRESENT/LATE count, only closed sessions add
//     minutes, open sessions are counted separately and never guessed.
//   - MONTHLY staff also get paid for their fixed weekly off day and for
//     Indonesian national holidays they did not work (never double-counted
//     when they did work). Holiday dates are snapshotted on the run, so a
//     FINALIZED run never changes even if the external holiday calendar or
//     `weeklyOffDay` changes later. DAILY/HOURLY stay attendance-only.
//   - A DRAFT run can be refreshed and adjusted. A FINALIZED run is a frozen
//     snapshot: later baseRate/attendance changes cannot alter it.
//   - Nothing is posted to the accounting ledger, no tax/BPJS/THR is computed,
//     and no PIN/pinHash column is read, joined, returned or exported.
// ============================================================

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PERIOD_DAYS = 92;

export type PayrollBoardStatus = "PREVIEW" | "DRAFT" | "FINALIZED";

export interface PayrollBoard {
  branch: { id: string; name: string; code: string };
  periodStart: string;
  periodEnd: string;
  status: PayrollBoardStatus;
  runId: string | null;
  canEdit: boolean;
  finalizedAt: string | null;
  /** Kunci snapshot SEKALI ditetapkan pada run yang terbentuk. */
  autoSyncNationalHolidays: boolean;
  /** SNAPSHOT = daftar libur dibekukan pada run; DISABLED = toggle mati. */
  holidaySource: PayrollHolidaySource;
  /** Libur nasional di dalam periode yang dipakai run/pratinjau ini. */
  holidayDates: PayrollHolidayDate[];
  items: PayrollItem[];
  totals: PayrollTotals;
  warnings: string[];
}

export interface CompensationRow {
  userId: string;
  userName: string;
  userRole: string;
  scheme: PayrollSchemeCode;
  baseRate: number;
  /** 0 = Minggu … 6 = Sabtu; null = tidak ada libur mingguan tetap. */
  weeklyOffDay: number | null;
  effectiveFrom: string;
}

export interface CompensationBoard {
  branch: { id: string; name: string; code: string };
  rows: CompensationRow[];
  staff: Array<{ id: string; name: string; role: string }>;
}

export interface PayrollRunExport {
  branch: { id: string; name: string; code: string };
  periodStart: string;
  periodEnd: string;
  status: string;
  csv: string;
  fileName: string;
}

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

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

/**
 * Role + entitlement gate. Runs BEFORE any query so a locked module or a
 * non-ADMIN caller cannot even learn whether a payroll run exists.
 */
async function assertPayrollAccess(ctx: AuthenticatedContext): Promise<void> {
  if (ctx.role !== "ADMIN") {
    throw new ForbiddenError("Payroll hanya dapat dibuka oleh admin");
  }
  await requireFeature(ctx.restaurantId, "payroll");
}

async function resolveBranch(
  ctx: AuthenticatedContext,
  rawBranchId: string | null | undefined
): Promise<{ id: string; name: string; code: string }> {
  const branchId = (rawBranchId || "").trim();
  if (!branchId) {
    throw new ValidationError("Cabang wajib dipilih untuk payroll");
  }
  await assertBranchInScope(ctx, branchId);
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, restaurantId: ctx.restaurantId },
    select: { id: true, name: true, code: true },
  });
  if (!branch) throw new ForbiddenError("Cabang tidak ditemukan");
  return branch;
}

function resolvePeriod(input: {
  periodStart?: string | null;
  periodEnd?: string | null;
}): { periodStart: Date; periodEnd: Date } {
  const defaults = defaultPayrollPeriod();
  const periodStart = parseDateOnly(
    input.periodStart || dateKey(defaults.periodStart),
    "Tanggal mulai"
  );
  const periodEnd = parseDateOnly(
    input.periodEnd || dateKey(defaults.periodEnd),
    "Tanggal akhir"
  );
  if (periodStart > periodEnd) {
    throw new ValidationError("Tanggal mulai tidak boleh setelah tanggal akhir");
  }
  if ((periodEnd.getTime() - periodStart.getTime()) / 86_400_000 + 1 > MAX_PERIOD_DAYS) {
    throw new ValidationError(`Periode payroll maksimal ${MAX_PERIOD_DAYS} hari`);
  }
  return { periodStart, periodEnd };
}

/**
 * Newest rate card per employee that is effective on/before the period end.
 * Scoped by restaurantId + branchId, so a rate from another outlet/tenant can
 * never leak into this run.
 */
type CompensationSnapshot = {
  scheme: PayrollSchemeCode;
  baseRate: number;
  weeklyOffDay: number | null;
};

async function loadCompensations(
  restaurantId: string,
  branchId: string,
  periodEnd: Date
): Promise<Map<string, CompensationSnapshot>> {
  const rows = await prisma.staffCompensation.findMany({
    where: {
      restaurantId,
      branchId,
      effectiveFrom: { lte: periodEnd },
    },
    orderBy: [{ effectiveFrom: "desc" }, { updatedAt: "desc" }],
    select: {
      userId: true,
      scheme: true,
      baseRate: true,
      weeklyOffDay: true,
    },
  });
  const map = new Map<string, CompensationSnapshot>();
  for (const row of rows) {
    if (map.has(row.userId)) continue;
    if (!isPayrollScheme(row.scheme)) continue;
    map.set(row.userId, {
      scheme: row.scheme,
      baseRate: row.baseRate,
      weeklyOffDay: row.weeklyOffDay,
    });
  }
  return map;
}

/**
 * Tanggal unik (YYYY-MM-DD) per staf dengan status PRESENT/LATE pada cabang &
 * periode ini. Query selalu di-scope restaurantId + branchId, jadi absensi
 * tenant/cabang lain tidak pernah ikut terhitung.
 */
async function loadPresentDates(
  restaurantId: string,
  branchId: string,
  periodStart: Date,
  periodEnd: Date
): Promise<Map<string, Set<string>>> {
  const rows = await prisma.attendance.findMany({
    where: {
      restaurantId,
      branchId,
      workDate: { gte: periodStart, lte: periodEnd },
      status: { in: ["PRESENT", "LATE"] },
    },
    select: { userId: true, workDate: true },
  });
  const byUser = new Map<string, Set<string>>();
  for (const row of rows) {
    let dates = byUser.get(row.userId);
    if (!dates) {
      dates = new Set<string>();
      byUser.set(row.userId, dates);
    }
    dates.add(dateKey(row.workDate));
  }
  return byUser;
}

/**
 * Kalender libur nasional untuk periode. Helper libur tidak pernah melempar
 * error: bila API timeout/offline ia memakai daftar statis (FALLBACK), jadi
 * generate payroll tidak pernah gagal karena API libur down.
 */
async function resolveHolidayCalendar(
  autoSyncNationalHolidays: boolean,
  periodStart: Date,
  periodEnd: Date
): Promise<{ dates: PayrollHolidayDate[]; source: PayrollHolidaySource }> {
  if (!autoSyncNationalHolidays) {
    return { dates: [], source: "DISABLED" };
  }
  const calendar = await getIndonesianNationalHolidaysForPeriod(
    dateKey(periodStart),
    dateKey(periodEnd)
  );
  return {
    dates: calendar.dates.map((holiday) => ({
      date: holiday.date,
      name: holiday.name,
    })),
    source: calendar.source,
  };
}

function buildItems(input: {
  summaryRows: Array<{
    userId: string;
    userName: string;
    userRole: string;
    presentDays: number;
    totalWorkedMinutes: number;
    openSessions: number;
  }>;
  compensations: Map<string, CompensationSnapshot>;
  presentDatesByUser: Map<string, Set<string>>;
  nationalHolidayDates: string[];
  autoSyncNationalHolidays: boolean;
  periodStart: Date;
  periodEnd: Date;
}): PayrollItem[] {
  return input.summaryRows.map((row) => {
    const comp = input.compensations.get(row.userId) ?? null;
    const scheme = comp?.scheme ?? null;
    const baseRate = comp?.baseRate ?? 0;
    const weeklyOffDay = comp?.weeklyOffDay ?? null;
    const paidDays = computePaidDays({
      scheme,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      presentDates: input.presentDatesByUser.get(row.userId) ?? [],
      weeklyOffDay,
      nationalHolidayDates: input.nationalHolidayDates,
      autoSyncNationalHolidays: input.autoSyncNationalHolidays,
    });
    const grossAmount = computeGrossAmount({
      scheme,
      baseRate,
      presentDays: paidDays.presentDays,
      paidDays: paidDays.paidDays,
      totalWorkedMinutes: row.totalWorkedMinutes,
      periodDays: paidDays.calendarDays,
    });
    return {
      userId: row.userId,
      userName: row.userName,
      userRole: row.userRole,
      scheme,
      baseRate,
      presentDays: paidDays.presentDays,
      paidHolidayDays: paidDays.paidHolidayDays,
      paidDays: paidDays.paidDays,
      calendarDays: paidDays.calendarDays,
      holidayDates: paidDays.paidHolidayDates,
      weeklyOffDay: scheme === "MONTHLY" ? weeklyOffDay : null,
      totalWorkedMinutes: row.totalWorkedMinutes,
      openSessions: row.openSessions,
      grossAmount,
      bonus: 0,
      deduction: 0,
      note: null,
      netAmount: grossAmount,
    };
  });
}

function warningsFor(input: {
  items: readonly PayrollItem[];
  openSessions: number;
}): string[] {
  const warnings: string[] = [];
  if (input.openSessions > 0) {
    warnings.push(
      `Ada ${input.openSessions} sesi absensi yang belum absen pulang pada periode ini. ` +
        "Jam pulang tidak ditebak — sesi tersebut tidak menambah jam kerja. " +
        "Lengkapi absensi terlebih dahulu bila perlu."
    );
  }
  const missing = input.items.filter((item) => item.scheme === null).length;
  if (missing > 0) {
    warnings.push(
      `${missing} staf belum memiliki skema gaji di cabang ini, sehingga gaji kotornya 0. ` +
        "Atur skema & tarif di bagian Skema Gaji."
    );
  }
  return warnings;
}

function boardFromItems(input: {
  branch: { id: string; name: string; code: string };
  periodStart: Date;
  periodEnd: Date;
  status: PayrollBoardStatus;
  runId: string | null;
  finalizedAt: Date | null;
  autoSyncNationalHolidays: boolean;
  holidaySource: PayrollHolidaySource;
  holidayDates: PayrollHolidayDate[];
  items: PayrollItem[];
}): PayrollBoard {
  const totals = payrollTotals(input.items);
  return {
    branch: input.branch,
    periodStart: dateKey(input.periodStart),
    periodEnd: dateKey(input.periodEnd),
    status: input.status,
    runId: input.runId,
    canEdit: input.status !== "FINALIZED",
    finalizedAt: input.finalizedAt ? input.finalizedAt.toISOString() : null,
    autoSyncNationalHolidays: input.autoSyncNationalHolidays,
    holidaySource: input.holidaySource,
    holidayDates: input.holidayDates,
    items: input.items,
    totals,
    warnings: warningsFor({
      items: input.items,
      openSessions: totals.openSessions,
    }),
  };
}

type RunRow = {
  id: string;
  restaurantId: string;
  branchId: string;
  periodStart: Date;
  periodEnd: Date;
  status: string;
  items: Prisma.JsonValue;
  autoSyncNationalHolidays: boolean;
  holidayDatesJson: Prisma.JsonValue | null;
  finalizedAt: Date | null;
};

function totalsColumns(items: PayrollItem[]) {
  const totals = payrollTotals(items);
  return {
    totalPresentDays: totals.presentDays,
    totalWorkedMinutes: totals.totalWorkedMinutes,
    totalOpenSessions: totals.openSessions,
    totalAmount: totals.netAmount,
  };
}

async function findRun(
  restaurantId: string,
  branchId: string,
  periodStart: Date,
  periodEnd: Date
): Promise<RunRow | null> {
  return (await prisma.payrollRun.findUnique({
    where: {
      restaurantId_branchId_periodStart_periodEnd: {
        restaurantId,
        branchId,
        periodStart,
        periodEnd,
      },
    },
  })) as unknown as RunRow | null;
}

export const payrollService = {
  /**
   * Board for one branch + period.
   *
   * - An existing FINALIZED run is returned from its stored snapshot.
   * - An existing DRAFT run is returned from its stored snapshot (adjustments
   *   preserved).
   * - Otherwise a read-only PREVIEW is computed from attendance + rate cards;
   *   nothing is written until `saveDraft` is called.
   */
  async getBoard(
    ctx: AuthenticatedContext,
    input: {
      branchId?: string | null;
      periodStart?: string | null;
      periodEnd?: string | null;
      autoSyncNationalHolidays?: boolean | null;
    }
  ): Promise<PayrollBoard> {
    await assertPayrollAccess(ctx);
    const period = resolvePeriod(input);
    const branch = await resolveBranch(ctx, input.branchId);

    const existing = await findRun(
      ctx.restaurantId,
      branch.id,
      period.periodStart,
      period.periodEnd
    );
    if (existing) {
      // A stored run is the source of truth: the holiday calendar it used is
      // read from its own snapshot, never re-fetched. FINALIZED therefore
      // stays frozen even if the external holiday calendar changes.
      return boardFromItems({
        branch,
        periodStart: existing.periodStart,
        periodEnd: existing.periodEnd,
        status: existing.status === "FINALIZED" ? "FINALIZED" : "DRAFT",
        runId: existing.id,
        finalizedAt: existing.finalizedAt,
        autoSyncNationalHolidays: existing.autoSyncNationalHolidays,
        holidaySource: existing.autoSyncNationalHolidays
          ? "SNAPSHOT"
          : "DISABLED",
        holidayDates: parseHolidayDatesJson(existing.holidayDatesJson),
        items: parseStoredPayrollItems(existing.items),
      });
    }

    const autoSyncNationalHolidays = input.autoSyncNationalHolidays ?? true;
    const [summary, compensations, presentDatesByUser, holidays] =
      await Promise.all([
        attendanceService.getSummary(ctx, {
          branchId: branch.id,
          from: dateKey(period.periodStart),
          to: dateKey(period.periodEnd),
        }),
        loadCompensations(ctx.restaurantId, branch.id, period.periodEnd),
        loadPresentDates(
          ctx.restaurantId,
          branch.id,
          period.periodStart,
          period.periodEnd
        ),
        resolveHolidayCalendar(
          autoSyncNationalHolidays,
          period.periodStart,
          period.periodEnd
        ),
      ]);

    const items = buildItems({
      summaryRows: summary.rows,
      compensations,
      presentDatesByUser,
      nationalHolidayDates: holidays.dates.map((holiday) => holiday.date),
      autoSyncNationalHolidays,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
    });

    return boardFromItems({
      branch,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      status: "PREVIEW",
      runId: null,
      finalizedAt: null,
      autoSyncNationalHolidays,
      holidaySource: holidays.source,
      holidayDates: holidays.dates,
      items,
    });
  },

  /**
   * Create/refresh a DRAFT snapshot. Manual adjustments already saved on the
   * draft are preserved per user; attendance/baseRate are recalculated.
   * A FINALIZED run for the same period is never touched (409).
   */
  async saveDraft(
    ctx: AuthenticatedContext,
    input: {
      branchId?: string | null;
      periodStart?: string | null;
      periodEnd?: string | null;
      autoSyncNationalHolidays?: boolean | null;
    }
  ): Promise<PayrollBoard> {
    await assertPayrollAccess(ctx);
    const period = resolvePeriod(input);
    const branch = await resolveBranch(ctx, input.branchId);

    const existing = await findRun(
      ctx.restaurantId,
      branch.id,
      period.periodStart,
      period.periodEnd
    );
    if (existing?.status === "FINALIZED") {
      throw new ConflictError(
        "Payroll periode ini sudah difinalisasi dan tidak bisa dihitung ulang.",
        "PAYROLL_FINALIZED"
      );
    }

    // Explicit toggle wins; otherwise keep the draft's own setting, else the
    // default ON.
    const autoSyncNationalHolidays =
      typeof input.autoSyncNationalHolidays === "boolean"
        ? input.autoSyncNationalHolidays
        : existing?.autoSyncNationalHolidays ?? true;

    const [summary, compensations, presentDatesByUser, holidays] =
      await Promise.all([
        attendanceService.getSummary(ctx, {
          branchId: branch.id,
          from: dateKey(period.periodStart),
          to: dateKey(period.periodEnd),
        }),
        loadCompensations(ctx.restaurantId, branch.id, period.periodEnd),
        loadPresentDates(
          ctx.restaurantId,
          branch.id,
          period.periodStart,
          period.periodEnd
        ),
        resolveHolidayCalendar(
          autoSyncNationalHolidays,
          period.periodStart,
          period.periodEnd
        ),
      ]);
    if (summary.rows.length === 0) {
      throw new ValidationError(
        "Belum ada data absensi staf pada periode dan cabang ini."
      );
    }

    const fresh = buildItems({
      summaryRows: summary.rows,
      compensations,
      presentDatesByUser,
      nationalHolidayDates: holidays.dates.map((holiday) => holiday.date),
      autoSyncNationalHolidays,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
    });

    const previous = existing ? parseStoredPayrollItems(existing.items) : [];
    const adjustments: PayrollAdjustment[] = previous.map((item) => ({
      userId: item.userId,
      bonus: item.bonus,
      deduction: item.deduction,
      note: item.note,
    }));
    const items = applyPayrollAdjustments(fresh, adjustments);
    const holidayDatesJson = holidays.dates as unknown as Prisma.InputJsonValue;

    const row = existing
      ? await prisma.payrollRun.update({
          where: { id: existing.id },
          data: {
            items: items as unknown as Prisma.InputJsonValue,
            ...totalsColumns(items),
            status: "DRAFT",
            autoSyncNationalHolidays,
            holidayDatesJson,
          },
        })
      : await prisma.payrollRun.create({
          data: {
            restaurantId: ctx.restaurantId,
            branchId: branch.id,
            periodStart: period.periodStart,
            periodEnd: period.periodEnd,
            status: "DRAFT",
            items: items as unknown as Prisma.InputJsonValue,
            ...totalsColumns(items),
            autoSyncNationalHolidays,
            holidayDatesJson,
            createdByUserId: ctx.userId,
          },
        });

    await auditService.log({
      restaurantId: ctx.restaurantId,
      branchId: branch.id,
      userId: ctx.userId,
      action: "PAYROLL_DRAFT_SAVED",
      entityType: "PayrollRun",
      entityId: row.id,
      details: {
        periodStart: dateKey(period.periodStart),
        periodEnd: dateKey(period.periodEnd),
        staffCount: items.length,
        totalAmount: payrollTotals(items).netAmount,
      },
    });

    return boardFromItems({
      branch,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      status: "DRAFT",
      runId: row.id,
      finalizedAt: null,
      autoSyncNationalHolidays,
      holidaySource: holidays.source,
      holidayDates: holidays.dates,
      items,
    });
  },

  /** Replace bonus/deduction/note per staff on a DRAFT run only. */
  async updateAdjustments(
    ctx: AuthenticatedContext,
    input: { runId: string; adjustments: PayrollAdjustment[] }
  ): Promise<PayrollBoard> {
    await assertPayrollAccess(ctx);

    const run = (await prisma.payrollRun.findFirst({
      where: { id: input.runId, restaurantId: ctx.restaurantId },
    })) as unknown as RunRow | null;
    if (!run) throw new NotFoundError("Payroll run tidak ditemukan");
    await assertBranchInScope(ctx, run.branchId);
    if (run.status === "FINALIZED") {
      throw new ConflictError(
        "Payroll yang sudah difinalisasi tidak bisa diubah.",
        "PAYROLL_FINALIZED"
      );
    }

    const items = parseStoredPayrollItems(run.items);
    const known = new Set(items.map((item) => item.userId));
    for (const adjustment of input.adjustments) {
      if (!known.has(adjustment.userId)) {
        throw new ValidationError(
          `Staf ${adjustment.userId} tidak ada pada payroll run ini`
        );
      }
      for (const [label, value] of [
        ["Bonus", adjustment.bonus],
        ["Potongan", adjustment.deduction],
      ] as const) {
        if (
          !Number.isInteger(value) ||
          value < 0 ||
          value > MAX_PAYROLL_AMOUNT
        ) {
          throw new ValidationError(
            `${label} harus bilangan bulat Rupiah antara 0 dan ${MAX_PAYROLL_AMOUNT}`
          );
        }
      }
      if (
        typeof adjustment.note === "string" &&
        adjustment.note.trim().length > MAX_PAYROLL_NOTE_LENGTH
      ) {
        throw new ValidationError(
          `Catatan payroll maksimal ${MAX_PAYROLL_NOTE_LENGTH} karakter`
        );
      }
    }

    const next = applyPayrollAdjustments(items, input.adjustments);
    const branch = await prisma.branch.findFirst({
      where: { id: run.branchId, restaurantId: ctx.restaurantId },
      select: { id: true, name: true, code: true },
    });
    if (!branch) throw new ForbiddenError("Cabang tidak ditemukan");

    const updated = await prisma.payrollRun.update({
      where: { id: run.id },
      data: {
        items: next as unknown as Prisma.InputJsonValue,
        ...totalsColumns(next),
      },
    });

    await auditService.log({
      restaurantId: ctx.restaurantId,
      branchId: branch.id,
      userId: ctx.userId,
      action: "PAYROLL_ADJUSTMENTS_UPDATED",
      entityType: "PayrollRun",
      entityId: updated.id,
      details: {
        staffAdjusted: input.adjustments.length,
        totalAmount: payrollTotals(next).netAmount,
      },
    });

    return boardFromItems({
      branch,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      status: "DRAFT",
      runId: updated.id,
      finalizedAt: null,
      autoSyncNationalHolidays: run.autoSyncNationalHolidays,
      holidaySource: run.autoSyncNationalHolidays ? "SNAPSHOT" : "DISABLED",
      holidayDates: parseHolidayDatesJson(run.holidayDatesJson),
      items: next,
    });
  },

  /** Lock the snapshot. Only DRAFT → FINALIZED, once. */
  async finalize(
    ctx: AuthenticatedContext,
    runId: string
  ): Promise<PayrollBoard> {
    await assertPayrollAccess(ctx);

    const run = (await prisma.payrollRun.findFirst({
      where: { id: runId, restaurantId: ctx.restaurantId },
    })) as unknown as RunRow | null;
    if (!run) throw new NotFoundError("Payroll run tidak ditemukan");
    await assertBranchInScope(ctx, run.branchId);

    if (run.status === "FINALIZED") {
      throw new ConflictError(
        "Payroll ini sudah difinalisasi.",
        "PAYROLL_FINALIZED"
      );
    }

    const items = parseStoredPayrollItems(run.items);
    if (items.length === 0) {
      throw new ValidationError(
        "Payroll belum memiliki staf. Simpan draft terlebih dahulu."
      );
    }

    const branch = await prisma.branch.findFirst({
      where: { id: run.branchId, restaurantId: ctx.restaurantId },
      select: { id: true, name: true, code: true },
    });
    if (!branch) throw new ForbiddenError("Cabang tidak ditemukan");

    const now = new Date();
    const updated = await prisma.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "FINALIZED",
        finalizedAt: now,
        finalizedByUserId: ctx.userId,
        items: items as unknown as Prisma.InputJsonValue,
        ...totalsColumns(items),
      },
    });

    await auditService.log({
      restaurantId: ctx.restaurantId,
      branchId: branch.id,
      userId: ctx.userId,
      action: "PAYROLL_FINALIZED",
      entityType: "PayrollRun",
      entityId: updated.id,
      details: {
        periodStart: dateKey(run.periodStart),
        periodEnd: dateKey(run.periodEnd),
        staffCount: items.length,
        totalAmount: payrollTotals(items).netAmount,
      },
    });

    return boardFromItems({
      branch,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      status: "FINALIZED",
      runId: updated.id,
      finalizedAt: now,
      autoSyncNationalHolidays: run.autoSyncNationalHolidays,
      holidaySource: run.autoSyncNationalHolidays ? "SNAPSHOT" : "DISABLED",
      holidayDates: parseHolidayDatesJson(run.holidayDatesJson),
      items,
    });
  },

  /** CSV from a stored run snapshot (no PIN field exists to leak). */
  async exportRun(
    ctx: AuthenticatedContext,
    runId: string
  ): Promise<PayrollRunExport> {
    await assertPayrollAccess(ctx);

    const run = (await prisma.payrollRun.findFirst({
      where: { id: runId, restaurantId: ctx.restaurantId },
    })) as unknown as RunRow | null;
    if (!run) throw new NotFoundError("Payroll run tidak ditemukan");
    await assertBranchInScope(ctx, run.branchId);

    const branch = await prisma.branch.findFirst({
      where: { id: run.branchId, restaurantId: ctx.restaurantId },
      select: { id: true, name: true, code: true },
    });
    if (!branch) throw new ForbiddenError("Cabang tidak ditemukan");

    const periodStart = dateKey(run.periodStart);
    const periodEnd = dateKey(run.periodEnd);
    const csv = buildPayrollCsv({
      branchName: branch.name,
      branchCode: branch.code,
      periodStart,
      periodEnd,
      status: run.status,
      items: parseStoredPayrollItems(run.items),
    });

    return {
      branch,
      periodStart,
      periodEnd,
      status: run.status,
      csv,
      fileName: `payroll-${branch.code}-${periodStart}-${periodEnd}.csv`,
    };
  },

  /** Rate cards (latest per staff) + the tenant staff picker. */
  async listCompensations(
    ctx: AuthenticatedContext,
    rawBranchId: string | null | undefined
  ): Promise<CompensationBoard> {
    await assertPayrollAccess(ctx);
    const branch = await resolveBranch(ctx, rawBranchId);

    const [rows, staff] = await Promise.all([
      prisma.staffCompensation.findMany({
        where: { restaurantId: ctx.restaurantId, branchId: branch.id },
        orderBy: [{ effectiveFrom: "desc" }, { updatedAt: "desc" }],
        select: {
          userId: true,
          scheme: true,
          baseRate: true,
          weeklyOffDay: true,
          effectiveFrom: true,
          user: { select: { name: true, role: true } },
        },
      }),
      prisma.user.findMany({
        where: {
          restaurantId: ctx.restaurantId,
          isActive: true,
          role: { not: "SUPER_ADMIN" },
        },
        orderBy: { name: "asc" },
        select: { id: true, name: true, role: true },
      }),
    ]);

    const latest = new Map<string, CompensationRow>();
    for (const row of rows) {
      if (latest.has(row.userId)) continue;
      if (!isPayrollScheme(row.scheme)) continue;
      latest.set(row.userId, {
        userId: row.userId,
        userName: row.user.name,
        userRole: row.user.role,
        scheme: row.scheme,
        baseRate: row.baseRate,
        weeklyOffDay: row.weeklyOffDay,
        effectiveFrom: dateKey(row.effectiveFrom),
      });
    }

    return {
      branch,
      rows: [...latest.values()].sort((a, b) =>
        a.userName.localeCompare(b.userName, "id")
      ),
      staff: staff.map((member) => ({
        id: member.id,
        name: member.name,
        role: member.role,
      })),
    };
  },

  /** Upsert one rate card (employee + branch + effectiveFrom). ADMIN only. */
  async upsertCompensation(
    ctx: AuthenticatedContext,
    input: {
      branchId?: string | null;
      userId?: string | null;
      scheme?: string | null;
      baseRate?: number | null;
      weeklyOffDay?: number | null;
      effectiveFrom?: string | null;
    }
  ): Promise<CompensationRow> {
    await assertPayrollAccess(ctx);
    const branch = await resolveBranch(ctx, input.branchId);

    const userId = (input.userId || "").trim();
    if (!userId) throw new ValidationError("Staf wajib dipilih");
    const staff = await prisma.user.findFirst({
      where: { id: userId, restaurantId: ctx.restaurantId },
      select: { id: true, name: true, role: true },
    });
    if (!staff) throw new NotFoundError("Staf tidak ditemukan");

    if (!isPayrollScheme(input.scheme)) {
      throw new ValidationError(
        "Skema gaji harus MONTHLY, DAILY, atau HOURLY"
      );
    }
    const scheme = input.scheme;

    const baseRate = input.baseRate;
    if (
      typeof baseRate !== "number" ||
      !Number.isInteger(baseRate) ||
      baseRate < 0 ||
      baseRate > MAX_PAYROLL_AMOUNT
    ) {
      throw new ValidationError(
        `Tarif dasar harus bilangan bulat Rupiah antara 0 dan ${MAX_PAYROLL_AMOUNT}`
      );
    }

    let weeklyOffDay: number | null = null;
    if (input.weeklyOffDay !== null && input.weeklyOffDay !== undefined) {
      if (
        typeof input.weeklyOffDay !== "number" ||
        !Number.isInteger(input.weeklyOffDay) ||
        input.weeklyOffDay < 0 ||
        input.weeklyOffDay > 6
      ) {
        throw new ValidationError(
          "Hari libur mingguan harus 0 (Minggu) sampai 6 (Sabtu), atau kosong"
        );
      }
      weeklyOffDay = input.weeklyOffDay;
    }

    const effectiveFrom = parseDateOnly(
      (input.effectiveFrom || "").trim(),
      "Tanggal berlaku"
    );

    const row = await prisma.staffCompensation.upsert({
      where: {
        userId_branchId_effectiveFrom: {
          userId: staff.id,
          branchId: branch.id,
          effectiveFrom,
        },
      },
      create: {
        restaurantId: ctx.restaurantId,
        branchId: branch.id,
        userId: staff.id,
        scheme,
        baseRate,
        weeklyOffDay,
        effectiveFrom,
      },
      update: { scheme, baseRate, weeklyOffDay },
      select: { effectiveFrom: true },
    });

    await auditService.log({
      restaurantId: ctx.restaurantId,
      branchId: branch.id,
      userId: ctx.userId,
      action: "PAYROLL_COMPENSATION_SET",
      entityType: "StaffCompensation",
      entityId: staff.id,
      details: {
        scheme,
        baseRate,
        weeklyOffDay,
        effectiveFrom: dateKey(row.effectiveFrom),
      },
    });

    return {
      userId: staff.id,
      userName: staff.name,
      userRole: staff.role,
      scheme,
      baseRate,
      weeklyOffDay,
      effectiveFrom: dateKey(row.effectiveFrom),
    };
  },
};
