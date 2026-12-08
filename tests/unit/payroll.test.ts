import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PAYROLL_AMOUNT,
  applyPayrollAdjustments,
  buildPayrollCsv,
  computeGrossAmount,
  defaultPayrollPeriod,
  parseStoredPayrollItems,
  payrollNetAmount,
  payrollPeriodDays,
  payrollTotals,
  type PayrollItem,
} from "../../src/lib/payroll";

// ============================================================
// PAYROLL v1 — pure calculation + snapshot + CSV rules.
//
// No database: proves the money rules (integer Rupiah, per-scheme proration),
// the strict snapshot parser, and that the CSV uses the shared formula guard
// without ever carrying PIN data.
// ============================================================

const baseItem: PayrollItem = {
  userId: "u1",
  userName: "Budi",
  userRole: "CASHIER",
  scheme: "MONTHLY",
  baseRate: 3_100_000,
  presentDays: 20,
  totalWorkedMinutes: 9_600,
  openSessions: 0,
  grossAmount: 2_000_000,
  bonus: 0,
  deduction: 0,
  note: null,
  netAmount: 2_000_000,
};

describe("payroll calculations", () => {
  it("computes gross pay per scheme as integer Rupiah", () => {
    assert.equal(
      computeGrossAmount({
        scheme: "MONTHLY",
        baseRate: 3_100_000,
        presentDays: 3,
        totalWorkedMinutes: 750,
        periodDays: 31,
      }),
      300_000
    );

    assert.equal(
      computeGrossAmount({
        scheme: "DAILY",
        baseRate: 150_000,
        presentDays: 4,
        totalWorkedMinutes: 0,
        periodDays: 31,
      }),
      600_000
    );

    // 25.000/jam × 240 menit = 4 jam = 100.000
    assert.equal(
      computeGrossAmount({
        scheme: "HOURLY",
        baseRate: 25_000,
        presentDays: 1,
        totalWorkedMinutes: 240,
        periodDays: 31,
      }),
      100_000
    );

    // Rounding stays a whole Rupiah, never a float.
    const rounded = computeGrossAmount({
      scheme: "HOURLY",
      baseRate: 33_333,
      totalWorkedMinutes: 50,
      presentDays: 1,
      periodDays: 30,
    });
    assert.equal(rounded, 27_778);
    assert.ok(Number.isInteger(rounded));
  });

  it("returns 0 without a scheme and clamps absurd inputs", () => {
    assert.equal(
      computeGrossAmount({
        scheme: null,
        baseRate: 9_000_000,
        presentDays: 30,
        totalWorkedMinutes: 10_000,
        periodDays: 30,
      }),
      0
    );
    assert.equal(
      computeGrossAmount({
        scheme: "MONTHLY",
        baseRate: Number.MAX_SAFE_INTEGER,
        presentDays: 30,
        totalWorkedMinutes: 0,
        periodDays: 30,
      }),
      MAX_PAYROLL_AMOUNT
    );
    assert.equal(
      computeGrossAmount({
        scheme: "DAILY",
        baseRate: -50_000,
        presentDays: 3,
        totalWorkedMinutes: -100,
        periodDays: 0,
      }),
      0
    );
  });

  it("derives net pay and totals without ever going negative", () => {
    assert.equal(
      payrollNetAmount({ grossAmount: 100_000, bonus: 25_000, deduction: 10_000 }),
      115_000
    );
    assert.equal(
      payrollNetAmount({ grossAmount: 100_000, bonus: 0, deduction: 500_000 }),
      0
    );

    const items: PayrollItem[] = [
      { ...baseItem, grossAmount: 100_000, netAmount: 100_000 },
      {
        ...baseItem,
        userId: "u2",
        grossAmount: 200_000,
        bonus: 50_000,
        deduction: 25_000,
        netAmount: 225_000,
        presentDays: 10,
        totalWorkedMinutes: 600,
        openSessions: 1,
      },
    ];
    assert.deepEqual(payrollTotals(items), {
      staffCount: 2,
      presentDays: 30,
      totalWorkedMinutes: 10_200,
      openSessions: 1,
      grossAmount: 300_000,
      bonus: 50_000,
      deduction: 25_000,
      netAmount: 325_000,
    });
  });

  it("builds the default period as the whole current month", () => {
    const period = defaultPayrollPeriod(new Date("2026-02-15T10:00:00.000Z"));
    assert.equal(period.periodStart.toISOString(), "2026-02-01T00:00:00.000Z");
    assert.equal(period.periodEnd.toISOString(), "2026-02-28T00:00:00.000Z");
    assert.equal(payrollPeriodDays(period.periodStart, period.periodEnd), 28);
  });
});

describe("payroll snapshot", () => {
  it("applies adjustments to known staff only and recomputes net", () => {
    const items = [baseItem, { ...baseItem, userId: "u2", netAmount: 2_000_000 }];
    const next = applyPayrollAdjustments(items, [
      { userId: "u1", bonus: 150_000, deduction: 50_000, note: "  Lembur ronda  " },
      { userId: "ghost", bonus: 999_999, deduction: 0, note: "ignored" },
    ]);

    assert.equal(next[0].bonus, 150_000);
    assert.equal(next[0].deduction, 50_000);
    assert.equal(next[0].note, "Lembur ronda");
    assert.equal(next[0].netAmount, 2_100_000);
    // Untouched staff keep their numbers.
    assert.equal(next[1].bonus, 0);
    assert.equal(next[1].netAmount, 2_000_000);
  });

  it("parses persisted JSON through a strict whitelist", () => {
    const parsed = parseStoredPayrollItems([
      {
        userId: "u1",
        userName: "Budi",
        userRole: "CASHIER",
        scheme: "DAILY",
        baseRate: 150_000,
        presentDays: 4,
        totalWorkedMinutes: 120,
        openSessions: 0,
        grossAmount: 600_000,
        bonus: 10_000,
        deduction: 5_000,
        // Inconsistent stored net must be re-derived, not trusted.
        netAmount: 999_999,
        note: "ok",
        pinHash: "$2a$12$secret",
        adminOnly: true,
      },
      { userId: "", userName: "broken" },
      null,
      "junk",
    ]);

    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].netAmount, 605_000);
    assert.equal("pinHash" in parsed[0], false);
    assert.equal("adminOnly" in parsed[0], false);
    assert.equal(parsed[0].scheme, "DAILY");
    assert.deepEqual(parseStoredPayrollItems({ nope: true }), []);
  });
});

describe("payroll CSV", () => {
  it("escapes formula prefixes and never includes PIN data", () => {
    const items: PayrollItem[] = ["=1+1", "+1+1", "-1+1", "@SUM(A1)"].map(
      (userName, index) => ({
        ...baseItem,
        userId: `u${index}`,
        userName,
        note: `=HYPERLINK("x")`,
        netAmount: baseItem.grossAmount,
      })
    );

    const csv = buildPayrollCsv({
      branchName: "Cabang A1",
      branchCode: "A1",
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      status: "DRAFT",
      items,
    });

    assert.ok(csv.startsWith("\uFEFF"), "UTF-8 BOM");
    assert.ok(csv.includes("\r\n"), "CRLF line endings");
    for (const prefix of ["=", "+", "-", "@"]) {
      assert.ok(
        csv.includes(`'${prefix}`),
        `CSV must prefix ${prefix} cells with a single quote`
      );
    }
    assert.equal(/pin/i.test(csv), false);
    assert.equal(csv.includes("pinHash"), false);
  });

  it("writes one row per staff with integer money columns", () => {
    const csv = buildPayrollCsv({
      branchName: "Cabang A1",
      branchCode: "A1",
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      status: "FINALIZED",
      items: [baseItem],
    });
    const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
    assert.equal(lines.length, 2);
    assert.ok(lines[0].includes("Gaji Bersih"));
    assert.ok(lines[0].includes("Sesi Belum Pulang"));
    assert.ok(lines[1].includes("2000000"));
    assert.ok(lines[1].includes("FINALIZED"));
  });
});
