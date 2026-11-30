"use client";

import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Store,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatRupiah, ROOT_DOMAIN } from "@/components/landing/landing-data";

interface Subscription {
  planCode: string;
  planLabel: string;
  status: string;
  statusLabel: string;
  billingCycle: string;
  currentPeriodEnd: string;
  extraBranchesCount: number;
}

interface Tenant {
  id: string;
  name: string;
  slug: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  isActive: boolean;
  createdAt: string;
  owner: { id: string; name: string; email: string; isActive: boolean } | null;
  branchCount: number;
  staffCount: number;
  orderCount: number;
  subscription: Subscription | null;
}

interface TenantDetail {
  tenant: {
    id: string;
    name: string;
    slug: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    isActive: boolean;
    createdAt: string;
    branchCount: number;
    staffCount: number;
    productCount: number;
    orderCount: number;
  };
  owner: { id: string; name: string; email: string; isActive: boolean } | null;
  users: {
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
    createdAt: string;
  }[];
  subscription: Subscription | null;
  revenue: { today: number; month: number; total: number };
}

const PLAN_OPTIONS = [
  { value: "STARTER", label: "Starter" },
  { value: "BASIC", label: "Basic" },
  { value: "PRO", label: "Pro" },
  { value: "ENTERPRISE", label: "Enterprise" },
];

const STATUS_OPTIONS = [
  { value: "TRIAL", label: "Masa Uji" },
  { value: "ACTIVE", label: "Aktif" },
  { value: "PAST_DUE", label: "Menunggu Pembayaran" },
  { value: "CANCELLED", label: "Dibatalkan" },
  { value: "EXPIRED", label: "Berakhir" },
];

const ROLE_LABELS: Record<string, string> = {
  ADMIN: "Pemilik Usaha",
  CASHIER: "Kasir",
  KITCHEN: "Staf Dapur",
  SUPER_ADMIN: "Pengelola Aplikasi",
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function dateInputValue(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export default function SuperAdminTenantsPage() {
  const [items, setItems] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TenantDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [planCode, setPlanCode] = useState("STARTER");
  const [planStatus, setPlanStatus] = useState("TRIAL");
  const [periodEnd, setPeriodEnd] = useState("");
  const [savingPlan, setSavingPlan] = useState(false);

  const [resetting, setResetting] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(
    null
  );

  const load = async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const url = q
        ? `/api/super-admin/tenants?q=${encodeURIComponent(q)}`
        : "/api/super-admin/tenants";
      const response = await fetch(url, {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { items: Tenant[] };
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat daftar toko.");
        return;
      }
      setItems(payload.data.items);
    } catch {
      setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(appliedQuery);
  }, [appliedQuery]);

  const loadDetail = async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    setTemporaryPassword(null);
    try {
      const response = await fetch(`/api/super-admin/tenants/${id}`, {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: TenantDetail;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setDetailError(payload?.message ?? "Gagal memuat detail toko.");
        return;
      }
      setDetail(payload.data);
      setPlanCode(payload.data.subscription?.planCode ?? "STARTER");
      setPlanStatus(payload.data.subscription?.status ?? "TRIAL");
      setPeriodEnd(
        dateInputValue(payload.data.subscription?.currentPeriodEnd ?? null)
      );
    } catch {
      setDetailError(
        "Terjadi gangguan sementara, silakan coba beberapa saat lagi."
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDetail(null);
    void loadDetail(id);
  };

  const patchTenant = async (id: string, body: Record<string, unknown>) => {
    const response = await fetch(`/api/super-admin/tenants/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      message?: string;
    } | null;
    if (!response.ok || !payload?.success) {
      throw new Error(payload?.message ?? "Gagal memperbarui data toko.");
    }
    return payload;
  };

  const toggleActive = async (tenant: Tenant) => {
    if (busyId) return;
    setBusyId(tenant.id);
    try {
      await patchTenant(tenant.id, { isActive: !tenant.isActive });
      toast.success(
        tenant.isActive
          ? `${tenant.name} dinonaktifkan`
          : `${tenant.name} diaktifkan kembali`
      );
      await load(appliedQuery);
      if (selectedId === tenant.id) await loadDetail(tenant.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengubah status.");
    } finally {
      setBusyId(null);
    }
  };

  const savePlan = async () => {
    if (!selectedId || savingPlan) return;
    setSavingPlan(true);
    try {
      await patchTenant(selectedId, {
        planCode,
        subscriptionStatus: planStatus,
        ...(periodEnd ? { currentPeriodEnd: periodEnd } : {}),
      });
      toast.success("Paket & masa aktif toko diperbarui");
      await loadDetail(selectedId);
      await load(appliedQuery);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan paket.");
    } finally {
      setSavingPlan(false);
    }
  };

  const resetOwnerPassword = async () => {
    if (!selectedId || resetting) return;
    setResetting(true);
    setTemporaryPassword(null);
    try {
      const response = await fetch(
        `/api/super-admin/tenants/${selectedId}/reset-password`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({}),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { temporaryPassword: string };
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(payload?.message ?? "Gagal mengatur ulang kata sandi.");
      }
      setTemporaryPassword(payload.data.temporaryPassword);
      toast.success("Kata sandi pemilik berhasil diatur ulang");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mengatur ulang kata sandi."
      );
    } finally {
      setResetting(false);
    }
  };

  const copyPassword = async () => {
    if (!temporaryPassword) return;
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      toast.success("Kata sandi sementara disalin");
    } catch {
      toast.error("Gagal menyalin. Catat kata sandi secara manual.");
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <p className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
          <Store className="h-3.5 w-3.5" />
          Data Seluruh Toko
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
          Pemilik Usaha &amp; Toko
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Cari toko, lihat detail pemilik, atur status dan paket langganan.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setAppliedQuery(query.trim());
        }}
        className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nama toko, alamat toko, atau email pemilik…"
            className="h-10 pl-9"
            aria-label="Cari toko"
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={loading} className="h-10">
            {loading ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Search className="mr-1.5 h-4 w-4" />
            )}
            Cari
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-10"
            onClick={() => {
              setQuery("");
              setAppliedQuery("");
            }}
          >
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Reset
          </Button>
        </div>
      </form>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Toko &amp; Pemilik</th>
                <th className="px-4 py-3 font-semibold">Alamat Toko</th>
                <th className="px-4 py-3 font-semibold">Cabang / Akun</th>
                <th className="px-4 py-3 font-semibold">Paket</th>
                <th className="px-4 py-3 font-semibold">Terdaftar</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center">
                    <span className="inline-flex items-center gap-2 text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memuat daftar toko…
                    </span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    {appliedQuery
                      ? "Tidak ada toko yang cocok dengan pencarian."
                      : "Belum ada toko yang terdaftar."}
                  </td>
                </tr>
              ) : (
                items.map((tenant) => (
                  <tr key={tenant.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">
                        {tenant.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {tenant.owner?.name ?? "Tanpa pemilik"} ·{" "}
                        {tenant.owner?.email ?? "-"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <a
                        href={`https://${tenant.slug}.${ROOT_DOMAIN}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
                      >
                        {tenant.slug}.{ROOT_DOMAIN}
                        <ArrowUpRight className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {tenant.branchCount} cabang
                      <br />
                      {tenant.staffCount} akun
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-semibold text-slate-800">
                        {tenant.subscription?.planLabel ?? "-"}
                      </p>
                      <p className="text-slate-500">
                        {tenant.subscription?.statusLabel ?? "Tanpa paket"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatDate(tenant.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          tenant.isActive
                            ? "inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700"
                            : "inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700"
                        }
                      >
                        {tenant.isActive ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <Ban className="h-3 w-3" />
                        )}
                        {tenant.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openDetail(tenant.id)}
                        >
                          Lihat Detail
                        </Button>
                        <Button
                          size="sm"
                          variant={tenant.isActive ? "destructive" : "secondary"}
                          disabled={busyId === tenant.id}
                          onClick={() => void toggleActive(tenant)}
                        >
                          {busyId === tenant.id ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : tenant.isActive ? (
                            <Ban className="mr-1 h-3.5 w-3.5" />
                          ) : (
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                          )}
                          {tenant.isActive ? "Nonaktifkan" : "Aktifkan"}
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
          {items.length} toko ditampilkan
          {appliedQuery ? ` untuk pencarian “${appliedQuery}”` : ""}.
        </div>
      </div>

      <Dialog
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
            setDetail(null);
            setTemporaryPassword(null);
          }
        }}
      >
        <DialogContent className="max-h-[calc(100vh-2rem)] max-w-3xl overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Detail Toko &amp; Pemilik</DialogTitle>
            <DialogDescription>
              Informasi pemilik, akun karyawan, omzet, paket langganan, dan
              bantuan kata sandi.
            </DialogDescription>
          </DialogHeader>

          {detailLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Memuat detail toko…
            </div>
          ) : detailError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {detailError}
            </div>
          ) : detail ? (
            <div className="space-y-5">
              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-base font-bold text-slate-900">
                      {detail.tenant.name}
                    </p>
                    <span
                      className={
                        detail.tenant.isActive
                          ? "rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700"
                          : "rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700"
                      }
                    >
                      {detail.tenant.isActive ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {detail.tenant.slug}.{ROOT_DOMAIN} · terdaftar{" "}
                    {formatDate(detail.tenant.createdAt)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {detail.tenant.branchCount} cabang · {detail.tenant.staffCount}{" "}
                    akun · {detail.tenant.productCount} menu ·{" "}
                    {detail.tenant.orderCount} pesanan
                  </p>
                </div>
                <Button
                  size="sm"
                  variant={detail.tenant.isActive ? "destructive" : "secondary"}
                  disabled={busyId === detail.tenant.id}
                  onClick={() => {
                    const current = items.find(
                      (item) => item.id === detail.tenant.id
                    );
                    void toggleActive(
                      current ?? {
                        ...detail.tenant,
                        owner: detail.owner,
                        orderCount: detail.tenant.orderCount,
                        subscription: detail.subscription,
                      }
                    );
                  }}
                >
                  {detail.tenant.isActive ? "Nonaktifkan Toko" : "Aktifkan Toko"}
                </Button>
              </div>

              <section className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">
                    Omzet Hari Ini
                  </p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {formatRupiah(detail.revenue.today)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">
                    Omzet Bulan Ini
                  </p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {formatRupiah(detail.revenue.month)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] font-semibold text-slate-500">
                    Total Omzet
                  </p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {formatRupiah(detail.revenue.total)}
                  </p>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Pemilik &amp; Akun Toko
                  </h3>
                </div>
                {detail.owner ? (
                  <div className="mt-3 flex flex-col gap-2 rounded-lg bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {detail.owner.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {detail.owner.email}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={resetting}
                      onClick={() => void resetOwnerPassword()}
                    >
                      {resetting ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Reset Kata Sandi Pemilik
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Toko ini belum memiliki akun pemilik.
                  </p>
                )}

                {temporaryPassword ? (
                  <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                    <p className="text-[11px] font-semibold text-emerald-800">
                      Kata sandi sementara (tampil sekali — salin sekarang)
                    </p>
                    <div className="mt-1.5 flex items-center gap-2">
                      <code className="flex-1 rounded-md bg-white px-2.5 py-1.5 font-mono text-sm font-bold text-slate-900">
                        {temporaryPassword}
                      </code>
                      <Button size="sm" variant="outline" onClick={copyPassword}>
                        <Copy className="mr-1 h-3.5 w-3.5" />
                        Salin
                      </Button>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-emerald-800">
                      Semua sesi lama pemilik sudah otomatis keluar. Sarankan
                      pemilik segera mengganti kata sandi di Profil Toko.
                    </p>
                  </div>
                ) : null}

                <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {detail.users.map((user) => (
                    <div
                      key={user.id}
                      className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-800">
                          {user.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {user.email}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {ROLE_LABELS[user.role] ?? user.role}
                        </span>
                        <span
                          className={
                            user.isActive
                              ? "text-[10px] font-semibold text-emerald-600"
                              : "text-[10px] font-semibold text-amber-600"
                          }
                        >
                          {user.isActive ? "Aktif" : "Nonaktif"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 p-4">
                <h3 className="text-sm font-bold text-slate-900">
                  Paket &amp; Masa Aktif Langganan
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="plan-code" className="text-xs">
                      Paket
                    </Label>
                    <select
                      id="plan-code"
                      value={planCode}
                      onChange={(event) => setPlanCode(event.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
                    >
                      {PLAN_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="plan-status" className="text-xs">
                      Status
                    </Label>
                    <select
                      id="plan-status"
                      value={planStatus}
                      onChange={(event) => setPlanStatus(event.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
                    >
                      {STATUS_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="plan-period" className="text-xs">
                      Berlaku Sampai
                    </Label>
                    <input
                      id="plan-period"
                      type="date"
                      value={periodEnd}
                      onChange={(event) => setPeriodEnd(event.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                </div>
                <div className="mt-3 flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => void savePlan()}
                    disabled={savingPlan}
                  >
                    {savingPlan ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    Simpan Paket
                  </Button>
                </div>
              </section>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
