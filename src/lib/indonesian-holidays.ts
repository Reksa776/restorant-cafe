// ============================================================
// HARI LIBUR NASIONAL INDONESIA — server-side helper.
//
// Sumber utama: API publik `https://api-harilibur.vercel.app/api?year=YYYY`.
// Aturan yang WAJIB dipatuhi helper ini:
//   - timeout ketat 3000 ms (AbortController), tidak pernah menggantung request
//     payroll;
//   - hanya `is_national_holiday === true` yang dipakai (cuti bersama bukan
//     libur nasional dan TIDAK otomatis dibayar);
//   - setiap tanggal divalidasi berformat `YYYY-MM-DD` dan berada di tahun
//     yang diminta;
//   - cache in-memory per tahun (24 jam untuk hasil API, 5 menit untuk hasil
//     fallback supaya API bisa pulih);
//   - FALLBACK STATIS tahun berjalan & berikutnya bila API timeout/offline.
//     Generate payroll TIDAK PERNAH gagal hanya karena API libur sedang down.
//
// Modul ini TIDAK menyentuh database, tenant, atau data staf: ia hanya
// mengembalikan daftar tanggal + nama. Pemanggil (payroll service) yang
// menyimpan snapshot ke `PayrollRun.holidayDatesJson`.
// ============================================================

import type { PayrollHolidayDate } from "@/lib/payroll";

/** Tanggal libur nasional: `date` = YYYY-MM-DD (kalender Asia/Jakarta). */
export type IndonesianHoliday = PayrollHolidayDate;

/** Dari mana daftar tanggal berasal. */
export type HolidaySource = "API" | "CACHE" | "FALLBACK";

export interface HolidayYearResult {
  year: number;
  dates: IndonesianHoliday[];
  source: HolidaySource;
}

export interface HolidayLookupOptions {
  /** Seam untuk test (atau fetch kustom); default `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
  /** Default 3000 ms. */
  timeoutMs?: number;
  /** Seam jam untuk test; default `Date.now`. */
  now?: () => number;
  /** Paksa memuat ulang dari API, melewati cache. */
  bypassCache?: boolean;
}

export const HOLIDAY_API_BASE = "https://api-harilibur.vercel.app/api";
export const HOLIDAY_FETCH_TIMEOUT_MS = 3_000;
export const HOLIDAY_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;
/** Fallback di-cache singkat supaya API bisa dicoba lagi setelah pulih. */
export const HOLIDAY_FALLBACK_TTL_MS = 5 * 60 * 1_000;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_YEAR_SPAN = 4;
const MAX_HOLIDAY_NAME_LENGTH = 120;

/**
 * Daftar cadangan hari libur nasional Indonesia (SKB 3 Menteri).
 *
 * Dipakai HANYA bila API publik timeout/gagal/kosong. Fokus tahun berjalan &
 * tahun berikutnya. `is_national_holiday` saja — cuti bersama sengaja tidak
 * dimasukkan.
 */
export const STATIC_INDONESIAN_HOLIDAYS: Readonly<
  Record<number, readonly IndonesianHoliday[]>
> = {
  2026: [
    { date: "2026-01-01", name: "Tahun Baru 2026 Masehi" },
    { date: "2026-01-16", name: "Isra Mikraj Nabi Muhammad SAW" },
    { date: "2026-02-17", name: "Tahun Baru Imlek 2577 Kongzili" },
    { date: "2026-03-19", name: "Hari Suci Nyepi (Tahun Baru Saka 1948)" },
    { date: "2026-03-21", name: "Hari Raya Idulfitri 1447 H" },
    { date: "2026-03-22", name: "Hari Raya Idulfitri 1447 H" },
    { date: "2026-04-03", name: "Wafat Yesus Kristus" },
    { date: "2026-04-05", name: "Kebangkitan Yesus Kristus (Paskah)" },
    { date: "2026-05-01", name: "Hari Buruh Internasional" },
    { date: "2026-05-14", name: "Kenaikan Yesus Kristus" },
    { date: "2026-05-27", name: "Iduladha 1447 H" },
    { date: "2026-05-31", name: "Hari Raya Waisak 2570 BE" },
    { date: "2026-06-01", name: "Hari Lahir Pancasila" },
    { date: "2026-06-16", name: "1 Muharam Tahun Baru Islam 1448 H" },
    { date: "2026-08-17", name: "Proklamasi Kemerdekaan RI" },
    { date: "2026-08-25", name: "Maulid Nabi Muhammad SAW" },
    { date: "2026-12-25", name: "Hari Raya Natal" },
  ],
  2027: [
    { date: "2027-01-01", name: "Tahun Baru 2027 Masehi" },
    { date: "2027-01-05", name: "Isra Mikraj Nabi Muhammad SAW" },
    { date: "2027-02-06", name: "Tahun Baru Imlek 2578 Kongzili" },
    { date: "2027-03-08", name: "Hari Suci Nyepi (Tahun Baru Saka 1949)" },
    { date: "2027-03-10", name: "Hari Raya Idulfitri 1448 H" },
    { date: "2027-03-11", name: "Hari Raya Idulfitri 1448 H" },
    { date: "2027-03-26", name: "Wafat Yesus Kristus" },
    { date: "2027-03-28", name: "Kebangkitan Yesus Kristus (Paskah)" },
    { date: "2027-05-01", name: "Hari Buruh Internasional" },
    { date: "2027-05-06", name: "Kenaikan Yesus Kristus" },
    { date: "2027-05-17", name: "Iduladha 1448 H" },
    { date: "2027-05-20", name: "Hari Raya Waisak 2571 BE" },
    { date: "2027-06-01", name: "Hari Lahir Pancasila" },
    { date: "2027-06-06", name: "1 Muharam Tahun Baru Islam 1449 H" },
    { date: "2027-08-15", name: "Maulid Nabi Muhammad SAW" },
    { date: "2027-08-17", name: "Proklamasi Kemerdekaan RI" },
    { date: "2027-12-25", name: "Hari Raya Natal" },
    { date: "2027-12-26", name: "Isra Mikraj Nabi Muhammad SAW 1449 H" },
  ],
};

interface CacheEntry {
  dates: IndonesianHoliday[];
  /** Asal isi entry; fallback tetap dilaporkan sebagai FALLBACK saat cache hit. */
  source: "API" | "FALLBACK";
  expiresAt: number;
}

const yearCache = new Map<number, CacheEntry>();

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function normalizeName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  return name ? name.slice(0, MAX_HOLIDAY_NAME_LENGTH) : "Libur Nasional";
}

function copyDates(dates: readonly IndonesianHoliday[]): IndonesianHoliday[] {
  return dates.map((holiday) => ({ date: holiday.date, name: holiday.name }));
}

export function buildHolidayApiUrl(year: number): string {
  return `${HOLIDAY_API_BASE}?year=${year}`;
}

/** Daftar statis untuk satu tahun (kosong bila tahun tidak tercakup). */
export function staticHolidaysForYear(year: number): IndonesianHoliday[] {
  const rows = STATIC_INDONESIAN_HOLIDAYS[year] ?? [];
  return copyDates(rows);
}

/**
 * Validasi + normalisasi payload API:
 * hanya `is_national_holiday === true`, tanggal `YYYY-MM-DD` pada tahun yang
 * diminta, tanpa duplikat, terurut naik.
 */
export function parseHolidayApiPayload(
  payload: unknown,
  year: number
): IndonesianHoliday[] {
  if (!Array.isArray(payload)) return [];
  const byDate = new Map<string, IndonesianHoliday>();
  for (const entry of payload) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const row = entry as Record<string, unknown>;
    // Cuti bersama / peringatan non-nasional tidak dihitung.
    if (row.is_national_holiday !== true) continue;
    const date = row.holiday_date;
    if (!isDateKey(date)) continue;
    if (Number(date.slice(0, 4)) !== year) continue;
    // First occurrence wins so a duplicate can never overwrite a good name.
    if (byDate.has(date)) continue;
    byDate.set(date, { date, name: normalizeName(row.holiday_name) });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchYearFromApi(
  year: number,
  options: HolidayLookupOptions
): Promise<IndonesianHoliday[] | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") return null;

  const timeoutMs =
    typeof options.timeoutMs === "number" && options.timeoutMs > 0
      ? options.timeoutMs
      : HOLIDAY_FETCH_TIMEOUT_MS;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = fetchImpl(buildHolidayApiUrl(year), {
      method: "GET",
      headers: { accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });

    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, timeoutMs);
    });

    const response = await Promise.race([request, timeout]);
    if (!response || !response.ok) return null;

    const payload = await response.json();
    const parsed = parseHolidayApiPayload(payload, year);
    // Payload sukses tapi kosong = dianggap gagal, supaya fallback statis
    // dipakai dan payroll tetap punya kalender libur.
    return parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Kosongkan cache (dipakai test / setelah perubahan konfigurasi). */
export function resetIndonesianHolidayCache(): void {
  yearCache.clear();
}

/**
 * Isi cache satu tahun secara eksplisit (warm-up server atau test offline).
 * Tidak pernah memanggil API.
 */
export function primeIndonesianHolidayCache(
  year: number,
  dates: readonly IndonesianHoliday[],
  options: { now?: () => number; ttlMs?: number } = {}
): void {
  const now = options.now ?? Date.now;
  const valid = dates.filter((holiday) => {
    if (!isDateKey(holiday.date)) return false;
    if (Number(holiday.date.slice(0, 4)) !== year) return false;
    return true;
  });
  yearCache.set(year, {
    dates: copyDates(valid).sort((a, b) => a.date.localeCompare(b.date)),
    source: "API",
    expiresAt: now() + (options.ttlMs ?? HOLIDAY_CACHE_TTL_MS),
  });
}

/**
 * Daftar libur nasional satu tahun. TIDAK PERNAH melempar error:
 * API timeout/offline → daftar statis (source = FALLBACK).
 */
export async function getIndonesianNationalHolidays(
  year: number,
  options: HolidayLookupOptions = {}
): Promise<HolidayYearResult> {
  if (!Number.isInteger(year) || year < 1970 || year > 2100) {
    return { year, dates: [], source: "FALLBACK" };
  }

  const now = options.now ?? Date.now;
  if (!options.bypassCache) {
    const cached = yearCache.get(year);
    if (cached && cached.expiresAt > now()) {
      return {
        year,
        dates: copyDates(cached.dates),
        source: cached.source === "FALLBACK" ? "FALLBACK" : "CACHE",
      };
    }
  }

  const live = await fetchYearFromApi(year, options);
  if (live && live.length > 0) {
    yearCache.set(year, {
      dates: live,
      source: "API",
      expiresAt: now() + HOLIDAY_CACHE_TTL_MS,
    });
    return { year, dates: copyDates(live), source: "API" };
  }

  const fallback = staticHolidaysForYear(year);
  yearCache.set(year, {
    dates: fallback,
    source: "FALLBACK",
    expiresAt: now() + HOLIDAY_FALLBACK_TTL_MS,
  });
  return { year, dates: copyDates(fallback), source: "FALLBACK" };
}

/**
 * Libur nasional di dalam rentang tanggal (inklusif), diambil per tahun
 * sehingga periode yang melewati pergantian tahun tetap lengkap.
 */
export async function getIndonesianNationalHolidaysForPeriod(
  periodStart: string,
  periodEnd: string,
  options: HolidayLookupOptions = {}
): Promise<{ dates: IndonesianHoliday[]; source: HolidaySource }> {
  if (!isDateKey(periodStart) || !isDateKey(periodEnd) || periodStart > periodEnd) {
    return { dates: [], source: "FALLBACK" };
  }

  const startYear = Number(periodStart.slice(0, 4));
  const endYear = Number(periodEnd.slice(0, 4));
  const byDate = new Map<string, IndonesianHoliday>();
  let sawApi = false;
  let sawCache = false;
  let sawFallback = false;

  for (let year = startYear; year <= endYear && year - startYear <= MAX_YEAR_SPAN; year += 1) {
    const result = await getIndonesianNationalHolidays(year, options);
    if (result.source === "API") sawApi = true;
    else if (result.source === "CACHE") sawCache = true;
    else sawFallback = true;

    for (const holiday of result.dates) {
      if (holiday.date < periodStart || holiday.date > periodEnd) continue;
      byDate.set(holiday.date, holiday);
    }
  }

  return {
    dates: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    source: sawFallback ? "FALLBACK" : sawApi ? "API" : sawCache ? "CACHE" : "FALLBACK",
  };
}
