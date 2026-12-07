// ============================================================
// TENANT EXPORT FORMAT (pure)
// ============================================================

export const EXPORT_DATASETS = [
  "customers",
  "orders",
  "staff",
  "audit",
] as const;
export type ExportDataset = (typeof EXPORT_DATASETS)[number];

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return "";
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => csvCell(row[header])).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function parseDataset(value: string | null): ExportDataset {
  if (value && (EXPORT_DATASETS as readonly string[]).includes(value)) {
    return value as ExportDataset;
  }
  throw new Error(
    `Dataset harus salah satu dari: ${EXPORT_DATASETS.join(", ")}`
  );
}
