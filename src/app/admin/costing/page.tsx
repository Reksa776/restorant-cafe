"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ChevronLeft, ChevronRight, FlaskConical, Loader2, Save, Search } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useBranchContext } from "@/hooks/use-branch-context";
import { branchService } from "@/services/branch.service";
import { menuService, type Category } from "@/services/menu.service";
import {
  costingService,
  type CostStatus,
  type CostingDetail,
  type CostingItem,
  type CostingListItem,
} from "@/services/costing.service";
import {
  simulationService,
  type SimulationMode,
  type SimulationResponse,
} from "@/services/simulation.service";

function formatRupiah(n: number): string {
  return "Rp" + new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(n);
}

function formatPct(s: string | null): string {
  if (s == null) return "—";
  const num = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(
    Number(s)
  );
  return `${num}%`;
}

function apiErrorMessage(error: unknown, fallback: string): string {
  const msg = (error as { response?: { data?: { message?: unknown } } })
    ?.response?.data?.message;
  return typeof msg === "string" && msg.trim() ? msg : fallback;
}

const statusLabels: Record<CostStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  COMPLETE: { label: "Lengkap", variant: "default" },
  INCOMPLETE: { label: "Belum lengkap", variant: "destructive" },
  NO_RECIPE: { label: "Belum ada resep", variant: "secondary" },
};

function StatusBadge({ status }: { status: CostStatus }) {
  const { label, variant } = statusLabels[status];
  return <Badge variant={variant}>{label}</Badge>;
}

// ============================================================
// Detail dialog — product summary + recipe cost lines.
// Never shows supplier / purchase / stock.
// ============================================================
function CostingDetailPage({
  productId,
  branchId,
  onBack,
  onCostingSaved,
}: {
  productId: string | null;
  branchId: string | null;
  onBack: () => void;
  /** Refreshes the list after the HPP method changed. */
  onCostingSaved?: () => void;
}) {
  const [detail, setDetail] = useState<CostingDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [simulationOpen, setSimulationOpen] = useState(false);
  // G.1 — per-branch HPP method draft (persisted through the existing
  // branch-product endpoint, ADMIN-only).
  const [modeDraft, setModeDraft] = useState<"INGREDIENT" | "MANUAL">("INGREDIENT");
  const [manualDraft, setManualDraft] = useState("");
  const [savingCosting, setSavingCosting] = useState(false);

  useEffect(() => {
    if (!productId || !branchId) {
      setDetail(null);
      return;
    }
    let alive = true;
    setLoading(true);
    costingService
      .detail(productId, branchId)
      .then((res) => {
        if (alive) setDetail(res);
      })
      .catch((err) => {
        console.error("Failed to load costing detail:", err);
        toast.error("Gagal memuat rincian HPP");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [productId, branchId]);

  // Keep the method draft in sync with the loaded detail.
  useEffect(() => {
    if (!detail) return;
    setModeDraft(detail.costingMode ?? "INGREDIENT");
    setManualDraft(detail.manualHpp != null ? String(Number(detail.manualHpp)) : "");
  }, [detail]);

  const reloadDetail = async () => {
    if (!productId || !branchId) return;
    const res = await costingService.detail(productId, branchId);
    setDetail(res);
  };

  const handleSaveCosting = async () => {
    if (!productId || !branchId) return;
    if (modeDraft === "MANUAL") {
      const v = parseFloat(manualDraft);
      if (Number.isNaN(v) || !Number.isFinite(v) || v < 0) {
        toast.error("HPP manual harus berupa angka nol atau lebih");
        return;
      }
    }
    setSavingCosting(true);
    try {
      await branchService.updateBranchProduct(branchId, productId, {
        costingMode: modeDraft,
        ...(modeDraft === "MANUAL"
          ? { manualHpp: parseFloat(manualDraft) }
          : {}),
      });
      toast.success("Pengaturan HPP berhasil diperbarui");
      await reloadDetail();
      onCostingSaved?.();
    } catch (error) {
      console.error("Failed to save costing method:", error);
      toast.error(apiErrorMessage(error, "Gagal menyimpan pengaturan HPP"));
    } finally {
      setSavingCosting(false);
    }
  };

  const num = (s: string | null): number | null => (s == null ? null : Number(s));
  const rupiah = (s: string | null): string => {
    const n = num(s);
    return n == null ? "—" : formatRupiah(n);
  };

  // HPP pilihan tambahan ditampilkan terpisah karena belum ada pilihan order
  // pada ringkasan produk.
  const summary: Array<{ label: string; value: string }> = detail
    ? [
        { label: "Harga jual", value: rupiah(detail.sellingPrice) },
        { label: "HPP dasar", value: rupiah(detail.baseHpp) },
        { label: "Biaya tambahan", value: rupiah(detail.addonHpp) },
        { label: "Biaya pilihan menu", value: rupiah(detail.optionHpp) },
        { label: "Total HPP", value: rupiah(detail.totalHpp) },
        { label: "Laba kotor", value: rupiah(detail.grossProfit) },
        { label: "Margin laba", value: formatPct(detail.grossMarginPct) },
        { label: "Biaya bahan dari harga jual", value: formatPct(detail.foodCostPct) },
      ]
    : [];

  // H4.2 — addon/option cost catalog (per 1 unit).
  const components = detail ? [...detail.addons, ...detail.options] : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Button variant="outline" size="sm" onClick={onBack}>
            <ChevronLeft className="mr-1 h-4 w-4" /> Kembali
          </Button>
          <div>
          <h1 className="text-xl font-bold">
            {detail ? (
              <>
                {detail.name}
                <span className="ml-2 align-middle">
                  <StatusBadge status={detail.costStatus} />
                </span>
              </>
            ) : (
              "Rincian HPP"
            )}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {detail ? detail.categoryName : "Memuat detail..."}
          </p>
          </div>
        </div>
      </div>

        {loading && (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Memuat...
          </div>
        )}

        {!loading && detail && (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border bg-muted/20 p-4 text-sm sm:grid-cols-3">
              {summary.map((row) => (
                <div key={row.label}>
                  <dt className="text-xs text-slate-500">{row.label}</dt>
                  <dd className="mt-0.5 font-medium">{row.value}</dd>
                </div>
              ))}
            </dl>

            {/* G.1 — HPP method: automatic from ingredients, or manual. */}
            <div className="mt-4 rounded-lg border p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Cara menghitung HPP di cabang ini
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant={modeDraft === "INGREDIENT" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setModeDraft("INGREDIENT")}
                >
                  Dari Bahan Baku
                </Button>
                <Button
                  variant={modeDraft === "MANUAL" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setModeDraft("MANUAL")}
                >
                  Manual
                </Button>
              </div>

              {modeDraft === "MANUAL" ? (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <label className="text-xs text-slate-500">Modal bahan per porsi (Rp)</label>
                      <Input
                        type="number"
                        min={0}
                        step="any"
                        value={manualDraft}
                        onChange={(e) => setManualDraft(e.target.value)}
                        className="h-9 w-40 text-right tabular-nums"
                        inputMode="decimal"
                        placeholder="15000"
                      />
                    </div>
                    <Button
                      size="sm"
                      className="h-9"
                      onClick={handleSaveCosting}
                      disabled={savingCosting}
                    >
                      {savingCosting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                    <span className="ml-2">Simpan</span>
                    </Button>
                  </div>
                  <p className="text-xs text-amber-600">
                    Masukkan biaya dasar untuk satu porsi. Nilai ini bisa mencakup bahan, kemasan, tenaga kerja, dan biaya lain. Pilihan tambahan seperti ukuran atau sambal tetap menambahkan biayanya sendiri saat dipesan.
                  </p>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    HPP dasar dihitung dari jumlah bahan dalam resep dikalikan biaya rata-rata bahan di cabang ini.
                  </p>
                  {modeDraft !== detail.costingMode && (
                    <Button
                      size="sm"
                      className="h-9"
                      onClick={handleSaveCosting}
                      disabled={savingCosting}
                    >
                      {savingCosting && (
                        <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                      )}
                      Simpan
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="mt-4 flex justify-end border-b pb-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSimulationOpen(true)}
              >
                <FlaskConical className="mr-2 h-4 w-4" />
                Coba perubahan harga dan biaya
              </Button>
            </div>

            <h4 className="mt-5 mb-2 text-sm font-semibold">Rincian biaya bahan dasar</h4>
            {detail.costingMode === "MANUAL" ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-slate-500">
                HPP dasar menggunakan angka yang dimasukkan secara manual. Biaya pilihan tambahan dihitung terpisah saat pilihan itu dipesan.
              </p>
            ) : detail.items.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-slate-500">
                Resep bahan untuk produk ini belum diisi.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                <TableHead>Bahan baku</TableHead>
                    <TableHead className="text-right">Jumlah</TableHead>
                <TableHead>Satuan</TableHead>
                <TableHead className="text-right">Biaya rata-rata</TableHead>
                <TableHead className="text-right">Biaya</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detail.items.map((item) => (
                    <CostingItemRow key={item.ingredientId} item={item} />
                  ))}
                </TableBody>
              </Table>
              </div>
            )}

            {/* H4.2 — addon/option mini-BOM costing (per 1 unit). */}
            <h4 className="mt-6 mb-2 text-sm font-semibold">
              PILIHAN TAMBAHAN (biaya per pilihan)
            </h4>
            {components.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-slate-500">
              Produk ini belum memiliki pilihan tambahan.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pilihan</TableHead>
                      <TableHead className="text-right">Tambahan harga</TableHead>
                      <TableHead className="text-right">Biaya pilihan</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {components.map((component) => (
                      <TableRow key={`${component.kind}-${component.id}`}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-[10px]">
                              {component.kind === "ADDON" ? "Tambahan" : "Pilihan menu"}
                            </Badge>
                            <span>{component.name}</span>
                          </div>
                          {component.status === "INCOMPLETE" && (
                            <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-600">
                              <AlertTriangle className="h-3 w-3" />
                              {componentReasonLabel(component.reasons)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatRupiah(Number(component.sellingPrice))}
                        </TableCell>
                        <TableCell className="text-right">
                          {component.hpp == null
                            ? "—"
                            : formatRupiah(Number(component.hpp))}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              component.status === "COMPLETE"
                                ? "default"
                                : "destructive"
                            }
                          >
                            {component.status === "COMPLETE"
                              ? "Biaya lengkap"
                              : "Biaya belum lengkap"}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Biaya pilihan dihitung dari bahan yang dipakai dan biaya rata-rata bahan di cabang ini. Harga jual pilihan tidak digunakan sebagai biaya. Jika tertulis belum lengkap, komposisi atau biaya rata-rata bahannya perlu dilengkapi.
                </p>
              </>
            )}
          </div>
        )}

        <WhatIfDialog
          open={simulationOpen}
          onOpenChange={setSimulationOpen}
          productId={productId}
          branchId={branchId}
          name={detail?.name ?? null}
          categoryName={detail?.categoryName ?? null}
          current={detail}
        />
    </div>
  );
}

/** Human label for an incomplete addon/option cost reason. */
function componentReasonLabel(reasons: string[]): string {
  const map: Record<string, string> = {
    NO_BOM: "Komposisi bahan belum diisi",
    MISSING_WAC: "Biaya rata-rata bahan belum diisi",
    INACTIVE_INGREDIENT: "Bahan baku tidak aktif",
    INACTIVE_COMPONENT: "Pilihan menu sudah dinonaktifkan",
    NOT_FOUND: "Pilihan menu tidak ditemukan",
    INVALID_QUANTITY: "Jumlah pilihan tidak valid",
    INVALID_UNIT: "Satuan bahan tidak sesuai",
    MALFORMED_CUSTOMIZATION: "Data pilihan tidak dapat dibaca",
  };
  const labels = reasons.map((r) => map[r] ?? r);
  return labels.length ? labels.join(", ") : "HPP belum dapat dihitung";
}

function CostingItemRow({ item }: { item: CostingItem }) {
  const missing =
    item.missingReason === "MISSING_WAC"
      ? "Biaya rata-rata belum diisi"
      : item.missingReason === "INACTIVE_INGREDIENT"
        ? "Bahan baku tidak aktif"
        : item.missingReason === "INVALID_UNIT"
          ? "Satuan bahan tidak cocok"
        : null;

  return (
    <TableRow>
      <TableCell>
        <div>{item.ingredientName}</div>
        {missing && (
          <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-600">
            <AlertTriangle className="h-3 w-3" />
            {missing}
          </div>
        )}
      </TableCell>
      <TableCell className="text-right">{item.quantity}</TableCell>
      <TableCell>{item.unit}</TableCell>
      <TableCell className="text-right">
        {item.wac == null ? "—" : formatRupiah(Number(item.wac))}
      </TableCell>
      <TableCell className="text-right">
        {item.cost == null ? "—" : formatRupiah(Number(item.cost))}
      </TableCell>
    </TableRow>
  );
}

// ============================================================
// Dialog simulasi perubahan harga dan biaya.
// ============================================================

const simModeLabels = [
  { value: "price" as const, label: "Harga" },
  { value: "hpp" as const, label: "HPP" },
  { value: "target_margin" as const, label: "Atur margin laba" },
  { value: "combined" as const, label: "Kombinasi" },
];

function WhatIfDialog({
  open,
  onOpenChange,
  productId,
  branchId,
  name,
  categoryName,
  current,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: string | null;
  branchId: string | null;
  name: string | null;
  categoryName: string | null;
  current: CostingDetail | null;
}) {
  const [mode, setMode] = useState<SimulationMode>("price");
  const [priceChange, setPriceChange] = useState("");
  const [hppChange, setHppChange] = useState("");
  const [targetMargin, setTargetMargin] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SimulationResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode("price");
      setPriceChange("");
      setHppChange("");
      setTargetMargin("");
      setResult(null);
      setError(null);
    }
  }, [open]);

  const toNum = (s: string): number | null => {
    if (s.trim() === "") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  const priceVal = toNum(priceChange);
  const hppVal = toNum(hppChange);
  const marginVal = toNum(targetMargin);

  const canSubmit = useMemo(() => {
    if (mode === "price") return priceVal != null;
    if (mode === "hpp") return hppVal != null;
    if (mode === "target_margin") return marginVal != null;
    return priceVal != null && hppVal != null;
  }, [mode, priceVal, hppVal, marginVal]);

  const submit = async () => {
    if (!productId || !branchId || !canSubmit) return;
    setLoading(true);
    setError(null);
    try {
      const res = await simulationService.simulate({
        productId,
        branchId,
        mode,
        priceChangePercent:
          mode === "price" || mode === "combined" ? priceVal! : undefined,
        hppChangePercent:
          mode === "hpp" || mode === "combined" ? hppVal! : undefined,
        targetMarginPercent:
          mode === "target_margin" ? marginVal! : undefined,
      });
      setResult(res);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } }).response?.data
          ?.message ?? "Gagal menjalankan simulasi. Silakan coba lagi.";
      setError(msg);
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const impactSign = (s: string | null): string => {
    if (s == null) return "—";
    const n = Number(s);
    if (!Number.isFinite(n)) return "—";
    return n > 0 ? `+${formatRupiah(n)}` : n < 0 ? `-${formatRupiah(Math.abs(n))}` : formatRupiah(n);
  };

  const changeSign = (s: string | null): string => {
    if (s == null) return "—";
    const n = Number(s);
    if (!Number.isFinite(n)) return "—";
    return n > 0 ? `+${Number(n).toFixed(2)}%` : `${Number(n).toFixed(2)}%`;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Simulasi perubahan harga dan biaya</DialogTitle>
          <DialogDescription>
            {name ? `${name} — ${categoryName ?? "Tanpa kategori"}` : "Lihat perkiraan dampak perubahan"}
          </DialogDescription>
        </DialogHeader>

        {!current && !loading && (
          <p className="py-4 text-sm text-slate-500">Memuat data produk...</p>
        )}

        {current && (
          <div className="space-y-5">
            {/* CURRENT */}
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">Saat Ini</h4>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-slate-500">Harga jual</dt>
                  <dd className="mt-0.5 font-medium">{formatRupiah(Number(current.sellingPrice))}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">HPP</dt>
                  <dd className="mt-0.5 font-medium">{current.hpp == null ? "—" : formatRupiah(Number(current.hpp))}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Laba kotor</dt>
                  <dd className="mt-0.5 font-medium">{current.grossProfit == null ? "—" : formatRupiah(Number(current.grossProfit))}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Margin laba</dt>
                  <dd className="mt-0.5 font-medium">{formatPct(current.grossMarginPct)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Biaya bahan dari harga jual</dt>
                  <dd className="mt-0.5 font-medium">{formatPct(current.foodCostPct)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Status</dt>
                  <dd className="mt-0.5"><StatusBadge status={current.costStatus} /></dd>
                </div>
              </dl>
            </div>

            {/* SIMULATION INPUTS */}
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">Simulasi</h4>
              <div className="space-y-3">
                <div className="flex gap-1">
                  {simModeLabels.map((m) => (
                    <Button
                      key={m.value}
                      variant={mode === m.value ? "default" : "outline"}
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => {
                        setMode(m.value);
                        setResult(null);
                        setError(null);
                      }}
                    >
                      {m.label}
                    </Button>
                  ))}
                </div>

                {(mode === "price" || mode === "combined") && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Perubahan harga jual (%)
                    </label>
                    <Input
                      type="number"
                      step="any"
                      className="h-9 w-full max-w-[200px] text-sm"
                      placeholder="contoh: 10"
                      value={priceChange}
                      onChange={(e) => setPriceChange(e.target.value)}
                    />
                  </div>
                )}

                {(mode === "hpp" || mode === "combined") && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Perubahan biaya per porsi (%)
                    </label>
                    <Input
                      type="number"
                      step="any"
                      className="h-9 w-full max-w-[200px] text-sm"
                      placeholder="contoh: -5"
                      value={hppChange}
                      onChange={(e) => setHppChange(e.target.value)}
                    />
                  </div>
                )}

                {mode === "target_margin" && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Margin laba yang diinginkan (%)
                    </label>
                    <Input
                      type="number"
                      step="any"
                      className="h-9 w-full max-w-[200px] text-sm"
                      placeholder="contoh: 35"
                      min="0"
                      max="99.99"
                      value={targetMargin}
                      onChange={(e) => setTargetMargin(e.target.value)}
                    />
                  </div>
                )}

                <Button
                  size="sm"
                  onClick={submit}
                  disabled={!canSubmit || loading}
                >
                  {loading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <FlaskConical className="mr-2 h-4 w-4" />
                  )}
                  Hitung Simulasi
                </Button>
              </div>
            </div>

            {/* ERROR */}
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
                {error}
              </div>
            )}

            {/* RESULT */}
            {result && (
              <div className="space-y-4">
                {/* Warnings */}
                {result.warnings.length > 0 && (
                  <div className="space-y-1.5">
                    {result.warnings.map((w, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700"
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {w}
                      </div>
                    ))}
                  </div>
                )}

                {/* Projected */}
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">Hasil Proyeksi</h4>
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border bg-muted/20 p-3 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs text-slate-500">Harga jual</dt>
                      <dd className="mt-0.5 font-medium">
                        {result.projected.price == null ? "—" : formatRupiah(Number(result.projected.price))}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">HPP</dt>
                      <dd className="mt-0.5 font-medium">
                        {result.projected.hpp == null ? "—" : formatRupiah(Number(result.projected.hpp))}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Laba kotor</dt>
                      <dd className="mt-0.5 font-medium">
                        {result.projected.grossProfit == null ? "—" : formatRupiah(Number(result.projected.grossProfit))}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Margin laba</dt>
                      <dd className="mt-0.5 font-medium">{formatPct(result.projected.marginPct)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Biaya bahan dari harga jual</dt>
                      <dd className="mt-0.5 font-medium">{formatPct(result.projected.foodCostPct)}</dd>
                    </div>
                  </dl>
                </div>

                {/* Impact */}
                {result.impact.profitPerUnit != null && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold uppercase text-slate-500">Perubahan laba kotor per porsi</h4>
                    <div className="flex items-baseline gap-3">
                      <span className="text-lg font-semibold">
                        {impactSign(result.impact.profitPerUnit)}
                      </span>
                      <span className="text-sm text-slate-500">
                        ({changeSign(result.impact.profitChangePct)})
                      </span>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-400">
                  Simulasi menggunakan harga efektif cabang. Harga aktual order saat ini mengikuti pricing flow existing.
                </p>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ============================================================
// Page — PRODUCT COSTING
// ============================================================
export default function CostingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-40 items-center justify-center text-sm text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Memuat HPP...
        </div>
      }
    >
      <CostingPageContent />
    </Suspense>
  );
}

function CostingPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { branchId: ctxBranchId, branches, session } = useBranchContext();

  const workingBranchId = useMemo(() => {
    if (ctxBranchId) return ctxBranchId;
    return branches.length > 0 ? branches[0].id : null;
  }, [ctxBranchId, branches]);

  const workingBranch = useMemo(
    () => branches.find((b) => b.id === workingBranchId) ?? null,
    [branches, workingBranchId]
  );

  const defaultedBranch = session?.branchScoped === false && !ctxBranchId && branches.length > 1;

  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<CostingListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [status, setStatus] = useState<CostStatus | "">("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const selectedProductId = searchParams.get("productId");

  useEffect(() => {
    menuService
      .getCategories()
      .then(setCategories)
      .catch(() => toast.error("Gagal memuat kategori"));
  }, []);

  const load = useCallback(async () => {
    if (!workingBranchId) {
      setItems([]);
      setTotal(0);
      setTotalPages(1);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await costingService.list({
        branchId: workingBranchId,
        page,
        limit: 20,
        categoryId: categoryId || undefined,
        search: debouncedSearch || undefined,
        status: status || undefined,
      });
      setItems(result.items);
      setTotal(result.total);
      setTotalPages(result.totalPages);
    } catch (err) {
      console.error("Failed to load costing:", err);
      setError("Gagal memuat data HPP. Silakan coba lagi.");
      setItems([]);
      setTotal(0);
      setTotalPages(1);
    } finally {
      setLoading(false);
    }
  }, [workingBranchId, page, categoryId, debouncedSearch, status]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [categoryId, status, debouncedSearch, workingBranchId]);

  const openDetail = (productId: string) => {
    router.push(`/admin/costing?productId=${encodeURIComponent(productId)}`);
  };

  if (selectedProductId) {
    return (
      <CostingDetailPage
        productId={selectedProductId}
        branchId={workingBranchId}
        onBack={() => router.push("/admin/costing")}
        onCostingSaved={load}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
      <h1 className="text-xl font-bold">Modal Bahan (HPP)</h1>
        <p className="text-sm text-slate-500">
          HPP adalah perkiraan biaya bahan untuk membuat satu porsi menu di
          cabang yang dipilih. Menu tetap bisa dipesan meski HPP belum diisi.
        </p>
      </div>

      <Card className="border-blue-100 bg-blue-50/50">
        <CardContent className="grid gap-3 p-4 text-sm md:grid-cols-3">
          <div><p className="font-semibold">1. Catat bahan baku</p><p className="text-slate-600">Tambahkan nama bahan dan satuan yang dipakai.</p><Link className="text-blue-700 underline" href="/admin/ingredients">Buka daftar bahan baku</Link></div>
          <div><p className="font-semibold">2. Masukkan biaya bahan</p><p className="text-slate-600">Catat pembelian atau isi biaya stok awal di cabang.</p><Link className="text-blue-700 underline" href="/admin/purchasing/purchases/new">Catat pembelian</Link></div>
          <div><p className="font-semibold">3. Isi bahan dalam menu</p><p className="text-slate-600">Pilih menu, lalu tulis bahan dan jumlah yang dipakai.</p><Link className="text-blue-700 underline" href="/admin/menu">Buka daftar menu</Link></div>
          <p className="text-xs text-slate-500 md:col-span-3">Stok menu dan stok bahan baku dicatat terpisah, jadi keduanya bisa habis sendiri-sendiri.</p>
        </CardContent>
      </Card>

      {defaultedBranch && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Menampilkan HPP untuk cabang utama:{" "}
            <strong>
              {workingBranch?.name} ({workingBranch?.code})
            </strong>
            . Pilih cabang pada selector di atas untuk melihat cabang lain.
          </span>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            Costing
            {workingBranch && (
              <Badge variant="secondary">
                {workingBranch.name} ({workingBranch.code})
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {/* Filters */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Select value={categoryId || "ALL"} onValueChange={(v) => setCategoryId(v == null || v === "ALL" ? "" : v)}>
              <SelectTrigger className="h-9 w-auto min-w-[150px] text-sm">
                <SelectValue placeholder="Semua Kategori" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Kategori</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={status || "ALL"} onValueChange={(v) => setStatus(v === "ALL" ? "" : (v as CostStatus))}>
              <SelectTrigger className="h-9 w-auto min-w-[130px] text-sm">
                <SelectValue placeholder="Semua Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Status</SelectItem>
                <SelectItem value="COMPLETE">Lengkap</SelectItem>
                <SelectItem value="INCOMPLETE">Belum lengkap</SelectItem>
                <SelectItem value="NO_RECIPE">Belum ada resep</SelectItem>
              </SelectContent>
            </Select>

            <div className="relative min-w-[200px] flex-1">
              <Search className="absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                className="h-9 pl-8 text-sm"
                placeholder="Cari produk..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {/* Error */}
          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
              {error}
              <Button variant="outline" size="sm" className="ml-3" onClick={load}>
                Coba lagi
              </Button>
            </div>
          )}

          {/* Table */}
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Produk</TableHead>
                  <TableHead className="text-right">Harga jual</TableHead>
                  <TableHead className="text-right">HPP dasar</TableHead>
                  <TableHead className="text-right">Margin laba</TableHead>
                  <TableHead className="text-right">Biaya bahan</TableHead>
                  <TableHead>Cara hitung</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-24 text-center text-sm text-slate-500">
                      <Loader2 className="mx-auto mb-1 h-5 w-5 animate-spin" />
                      Memuat...
                    </TableCell>
                  </TableRow>
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-24 text-center text-sm text-slate-500">
                      {!workingBranch
                        ? "Pilih cabang untuk melihat HPP."
                        : error
                          ? "Terjadi kesalahan saat memuat data."
                          : "Belum ada data HPP untuk cabang ini."}
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((item) => (
                    <TableRow
                      key={item.productId}
                      className="cursor-pointer"
                      onClick={() => openDetail(item.productId)}
                    >
                      <TableCell>
                        <div className="font-medium">{item.name}</div>
                        <div className="text-xs text-slate-500">{item.categoryName}</div>
                      </TableCell>
                      <TableCell className="text-right">{formatRupiah(Number(item.sellingPrice))}</TableCell>
                      <TableCell className="text-right">
                        {item.hpp == null ? "—" : formatRupiah(Number(item.hpp))}
                      </TableCell>
                      <TableCell className="text-right">{formatPct(item.grossMarginPct)}</TableCell>
                      <TableCell className="text-right">{formatPct(item.foodCostPct)}</TableCell>
                      <TableCell>
                        {/* G.1 — which method produced this HPP. */}
                        <Badge variant={item.costingMode === "MANUAL" ? "secondary" : "outline"}>
                          {item.costingMode === "MANUAL" ? "Diisi manual" : "Dari bahan baku"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={item.costStatus} />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {!loading && items.length > 0 && (
            <div className="mt-4 flex items-center justify-between">
              <p className="text-sm text-slate-500">{total} produk</p>
              {totalPages > 1 && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="self-center text-sm text-slate-500">
                    {page} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

    </div>
  );
}
