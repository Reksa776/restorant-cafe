"use client";

import { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  buildMenuCsvTemplate,
  parseMenuCsv,
  MENU_CSV_TEMPLATE_FILENAME,
  type MenuImportMode,
} from "@/lib/menu-csv";
import { menuService } from "@/services/menu.service";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

// ============================================================
// MENU CSV IMPORT DIALOG
//
// The preview runs the SAME pure parser the server uses, so the owner sees
// valid vs error rows (with original line numbers) before anything is written.
// When the file has errors the import mode is an explicit choice:
//   - ALL_OR_NOTHING: reject the whole batch (server enforces it);
//   - VALID_ONLY: import only the valid rows and report the skipped ones.
// ============================================================

function apiErrorMessage(error: unknown, fallback: string): string {
  const msg = (error as { response?: { data?: { message?: unknown } } })?.response
    ?.data?.message;
  return typeof msg === "string" && msg.trim() ? msg : fallback;
}

const DELIMITER_LABEL: Record<string, string> = {
  ",": "koma",
  ";": "titik koma",
  "\t": "tab",
};

export function MenuImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [mode, setMode] = useState<MenuImportMode>("ALL_OR_NOTHING");
  const [isImporting, setIsImporting] = useState(false);

  const preview = useMemo(
    () => (csvText.trim() ? parseMenuCsv(csvText) : null),
    [csvText]
  );

  const reset = () => {
    setCsvText("");
    setFileName(null);
    setMode("ALL_OR_NOTHING");
    setIsImporting(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const handleFile = async (file: File | null) => {
    if (!file) return;
    if (file.size > 2_000_000) {
      toast.error("File CSV terlalu besar (maksimal 2 MB)");
      return;
    }
    try {
      const text = await file.text();
      setCsvText(text);
      setFileName(file.name);
      setMode("ALL_OR_NOTHING");
    } catch {
      toast.error("Gagal membaca file CSV");
    }
  };

  const downloadTemplate = () => {
    const blob = new Blob([buildMenuCsvTemplate()], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = MENU_CSV_TEMPLATE_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const handleImport = async () => {
    if (!csvText.trim() || isImporting) return;
    setIsImporting(true);
    try {
      const result = await menuService.importMenuCsv({ csv: csvText, mode });
      const skippedNote =
        result.skipped.length > 0
          ? ` ${result.skipped.length} baris dilewati.`
          : "";
      toast.success(
        `${result.imported} menu diimpor${
          result.categoriesCreated > 0
            ? `, ${result.categoriesCreated} kategori dibuat`
            : ""
        }.${skippedNote}`
      );
      onImported();
      handleOpenChange(false);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Gagal mengimpor menu"));
    } finally {
      setIsImporting(false);
    }
  };

  const validCount = preview?.rows.length ?? 0;
  const errorCount = preview?.issues.length ?? 0;
  const hasFile = csvText.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] w-[95vw] max-w-3xl overflow-y-auto sm:w-full">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5" />
            Import Menu dari CSV
          </DialogTitle>
          <DialogDescription>
            Unggah daftar menu sekaligus. Pratinjau di bawah memakai aturan
            validasi yang sama dengan server; tidak ada data yang ditulis
            sebelum Anda menekan Import.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">1. Siapkan file CSV</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Kolom: nama, harga, kategori, deskripsi, status, tersedia.
                  Delimiter koma/titik koma/tab didukung.
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
                <Download className="mr-1.5 h-4 w-4" />
                Unduh Template
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="menu-csv-file">2. Pilih file CSV</Label>
            <Input
              id="menu-csv-file"
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={(event) => void handleFile(event.target.files?.[0] ?? null)}
            />
            {fileName && (
              <p className="text-xs text-slate-500">
                File: <span className="font-medium">{fileName}</span>
              </p>
            )}
            <p className="text-xs text-slate-500">
              Atau tempel isi CSV di bawah ini.
            </p>
            <textarea
              value={csvText}
              onChange={(event) => {
                setCsvText(event.target.value);
                setFileName(null);
              }}
              rows={5}
              spellCheck={false}
              placeholder="nama,harga,kategori,deskripsi,status,tersedia"
              className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            />
          </div>

          {hasFile && preview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">3. Pratinjau</p>
                <Badge
                  variant="outline"
                  className="border-emerald-200 bg-emerald-50 text-emerald-700"
                >
                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                  {validCount} baris valid
                </Badge>
                <Badge
                  variant="outline"
                  className={
                    errorCount > 0
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-slate-200 text-slate-500"
                  }
                >
                  <AlertTriangle className="mr-1 h-3.5 w-3.5" />
                  {errorCount} baris error
                </Badge>
                {preview.detectedDelimiter && (
                  <span className="text-xs text-slate-500">
                    Pemisah: {DELIMITER_LABEL[preview.detectedDelimiter] ?? "koma"}
                  </span>
                )}
              </div>

              {errorCount > 0 && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-rose-200 bg-rose-50/60 p-2">
                  <ul className="space-y-1">
                    {preview.issues.map((issue, index) => (
                      <li
                        key={`${issue.line}-${index}`}
                        className="text-xs text-rose-800"
                      >
                        <span className="font-semibold">Baris {issue.line}:</span>{" "}
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {validCount > 0 && (
                <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full min-w-[520px] text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Baris</th>
                        <th className="px-2 py-1.5 font-medium">Nama</th>
                        <th className="px-2 py-1.5 font-medium">Kategori</th>
                        <th className="px-2 py-1.5 font-medium">Harga</th>
                        <th className="px-2 py-1.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((row) => (
                        <tr key={row.line} className="border-t border-slate-100">
                          <td className="px-2 py-1.5 tabular-nums text-slate-500">
                            {row.line}
                          </td>
                          <td className="px-2 py-1.5 font-medium">{row.name}</td>
                          <td className="px-2 py-1.5">{row.category}</td>
                          <td className="px-2 py-1.5 tabular-nums">
                            Rp{row.price.toLocaleString("id-ID")}
                          </td>
                          <td className="px-2 py-1.5 text-slate-600">
                            {row.isActive ? "Aktif" : "Nonaktif"}
                            {row.isAvailable ? "" : " · Habis"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {errorCount > 0 && (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <p className="text-sm font-medium text-amber-900">
                    4. Pilih cara menangani baris error
                  </p>
                  <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                    <input
                      type="radio"
                      name="menu-import-mode"
                      className="mt-0.5"
                      checked={mode === "ALL_OR_NOTHING"}
                      onChange={() => setMode("ALL_OR_NOTHING")}
                    />
                    <span>
                      <span className="font-semibold">Tolak seluruh batch</span> —
                      tidak ada menu yang diimpor sampai semua error diperbaiki.
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                    <input
                      type="radio"
                      name="menu-import-mode"
                      className="mt-0.5"
                      checked={mode === "VALID_ONLY"}
                      onChange={() => setMode("VALID_ONLY")}
                    />
                    <span>
                      <span className="font-semibold">
                        Impor {validCount} baris valid saja
                      </span>{" "}
                      — {errorCount} baris error dilewati dan dilaporkan.
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={isImporting}
          >
            Batal
          </Button>
          <Button
            type="button"
            onClick={handleImport}
            disabled={!hasFile || validCount === 0 || isImporting}
          >
            {isImporting ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Upload className="mr-1.5 h-4 w-4" />
            )}
            {mode === "VALID_ONLY" && errorCount > 0
              ? `Import ${validCount} Baris Valid`
              : "Import Semua"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
