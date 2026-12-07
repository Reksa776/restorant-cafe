"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  XCircle,
  Wallet,
  ReceiptText,
  Clock,
} from "lucide-react";
import { orderService, type Order } from "@/services/order.service";
import { shiftService, type RefundRequest } from "@/services/shift.service";
import {
  refundService,
  type RefundReport,
  type RefundStatus,
} from "@/services/refund.service";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useUserRole } from "@/hooks/use-user-role";
import { ReportBranchFilter } from "@/components/admin/reports/report-branch-filter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  EmptyStateCard,
  FilterToolbar,
  PageHeader,
  StatCard,
  SummaryStatGrid,
} from "@/components/ui/saas-surface";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// ============================================================
// PENGEMBALIAN DANA — bahasa sehari-hari.
//
// Pemilik melihat 3 angka penting (dana kembali, jumlah transaksi, yang masih
// menunggu) dan tabel riwayat. Istilah teknis (Void / Chargeback / Partial
// Refund / Settlement) diganti dengan kalimat yang langsung dipahami.
// ============================================================

const rupiah = (amount: number | string) =>
  `Rp${Number(amount).toLocaleString("id-ID")}`;

const STATUS_META: Record<
  RefundStatus,
  { label: string; className: string }
> = {
  APPROVED: {
    label: "Selesai Dikembalikan",
    className: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  },
  PENDING: {
    label: "Menunggu Persetujuan",
    className: "bg-amber-100 text-amber-800 border border-amber-200",
  },
  REJECTED: {
    label: "Ditolak",
    className: "bg-rose-100 text-rose-800 border border-rose-200",
  },
};

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

export default function RefundsPage() {
  const { isLoading: branchLoading } = useBranchContext();
  const { role, isLoading: roleLoading } = useUserRole();
  const isAdmin = role === "ADMIN";

  // ===== Data pemilik =====
  const [report, setReport] = useState<RefundReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | RefundStatus>("all");
  const [search, setSearch] = useState("");
  const [decision, setDecision] = useState<{
    refundId: string;
    orderNumber: string;
    approve: boolean;
    amount: number;
  } | null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [confirmCourierCancel, setConfirmCourierCancel] = useState(false);
  const [deciding, setDeciding] = useState(false);

  // ===== Data kasir =====
  const [query, setQuery] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  // CASH = uang diambil dari laci (mengurangi kas shift); TRANSFER = dikirim
  // lewat bank dan tidak menyentuh laci sama sekali.
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");
  const [submitting, setSubmitting] = useState(false);
  const [myPendingRefunds, setMyPendingRefunds] = useState<RefundRequest[]>([]);

  const loadReport = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    try {
      const data = await refundService.getReport();
      setReport(data);
    } catch {
      toast.error("Gagal memuat laporan pengembalian dana");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadOrders = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    try {
      const [result, myRequests] = await Promise.all([
        orderService.getOrders({
          page: 1,
          limit: 100,
          search: searchTerm || undefined,
        }),
        shiftService.listMyPendingRefunds(),
      ]);
      setOrders(result.items.filter((order) => order.paymentStatus === "PAID"));
      setMyPendingRefunds(myRequests);
    } catch {
      toast.error("Gagal memuat pesanan lunas");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [searchTerm]);

  useEffect(() => {
    if (branchLoading || roleLoading || !role) return;
    if (role === "ADMIN") void loadReport();
    else void loadOrders();
  }, [branchLoading, roleLoading, role, loadReport, loadOrders]);

  const filteredItems = useMemo(() => {
    const items = report?.items ?? [];
    const term = search.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (!term) return true;
      return (
        item.orderNumber.toLowerCase().includes(term) ||
        (item.customerName ?? "").toLowerCase().includes(term) ||
        (item.cashierName ?? "").toLowerCase().includes(term) ||
        item.reason.toLowerCase().includes(term)
      );
    });
  }, [report, statusFilter, search]);

  const openRequest = (order: Order) => {
    setSelected(order);
    setAmount(String(Math.floor(Number(order.grandTotal))));
    setReason("");
    setMethod("CASH");
  };

  const submitRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Jumlah dana yang dikembalikan belum benar");
      return;
    }
    if (reason.trim().length < 5) {
      toast.error("Tuliskan alasan pengembalian (minimal 5 huruf)");
      return;
    }
    setSubmitting(true);
    try {
      await shiftService.requestRefund(
        selected.id,
        value,
        reason.trim(),
        method
      );
      toast.success(
        method === "CASH"
          ? "Pengajuan tunai dikirim — uang keluar dari laci setelah disetujui"
          : "Pengajuan transfer dikirim ke pemilik untuk disetujui"
      );
      setSelected(null);
      await loadOrders(true);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal mengirim pengajuan pengembalian dana");
    } finally {
      setSubmitting(false);
    }
  };

  const decideRefund = async (event: FormEvent) => {
    event.preventDefault();
    if (!decision || !adminPassword) return;
    setDeciding(true);
    try {
      const result = await shiftService.decideRefund(
        decision.refundId,
        decision.approve,
        adminPassword,
        decisionNote.trim() || undefined,
        confirmCourierCancel
      );
      if (result?.courierCancellation?.outcome === "CANCEL_FAILED") {
        toast.error(
          result.courierCancellation.message ||
            "Refund diproses, tetapi pembatalan kurir gagal. Tindak lanjuti manual di dashboard Biteship."
        );
      } else {
        toast.success(
          decision.approve
            ? "Dana berhasil dikembalikan ke pelanggan"
            : "Pengajuan pengembalian dana ditolak"
        );
      }
      setDecision(null);
      setAdminPassword("");
      setDecisionNote("");
      setConfirmCourierCancel(false);
      await loadReport(true);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menyimpan keputusan");
    } finally {
      setDeciding(false);
    }
  };

  if (roleLoading || branchLoading || !role) {
    return (
      <div className="flex justify-center py-16 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  // ==========================================================
  // TAMPILAN KASIR — ajukan pengembalian dana
  // ==========================================================
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">Pengembalian Dana</h1>
          <p className="text-muted-foreground">
            Cari pesanan yang sudah dibayar, lalu ajukan pengembalian dana.
            Pemilik toko yang akan menyetujuinya.
          </p>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); setSearchTerm(query.trim()); }} className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nomor pesanan atau nama pelanggan"
            aria-label="Cari nomor pesanan atau nama pelanggan"
          />
          <Button type="submit" disabled={loading || refreshing}>
            <Search className="mr-2 h-4 w-4" /> Cari
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadOrders(true)}
            disabled={loading || refreshing}
            aria-label="Muat ulang daftar pesanan"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </Button>
        </form>

        {myPendingRefunds.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-semibold">
              Pengajuan Saya Menunggu Persetujuan ({myPendingRefunds.length})
            </h2>
            <div className="space-y-2">
              {myPendingRefunds.map((refund) => (
                <div
                  key={refund.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"
                >
                  <div>
                    <span className="font-mono font-medium">
                      #{refund.order?.orderNumber || refund.orderId}
                    </span>
                    <span className="ml-2 text-muted-foreground">{refund.reason}</span>
                  </div>
                  <span className="font-semibold">
                    {rupiah(refund.amount)} · Menunggu
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {loading ? (
          <div className="flex justify-center py-16 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : orders.length === 0 ? (
          <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            Tidak ada pesanan lunas yang cocok dengan pencarian.
          </div>
        ) : (
          <div className="space-y-3">
            {orders.map((order) => {
              const alreadyRequested = myPendingRefunds.some(
                (refund) => refund.orderId === order.id
              );
              return (
                <div
                  key={order.id}
                  className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">#{order.orderNumber}</span>
                      <Badge variant="secondary">Sudah Dibayar</Badge>
                      {order.branch && (
                        <Badge variant="outline">{order.branch.name}</Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {order.customer?.name || "Tamu"} · {fmtDate(order.createdAt)}
                    </p>
                    <p className="text-sm font-medium">Total {rupiah(order.grandTotal)}</p>
                  </div>
                  <Button
                    variant="outline"
                    disabled={alreadyRequested}
                    onClick={() => openRequest(order)}
                  >
                    <RotateCcw className="mr-2 h-4 w-4 text-red-600" />
                    {alreadyRequested ? "Menunggu Persetujuan" : "Ajukan Pengembalian"}
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
          <DialogContent className="sm:max-w-md">
            <form onSubmit={submitRequest} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Ajukan Pengembalian Dana</DialogTitle>
                <DialogDescription>
                  Pengajuan untuk pesanan #{selected?.orderNumber} akan dikirim ke
                  pemilik toko.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="refund-amount">Jumlah yang dikembalikan (Rp)</Label>
                <Input
                  id="refund-amount"
                  type="number"
                  min="1"
                  step="1"
                  max={selected ? Math.floor(Number(selected.grandTotal)) : undefined}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  required
                />
                {selected && (
                  <p className="text-xs text-muted-foreground">
                    Maksimal {rupiah(selected.grandTotal)} sesuai total tagihan.
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Cara mengembalikan dana</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        key: "CASH" as const,
                        label: "Tunai (dari laci)",
                        hint: "Mengurangi kas shift",
                      },
                      {
                        key: "TRANSFER" as const,
                        label: "Transfer",
                        hint: "Tidak menyentuh laci",
                      },
                    ]
                  ).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setMethod(option.key)}
                      aria-pressed={method === option.key}
                      className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                        method === option.key
                          ? "border-[#1F1B18] bg-[#1F1B18] text-[#FFFDF9]"
                          : "border-[#E6DFD3] text-[#574F48] hover:bg-[#F4EFE6]"
                      }`}
                    >
                      <span className="block font-medium">{option.label}</span>
                      <span
                        className={`block text-[11px] ${
                          method === option.key
                            ? "text-[#C9BFB4]"
                            : "text-[#8B8175]"
                        }`}
                      >
                        {option.hint}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="refund-reason">Alasan pengembalian</Label>
                <Input
                  id="refund-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  minLength={5}
                  placeholder="Contoh: pesanan salah, item habis"
                  required
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelected(null)}
                  disabled={submitting}
                >
                  Batal
                </Button>
                <Button type="submit" disabled={submitting || reason.trim().length < 5}>
                  {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Kirim Pengajuan
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  // ==========================================================
  // TAMPILAN PEMILIK — ringkasan + riwayat
  // ==========================================================
  const summary = report?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Keuangan"
        title="Pengembalian Dana"
        description="Semua dana yang dikembalikan ke pelanggan, beserta pengajuan yang masih menunggu keputusan Anda."
        filters={<ReportBranchFilter />}
        actions={
          <Button
            variant="outline"
            onClick={() => void loadReport(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            Muat Ulang
          </Button>
        }
      />

      <SummaryStatGrid columns={3}>
        <StatCard
          label="Total Dana Dikembalikan"
          value={rupiah(summary?.totalRefunded ?? 0)}
          hint={`${summary?.approvedCount ?? 0} pengembalian sudah selesai`}
          tone="emerald"
        />
        <StatCard
          label="Transaksi Dibatalkan / Refund"
          value={String(summary?.totalRecords ?? 0)}
          hint={`${summary?.rejectedCount ?? 0} pengajuan ditolak`}
          tone="indigo"
        />
        <StatCard
          label="Menunggu Persetujuan"
          value={String(summary?.pendingCount ?? 0)}
          hint={`Total ${rupiah(summary?.pendingAmount ?? 0)} menunggu keputusan`}
          tone="amber"
        />
      </SummaryStatGrid>

      <FilterToolbar>
        {(
          [
            { key: "all", label: "Semua" },
            { key: "PENDING", label: "Menunggu Persetujuan" },
            { key: "APPROVED", label: "Selesai Dikembalikan" },
            { key: "REJECTED", label: "Ditolak" },
          ] as const
        ).map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setStatusFilter(f.key)}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
              statusFilter === f.key
                ? "border-gray-900 bg-gray-900 text-white"
                : "border-gray-300 text-slate-600 hover:bg-slate-100"
            }`}
          >
            {f.label}
          </button>
        ))}
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari pesanan, pelanggan, atau alasan…"
          className="h-9 w-full sm:ml-auto sm:w-64"
        />
      </FilterToolbar>

      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold">Riwayat Pengembalian Dana</p>
          <Badge variant="secondary">{filteredItems.length} catatan</Badge>
        </div>

        {loading ? (
          <div className="flex justify-center py-14">
            <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-4">
            <EmptyStateCard
              title="Belum ada pengembalian dana"
              description="Tidak ada pengajuan yang cocok dengan filter ini. Coba pilih status lain atau hapus pencarian."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>No. Pesanan</TableHead>
                  <TableHead>Cabang</TableHead>
                  <TableHead>Pelanggan / Kasir</TableHead>
                  <TableHead className="text-right">Nominal</TableHead>
                  <TableHead>Alasan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Tindakan</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => {
                  const meta = STATUS_META[item.status];
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap text-xs text-slate-500">
                        {fmtDate(item.requestedAt)}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        #{item.orderNumber}
                      </TableCell>
                      <TableCell className="text-sm text-slate-600">
                        {item.branchName ?? "—"}
                        {item.branchCode ? ` (${item.branchCode})` : ""}
                      </TableCell>
                      <TableCell className="text-sm">
                        <p>{item.customerName || "Tamu"}</p>
                        <p className="text-xs text-slate-400">
                          Kasir: {item.cashierName ?? "—"}
                        </p>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {rupiah(item.amount)}
                      </TableCell>
                      <TableCell className="max-w-[220px] text-sm text-slate-600">
                        {item.reason}
                        {item.decisionNote && (
                          <span className="mt-0.5 block text-xs text-slate-400">
                            Catatan: {item.decisionNote}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        {item.status === "PENDING" ? (
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              className="bg-green-600 hover:bg-green-700"
                              onClick={() =>
                                setDecision({
                                  refundId: item.id,
                                  orderNumber: item.orderNumber,
                                  approve: true,
                                  amount: item.amount,
                                })
                              }
                            >
                              Setujui
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-red-600"
                              onClick={() =>
                                setDecision({
                                  refundId: item.id,
                                  orderNumber: item.orderNumber,
                                  approve: false,
                                  amount: item.amount,
                                })
                              }
                            >
                              Tolak
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {fmtDate(item.decidedAt)}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <Dialog
        open={!!decision}
        onOpenChange={(open) => {
          if (!open && !deciding) {
            setDecision(null);
            setAdminPassword("");
            setDecisionNote("");
            setConfirmCourierCancel(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={decideRefund} className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                {decision?.approve
                  ? "Setujui Pengembalian Dana"
                  : "Tolak Pengembalian Dana"}
              </DialogTitle>
              <DialogDescription>
                Pesanan #{decision?.orderNumber} · {rupiah(decision?.amount ?? 0)}
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
              {decision?.approve
                ? "Dana akan dikembalikan ke pelanggan dan tercatat di Buku Kas sebagai uang keluar."
                : "Pengajuan akan ditolak. Dana tetap di toko dan kasir akan melihat keputusan ini."}
            </div>
            <div className="space-y-2">
              <Label htmlFor="refund-admin-password">Password Anda</Label>
              <Input
                id="refund-admin-password"
                type="password"
                autoFocus
                value={adminPassword}
                onChange={(event) => setAdminPassword(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="refund-decision-note">Catatan (opsional)</Label>
              <Input
                id="refund-decision-note"
                value={decisionNote}
                onChange={(event) => setDecisionNote(event.target.value)}
                placeholder="Contoh: barang sudah dikembalikan"
              />
            </div>
            {decision?.approve && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmCourierCancel}
                  onChange={(event) =>
                    setConfirmCourierCancel(event.target.checked)
                  }
                />
                <span>
                  Kurir sudah pickup / dalam perjalanan. Saya mengonfirmasi
                  pembatalan kurir bila refund ini menutup seluruh pesanan.
                </span>
              </label>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDecision(null)}
                disabled={deciding}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={deciding || !adminPassword}
                className={
                  decision?.approve
                    ? "bg-green-600 hover:bg-green-700"
                    : "bg-red-600 hover:bg-red-700"
                }
              >
                {deciding && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {decision?.approve ? (
                  <>
                    <CheckCircle2 className="mr-2 h-4 w-4" /> Konfirmasi Setujui
                  </>
                ) : (
                  <>
                    <XCircle className="mr-2 h-4 w-4" /> Konfirmasi Tolak
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
