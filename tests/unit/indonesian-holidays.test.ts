import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STATIC_INDONESIAN_HOLIDAYS,
  getIndonesianNationalHolidays,
  getIndonesianNationalHolidaysForPeriod,
  parseHolidayApiPayload,
  primeIndonesianHolidayCache,
  resetIndonesianHolidayCache,
} from "../../src/lib/indonesian-holidays";

// ============================================================
// Indonesian national holiday provider — no network, no database.
//
// Proves that:
//   1. only `is_national_holiday === true` with a valid YYYY-MM-DD date of the
//      requested year is accepted (cuti bersama is NOT a national holiday);
//   2. a successful API answer is used and cached (one fetch per year);
//   3. a timeout / thrown fetch / non-OK response / empty payload falls back to
//      the static list instead of failing payroll;
//   4. a period spanning two years merges both calendars.
// ============================================================

const API_PAYLOAD = [
  {
    holiday_date: "2026-01-01",
    holiday_name: "Tahun Baru 2026 Masehi",
    is_national_holiday: true,
  },
  {
    holiday_date: "2026-01-16",
    holiday_name: "Isra Mikraj Nabi Muhammad SAW",
    is_national_holiday: true,
  },
  {
    holiday_date: "2026-02-16",
    holiday_name: "Cuti Bersama Tahun Baru Imlek",
    is_national_holiday: false,
  },
  {
    holiday_date: "2026-02-17",
    holiday_name: "Tahun Baru Imlek 2577 Kongzili",
    is_national_holiday: true,
  },
  // Invalid / foreign entries must be dropped.
  { holiday_date: "2026-02-30", holiday_name: "Mustahil", is_national_holiday: true },
  { holiday_date: "2025-12-25", holiday_name: "Tahun lalu", is_national_holiday: true },
  { holiday_date: "01-05-2026", holiday_name: "Salah format", is_national_holiday: true },
  { holiday_date: "2026-03-19", holiday_name: 123, is_national_holiday: true },
  // Duplicate of an accepted date keeps one row.
  {
    holiday_date: "2026-01-01",
    holiday_name: "Duplikat",
    is_national_holiday: true,
  },
  null,
  "junk",
];

function jsonResponse(payload: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => payload,
  } as Response;
}

beforeEach(() => {
  resetIndonesianHolidayCache();
});

describe("parseHolidayApiPayload", () => {
  it("keeps only national holidays with a valid date in the requested year", () => {
    const parsed = parseHolidayApiPayload(API_PAYLOAD, 2026);
    assert.deepEqual(
      parsed.map((holiday) => holiday.date),
      ["2026-01-01", "2026-01-16", "2026-02-17", "2026-03-19"]
    );
    assert.equal(parsed[0].name, "Tahun Baru 2026 Masehi");
    // A non-string name falls back to the generic label, never an object.
    assert.equal(parsed[3].name, "Libur Nasional");
  });

  it("returns an empty list for a malformed payload", () => {
    assert.deepEqual(parseHolidayApiPayload(null, 2026), []);
    assert.deepEqual(parseHolidayApiPayload({ rows: [] }, 2026), []);
  });
});

describe("getIndonesianNationalHolidays", () => {
  it("uses the API answer and caches it per year", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return jsonResponse(API_PAYLOAD);
    }) as unknown as typeof fetch;

    const first = await getIndonesianNationalHolidays(2026, { fetchImpl });
    assert.equal(first.source, "API");
    assert.deepEqual(
      first.dates.map((holiday) => holiday.date),
      ["2026-01-01", "2026-01-16", "2026-02-17", "2026-03-19"]
    );

    const second = await getIndonesianNationalHolidays(2026, { fetchImpl });
    assert.equal(second.source, "CACHE");
    assert.equal(calls, 1, "a warm year must not hit the API twice");
    assert.deepEqual(second.dates, first.dates);
  });

  it("falls back to the static calendar when the API throws", async () => {
    const result = await getIndonesianNationalHolidays(2026, {
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });

    assert.equal(result.source, "FALLBACK");
    assert.ok(result.dates.some((holiday) => holiday.date === "2026-01-01"));
    assert.ok(result.dates.some((holiday) => holiday.date === "2026-12-25"));
    assert.deepEqual(
      result.dates.map((holiday) => holiday.date),
      STATIC_INDONESIAN_HOLIDAYS[2026].map((holiday) => holiday.date)
    );
  });

  it("falls back when the request times out", async () => {
    const result = await getIndonesianNationalHolidays(2026, {
      timeoutMs: 20,
      // Never resolves on its own: only the abort signal can settle it.
      fetchImpl: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted"))
          );
        })) as unknown as typeof fetch,
    });

    assert.equal(result.source, "FALLBACK");
    assert.ok(result.dates.length > 0);
  });

  it("falls back on a non-OK response or an empty payload", async () => {
    const notOk = await getIndonesianNationalHolidays(2026, {
      fetchImpl: (async () => jsonResponse({}, false)) as unknown as typeof fetch,
    });
    assert.equal(notOk.source, "FALLBACK");

    resetIndonesianHolidayCache();
    const empty = await getIndonesianNationalHolidays(2026, {
      fetchImpl: (async () =>
        jsonResponse([
          {
            holiday_date: "2026-02-16",
            holiday_name: "Cuti Bersama",
            is_national_holiday: false,
          },
        ])) as unknown as typeof fetch,
    });
    assert.equal(empty.source, "FALLBACK");
    assert.ok(empty.dates.length > 0);
  });

  it("returns a static calendar for the next year too", async () => {
    const result = await getIndonesianNationalHolidays(2027, {
      fetchImpl: (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch,
    });
    assert.equal(result.source, "FALLBACK");
    assert.ok(result.dates.some((holiday) => holiday.date === "2027-01-01"));
    assert.ok(result.dates.some((holiday) => holiday.date === "2027-08-17"));
  });

  it("returns an empty list for an out-of-range year instead of throwing", async () => {
    const result = await getIndonesianNationalHolidays(1800);
    assert.equal(result.source, "FALLBACK");
    assert.deepEqual(result.dates, []);
  });
});

describe("getIndonesianNationalHolidaysForPeriod", () => {
  it("filters the calendar to the requested range", async () => {
    primeIndonesianHolidayCache(2026, STATIC_INDONESIAN_HOLIDAYS[2026]);
    const result = await getIndonesianNationalHolidaysForPeriod(
      "2026-01-01",
      "2026-01-31"
    );
    assert.deepEqual(
      result.dates.map((holiday) => holiday.date),
      ["2026-01-01", "2026-01-16"]
    );
  });

  it("merges a period that crosses the new year", async () => {
    const result = await getIndonesianNationalHolidaysForPeriod(
      "2026-12-20",
      "2027-01-10",
      {
        fetchImpl: (async () => {
          throw new Error("offline");
        }) as unknown as typeof fetch,
      }
    );
    assert.deepEqual(
      result.dates.map((holiday) => holiday.date),
      ["2026-12-25", "2027-01-01", "2027-01-05"]
    );
    assert.equal(result.source, "FALLBACK");
  });

  it("returns nothing for an invalid range", async () => {
    assert.deepEqual(
      await getIndonesianNationalHolidaysForPeriod("2026-02-01", "2026-01-01"),
      { dates: [], source: "FALLBACK" }
    );
  });
});
