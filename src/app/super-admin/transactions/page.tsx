"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  EmptyState,
  Field,
  PageHeader,
  StatusPill,
  TX_TONE,
  formatDate,
  formatDateTime,
  formatRupiah,
  selectClass,
} from "../_components/ui";

interface Transaction {
  id: string;
  invoiceNumber: string;
  restaurantId: string;
  restaurantName: string;
  ownerName: string | null;
  planName: string;
  billingCycle: "MONTHLY" | "YEARLY";
  amount: number;
  discountAmount: number;
  promoCode: string | null;
  paymentMethod: string | null;
  status: string;
  statusLabel: string;
  paidAt: string | null;
  periodStart: string;
  periodEnd: string;
  notes: string | null;
  createdAt: string;
}

interface StoreOption {
  restaurantId: string;
  name: string;
  subscription: { planCode: string } | null;
}

interface Plan {
  id: string;
  code: string;
  name: string;
  monthlyPrice: number;
  yearlyPrice: number;
  isActive: boolean;
}

const STATUS_FILTERS = [
  { value: "ALL", label: "Semua Status" },
  { value: "PAID", label: "Lunas" },
  { value: "PENDING", label: "Menunggu Pembayaran" },
  { value: "FAILED", label: "Gagal" },
  { value: "REFUNDED", label: "Dikembalikan" },
];

const PAYMENT_METHODS = [
  { value: "TRANSFER_BCA", label: "Transfer BCA" },
  { value: "TRANSFER_MANDIRI", label: "Transfer Mandiri" },
  { value: "TRANSFER_BRI", label: "Transfer BRI" },
  { value: "QRIS", label: "QRIS" },
  { value: "TUNAI", label: "Tunai" },
  { value: "LAINNYA", label: "Lainnya" },
];

export default function SuperAdminTransactionsPage() {
  const [items, setItems] = useState<Transaction[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restaurantId, setRestaurantId] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [billingCycle, setBillingCycle] = useState<"MONTHLY" | "YEARLY">(
    "MONTHLY"
  );
  const [months, setMonths] = useState("1");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("TRANSFER_BCA");
  const [promoCode, setPromoCode] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);

  const load = useCallback(
    async (status: string, q: string) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (status && status !== "ALL") params.set("status", status);
        if (q) params.set("q", q);
        const response = await fetch(
          `/api/super-admin/transactions${
            params.toString() ? `?${params.toString()}` : ""
          }`,
          { cache: "no-store", credentials: "include" }
        );
        const payload = (await response.json().catch(() => null)) as {
          success?: boolean;
          data?: { items: Transaction[] };
          message?: string;
        } | null;
        if (!response.ok || !payload?.success || !payload.data) {
          setError(payload?.message ?? "Gagal memuat transaksi.");
          return;
        }
        setItems(payload.data.items);
      } catch {
        setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void load(statusFilter, appliedQuery);
  }, [statusFilter, appliedQuery, load]);

  useEffect(() => {
    (async () => {
      try {
        const [storeResponse, planResponse] = await Promise.all([
          fetch("/api/super-admin/subscriptions", {
            cache: "no-store",
            credentials: "include",
          }),
          fetch("/api/super-admin/plans", {
            cache: "no-store",
            credentials: "include",
          }),
        ]);
        const storePayload = (await storeResponse.json().catch(() => null)) as {
          success?: boolean;
          data?: { items: StoreOption[] };
        } | null;
        const planPayload = (await planResponse.json().catch(() => null)) as {
          success?: boolean;
          data?: { plans: Plan[] };
        } | null;
        if (storePayload?.success && storePayload.data) {
          setStores(storePayload.data.items);
        }
        if (planPayload?.success && planPayload.data) {
          const active = planPayload.data.plans.filter((plan) => plan.isActive);
          setPlans(active);
          setPlanCode((current) => current || active[0]?.code || "STARTER");
        }
      } catch {
        toast.error("Data pilihan toko/paket gagal dimuat.");
      }
    })();
  }, []);

  const submit = async () => {
    if (saving) return;
    if (!restaurantId) {
      toast.error("Pilih toko terlebih dahulu.");
      return;
    }
    if (!planCode) {
      toast.error("Pilih paket terlebih dahulu.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/super-admin/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          restaurantId,
          planCode,
          billingCycle,
          months: Number(months) || 1,
          ...(amount.trim() ? { amount: Number(amount) } : {}),
          paymentMethod,
          ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          pending,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal mencatat pembayaran.");
      }
      toast.success(payload.message ?? "Pembayaran manual dicatat.");
      setOpen(false);
      setAmount("");
      setPromoCode("");
      setNotes("");
      setPending(false);
      await load(statusFilter, appliedQuery);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mencatat pembayaran."
      );
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (
    transaction: Transaction,
    action: "CONFIRM" | "FAIL" | "REFUND"
  ) => {
    const confirmMessage =
      action === "CONFIRM"
        ? `Konfirmasi ${transaction.invoiceNumber} sudah lunas? Masa aktif ${transaction.restaurantName} akan diperpanjang otomatis.`
        : action === "FAIL"
          ? `Tandai ${transaction.invoiceNumber} sebagai gagal?`
          : `Tandai ${transaction.invoiceNumber} sebagai dikembalikan (refund)?`;
    if (!window.confirm(confirmMessage)) return;

    setBusyId(transaction.id);
    try {
      const response = await fetch(
        `/api/super-admin/transactions/${transaction.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ action }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal memperbarui tagihan.");
      }
      toast.success(payload.message ?? "Tagihan diperbarui.");
      await load(statusFilter, appliedQuery);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal memperbarui tagihan."
      );
    } finally {
      setBusyId(null);
    }
  };

  const selectedPlan = plans.find((plan) => plan.code === planCode);
  const estimatedPrice = selectedPlan
    ? billingCycle === "YEARLY"
      ? selectedPlan.yearlyPrice
      : selectedPlan.monthlyPrice
    : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader
        badge="Transaksi Langganan"
        icon={Receipt}
        title="Riwayat Pembayaran Langganan"
        description="Semua tagihan dari pemilik usaha, lengkap dengan pencatatan transfer manual dan konfirmasi pembayaran."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void load(statusFilter, appliedQuery)}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Muat Ulang
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Catat Pembayaran Manual
            </Button>
          </div>
        }
      />

      <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-[1fr_auto_auto]">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedQuery(query.trim());
          }}
          className="relative"
        >
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nomor tagihan, nama toko, atau email pemilik…"
            className="h-10 pl-9"
          />
        </form>
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          className={selectClass}
          aria-label="Filter status tagihan"
        >
          {STATUS_FILTERS.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {filter.label}
            </option>
          ))}
        </select>
        <Button type="submit" onClick={() => setAppliedQuery(query.trim())}>
          <Search className="mr-1.5 h-4 w-4" />
          Cari
        </Button>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Nomor Tagihan</th>
                <th className="px-4 py-3 font-semibold">Toko & Pemilik</th>
                <th className="px-4 py-3 font-semibold">Paket & Periode</th>
                <th className="px-4 py-3 font-semibold">Nominal</th>
                <th className="px-4 py-3 font-semibold">Metode</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memuat transaksi…
                    </span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <EmptyState message="Belum ada transaksi yang cocok dengan filter ini." />
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-mono text-[11px] font-semibold text-slate-800">
                        {item.invoiceNumber}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Dibuat {formatDate(item.createdAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold text-slate-900">
                        {item.restaurantName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {item.ownerName ?? "-"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold text-slate-800">
                        {item.planName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatDate(item.periodStart)} – {formatDate(item.periodEnd)}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {item.billingCycle === "YEARLY" ? "Tahunan" : "Bulanan"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-xs font-bold text-slate-900">
                        {formatRupiah(item.amount)}
                      </p>
                      {item.discountAmount > 0 ? (
                        <p className="text-[10px] text-emerald-600">
                          Diskon {formatRupiah(item.discountAmount)}
                          {item.promoCode ? ` · ${item.promoCode}` : ""}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-600">
                      {item.paymentMethod ?? "-"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={item.statusLabel}
                        tone={TX_TONE[item.status] ?? "slate"}
                      />
                      {item.paidAt ? (
                        <p className="mt-1 text-[10px] text-slate-400">
                          {formatDateTime(item.paidAt)}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {item.status === "PENDING" ? (
                          <>
                            <Button
                              size="sm"
                              disabled={busyId === item.id}
                              onClick={() => void runAction(item, "CONFIRM")}
                            >
                              {busyId === item.id ? (
                                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                              )}
                              Konfirmasi Lunas
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === item.id}
                              onClick={() => void runAction(item, "FAIL")}
                            >
                              <XCircle className="mr-1 h-3.5 w-3.5" />
                              Tandai Gagal
                            </Button>
                          </>
                        ) : item.status === "PAID" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId === item.id}
                            onClick={() => void runAction(item, "REFUND")}
                          >
                            <RotateCcw className="mr-1 h-3.5 w-3.5" />
                            Refund
                          </Button>
                        ) : (
                          <span className="text-[11px] text-slate-400">-</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          {items.length} transaksi ditampilkan (maksimal 200 terbaru).
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Catat Pembayaran Manual</DialogTitle>
            <DialogDescription>
              Untuk pemilik usaha yang transfer langsung ke rekening admin
              pusat. Masa aktif toko otomatis diperpanjang setelah disimpan.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <Field label="Toko">
              <select
                value={restaurantId}
                onChange={(event) => {
                  const id = event.target.value;
                  setRestaurantId(id);
                  const store = stores.find((item) => item.restaurantId === id);
                  if (store?.subscription?.planCode) {
                    setPlanCode(store.subscription.planCode);
                  }
                }}
                className={selectClass}
              >
                <option value="">Pilih toko…</option>
                {stores.map((store) => (
                  <option key={store.restaurantId} value={store.restaurantId}>
                    {store.name}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Paket">
                <select
                  value={planCode}
                  onChange={(event) => setPlanCode(event.target.value)}
                  className={selectClass}
                >
                  {plans.map((plan) => (
                    <option key={plan.id} value={plan.code}>
                      {plan.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Siklus Tagihan">
                <select
                  value={billingCycle}
                  onChange={(event) =>
                    setBillingCycle(event.target.value as "MONTHLY" | "YEARLY")
                  }
                  className={selectClass}
                >
                  <option value="MONTHLY">Bulanan</option>
                  <option value="YEARLY">Tahunan</option>
                </select>
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Durasi">
                <select
                  value={months}
                  onChange={(event) => setMonths(event.target.value)}
                  className={selectClass}
                >
                  <option value="1">1 Bulan</option>
                  <option value="3">3 Bulan</option>
                  <option value="6">6 Bulan</option>
                  <option value="12">12 Bulan</option>
                </select>
              </Field>
              <Field label="Metode Pembayaran">
                <select
                  value={paymentMethod}
                  onChange={(event) => setPaymentMethod(event.target.value)}
                  className={selectClass}
                >
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method.value} value={method.value}>
                      {method.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field
              label="Nominal Diterima (opsional)"
              hint={`Harga katalog ${formatRupiah(estimatedPrice)}. Kosongkan untuk memakai harga paket.`}
            >
              <Input
                type="number"
                min={0}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder={String(estimatedPrice)}
                className="h-10"
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Kode Promo (opsional)">
                <Input
                  value={promoCode}
                  onChange={(event) =>
                    setPromoCode(event.target.value.toUpperCase())
                  }
                  placeholder="HEMAT50"
                  className="h-10"
                />
              </Field>
              <Field label="Catatan (opsional)">
                <Input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="No. referensi transfer"
                  className="h-10"
                />
              </Field>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input
                type="checkbox"
                checked={pending}
                onChange={(event) => setPending(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>
                <span className="block text-xs font-semibold text-slate-900">
                  Buat sebagai tagihan “Menunggu Pembayaran”
                </span>
                <span className="block text-[11px] text-slate-500">
                  Masa aktif toko baru diperpanjang setelah Anda menekan
                  Konfirmasi Lunas di daftar transaksi.
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Batal
              </Button>
              <Button onClick={() => void submit()} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 h-4 w-4" />
                )}
                {pending ? "Buat Tagihan" : "Simpan Pembayaran"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
