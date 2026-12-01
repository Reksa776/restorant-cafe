"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Loader2,
  RefreshCw,
  AlertCircle,
  Download,
  Banknote,
  Landmark,
  ShoppingCart,
  Package,
  TrendingUp,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useUserRole } from "@/hooks/use-user-role";
import { useBranchContext } from "@/hooks/use-branch-context";
import {
  reportService,
  type ReportPeriod,
  type SalesReport,
} from "@/services/report.service";
import { ReportSubNav } from "@/components/admin/reports/report-nav";
import { ReportBranchFilter } from "@/components/admin/reports/report-branch-filter";
import {
  HeroMetricCard,
  PageHeader,
  PageStack,
  SectionCard,
  StatCard,
  SummaryStatGrid,
  type StatTone,
} from "@/components/ui/saas-surface";

// ============================================================
// Sales Report / Rekapitulasi Penjualan
// Branch-aware: scoped to the active/authorized branch(es) via x-branch-id.
// CSV export remains ADMIN-only (server-enforced); hidden for kasir.
// ============================================================

const PERIODS: Array<{ value: ReportPeriod; label: string }> = [
  { value: "today", label: "Hari Ini" },
  { value: "yesterday", label: "Kemarin" },
  { value: "week", label: "Minggu Ini" },
  { value: "month", label: "Bulan Ini" },
  { value: "custom", label: "Pilih Tanggal" },
];

const PAYMENT_META: Record<
  string,
  { label: string; color: string; icon?: typeof Banknote }
> = {
  cash: { label: "Tunai (Kasir)", color: "bg-green-100 text-green-800" },
  qris: { label: "QRIS", color: "bg-blue-100 text-blue-800" },
  va: { label: "Virtual Account", color: "bg-purple-100 text-purple-800" },
  other: { label: "Lainnya", color: "bg-slate-100 text-slate-700" },
  unpaid: { label: "Belum Dibayar", color: "bg-yellow-100 text-yellow-800" },
  failed: { label: "Gagal / Kedaluwarsa", color: "bg-red-100 text-red-800" },
  refunded: { label: "Uang Dikembalikan", color: "bg-orange-100 text-orange-800" },
  cancelled: { label: "Dibatalkan", color: "bg-slate-200 text-slate-600" },
};

const TYPE_LABEL: Record<string, string> = {
  DINE_IN: "Makan di Tempat",
  TAKEAWAY: "Bawa Pulang",
  DELIVERY: "Diantar",
};

const ORDER_TYPE_OPTIONS = [
  { value: "all", label: "Semua Tipe" },
  { value: "DINE_IN", label: "Makan di Tempat" },
  { value: "TAKEAWAY", label: "Bawa Pulang" },
  { value: "DELIVERY", label: "Diantar" },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: "all", label: "Semua Metode" },
  { value: "KASIR", label: "Tunai (Kasir)" },
  { value: "QRIS", label: "QRIS" },
];

const PAYMENT_STATUS_OPTIONS = [
  { value: "all", label: "Semua Status" },
  { value: "PAID", label: "Lunas" },
  { value: "PENDING", label: "Pending" },
  { value: "FAILED", label: "Gagal" },
  { value: "EXPIRED", label: "Kedaluwarsa" },
  { value: "UNPAID", label: "Belum Dibayar" },
  { value: "REFUNDED", label: "Uang Dikembalikan" },
  { value: "CANCELLED", label: "Dibatalkan" },
];

const rupiah = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;

const todayStr = () => new Date().toISOString().slice(0, 10);

export default function ReportsPage() {
  const { role } = useUserRole();
  const { isLoading: branchCtxLoading, branchId: currentBranchId } =
    useBranchContext();
  const [period, setPeriod] = useState<ReportPeriod>("today");
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [orderTypeFilter, setOrderTypeFilter] = useState("all");
  const [paymentMethodFilter, setPaymentMethodFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [report, setReport] = useState<SalesReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const loadReport = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setError(null);
      try {
        const data = await reportService.getSalesReport({
          period,
          startDate: period === "custom" ? startDate : undefined,
          endDate: period === "custom" ? endDate : undefined,
          orderType: orderTypeFilter === "all" ? undefined : orderTypeFilter,
          paymentMethod:
            paymentMethodFilter === "all" ? undefined : paymentMethodFilter,
          status: statusFilter === "all" ? undefined : statusFilter,
        });
        setReport(data);
      } catch (err) {
        console.error("Failed to load report:", err);
        setError("Gagal memuat laporan penjualan");
      } finally {
        setIsLoading(false);
      }
    },
    [period, startDate, endDate, orderTypeFilter, paymentMethodFilter, statusFilter]
  );

  useEffect(() => {
    if (branchCtxLoading) return;
    loadReport(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, branchCtxLoading, orderTypeFilter, paymentMethodFilter, statusFilter]);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const params = new URLSearchParams({ period });
      if (period === "custom") {
        params.set("startDate", startDate);
        params.set("endDate", endDate);
      }
      if (orderTypeFilter !== "all") params.set("orderType", orderTypeFilter);
      if (paymentMethodFilter !== "all") params.set("paymentMethod", paymentMethodFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);

      const res = await fetch(`/api/reports/sales/export?${params.toString()}`, {
        credentials: "same-origin",
        headers: currentBranchId ? { "x-branch-id": currentBranchId } : undefined,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message || "Gagal mengekspor laporan");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sales-report-${period}-${todayStr()}.csv`;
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

  const summaryCards = useMemo<
    Array<{ label: string; value: string; icon: LucideIcon; hint?: string }>
  >(() => {
    if (!report) return [];
    const s = report.summary;
    return [
      { label: "Total Penjualan", value: rupiah(s.totalSales), icon: TrendingUp },
      { label: "Total Pesanan", value: `${s.totalOrders} (${s.paidOrders} lunas)`, icon: ShoppingCart },
      { label: "Item Terjual", value: `${s.totalItemsSold}`, icon: Package },
      { label: "Rata-rata Nilai Pesanan", value: rupiah(s.averageOrderValue), icon: Banknote },
      { label: "Total Diskon", value: rupiah(s.totalDiscount), icon: Banknote },
      // PHASE 8B (B8) — "Total Refund" is the RAW approved refund amount, NOT
      // the proportional product-revenue reversal applied inside `netSales`.
      { label: "Total Uang Dikembalikan", value: rupiah(s.totalRefund), icon: Undo2, hint: "Total pengembalian uang yang disetujui" },
      { label: "Total Pajak", value: rupiah(s.totalTax), icon: Landmark },
      { label: "Biaya Layanan", value: rupiah(s.totalServiceCharge), icon: Landmark },
      { label: "Penjualan Setelah Pengembalian", value: rupiah(s.netSales), icon: TrendingUp, hint: "Penjualan setelah uang yang dikembalikan dikurangi" },
    ];
  }, [report]);

  // Promo performance (additive report field) — defensive against an older
  // payload so the section never breaks the page.
  const promoPerformance = report?.promoPerformance ?? [];

  return (
    <PageStack>
      <PageHeader
        eyebrow="Keuangan & Laporan"
        title="Laporan Penjualan"
        description="Rekap pemasukan, pesanan, dan pengembalian dana pada periode yang Anda pilih."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => loadReport()}
              disabled={isLoading}
            >
              <RefreshCw
                className={`mr-1.5 h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
              />
              Muat Ulang
            </Button>
            {role === "ADMIN" && (
              <Button onClick={handleExport} disabled={isExporting}>
                {isExporting ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-1.5 h-4 w-4" />
                )}
                Unduh Laporan
              </Button>
            )}
          </>
        }
      />

      <ReportSubNav />

      {/* Period + filter bar */}
      <SectionCard>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setPeriod(p.value)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium border transition-colors ${
                  period === p.value
                    ? "bg-slate-900 text-white border-slate-900"
                    : "border-slate-300 text-slate-600 hover:bg-slate-100"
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
                className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
              />
              <label className="text-sm text-slate-600">sampai</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
              />
              <Button variant="secondary" size="sm" onClick={() => loadReport()}>
                Terapkan
              </Button>
            </div>
          )}

          {/* Filter row: Branch | Tipe | Pembayaran | Status */}
          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100">
            <ReportBranchFilter />

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Tipe</span>
              <Select value={orderTypeFilter} onValueChange={(v) => v !== null && setOrderTypeFilter(v)}>
                <SelectTrigger className="w-[150px] text-sm h-8">
                  <SelectValue>
                    {ORDER_TYPE_OPTIONS.find((o) => o.value === orderTypeFilter)
                      ?.label ?? "Semua Tipe"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ORDER_TYPE_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Pembayaran</span>
              <Select
                value={paymentMethodFilter}
                onValueChange={(v) => v !== null && setPaymentMethodFilter(v)}
              >
                <SelectTrigger className="w-[150px] text-sm h-8">
                  <SelectValue>
                    {PAYMENT_METHOD_OPTIONS.find(
                      (o) => o.value === paymentMethodFilter
                    )?.label ?? "Semua Metode"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHOD_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Status</span>
              <Select value={statusFilter} onValueChange={(v) => v !== null && setStatusFilter(v)}>
                <SelectTrigger className="w-[150px] text-sm h-8">
                  <SelectValue>
                    {PAYMENT_STATUS_OPTIONS.find((o) => o.value === statusFilter)
                      ?.label ?? "Semua Status"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_STATUS_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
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
        </div>
      </SectionCard>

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
      ) : !report ? null : (
        <div className="space-y-5">
          <HeroMetricCard
            label="Total Penjualan Setelah Pengembalian"
            value={rupiah(report.summary.netSales)}
            hint={
              report.summary.totalOrders > 0
                ? `${report.summary.totalOrders} pesanan tercatat pada periode ini, ${report.summary.paidOrders} di antaranya sudah lunas.`
                : "Belum ada pesanan pada periode ini."
            }
            icon={TrendingUp}
            tone="emerald"
            stats={[
              { label: "Penjualan kotor", value: rupiah(report.summary.totalSales) },
              { label: "Uang dikembalikan", value: rupiah(report.summary.totalRefund) },
              { label: "Item terjual", value: `${report.summary.totalItemsSold}` },
            ]}
          />

          {/* Ringkasan metrik */}
          <SummaryStatGrid columns={3}>
            {summaryCards.map((card, index) => (
              <StatCard
                key={card.label}
                label={card.label}
                value={card.value}
                hint={card.hint ?? "Pada periode yang dipilih"}
                icon={card.icon}
                tone={
                  ([
                    "emerald",
                    "indigo",
                    "violet",
                    "sky",
                    "amber",
                    "rose",
                    "slate",
                    "slate",
                    "emerald",
                  ] as StatTone[])[index % 9]
                }
              />
            ))}
          </SummaryStatGrid>

          {/* Payment + Order type */}
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Cara Pelanggan Membayar" description="Rincian jumlah dan nominal per metode pembayaran.">
              <div className="space-y-2">
                {report.summary.totalOrders === 0 &&
                report.summary.paidOrders === 0 ? (
                  <p className="text-sm text-slate-500 py-4 text-center">
                    Belum ada data pada periode ini
                  </p>
                ) : (
                  Object.entries(report.paymentBreakdown).map(([key, v]) => {
                    const meta = PAYMENT_META[key];
                    if (v.count === 0 && Number(v.amount) === 0) return null;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3 py-1.5"
                      >
                        <div className="flex items-center gap-2">
                          {meta?.icon && <meta.icon className="h-4 w-4 text-muted-foreground" />}
                          <span className="text-sm">{meta?.label || key}</span>
                          <Badge className={meta?.color || ""}>{v.count}</Badge>
                        </div>
                        <span className="text-sm font-medium tabular-nums">
                          {rupiah(v.amount)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </SectionCard>

            <Card>
              <CardHeader>
                <CardTitle>Jenis Pesanan</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {Object.entries(report.orderType).map(([key, v]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-3 py-1.5"
                  >
                    <span className="text-sm">{TYPE_LABEL[key] || key}</span>
                    <span className="text-sm font-medium tabular-nums">
                      {v.count} order · {rupiah(v.amount)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Best sellers */}
          <Card>
            <CardHeader>
              <CardTitle>Produk Terlaris</CardTitle>
            </CardHeader>
            <CardContent>
              {report.bestSellingProducts.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">
                  Belum ada produk terjual pada periode ini
                </p>
              ) : (
                <div className="space-y-2">
                  {report.bestSellingProducts.map((p, i) => (
                    <div
                      key={p.productId}
                      className="flex items-center justify-between gap-3 py-1.5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xs text-slate-400 w-4">
                          {i + 1}.
                        </span>
                        {p.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.imageUrl}
                            alt={p.name}
                            className="h-8 w-8 rounded object-cover flex-shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{p.name}</p>
                          <p className="text-xs text-slate-500">
                            {p.categoryName || "—"}
                          </p>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-sm font-medium tabular-nums">
                          {p.quantitySold} terjual
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {rupiah(p.revenue)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Promo performance — real usage only (claims excluded). */}
          <Card>
            <CardHeader>
              <CardTitle>Promo Performance</CardTitle>
            </CardHeader>
            <CardContent>
              {promoPerformance.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">
                  Belum ada penggunaan promo pada periode ini.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Promo</TableHead>
                      <TableHead className="text-right">Pesanan</TableHead>
                      <TableHead className="text-right">Usage</TableHead>
                      <TableHead className="text-right">Diskon</TableHead>
                      <TableHead className="text-right">Penjualan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {promoPerformance.map((promo) => (
                      <TableRow key={promo.promoId}>
                        <TableCell>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-semibold bg-slate-100 rounded px-1.5 py-0.5">
                              {promo.code}
                            </span>
                            <span className="font-medium">{promo.name}</span>
                            {!promo.isActive && (
                              <Badge className="bg-slate-100 text-slate-600">
                                Nonaktif
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {promo.orders}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {promo.usage}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {rupiah(promo.totalDiscount)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {rupiah(promo.revenue)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* Busiest hours */}
          {report.busiestHours.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Jam Tersibuk</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-end gap-1 h-32">
                  {report.busiestHours.map((h) => {
                    const max = Math.max(
                      ...report.busiestHours.map((x) => x.orders),
                      1
                    );
                    const height = Math.max(
                      Math.round((h.orders / max) * 100),
                      4
                    );
                    return (
                      <div
                        key={h.hour}
                        className="flex-1 flex flex-col items-center gap-1"
                        title={`${h.hour}:00 — ${h.orders} order`}
                      >
                        <div
                          className="w-full rounded-t bg-slate-800"
                          style={{ height: `${height}%` }}
                        />
                        <span className="text-[10px] text-slate-500">
                          {h.hour}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </PageStack>
  );
}
