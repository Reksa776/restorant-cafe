"use client";

import { PageHeader } from "@/components/ui/saas-surface";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cashbookService,
  cashbookExportUrl,
  type CashbookEntry,
  type CashbookMethod,
  type CashbookSummary,
  type CashbookType,
} from "@/services/cashbook.service";
import { normalizeApiError } from "@/lib/api-error-handler";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useUserRole } from "@/hooks/use-user-role";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ReportBranchFilter } from "@/components/admin/reports/report-branch-filter";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Loader2,
  RefreshCw,
  Scale,
  Info,
} from "lucide-react";
import { toast } from "sonner";

// ============================================================
// BUKU KAS — versi bahasa sehari-hari untuk pemilik usaha.
//
// Tidak ada istilah Debit/Kredit/Ledger/Journal/Balance. Tiga angka besar di
// atas menjawab pertanyaan yang paling sering ditanyakan pemilik:
//   1. Berapa uang yang masuk?
//   2. Berapa uang yang keluar?
//   3. Berapa selisih (saldo) kas pada periode ini?
// ============================================================

const METHOD_OPTIONS: Array<{ value: CashbookMethod; label: string }> = [
  { value: "KASIR", label: "Tunai dari Kasir" },
  { value: "QRIS", label: "QRIS" },
  { value: "CASH", label: "Tunai untuk Pengeluaran" },
  { value: "TRANSFER", label: "Transfer" },
  { value: "CARD", label: "Kartu" },
  { value: "OTHER", label: "Lainnya" },
];

const rupiah = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;
const dateInput = (d: Date) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const todayStr = () => dateInput(new Date());
const daysAgoStr = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return dateInput(d);
};
const monthStartStr = () => {
  const d = new Date();
  d.setDate(1);
  return dateInput(d);
};
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const SOURCE_LABEL: Record<string, string> = {
  PAYMENT: "Penjualan",
  REFUND: "Pengembalian Dana",
  EXPENSE: "Belanja / Pengeluaran",
};
const STATUS_LABEL: Record<string, string> = {
  PAID: "Lunas",
  APPROVED: "Disetujui",
  REFUNDED: "Dana Dikembalikan",
  PENDING: "Menunggu",
  SETTLED: "Sudah Diterima",
  CANCELLED: "Dibatalkan",
};

type PeriodKey = "today" | "7d" | "month" | "custom";

const PERIODS: Array<{ key: PeriodKey; label: string }> = [
  { key: "today", label: "Hari Ini" },
  { key: "7d", label: "7 Hari Terakhir" },
  { key: "month", label: "Bulan Ini" },
  { key: "custom", label: "Pilih Tanggal" },
];

export default function CashbookPage() {
  const { role, isLoading: roleLoading } = useUserRole();
  const isAdmin = role === "ADMIN";
  const { branchId: currentBranchId, isLoading: branchCtxLoading } =
    useBranchContext();

  const [entries, setEntries] = useState<CashbookEntry[]>([]);
  const [summary, setSummary] = useState<CashbookSummary | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [period, setPeriod] = useState<PeriodKey>("month");
  const [dateFrom, setDateFrom] = useState(monthStartStr());
  const [dateTo, setDateTo] = useState(todayStr());
  const [typeFilter, setTypeFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await cashbookService.get({
          page,
          limit: 50,
          dateFrom,
          dateTo,
          type: typeFilter === "all" ? undefined : (typeFilter as CashbookType),
          method:
            methodFilter === "all" ? undefined : (methodFilter as CashbookMethod),
          search: search || undefined,
        });
        setEntries(res.items);
        setSummary(res.summary);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        setTruncated(res.meta.truncated);
      } catch (err) {
        console.error("Failed to load cashbook:", err);
        setError(normalizeApiError(err).message);
      } finally {
        setLoading(false);
      }
    },
    [page, dateFrom, dateTo, typeFilter, methodFilter, search]
  );

  useEffect(() => {
    if (branchCtxLoading || roleLoading) return;
    if (!isAdmin) return;
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchCtxLoading, roleLoading, isAdmin, page, dateFrom, dateTo, typeFilter, methodFilter, search]);

  const applyPeriod = (key: PeriodKey) => {
    setPeriod(key);
    setPage(1);
    if (key === "today") {
      setDateFrom(todayStr());
      setDateTo(todayStr());
    } else if (key === "7d") {
      setDateFrom(daysAgoStr(6));
      setDateTo(todayStr());
    } else if (key === "month") {
      setDateFrom(monthStartStr());
      setDateTo(todayStr());
    }
  };

  const applySearch = () => {
    setSearch(searchInput.trim());
    setPage(1);
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const url = cashbookExportUrl({
        dateFrom,
        dateTo,
        type: typeFilter === "all" ? undefined : (typeFilter as CashbookType),
        method: methodFilter === "all" ? undefined : (methodFilter as CashbookMethod),
        search: search || undefined,
      });
      const res = await fetch(url, {
        credentials: "same-origin",
        headers: currentBranchId ? { "x-branch-id": currentBranchId } : undefined,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message || "Gagal mengunduh buku kas");
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = `buku-kas-${todayStr()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      console.error("Failed to export cashbook:", err);
      toast.error(err instanceof Error ? err.message : "Gagal mengunduh buku kas");
    } finally {
      setIsExporting(false);
    }
  };

  const summaryCards = useMemo(() => {
    if (!summary) return [];
    return [
      {
        label: "Total Uang Masuk",
        value: rupiah(summary.totalIn),
        hint: "Dari penjualan tunai, QRIS, dan pemasukan lain",
        icon: ArrowDownLeft,
        card: "border-emerald-200 bg-emerald-50",
        iconBox: "bg-emerald-100 text-emerald-700",
        valueClass: "text-emerald-800",
      },
      {
        label: "Total Uang Keluar",
        value: rupiah(summary.totalOut),
        hint: "Belanja bahan, biaya operasional, dan pengembalian dana",
        icon: ArrowUpRight,
        card: "border-rose-200 bg-rose-50",
        iconBox: "bg-rose-100 text-rose-700",
        valueClass: "text-rose-800",
      },
      {
        label: "Saldo Akhir Periode",
        value: rupiah(summary.netMovement),
        hint: "Uang masuk dikurangi uang keluar pada periode ini",
        icon: Scale,
        card: "border-sky-200 bg-sky-50",
        iconBox: "bg-sky-100 text-sky-700",
        valueClass:
          summary.netMovement < 0 ? "text-rose-800" : "text-sky-800",
      },
    ];
  }, [summary]);

  if (!roleLoading && !isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center space-y-3 py-20">
        <AlertCircle className="h-10 w-10 text-red-500" />
        <p className="text-slate-600">Halaman ini hanya untuk pemilik usaha.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Keuangan & Laporan"
        title="Buku Kas"
        description="Semua uang yang masuk dan keluar dari toko Anda, dalam bahasa yang mudah dibaca."
        actions={
          <Button onClick={handleExport} disabled={isExporting}>
            {isExporting ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Download className="mr-1.5 h-4 w-4" />
            )}
            Unduh Laporan
          </Button>
        }
      />

      {/* ===== Filter periode 1 klik + cabang ===== */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPeriod(p.key)}
                className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                  period === p.key
                    ? "border-gray-900 bg-gray-900 text-white"
                    : "border-gray-300 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {p.label}
              </button>
            ))}
            <div className="ml-auto">
              <ReportBranchFilter />
            </div>
          </div>

          {(period === "custom" || period === "month" || period === "7d") && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <span className="text-xs text-slate-500">Dari tanggal</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setPeriod("custom");
                    setDateFrom(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div className="space-y-1">
                <span className="text-xs text-slate-500">Sampai tanggal</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setPeriod("custom");
                    setDateTo(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
            <div className="space-y-1">
              <span className="text-xs text-slate-500">Jenis</span>
              <Select
                value={typeFilter}
                onValueChange={(v) => {
                  if (v !== null) {
                    setTypeFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-9 w-[150px] text-sm">
                  <SelectValue>
                    {typeFilter === "all"
                      ? "Masuk & Keluar"
                      : typeFilter === "IN"
                        ? "Uang Masuk"
                        : "Uang Keluar"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Masuk &amp; Keluar</SelectItem>
                  <SelectItem value="IN">Uang Masuk</SelectItem>
                  <SelectItem value="OUT">Uang Keluar</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <span className="text-xs text-slate-500">Cara Bayar</span>
              <Select
                value={methodFilter}
                onValueChange={(v) => {
                  if (v !== null) {
                    setMethodFilter(v);
                    setPage(1);
                  }
                }}
              >
                <SelectTrigger className="h-9 w-[180px] text-sm">
                  <SelectValue>
                    {methodFilter === "all"
                      ? "Semua Cara Bayar"
                      : METHOD_OPTIONS.find((m) => m.value === methodFilter)
                          ?.label ?? "Semua Cara Bayar"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Cara Bayar</SelectItem>
                  {METHOD_OPTIONS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <span className="text-xs text-slate-500">Cari</span>
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applySearch();
                }}
                placeholder="Nomor pesanan atau catatan…"
                className="h-9 w-[220px] text-sm"
              />
            </div>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" size="sm" onClick={applySearch}>
                Cari
              </Button>
              <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
                <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                Muat Ulang
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ===== 3 kartu utama ===== */}
      {summary && (
        <div className="grid gap-4 md:grid-cols-3">
          {summaryCards.map((c) => (
            <div
              key={c.label}
              className={`rounded-2xl border p-5 ${c.card}`}
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-700">{c.label}</p>
                <span className={`flex h-9 w-9 items-center justify-center rounded-full ${c.iconBox}`}>
                  <c.icon className="h-4.5 w-4.5" />
                </span>
              </div>
              <p className={`mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px] tabular-nums ${c.valueClass}`}>
                {c.value}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{c.hint}</p>
            </div>
          ))}
        </div>
      )}

      {truncated && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          Data terlalu banyak untuk ditampilkan sekaligus. Persempit rentang
          tanggal agar semua baris terlihat.
        </div>
      )}

      {/* ===== Rincian uang masuk & keluar ===== */}
      {summary && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="border-emerald-100">
            <CardContent className="space-y-2 pt-6">
              <p className="text-sm font-semibold text-emerald-800">
                Uang Masuk dari Mana Saja
              </p>
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Tunai dari kasir</span>
                <span className="font-medium tabular-nums">{rupiah(summary.inflow.kasir)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">QRIS (belum masuk rekening)</span>
                <span className="font-medium tabular-nums">{rupiah(summary.inflow.qris)}</span>
              </div>
              {summary.inflow.other > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-slate-600">Cara bayar lain</span>
                  <span className="font-medium tabular-nums">{rupiah(summary.inflow.other)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-emerald-100 pt-2 text-sm font-semibold text-emerald-900">
                <span>Total masuk</span>
                <span className="tabular-nums">{rupiah(summary.inflow.total)}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border-rose-100">
            <CardContent className="space-y-2 pt-6">
              <p className="text-sm font-semibold text-rose-800">
                Uang Keluar untuk Apa Saja
              </p>
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Dikembalikan ke pelanggan (tunai)</span>
                <span className="font-medium tabular-nums">{rupiah(summary.outflow.refundKasir)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Dikembalikan ke pelanggan (QRIS/transfer)</span>
                <span className="font-medium tabular-nums">{rupiah(summary.outflow.refundQris)}</span>
              </div>
              {summary.outflow.refundUnknown > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-slate-600">Pengembalian (cara bayar tidak tercatat)</span>
                  <span className="font-medium tabular-nums">{rupiah(summary.outflow.refundUnknown)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Belanja &amp; biaya operasional (tunai)</span>
                <span className="font-medium tabular-nums">{rupiah(summary.outflow.expenseCash)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Belanja &amp; biaya operasional (non-tunai)</span>
                <span className="font-medium tabular-nums">
                  {rupiah(
                    summary.outflow.expenseTransfer +
                      summary.outflow.expenseQris +
                      summary.outflow.expenseCard +
                      summary.outflow.expenseOther
                  )}
                </span>
              </div>
              <div className="flex justify-between border-t border-rose-100 pt-2 text-sm font-semibold text-rose-900">
                <span>Total keluar</span>
                <span className="tabular-nums">{rupiah(summary.outflow.total)}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Angka ini mencatat pergerakan uang selama periode, bukan jumlah uang
          yang ada di laci atau rekening saat ini. Saldo awal belum dihitung,
          dan uang QRIS dianggap masuk saat transaksi tercatat — belum tentu
          sudah cair ke rekening.
        </p>
      </div>

      {/* ===== Daftar transaksi ===== */}
      <Card>
        <CardContent className="pt-6">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-base font-semibold">Daftar Uang Masuk &amp; Keluar</p>
            <Badge variant="secondary">{total} catatan</Badge>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center space-y-3 py-12">
              <AlertCircle className="h-9 w-9 text-red-500" />
              <p className="text-slate-600">{error}</p>
              <Button variant="outline" onClick={() => load()}>
                Coba Lagi
              </Button>
            </div>
          ) : entries.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              Belum ada uang masuk atau keluar pada periode ini.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal &amp; Jam</TableHead>
                      <TableHead>Sumber / Keterangan</TableHead>
                      <TableHead className="text-right">Uang Masuk</TableHead>
                      <TableHead className="text-right">Uang Keluar</TableHead>
                      <TableHead>Cara Bayar</TableHead>
                      <TableHead>Cabang</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell className="whitespace-nowrap text-xs text-slate-500">
                          {fmtDate(e.date)}
                          {e.dateFallback && (
                            <span className="ml-1 text-amber-600">(perkiraan)</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          <p className="font-medium text-gray-800">
                            {SOURCE_LABEL[e.source] ?? e.source}
                          </p>
                          <p className="text-xs text-slate-500">
                            {e.orderNumber ? `Pesanan ${e.orderNumber}` : null}
                            {e.categoryName ? ` · ${e.categoryName}` : null}
                            {e.note ? ` · ${e.note}` : null}
                            {!e.orderNumber && !e.categoryName && !e.note
                              ? e.status
                                ? STATUS_LABEL[e.status] ?? e.status
                                : "—"
                              : null}
                          </p>
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums text-emerald-700">
                          {e.type === "IN" ? rupiah(e.amount) : "—"}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums text-rose-700">
                          {e.type === "OUT" ? rupiah(e.amount) : "—"}
                        </TableCell>
                        <TableCell className="text-sm">{e.methodLabel}</TableCell>
                        <TableCell className="text-sm text-slate-500">
                          {e.branchCode ?? "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between border-t pt-4">
                  <p className="text-xs text-slate-500">
                    Halaman {page} dari {totalPages}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Sebelumnya
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Berikutnya
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
