// ============================================================
// MENU CSV IMPORT — PURE PARSER / VALIDATOR
//
// This module is deliberately free of Prisma / Node APIs so the SAME rules run
// in the admin browser (instant preview) and on the server (authoritative
// re-validation before writing). It supports:
//   - comma, semicolon and tab delimiters (auto-detected);
//   - RFC 4180 quoting (escaped quotes, delimiters and newlines inside quotes);
//   - UTF-8 BOM (Excel) and CRLF/LF line endings;
//   - a header row (nama/harga/kategori/… ) or a headerless 3–6 column file;
//   - Indonesian price formats: 15000, 15.000, Rp 15.000, 15.000,50;
//   - optional status (aktif/nonaktif) and tersedia (ya/tidak) columns.
//
// Every issue carries the ORIGINAL physical line number so the preview can
// point the owner at the exact row in their file.
// ============================================================

import { buildCsv } from "@/lib/csv";

export type MenuImportMode = "ALL_OR_NOTHING" | "VALID_ONLY";

export type MenuCsvDelimiter = "," | ";" | "\t";

export interface MenuCsvRow {
  /** Physical line in the uploaded file where this record starts. */
  line: number;
  name: string;
  price: number;
  category: string;
  description?: string;
  /** `status` column → Product.isActive. Defaults to true. */
  isActive: boolean;
  /** `tersedia` column → Product.isAvailable. Defaults to true. */
  isAvailable: boolean;
}

export interface MenuCsvIssue {
  /** Physical line in the uploaded file (1-based). */
  line: number;
  message: string;
}

export interface MenuCsvParseResult {
  rows: MenuCsvRow[];
  issues: MenuCsvIssue[];
  detectedDelimiter: MenuCsvDelimiter | null;
}

interface CsvRecord {
  line: number;
  fields: string[];
}

const HEADER_ALIASES: Record<
  "name" | "price" | "category" | "description" | "status" | "available",
  string[]
> = {
  name: ["nama", "name", "produk", "product", "menu"],
  price: ["harga", "price", "harga_jual", "harga_jual_rp"],
  category: ["kategori", "category", "kategori_menu"],
  description: ["deskripsi", "description", "keterangan", "desc"],
  status: ["status", "aktif", "active"],
  available: ["tersedia", "available", "ketersediaan"],
};

const REQUIRED_HEADERS = ["name", "price", "category"] as const;

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s\-]+/g, "_");
}

function stripBom(value: string): string {
  return value.startsWith("\uFEFF") ? value.slice(1) : value;
}

/**
 * Count delimiter occurrences outside double-quoted sections. Used only for
 * delimiter auto-detection on the first non-empty physical line.
 */
function countOutsideQuotes(line: string, delimiter: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      count += 1;
    }
  }
  return count;
}

export function detectMenuCsvDelimiter(input: string): MenuCsvDelimiter {
  const firstLine = stripBom(input).split(/\r?\n/).find((line) => line.trim() !== "");
  if (!firstLine) return ",";

  const candidates: MenuCsvDelimiter[] = [",", ";", "\t"];
  let best: MenuCsvDelimiter = ",";
  let bestCount = -1;
  for (const candidate of candidates) {
    const count = countOutsideQuotes(firstLine, candidate);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return bestCount > 0 ? best : ",";
}

/** RFC 4180-ish tokenizer that keeps the starting physical line of each record. */
function tokenize(input: string, delimiter: MenuCsvDelimiter): CsvRecord[] {
  const text = stripBom(input);
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const pushField = () => {
    fields.push(field);
    field = "";
  };

  const pushRecord = () => {
    pushField();
    if (fields.some((value) => value.trim() !== "")) {
      records.push({ line: recordLine, fields });
    }
    fields = [];
    recordLine = line + 1;
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === "\n") line += 1;
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      pushField();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      pushRecord();
      line += 1;
    } else {
      field += char;
    }
  }

  // Final record (no trailing newline).
  if (field !== "" || fields.length > 0) {
    pushField();
    if (fields.some((value) => value.trim() !== "")) {
      records.push({ line: recordLine, fields });
    }
  }

  return records;
}

/**
 * Parse an Indonesian-friendly Rupiah amount into a number.
 * Returns null when the cell cannot be interpreted as a number at all.
 * A negative amount is returned as negative so the validator can report it
 * explicitly instead of silently clamping.
 */
export function parseMenuPrice(raw: string): number | null {
  let value = raw.trim();
  if (!value) return null;

  value = value.replace(/^rp\.?\s*/i, "");
  value = value.replace(/\s/g, "");
  // Keep digits, separators and a leading minus.
  value = value.replace(/[^0-9,.\-]/g, "");
  if (!value || value === "-" || value === "." || value === ",") return null;
  if (!/^-?\d[\d.,]*$/.test(value)) return null;

  const hasDot = value.includes(".");
  const hasComma = value.includes(",");
  let normalized = value;

  if (hasDot && hasComma) {
    // The LAST separator is the decimal separator, the other is thousands.
    if (value.lastIndexOf(",") > value.lastIndexOf(".")) {
      normalized = value.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = value.replace(/,/g, "");
    }
  } else if (hasDot) {
    // 15.000 / 1.000.000 → thousands; 15000.50 → decimal.
    normalized = /^-?\d{1,3}(\.\d{3})+$/.test(value)
      ? value.replace(/\./g, "")
      : value;
  } else if (hasComma) {
    // 15,000 → thousands; 15,5 → decimal.
    normalized = /^-?\d{1,3}(,\d{3})+$/.test(value)
      ? value.replace(/,/g, "")
      : value.replace(",", ".");
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBoolean(
  raw: string,
  defaultValue: boolean
): { value: boolean; valid: boolean } {
  const value = raw.trim().toLowerCase();
  if (!value) return { value: defaultValue, valid: true };
  if (["1", "true", "ya", "yes", "y", "aktif", "active", "tersedia"].includes(value)) {
    return { value: true, valid: true };
  }
  if (["0", "false", "tidak", "no", "n", "nonaktif", "inactive", "tidak_aktif"].includes(value)) {
    return { value: false, valid: true };
  }
  return { value: defaultValue, valid: false };
}

function headerIndex(fields: string[]): Partial<Record<keyof typeof HEADER_ALIASES, number>> {
  const index: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};
  fields.forEach((field, position) => {
    const header = normalizeHeader(field);
    for (const [key, aliases] of Object.entries(HEADER_ALIASES) as Array<
      [keyof typeof HEADER_ALIASES, string[]]
    >) {
      if (index[key] === undefined && aliases.includes(header)) {
        index[key] = position;
      }
    }
  });
  return index;
}

/**
 * Parse + validate a menu CSV.
 *
 * Valid rows are returned in `rows`; every invalid row is reported in `issues`
 * with its physical line number. A row that is entirely blank is ignored.
 * Duplicate (name, category) pairs inside the same file keep the FIRST row and
 * report the later one as an error — never silently import both.
 */
export function parseMenuCsv(input: string): MenuCsvParseResult {
  const detectedDelimiter = detectMenuCsvDelimiter(input);
  const records = tokenize(input, detectedDelimiter);
  const issues: MenuCsvIssue[] = [];

  if (records.length === 0) {
    return {
      rows: [],
      issues: [{ line: 1, message: "File CSV kosong. Unduh template lalu isi minimal satu baris." }],
      detectedDelimiter,
    };
  }

  const first = records[0];
  const mapped = headerIndex(first.fields);
  const hasAllRequired = REQUIRED_HEADERS.every((key) => mapped[key] !== undefined);
  const looksLikeHeader = Object.keys(mapped).length > 0;

  let startIndex = 0;
  let positions: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {
    name: 0,
    price: 1,
    category: 2,
    description: 3,
    status: 4,
    available: 5,
  };

  if (hasAllRequired) {
    startIndex = 1;
    positions = mapped;
  } else if (looksLikeHeader) {
    const missing = REQUIRED_HEADERS.filter((key) => mapped[key] === undefined);
    return {
      rows: [],
      issues: [
        {
          line: first.line,
          message: `Kolom wajib tidak ditemukan: ${missing.join(", ")}. Gunakan header: nama,harga,kategori,deskripsi,status,tersedia.`,
        },
      ],
      detectedDelimiter,
    };
  }

  const rows: MenuCsvRow[] = [];
  const seen = new Map<string, number>();

  const cell = (fields: string[], key: keyof typeof HEADER_ALIASES): string => {
    const index = positions[key];
    return index === undefined ? "" : (fields[index] ?? "").trim();
  };

  for (let i = startIndex; i < records.length; i += 1) {
    const record = records[i];
    const line = record.line;

    const name = cell(record.fields, "name");
    const priceRaw = cell(record.fields, "price");
    const category = cell(record.fields, "category");
    const description = cell(record.fields, "description");
    const statusRaw = cell(record.fields, "status");
    const availableRaw = cell(record.fields, "available");

    // A completely empty record is skipped; a partially filled one is an error.
    if (!name && !priceRaw && !category && !description && !statusRaw && !availableRaw) {
      continue;
    }

    const rowIssues: string[] = [];

    if (!name) {
      rowIssues.push("Nama menu wajib diisi");
    } else if (name.length > 120) {
      rowIssues.push("Nama menu maksimal 120 karakter");
    }

    let price: number | null = null;
    if (!priceRaw) {
      rowIssues.push("Harga wajib diisi");
    } else {
      price = parseMenuPrice(priceRaw);
      if (price === null) {
        rowIssues.push(`Harga "${priceRaw}" bukan angka yang valid`);
      } else if (price < 0) {
        rowIssues.push("Harga tidak boleh negatif");
      }
    }

    if (!category) {
      rowIssues.push("Kategori wajib diisi");
    } else if (category.length > 120) {
      rowIssues.push("Kategori maksimal 120 karakter");
    }

    if (description.length > 1000) {
      rowIssues.push("Deskripsi maksimal 1000 karakter");
    }

    const active = parseBoolean(statusRaw, true);
    if (!active.valid) {
      rowIssues.push(`Status "${statusRaw}" tidak dikenali (gunakan aktif/nonaktif)`);
    }
    const available = parseBoolean(availableRaw, true);
    if (!available.valid) {
      rowIssues.push(`Tersedia "${availableRaw}" tidak dikenali (gunakan ya/tidak)`);
    }

    if (name && category) {
      const key = `${name.toLowerCase()}|${category.toLowerCase()}`;
      const firstLine = seen.get(key);
      if (firstLine !== undefined) {
        rowIssues.push(`Duplikat menu "${name}" di kategori "${category}" (sama dengan baris ${firstLine})`);
      } else {
        seen.set(key, line);
      }
    }

    if (rowIssues.length > 0) {
      issues.push({ line, message: rowIssues.join("; ") });
      continue;
    }

    rows.push({
      line,
      name,
      price: price as number,
      category,
      ...(description ? { description } : {}),
      isActive: active.value,
      isAvailable: available.value,
    });
  }

  if (records.length === startIndex) {
    issues.push({
      line: first.line,
      message: "File hanya berisi header. Tambahkan minimal satu baris menu.",
    });
  }

  return { rows, issues, detectedDelimiter };
}

export const MENU_CSV_HEADERS = [
  "nama",
  "harga",
  "kategori",
  "deskripsi",
  "status",
  "tersedia",
] as const;

/** Ready-to-download template (UTF-8 BOM + CRLF, Excel friendly). */
export function buildMenuCsvTemplate(): string {
  return buildCsv(
    [...MENU_CSV_HEADERS],
    [
      ["Es Kopi Susu", 18000, "Minuman", "Kopi susu gula aren", "aktif", "ya"],
      ["Croissant Butter", 25000, "Makanan", "Pastri mentega", "aktif", "ya"],
    ]
  );
}

/** Human-readable file name for the template download. */
export const MENU_CSV_TEMPLATE_FILENAME = "template-import-menu.csv";
