"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Loader2,
  RefreshCw,
  Search,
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
  SUBSCRIPTION_TONE,
  dateInputValue,
  formatDate,
  formatRupiah,
  selectClass,
} from "../_components/ui";

interface Subscription {
  planCode: string;
  planName: string;
  billingCycle: "MONTHLY" | "YEARLY";
  status: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  extraBranchesCount: number;
  daysLeft: number;
}

interface Row {
  restaurantId: string;
  name: string;
  slug: string;
  isActive: boolean;
  createdAt: string;
  owner: { id: string; name: string; email: string; isActive: boolean } | null;
  branchCount: number;
  staffCount: number;
  subscription: Subscription | null;
  state: string;
  stateLabel: string;
}

interface Plan {
  id: string;
  code: string;
  name: string;
  monthlyPrice: number;
  yearlyPrice: number;
  maxOutlets: number | null;
  maxStaff: number | null;
  isActive: boolean;
}

const STATE_FILTERS = [
  { value: "ALL", label: "Semua Status" },
  { value: "ACTIVE", label: "Aktif" },
  { value: "TRIAL", label: "Masa Percobaan" },
  { value: "EXPIRING", label: "Hampir Habis" },
  { value: "EXPIRED", label: "Kedaluwarsa" },
  { value: "SUSPENDED", label: "Ditangguhkan" },
];

export default function SuperAdminSubscriptionsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [stateFilter, setStateFilter] = useState("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [selected, setSelected] = useState<Row | null>(null);
  const [planCode, setPlanCode] = useState("STARTER");
  const [billingCycle, setBillingCycle] = useState<"MONTHLY" | "YEARLY">(
    "MONTHLY"
  );
  const [duration, setDuration] = useState<"1" | "12" | "custom">("1");
  const [customEnd, setCustomEnd] = useState("");
  const [recordPayment, setRecordPayment] = useState(true);
  const [amount, setAmount] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const url = q
        ? `/api/super-admin/subscriptions?q=${encodeURIComponent(q)}`
        : "/api/super-admin/subscriptions";
      const response = await fetch(url, {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { items: Row[] };
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat daftar langganan.");
        return;
      }
      setRows(payload.data.items);
    } catch {
      setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(appliedQuery);
  }, [appliedQuery, load]);

  useEffect(() => {
    (async () => {
      try {
        const response = await fetch("/api/super-admin/plans", {
          cache: "no-store",
          credentials: "include",
        });
        const payload = (await response.json().catch(() => null)) as {
          success?: boolean;
          data?: { plans: Plan[] };
        } | null;
        if (payload?.success && payload.data) setPlans(payload.data.plans);
      } catch {
        // The plan selector simply stays empty; renewal is still possible only
        // through an already-known plan, so surface a toast instead.
        toast.error("Daftar paket gagal dimuat.");
      }
    })();
  }, []);

  const filtered = useMemo(
    () =>
      stateFilter === "ALL"
        ? rows
        : rows.filter((row) => row.state === stateFilter),
    [rows, stateFilter]
  );

  const openDialog = useCallback(
    (row: Row) => {
      setSelected(row);
      const plan = row.subscription?.planCode ?? "STARTER";
      setPlanCode(plan);
      setBillingCycle(row.subscription?.billingCycle ?? "MONTHLY");
      setDuration(row.subscription?.billingCycle === "YEARLY" ? "12" : "1");
      setCustomEnd(dateInputValue(row.subscription?.currentPeriodEnd));
      setRecordPayment(true);
      setAmount("");
      setPromoCode("");
      setNotes("");
    },
    []
  );

  // Quick "Perpanjang" links from the dashboard: ?focus=<restaurantId>.
  useEffect(() => {
    if (rows.length === 0) return;
    const focus = new URLSearchParams(window.location.search).get("focus");
    if (!focus) return;
    const row = rows.find((item) => item.restaurantId === focus);
    if (row) openDialog(row);
  }, [rows, openDialog]);

  const submit = async () => {
    if (!selected || saving) return;
    if (duration === "custom" && !customEnd) {
      toast.error("Isi tanggal berakhir langganan.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(
        `/api/super-admin/subscriptions/${selected.restaurantId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            action: "RENEW",
            planCode,
            billingCycle,
            ...(duration === "custom"
              ? { periodEnd: customEnd }
              : { months: Number(duration) }),
            recordPayment,
            ...(amount.trim() ? { amount: Number(amount) } : {}),
            ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal memperbarui langganan.");
      }
      toast.success(payload.message ?? "Langganan berhasil diperbarui.");
      setSelected(null);
      await load(appliedQuery);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal memperbarui langganan."
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleSuspended = async (row: Row) => {
    if (busyId) return;
    const suspend = row.state !== "SUSPENDED";
    if (
      !window.confirm(
        suspend
          ? `Tangguhkan akses ${row.name}? Pemilik tidak bisa memakai aplikasi sampai diaktifkan kembali.`
          : `Aktifkan kembali akses ${row.name}?`
      )
    ) {
      return;
    }
    setBusyId(row.restaurantId);
    try {
      const response = await fetch(
        `/api/super-admin/subscriptions/${row.restaurantId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ action: suspend ? "SUSPEND" : "ACTIVATE" }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal mengubah status akses.");
      }
      toast.success(payload.message ?? "Status akses diperbarui.");
      await load(appliedQuery);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mengubah status akses."
      );
    } finally {
      setBusyId(null);
    }
  };

  const activePlan = plans.find((plan) => plan.code === planCode);
  const estimatedPrice =
    billingCycle === "YEARLY"
      ? (activePlan?.yearlyPrice ?? 0)
      : (activePlan?.monthlyPrice ?? 0);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader
        badge="Kelola Langganan"
        icon={CreditCard}
        title="Langganan Pemilik Usaha"
        description="Lihat paket aktif, sisa hari, ubah paket, perpanjang masa aktif, atau tangguhkan akses toko."
        actions={
          <Button
            variant="outline"
            onClick={() => void load(appliedQuery)}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-4 w-4" />
            )}
            Muat Ulang
          </Button>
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
            placeholder="Cari nama toko, email, atau nama pemilik…"
            className="h-10 pl-9"
          />
        </form>
        <select
          value={stateFilter}
          onChange={(event) => setStateFilter(event.target.value)}
          className={selectClass}
          aria-label="Filter status langganan"
        >
          {STATE_FILTERS.map((filter) => (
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
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Toko & Pemilik</th>
                <th className="px-4 py-3 font-semibold">Paket Aktif</th>
                <th className="px-4 py-3 font-semibold">Mulai</th>
                <th className="px-4 py-3 font-semibold">Berakhir</th>
                <th className="px-4 py-3 font-semibold">Sisa Hari</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memuat langganan…
                    </span>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <EmptyState message="Tidak ada toko yang cocok dengan filter ini." />
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.restaurantId} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{row.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {row.owner?.name ?? "Tanpa pemilik"} ·{" "}
                        {row.owner?.email ?? "-"}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {row.branchCount} cabang · {row.staffCount} akun
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold text-slate-800">
                        {row.subscription?.planName ?? "Belum berlangganan"}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {row.subscription
                          ? row.subscription.billingCycle === "YEARLY"
                            ? "Tagihan Tahunan"
                            : "Tagihan Bulanan"
                          : "-"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDate(row.subscription?.currentPeriodStart)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDate(row.subscription?.currentPeriodEnd)}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={
                          (row.subscription?.daysLeft ?? 0) <= 7
                            ? "font-bold text-amber-600"
                            : "text-slate-700"
                        }
                      >
                        {row.subscription ? `${row.subscription.daysLeft} hari` : "-"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={row.stateLabel}
                        tone={SUBSCRIPTION_TONE[row.state] ?? "slate"}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openDialog(row)}
                        >
                          <CalendarClock className="mr-1 h-3.5 w-3.5" />
                          Ubah / Perpanjang
                        </Button>
                        <Button
                          size="sm"
                          variant={
                            row.state === "SUSPENDED" ? "secondary" : "destructive"
                          }
                          disabled={busyId === row.restaurantId}
                          onClick={() => void toggleSuspended(row)}
                        >
                          {busyId === row.restaurantId ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : row.state === "SUSPENDED" ? (
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                          ) : (
                            <Ban className="mr-1 h-3.5 w-3.5" />
                          )}
                          {row.state === "SUSPENDED" ? "Aktifkan" : "Tangguhkan"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          {filtered.length} toko ditampilkan
          {appliedQuery ? ` untuk pencarian “${appliedQuery}”` : ""}.
        </div>
      </div>

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Ubah Paket / Perpanjang Masa Aktif</DialogTitle>
            <DialogDescription>
              {selected?.name} · masa aktif saat ini berakhir{" "}
              {formatDate(selected?.subscription?.currentPeriodEnd)}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <Field label="Paket">
              <select
                value={planCode}
                onChange={(event) => setPlanCode(event.target.value)}
                className={selectClass}
              >
                {plans
                  .filter(
                    (plan) =>
                      plan.isActive &&
                      ["STARTER", "BASIC", "PRO", "ENTERPRISE"].includes(
                        plan.code
                      )
                  )
                  .map((plan) => (
                    <option key={plan.id} value={plan.code}>
                      {plan.name} — {formatRupiah(plan.monthlyPrice)}/bulan
                    </option>
                  ))}
              </select>
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Siklus Tagihan">
                <select
                  value={billingCycle}
                  onChange={(event) => {
                    const cycle = event.target.value as "MONTHLY" | "YEARLY";
                    setBillingCycle(cycle);
                    if (duration !== "custom") setDuration(cycle === "YEARLY" ? "12" : "1");
                  }}
                  className={selectClass}
                >
                  <option value="MONTHLY">Bulanan</option>
                  <option value="YEARLY">Tahunan</option>
                </select>
              </Field>
              <Field label="Durasi Perpanjangan">
                <select
                  value={duration}
                  onChange={(event) =>
                    setDuration(event.target.value as "1" | "12" | "custom")
                  }
                  className={selectClass}
                >
                  <option value="1">1 Bulan</option>
                  <option value="12">1 Tahun</option>
                  <option value="custom">Tanggal Kustom</option>
                </select>
              </Field>
            </div>

            {duration === "custom" ? (
              <Field label="Berakhir Tanggal">
                <Input
                  type="date"
                  value={customEnd}
                  onChange={(event) => setCustomEnd(event.target.value)}
                  className="h-10"
                />
              </Field>
            ) : null}

            <Field
              label="Nominal Pembayaran (opsional)"
              hint={`Harga paket ${formatRupiah(estimatedPrice)}. Kosongkan untuk memakai harga paket.`}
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

            <Field label="Kode Promo (opsional)">
              <Input
                value={promoCode}
                onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
                placeholder="Contoh: HEMAT50"
                className="h-10"
              />
            </Field>

            <Field label="Catatan (opsional)">
              <Input
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Misal: transfer BCA 12 Des 2026"
                className="h-10"
              />
            </Field>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input
                type="checkbox"
                checked={recordPayment}
                onChange={(event) => setRecordPayment(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>
                <span className="block text-xs font-semibold text-slate-900">
                  Catat otomatis sebagai transaksi lunas
                </span>
                <span className="block text-[11px] text-slate-500">
                  Matikan bila perubahan paket ini tidak disertai pembayaran.
                </span>
              </span>
            </label>

            <p className="rounded-lg bg-indigo-50 px-3 py-2 text-[11px] leading-relaxed text-indigo-800">
              Masa aktif baru dihitung dari tanggal berakhir saat ini bila masih
              aktif, sehingga perpanjangan tidak menghanguskan sisa hari.
            </p>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setSelected(null)}>
                Batal
              </Button>
              <Button onClick={() => void submit()} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 h-4 w-4" />
                )}
                Simpan Perubahan
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
