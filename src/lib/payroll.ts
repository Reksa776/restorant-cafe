// ============================================================
// PAYROLL v1 — pure calculation / serialization helpers.
//
// PURE module (no Prisma / no Node APIs) so the server service, the admin UI
// and the unit tests all share ONE definition of "gross pay" and of the
// snapshot shape stored in `PayrollRun.items`.
//
// Scope is deliberately minimal: attendance-based gross pay plus one optional
// bonus, one optional deduction and a note. NO PPh 21, BPJS, overtime tiers,
// THR, paid leave, kasbon or automatic transfer — and nothing here is ever
// posted to the accounting ledger.
//
// All money is integer Rupiah. `baseRate` is never a float, and every derived
// amount is rounded to a whole Rupiah before it is stored.
// ============================================================

import { buildCsv } from "@/lib/csv";

export const PAYROLL_SCHEMES = ["MONTHLY", "DAILY", "HOURLY"] as const;
export type PayrollSchemeCode = (typeof PAYROLL_SCHEMES)[number];

export const PAYROLL_RUN_STATUSES = ["DRAFT", "FINALIZED"] as const;
export type PayrollRunStatusCode = (typeof PAYROLL_RUN_STATUSES)[number];

/** Nama hari untuk `weeklyOffDay` (0 = Minggu … 6 = Sabtu). */
export const WEEKDAY_NAMES = [
  "Minggu",
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
] as const;

/** Asal kalender libur yang dipakai satu payroll run. */
export type PayrollHolidaySource =
  | "API"
  | "CACHE"
  | "FALLBACK"
  | "DISABLED"
  | "SNAPSHOT";

/** Satu tanggal libur nasional di dalam snapshot run. */
export interface PayrollHolidayDate {
  /** YYYY-MM-DD, kalender Asia/Jakarta. */
  date: string;
  name: string;
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` yang benar-benar tanggal valid (bukan 2026-02-30). */
export function isHolidayDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** 0 = Minggu … 6 = Sabtu; nilai lain (termasuk null) = tidak ada libur tetap. */
export function normalizeWeeklyOffDay(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < 0 || value > 6) return null;
  return value;
}

/**
 * Parse `PayrollRun.holidayDatesJson` melalui whitelist ketat: tanggal valid,
 * tanpa duplikat, terurut. Entri rusak dibuang (tidak pernah melempar error)
 * supaya snapshot lama tetap bisa dibuka.
 */
export function parseHolidayDatesJson(value: unknown): PayrollHolidayDate[] {
  if (!Array.isArray(value)) return [];
  const byDate = new Map<string, PayrollHolidayDate>();
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const row = entry as Record<string, unknown>;
    if (!isHolidayDateKey(row.date)) continue;
    // First occurrence wins (a duplicate never rewrites an existing name).
    if (byDate.has(row.date)) continue;
    const name =
      typeof row.name === "string" && row.name.trim()
        ? row.name.trim().slice(0, 120)
        : "Libur Nasional";
    byDate.set(row.date, { date: row.date, name });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Optional per-staff note on a payroll line. */
export const MAX_PAYROLL_NOTE_LENGTH = 200;
/** Sanity ceiling so a typo can never create an absurd snapshot amount. */
export const MAX_PAYROLL_AMOUNT = 2_000_000_000;

export interface PayrollItem {
  userId: string;
  userName: string;
  userRole: string;
  /** null = no rate card configured for this branch yet. */
  scheme: PayrollSchemeCode | null;
  baseRate: number;
  /** Hari dengan Attendance berstatus PRESENT/LATE pada periode + cabang. */
  presentDays: number;
  /** MONTHLY saja: hari libur/off yang tetap dibayar karena staf tidak masuk. */
  paidHolidayDays: number;
  /** presentDays + paidHolidayDays (MONTHLY); presentDays untuk skema lain. */
  paidDays: number;
  /** Jumlah hari kalender periode (penyebut prorata MONTHLY). */
  calendarDays: number;
  /** Tanggal libur/off yang benar-benar dibayar (tanpa double-count). */
  holidayDates: string[];
  /** Hari libur mingguan tetap 0..6; null = tidak ada. */
  weeklyOffDay: number | null;
  totalWorkedMinutes: number;
  openSessions: number;
  /** Attendance-derived amount, frozen once the run is FINALIZED. */
  grossAmount: number;
  bonus: number;
  deduction: number;
  note: string | null;
  netAmount: number;
}

export interface PayrollAdjustment {
  userId: string;
  bonus: number;
  deduction: number;
  note: string | null;
}

export interface PayrollTotals {
  staffCount: number;
  presentDays: number;
  totalWorkedMinutes: number;
  openSessions: number;
  grossAmount: number;
  bonus: number;
  deduction: number;
  netAmount: number;
}

export function isPayrollScheme(value: unknown): value is PayrollSchemeCode {
  return (
    typeof value === "string" &&
    (PAYROLL_SCHEMES as readonly string[]).includes(value)
  );
}

function integer(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : 0;
}

function nonNegative(value: unknown): number {
  return Math.max(0, integer(value));
}

function capped(value: unknown): number {
  return Math.min(MAX_PAYROLL_AMOUNT, nonNegative(value));
}

/** Inclusive calendar days of a payroll period (at least 1). */
export function payrollPeriodDays(periodStart: Date, periodEnd: Date): number {
  const days =
    Math.floor((periodEnd.getTime() - periodStart.getTime()) / 86_400_000) + 1;
  return Math.max(1, days);
}

/** Default period = the whole current calendar month (server local date). */
export function defaultPayrollPeriod(now: Date = new Date()): {
  periodStart: Date;
  periodEnd: Date;
} {
  const year = now.getFullYear();
  const month = now.getMonth();
  return {
    periodStart: new Date(Date.UTC(year, month, 1)),
    // Day 0 of the next month = last day of this month, UTC midnight.
    periodEnd: new Date(Date.UTC(year, month + 1, 0)),
  };
}

/** Semua tanggal `YYYY-MM-DD` dalam periode inklusif. */
export function payrollPeriodDateKeys(
  periodStart: Date,
  periodEnd: Date
): string[] {
  const days = payrollPeriodDays(periodStart, periodEnd);
  const startUtc = Date.UTC(
    periodStart.getUTCFullYear(),
    periodStart.getUTCMonth(),
    periodStart.getUTCDate()
  );
  const keys: string[] = [];
  for (let index = 0; index < days; index += 1) {
    keys.push(new Date(startUtc + index * 86_400_000).toISOString().slice(0, 10));
  }
  return keys;
}

export interface PaidDaysBreakdown {
  calendarDays: number;
  presentDays: number;
  paidHolidayDays: number;
  paidDays: number;
  /** Tanggal libur/off yang dibayar (terurut, tanpa double-count). */
  paidHolidayDates: string[];
}

/**
 * Hari dibayar untuk staf MONTHLY.
 *
 * `autoHolidayDates` = tanggal yang jatuh pada `weeklyOffDay` ATAU (bila
 * `autoSyncNationalHolidays`) libur nasional Indonesia di dalam periode.
 * `paidHolidayDates` = tanggal tersebut yang TIDAK ada di `presentDates`, jadi
 * staf yang tetap masuk di hari libur dibayar 1 hari lewat `presentDays` dan
 * tidak dihitung dua kali.
 * `paidDays = min(calendarDays, presentDates.size + paidHolidayDates.size)`.
 *
 * DAILY dan HOURLY tidak pernah mendapat hari libur otomatis: `paidDays` =
 * jumlah hari hadir aktual.
 */
export function computePaidDays(input: {
  scheme: PayrollSchemeCode | null;
  periodStart: Date;
  periodEnd: Date;
  presentDates: Iterable<string>;
  weeklyOffDay?: number | null;
  nationalHolidayDates?: Iterable<string>;
  autoSyncNationalHolidays?: boolean;
}): PaidDaysBreakdown {
  const calendarDates = payrollPeriodDateKeys(input.periodStart, input.periodEnd);
  const calendarDays = calendarDates.length;
  const inPeriod = new Set(calendarDates);

  const present = new Set<string>();
  for (const date of input.presentDates) {
    if (inPeriod.has(date)) present.add(date);
  }

  if (input.scheme !== "MONTHLY") {
    return {
      calendarDays,
      presentDays: present.size,
      paidHolidayDays: 0,
      paidDays: present.size,
      paidHolidayDates: [],
    };
  }

  const autoHolidayDates = new Set<string>();
  const weeklyOffDay = normalizeWeeklyOffDay(input.weeklyOffDay ?? null);
  if (weeklyOffDay !== null) {
    for (const date of calendarDates) {
      if (new Date(`${date}T00:00:00.000Z`).getUTCDay() === weeklyOffDay) {
        autoHolidayDates.add(date);
      }
    }
  }
  if (input.autoSyncNationalHolidays ?? true) {
    for (const date of input.nationalHolidayDates ?? []) {
      if (inPeriod.has(date)) autoHolidayDates.add(date);
    }
  }

  const paidHolidayDates = [...autoHolidayDates]
    .filter((date) => !present.has(date))
    .sort();

  return {
    calendarDays,
    presentDays: present.size,
    paidHolidayDays: paidHolidayDates.length,
    paidDays: Math.min(
      calendarDays,
      present.size + paidHolidayDates.length
    ),
    paidHolidayDates,
  };
}

/**
 * Gross pay from attendance, per scheme.
 *
 * MONTHLY — `baseRate` prorated by `paidDays` (hari hadir + hari libur yang
 *           dibayar) over the calendar days of the period. Tanpa `paidDays`
 *           perilakunya sama seperti sebelumnya: prorata hari hadir saja.
 * DAILY   — `baseRate` × present days (libur tidak dibayar bila tidak masuk).
 * HOURLY  — `baseRate` × closed-session hours (`totalWorkedMinutes / 60`).
 *
 * An open session contributes no minutes; it is surfaced as a warning instead
 * of being silently guessed.
 */
export function computeGrossAmount(input: {
  scheme: PayrollSchemeCode | null;
  baseRate: number;
  presentDays: number;
  totalWorkedMinutes: number;
  periodDays: number;
  paidDays?: number;
}): number {
  const rate = capped(input.baseRate);
  const presentDays = nonNegative(input.presentDays);
  const minutes = nonNegative(input.totalWorkedMinutes);
  const periodDays = Math.max(1, nonNegative(input.periodDays));
  const paidDays =
    input.paidDays === undefined
      ? Math.min(periodDays, presentDays)
      : Math.min(periodDays, nonNegative(input.paidDays));

  switch (input.scheme) {
    case "MONTHLY":
      return capped(Math.round((rate * paidDays) / periodDays));
    case "DAILY":
      return capped(rate * presentDays);
    case "HOURLY":
      return capped(Math.round((rate * minutes) / 60));
    default:
      return 0;
  }
}

/** Net = gross + bonus − deduction, never below zero. */
export function payrollNetAmount(item: {
  grossAmount: number;
  bonus: number;
  deduction: number;
}): number {
  const gross = nonNegative(item.grossAmount);
  const bonus = nonNegative(item.bonus);
  const deduction = nonNegative(item.deduction);
  return Math.max(0, Math.min(MAX_PAYROLL_AMOUNT, gross + bonus - deduction));
}

export function payrollTotals(items: readonly PayrollItem[]): PayrollTotals {
  const totals: PayrollTotals = {
    staffCount: items.length,
    presentDays: 0,
    totalWorkedMinutes: 0,
    openSessions: 0,
    grossAmount: 0,
    bonus: 0,
    deduction: 0,
    netAmount: 0,
  };
  for (const item of items) {
    totals.presentDays += nonNegative(item.presentDays);
    totals.totalWorkedMinutes += nonNegative(item.totalWorkedMinutes);
    totals.openSessions += nonNegative(item.openSessions);
    totals.grossAmount += nonNegative(item.grossAmount);
    totals.bonus += nonNegative(item.bonus);
    totals.deduction += nonNegative(item.deduction);
    totals.netAmount += nonNegative(item.netAmount);
  }
  totals.grossAmount = capped(totals.grossAmount);
  totals.bonus = capped(totals.bonus);
  totals.deduction = capped(totals.deduction);
  totals.netAmount = capped(totals.netAmount);
  return totals;
}

export function normalizePayrollNote(value: unknown): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_PAYROLL_NOTE_LENGTH);
}

/**
 * Apply manual adjustments to snapshot items. Unknown userIds are ignored here;
 * the service rejects them explicitly before calling this, so a typo cannot
 * silently disappear.
 */
export function applyPayrollAdjustments(
  items: readonly PayrollItem[],
  adjustments: readonly PayrollAdjustment[]
): PayrollItem[] {
  const byUser = new Map(adjustments.map((row) => [row.userId, row]));
  return items.map((item) => {
    const adjustment = byUser.get(item.userId);
    if (!adjustment) return item;
    const bonus = capped(adjustment.bonus);
    const deduction = capped(adjustment.deduction);
    return {
      ...item,
      bonus,
      deduction,
      note: normalizePayrollNote(adjustment.note),
      netAmount: payrollNetAmount({ grossAmount: item.grossAmount, bonus, deduction }),
    };
  });
}

/**
 * Rebuild a snapshot from persisted JSON through a strict whitelist.
 *
 * A malformed/legacy row yields an empty list instead of crashing the board,
 * and unknown keys are dropped so no arbitrary JSON can reach the UI or CSV.
 * `netAmount` is always re-derived, never trusted from storage.
 */
export function parseStoredPayrollItems(value: unknown): PayrollItem[] {
  if (!Array.isArray(value)) return [];
  const items: PayrollItem[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const row = entry as Record<string, unknown>;
    if (typeof row.userId !== "string" || !row.userId) continue;
    if (typeof row.userName !== "string") continue;

    const grossAmount = capped(row.grossAmount);
    const bonus = capped(row.bonus);
    const deduction = capped(row.deduction);
    const presentDays = nonNegative(row.presentDays);
    const calendarDays = nonNegative(row.calendarDays);
    const paidHolidayDays =
      calendarDays > 0
        ? Math.min(calendarDays, nonNegative(row.paidHolidayDays))
        : nonNegative(row.paidHolidayDays);
    const storedPaidDays = nonNegative(row.paidDays);
    // Snapshot lama (sebelum sinkron libur) tidak punya paidDays/calendarDays:
    // paidDays jatuh kembali ke presentDays, kalender 0 = tidak diketahui.
    const paidDays =
      calendarDays > 0
        ? Math.min(calendarDays, Math.max(presentDays, storedPaidDays))
        : Math.max(presentDays, storedPaidDays);
    items.push({
      userId: row.userId,
      userName: row.userName,
      userRole: typeof row.userRole === "string" ? row.userRole : "",
      scheme: isPayrollScheme(row.scheme) ? row.scheme : null,
      baseRate: capped(row.baseRate),
      presentDays,
      paidHolidayDays,
      paidDays,
      calendarDays,
      holidayDates: Array.isArray(row.holidayDates)
        ? row.holidayDates.filter(isHolidayDateKey).sort()
        : [],
      weeklyOffDay: normalizeWeeklyOffDay(row.weeklyOffDay),
      totalWorkedMinutes: nonNegative(row.totalWorkedMinutes),
      openSessions: nonNegative(row.openSessions),
      grossAmount,
      bonus,
      deduction,
      note: normalizePayrollNote(row.note),
      netAmount: payrollNetAmount({ grossAmount, bonus, deduction }),
    });
  }
  return items;
}

/**
 * CSV of one payroll run. Uses the shared `buildCsv` helper, so every text cell
 * starting with `=`, `+`, `-` or `@` is prefixed with `'` (formula-injection
 * guard), and the file gets a UTF-8 BOM + CRLF. PIN fields do not exist on a
 * payroll item, so they cannot be exported.
 */
export function buildPayrollCsv(input: {
  branchName: string;
  branchCode: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  items: readonly PayrollItem[];
}): string {
  const header = [
    "Cabang",
    "Kode Cabang",
    "Periode Mulai",
    "Periode Akhir",
    "Status",
    "Staf",
    "Peran",
    "Skema",
    "Tarif Dasar",
    "Hadir (hari)",
    "Hari Dibayar",
    "Libur Dibayar (hari)",
    "Hari Kalender",
    "Jam Kerja",
    "Sesi Belum Pulang",
    "Gaji Kotor",
    "Bonus",
    "Potongan",
    "Gaji Bersih",
    "Catatan",
  ];
  const rows = input.items.map((item) => [
    input.branchName,
    input.branchCode,
    input.periodStart,
    input.periodEnd,
    input.status,
    item.userName,
    item.userRole,
    item.scheme ?? "BELUM DIATUR",
    item.baseRate,
    item.presentDays,
    item.paidDays,
    item.paidHolidayDays,
    item.calendarDays,
    (item.totalWorkedMinutes / 60).toFixed(2),
    item.openSessions,
    item.grossAmount,
    item.bonus,
    item.deduction,
    item.netAmount,
    item.note,
  ]);
  return buildCsv(header, rows);
}
