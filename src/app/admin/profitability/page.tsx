"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Loader2,
  RefreshCw,
  AlertCircle,
  Download,
  TrendingUp,
  Wallet,
  Percent,
  AlertTriangle,
  Info,
} from "lucide-react";
import { toast } from "sonner";
import { useBranchContext } from "@/hooks/use-branch-context";
import {
  profitabilityService,
  type ProfitabilityReport,
} from "@/services/profitability.service";
import type { ReportPeriod } from "@/services/report.service";
import { ReportSubNav } from "@/components/admin/reports/report-nav";
import { ReportBranchFilter } from "@/components/admin/reports/report-branch-filter";

const PERIODS: Array<{ value: ReportPeriod; label: string }> = [
  { value: "today", label: "Hari Ini" },
  { value: "yesterday", label: "Kemarin" },
  { value: "week", label: "Minggu Ini" },
  { value: "month", label: "Bulan Ini" },
  { value: "custom", label: "Pilih Tanggal" },
];

const rupiah = (v: number | null) =>
  v === null ? "—" : `Rp${Math.round(v).toLocaleString("id-ID")}`;
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);

// H2.3 — coverage state → Badge. Unknown COGS is never rendered as Rp 0.
const COGS_STATE_BADGE: Record<string, { label: string; className: string }> = {
  // D1 — empty scope: COGS cannot be verified (never rendered as covered).
  NO_ITEMS: { label: "Belum Ada Data", className: "bg-red-100 text-red-800" },
  COVERED: { label: "Data Lengkap", className: "bg-green-100 text-green-800" },
  PARTIAL: { label: "Sebagian Lengkap", className: "bg-amber-100 text-amber-800" },
  PENDING_COGS: { label: "Belum Dihitung", className: "bg-blue-100 text-blue-800" },
  UNCOVERED: { label: "Belum Lengkap", className: "bg-amber-100 text-amber-800" },
  LEGACY: { label: "Data Lama", className: "bg-slate-100 text-slate-700" },
};
const cogsBadge = (state: string) =>
  COGS_STATE_BADGE[state] ?? {
    label: "Perlu Dicek",
    className: "bg-slate-100 text-slate-700",
  };
const todayStr = () => new Date().toISOString().slice(0, 10);

export default function ProfitabilityPage() {
  const { isLoading: branchCtxLoading, branchId: currentBranchId } =
    useBranchContext();
  const [period, setPeriod] = useState<ReportPeriod>("today");
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [productId, setProductId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [report, setReport] = useState<ProfitabilityReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const loadReport = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setError(null);
      try {
        const data = await profitabilityService.getProfitabilityReport({
          period,
          startDate: period === "custom" ? startDate : undefined,
          endDate: period === "custom" ? endDate : undefined,
          productId: productId === "all" ? undefined : productId,
          categoryId: categoryId === "all" ? undefined : categoryId,
          limit: 100,
        });
        setReport(data);
      } catch (err) {
        console.error("Failed to load profitability report:", err);
        setError("Gagal memuat laporan profitabilitas");
      } finally {
        setIsLoading(false);
      }
    },
    [period, startDate, endDate, productId, categoryId]
  );

  useEffect(() => {
    if (branchCtxLoading) return;
    loadReport(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, branchCtxLoading, productId, categoryId]);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const params = new URLSearchParams({ period });
      if (period === "custom") {
        params.set("startDate", startDate);
        params.set("endDate", endDate);
      }
      if (productId !== "all") params.set("productId", productId);
      if (categoryId !== "all") params.set("categoryId", categoryId);

      const res = await fetch(
        `/api/reports/profitability/export?${params.toString()}`,
        {
          credentials: "same-origin",
          headers: currentBranchId
            ? { "x-branch-id": currentBranchId }
            : undefined,
        }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message || "Gagal mengekspor laporan");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `laporan-untung-produk-${period}-${todayStr()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to export:", err);
      toast.error(err instanceof Error ? err.message : "Gagal mengekspor laporan");
    } finally {
      setIsExporting(false);
    }
  };

  const summary = report?.summary;
  const hasUncosted = (summary?.coverage.uncostedOrderItems ?? 0) > 0;
  const hasLegacy = (summary?.coverage.legacyOrderItems ?? 0) > 0;
  const hasPending = (summary?.coverage.pendingOrderItems ?? 0) > 0;
  // H3 — refund-aware state: a FULL refund reverses revenue but KEEPS the
  // incurred COGS, so gross profit can legitimately be negative.
  const hasRefund = (summary?.refundState ?? "NONE") !== "NONE";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">Untung dari Penjualan</h1>
          <p className="text-slate-500">
            Perkiraan untung setelah biaya bahan produk yang terjual dikurangi.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadReport()}
            disabled={isLoading}
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${isLoading ? "animate-spin" : ""}`} />
            Muat Ulang
          </Button>
          <Button size="sm" onClick={handleExport} disabled={isExporting}>
            {isExporting ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Download className="h-4 w-4 mr-2" />
            )}
            Unduh Laporan
          </Button>
        </div>
      </div>

      <ReportSubNav />

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setPeriod(p.value)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium border transition-colors ${
                  period === p.value
                    ? "bg-gray-900 text-white border-gray-900"
                    : "border-gray-300 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {period === "custom" && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm text-slate-600">Dari</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm"
              />
              <label className="text-sm text-slate-600">sampai</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm"
              />
              <Button variant="secondary" size="sm" onClick={() => loadReport()}>
                Terapkan
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100">
            <ReportBranchFilter />

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Produk</span>
              <Select
                value={productId}
                onValueChange={(v) => v !== null && setProductId(v)}
              >
                <SelectTrigger className="w-[180px] text-sm h-8">
                  <SelectValue>
                    {productId === "all"
                      ? "Semua Produk"
                      : (report?.availableProducts ?? []).find(
                          (p) => p.id === productId
                        )?.name ?? "Semua Produk"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Produk</SelectItem>
                  {(report?.availableProducts ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Kategori</span>
              <Select
                value={categoryId}
                onValueChange={(v) => v !== null && setCategoryId(v)}
              >
                <SelectTrigger className="w-[160px] text-sm h-8">
                  <SelectValue>
                    {categoryId === "all"
                      ? "Semua Kategori"
                      : (report?.availableCategories ?? []).find(
                          (c) => c.id === categoryId
                        )?.name ?? "Semua Kategori"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Kategori</SelectItem>
                  {(report?.availableCategories ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {report && (
            <p className="text-xs text-slate-500">
              Periode:{" "}
              {new Date(report.range.start).toLocaleDateString("id-ID")} —{" "}
              {new Date(report.range.end).toLocaleDateString("id-ID")}
            </p>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="flex items-center justify-center h-48">
          <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center py-16 space-y-3">
          <AlertCircle className="h-10 w-10 text-red-500" />
          <p className="text-slate-600">{error}</p>
          <Button variant="outline" onClick={() => loadReport()}>
            Coba Lagi
          </Button>
        </div>
      ) : !report || !summary ? null : (
        <div className="space-y-6">
          {summary.coverage.totalOrderItems === 0 && summary.netSales > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                Biaya bahan belum dapat dipastikan karena rincian barang
                pesanan untuk periode ini belum tersedia. Nilai laba kotor belum
                dapat ditampilkan.{" "}
                {summary.revenueWithoutItems.orders > 0 &&
                  `${summary.revenueWithoutItems.orders} pesanan dengan penjualan (${rupiah(
                    summary.revenueWithoutItems.headerValue
                  )}) tidak memiliki baris item.`}
              </span>
            </div>
          )}

          {(hasUncosted || hasLegacy || hasPending) && (
            <div className="space-y-2">
              {hasPending && (
                <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
                  <Info className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>
                    Ada {summary.coverage.pendingOrderItems} barang pesanan yang sudah
                    dibayar tetapi belum selesai — biaya bahannya belum dihitung. Uang penjualan
                    tetap dihitung, tetapi laba kotor baru bisa diketahui setelah
                    pesanan selesai.
                  </span>
                </div>
              )}
              {hasUncosted && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>
                    Sebagian transaksi belum memiliki data biaya bahan
                    ({summary.coverage.uncostedOrderItems} barang tanpa resep atau harga bahan yang tercatat).
                    Biaya dan laba produk tersebut belum bisa dihitung.
                  </span>
                </div>
              )}
              {hasLegacy && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>
                    Transaksi lama belum memiliki catatan biaya bahan
                    ({summary.coverage.legacyOrderItems} barang). Uang penjualan tetap tercatat,
                    tetapi biaya dan laba produk tersebut belum diketahui.
                  </span>
                </div>
              )}
            </div>
          )}

          {hasRefund && summary && (
            <div className="flex items-start gap-2 rounded-lg border border-purple-200 bg-purple-50 px-4 py-3 text-sm text-purple-800">
              <Info className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                Uang yang dikembalikan: {rupiah(summary.refundReversal)}. Biaya bahan
                sebesar {rupiah(summary.historicalCogs)} tetap sudah terpakai
                {summary.cogsReversal > 0
                  ? `; ${rupiah(summary.cogsReversal)} disesuaikan karena pengembalian sebagian`
                  : ""}
                . Biaya bahan yang tetap dihitung: {rupiah(summary.retainedCogs)}. Pengembalian uang
                tidak otomatis menambah kembali stok produk atau bahan.
              </span>
            </div>
          )}

          {summary.unpaidCompleted.orders > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
              <Info className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                {summary.unpaidCompleted.orders} pesanan selesai namun belum
                dibayar — biaya bahan {rupiah(summary.unpaidCompleted.cogs)} sudah
                terpakai tanpa ada uang penjualan (belum masuk perhitungan untung).
              </span>
            </div>
          )}

          {/* Summary */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[
              { label: "Penjualan Setelah Pengembalian", value: rupiah(summary.netSales), icon: TrendingUp },
              { label: "Biaya Bahan Produk Terjual", value: rupiah(summary.historicalCogs), icon: Wallet },
              ...(summary.cogsReversal > 0
                ? [{ label: "Penyesuaian Biaya Bahan", value: rupiah(summary.cogsReversal), icon: Wallet }]
                : []),
              { label: "Biaya Bahan yang Tetap Dihitung", value: rupiah(summary.retainedCogs), icon: Wallet },
              ...(summary.refundReversal > 0
                ? [{ label: "Uang Dikembalikan", value: rupiah(summary.refundReversal), icon: Wallet }]
                : []),
              {
                label: "Laba Kotor",
                value:
                  summary.grossProfit === null
                    ? "Tidak diketahui"
                    : rupiah(summary.grossProfit),
                icon: TrendingUp,
              },
              { label: "Persentase Laba Kotor", value: pct(summary.grossMarginPct), icon: Percent },
              { label: "Biaya Bahan dibanding Penjualan", value: pct(summary.foodCostPct), icon: Percent },
              {
                label: "Barang dengan Data Biaya",
                value: `${summary.coverage.costedOrderItems}/${summary.coverage.totalOrderItems} item`,
                icon: Wallet,
              },
            ].map((c) => (
              <Card key={c.label}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{c.label}</CardTitle>
                  <c.icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-xl font-bold">{c.value}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Branch breakout (multi-branch only) */}
          {report.branches.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Untung per Cabang</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-slate-500">
                        <th className="pb-2 font-medium">Cabang</th>
                        <th className="pb-2 font-medium text-right">Pesanan</th>
                        <th className="pb-2 font-medium text-right">Penjualan Bersih</th>
                        <th className="pb-2 font-medium text-right">Biaya Bahan</th>
                        <th className="pb-2 font-medium text-right">Laba Kotor</th>
                        <th className="pb-2 font-medium text-right">Laba (%)</th>
                        <th className="pb-2 font-medium text-right">Biaya Bahan (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.branches.map((b) => (
                        <tr key={b.branchId} className="border-b last:border-0">
                          <td className="py-2 font-medium">
                            {b.branchName} ({b.branchCode})
                          </td>
                          <td className="py-2 text-right tabular-nums">{b.orders}</td>
                          <td className="py-2 text-right tabular-nums">
                            {rupiah(b.netSales)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {rupiah(b.cogs)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {rupiah(b.grossProfit)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {pct(b.grossMarginPct)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {pct(b.foodCostPct)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Product profitability */}
          <Card>
            <CardHeader>
              <CardTitle>Untung per Produk</CardTitle>
            </CardHeader>
            <CardContent>
              {report.products.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  Belum ada penjualan pada periode ini
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-slate-500">
                        <th className="pb-2 font-medium">#</th>
                        <th className="pb-2 font-medium">Produk</th>
                        <th className="pb-2 font-medium">Kategori</th>
                        <th className="pb-2 font-medium text-right">Terjual</th>
                        <th className="pb-2 font-medium text-right">Penjualan Bersih</th>
                        <th className="pb-2 font-medium text-right">Biaya Bahan</th>
                        <th className="pb-2 font-medium text-right">Laba Kotor</th>
                        <th className="pb-2 font-medium text-right">Laba (%)</th>
                        <th className="pb-2 font-medium text-right">Biaya Bahan (%)</th>
                        <th className="pb-2 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.products.map((p) => (
                        <tr key={p.productId} className="border-b last:border-0">
                          <td className="py-2 text-slate-400">{p.rank}</td>
                          <td className="py-2 font-medium">{p.name}</td>
                          <td className="py-2 text-slate-500">
                            {p.categoryName ?? "—"}
                          </td>
                          <td className="py-2 text-right tabular-nums">{p.qtySold}</td>
                          <td className="py-2 text-right tabular-nums">
                            {rupiah(p.netSales)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {rupiah(p.cogs)}
                          </td>
                          <td className="py-2 text-right tabular-nums font-medium">
                            {rupiah(p.grossProfit)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {pct(p.grossMarginPct)}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {pct(p.foodCostPct)}
                          </td>
                          <td className="py-2 text-right">
                            <Badge className={cogsBadge(p.cogsState).className}>
                              {cogsBadge(p.cogsState).label}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
