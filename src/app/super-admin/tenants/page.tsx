"use client";

import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  StickyNote,
  Store,
  Trash2,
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
import { buildWhatsappUrl } from "@/lib/platform-settings.shared";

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

interface TenantFeatureDecision {
  key: string;
  label: string;
  group: string;
  enabled: boolean;
  planIncluded: boolean;
  overrideMode: "INHERIT" | "FORCE_ON" | "FORCE_OFF";
  source: "PLAN" | "OVERRIDE" | "SUBSCRIPTION";
  reason: string | null;
  note: string | null;
}

interface TenantFeatureState {
  subscription: {
    planCode: string;
    planName: string;
    status: string;
    usable: boolean;
    extraBranchesCount: number;
    branchLimit: number;
  };
  plan: {
    code: string;
    name: string;
    includedBranches: number;
    addonBranchMonthly: number;
    addonBranchYearly: number;
  };
  branchQuota: {
    includedBranches: number;
    activeAddons: number;
    limit: number;
    used: number;
    remaining: number;
    canBuyAddon: boolean;
    addonBranchMonthly: number;
    addonBranchYearly: number;
    subscriptionBlocked: boolean;
  };
  features: TenantFeatureDecision[];
}

interface TenantDetail {
  tenant: {
    id: string;
    name: string;
    slug: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    businessType: string | null;
    referralSource: string | null;
    marketingNotes: string | null;
    marketingTags: string[];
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
  activity: {
    branchCount: number;
    ownerCount: number;
    cashierCount: number;
    kitchenCount: number;
    productCount: number;
    orderCount: number;
    lastOrderAt: string | null;
    lastPaidOrderAt: string | null;
  };
  invoices: {
    id: string;
    invoiceNumber: string;
    type: string;
    targetPlanCode: string;
    billingCycle: string;
    amount: number;
    status: string;
    paidAt: string | null;
    createdAt: string;
  }[];
  transactions: {
    id: string;
    invoiceNumber: string;
    planName: string;
    billingCycle: string;
    amount: number;
    discountAmount: number;
    promoCode: string | null;
    paymentMethod: string | null;
    status: string;
    paidAt: string | null;
    periodStart: string;
    periodEnd: string;
    createdAt: string;
  }[];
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

const INVOICE_TYPE_LABELS: Record<string, string> = {
  PLAN_UPGRADE: "Upgrade Paket",
  BRANCH_ADDON: "Tambah Cabang",
  RENEWAL: "Perpanjangan",
};

const BILLING_STATUS_LABELS: Record<string, string> = {
  PENDING: "Menunggu",
  PAID: "Lunas",
  EXPIRED: "Kedaluwarsa",
  FAILED: "Gagal",
  REFUNDED: "Dikembalikan",
};

/** Sama dengan MARKETING_TAG_OPTIONS di server (client-safe, tanpa Prisma). */
const MARKETING_TAG_CHOICES = [
  "Baru Daftar",
  "Masa Percobaan",
  "Aktif Berbayar",
  "Hampir Habis",
  "Pasif / Belum Input Menu",
  "Potensial Upgrade",
  "VIP",
  "Perlu Follow-up",
] as const;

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

function remainingDays(value: string | null | undefined): number | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.ceil((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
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

  // Close + anonymize (UU PDP; preserves financial history).
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [closeSlug, setCloseSlug] = useState("");
  const [closeReason, setCloseReason] = useState("");
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);

  // Permanent clean-up (test tenants only). Password is component state only
  // and is cleared on close/success — never localStorage or a global store.
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteSlug, setDeleteSlug] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [notesDraft, setNotesDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState<string[]>([]);
  const [savingMarketing, setSavingMarketing] = useState(false);

  const [featureState, setFeatureState] = useState<TenantFeatureState | null>(
    null
  );
  const [featureLoading, setFeatureLoading] = useState(false);
  const [savingFeatureKey, setSavingFeatureKey] = useState<string | null>(null);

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
      setNotesDraft(payload.data.tenant.marketingNotes ?? "");
      setTagsDraft(payload.data.tenant.marketingTags ?? []);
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

  const loadFeatureState = async (id: string) => {
    setFeatureLoading(true);
    try {
      const response = await fetch(`/api/super-admin/tenants/${id}/features`, {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: TenantFeatureState;
      } | null;
      if (response.ok && payload?.success && payload.data) {
        setFeatureState(payload.data);
      }
    } catch {
      // The detail panel still works without entitlement state; leave it empty.
    } finally {
      setFeatureLoading(false);
    }
  };

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setFeatureState(null);
    void loadDetail(id);
    void loadFeatureState(id);
  };

  // Deep link dari Database Marketing: /super-admin/tenants?tenant=<id>.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("tenant");
    if (id) openDetail(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      await loadFeatureState(selectedId);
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

  const openCloseDialog = () => {
    setCloseSlug("");
    setCloseReason("");
    setCloseError(null);
    setCloseDialogOpen(true);
  };

  const submitCloseTenant = async () => {
    if (!detail || closing) return;
    setClosing(true);
    setCloseError(null);
    try {
      const response = await fetch(
        `/api/super-admin/tenants/${detail.tenant.id}/close`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            confirmSlug: closeSlug,
            ...(closeReason.trim() ? { reason: closeReason.trim() } : {}),
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        setCloseError(payload?.message ?? "Gagal menutup tenant.");
        return;
      }
      toast.success(
        `${detail.tenant.name} ditutup & dianonimkan. Riwayat transaksi tetap tersimpan.`
      );
      setCloseDialogOpen(false);
      setSelectedId(null);
      setDetail(null);
      await load(appliedQuery);
    } catch {
      setCloseError(
        "Terjadi gangguan sementara, silakan coba beberapa saat lagi."
      );
    } finally {
      setClosing(false);
    }
  };

  const openDeleteDialog = () => {
    setDeleteSlug("");
    setDeletePassword("");
    setDeleteError(null);
    setDeleteDialogOpen(true);
  };

  const submitDeleteTenant = async () => {
    if (!detail || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(
        `/api/super-admin/tenants/${detail.tenant.id}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            confirmSlug: deleteSlug,
            password: deletePassword,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        error?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        // Keep the dialog open and show the server's exact reason (wrong
        // password, rate limit, slug mismatch, etc.).
        setDeleteError(
          payload?.message ?? "Gagal menghapus tenant secara permanen."
        );
        return;
      }
      toast.success(`${detail.tenant.name} dihapus permanen.`);
      setDeleteDialogOpen(false);
      setDeleteSlug("");
      setDeletePassword("");
      setSelectedId(null);
      setDetail(null);
      await load(appliedQuery);
    } catch {
      setDeleteError(
        "Terjadi gangguan sementara, silakan coba beberapa saat lagi."
      );
    } finally {
      setDeleting(false);
      // Never keep the password after a request, even on failure.
      setDeletePassword("");
    }
  };

  const toggleMarketingTag = (tag: string) => {
    setTagsDraft((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const saveMarketing = async () => {
    if (!selectedId || savingMarketing) return;
    setSavingMarketing(true);
    try {
      await patchTenant(selectedId, {
        marketingNotes: notesDraft.trim() || null,
        marketingTags: tagsDraft,
      });
      toast.success("Catatan & label marketing disimpan");
      await loadDetail(selectedId);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menyimpan catatan marketing."
      );
    } finally {
      setSavingMarketing(false);
    }
  };

  const saveFeatureOverride = async (
    featureKey: string,
    mode: "INHERIT" | "FORCE_ON" | "FORCE_OFF"
  ) => {
    if (!selectedId || savingFeatureKey) return;
    setSavingFeatureKey(featureKey);
    try {
      const response = await fetch(
        `/api/super-admin/tenants/${selectedId}/features`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            featureKey,
            mode,
            note:
              featureState?.features.find((item) => item.key === featureKey)
                ?.note ?? null,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: TenantFeatureState;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(payload?.message ?? "Gagal menyimpan pengaturan fitur.");
      }
      setFeatureState(payload.data);
      toast.success("Pengaturan fitur toko disimpan");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menyimpan pengaturan fitur."
      );
    } finally {
      setSavingFeatureKey(null);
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

  const ownerWhatsappUrl = detail
    ? buildWhatsappUrl(
        detail.tenant.phone,
        `Halo ${detail.owner?.name ?? "Bapak/Ibu"}, terima kasih sudah mendaftar di ${detail.tenant.name}. Kami dari tim pengelola aplikasi ingin menanyakan apakah ada kendala saat menyiapkan menu atau butuh bantuan upgrade paket?`
      )
    : null;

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
            setCloseDialogOpen(false);
            setCloseSlug("");
            setCloseReason("");
            setCloseError(null);
            setDeleteDialogOpen(false);
            setDeleteSlug("");
            setDeletePassword("");
            setDeleteError(null);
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

              <section className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Profil Lengkap Pemilik &amp; Usaha
                  </h3>
                  {ownerWhatsappUrl ? (
                    <a
                      href={ownerWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Chat WhatsApp
                    </a>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      Nomor WhatsApp belum diisi
                    </span>
                  )}
                </div>

                <dl className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    ["Nama Pemilik", detail.owner?.name ?? "-"],
                    ["Email", detail.tenant.email ?? detail.owner?.email ?? "-"],
                    ["Nomor WhatsApp", detail.tenant.phone ?? "-"],
                    ["Nama Toko", detail.tenant.name],
                    [
                      "Link Toko",
                      `${detail.tenant.slug}.${ROOT_DOMAIN}`,
                    ],
                    ["Kota / Lokasi", detail.tenant.city ?? "-"],
                    ["Jenis Usaha", detail.tenant.businessType ?? "-"],
                    ["Tanggal Daftar", formatDate(detail.tenant.createdAt)],
                    [
                      "Sumber Pendaftaran / Promo",
                      detail.tenant.referralSource ?? "-",
                    ],
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        {label}
                      </dt>
                      <dd className="mt-0.5 break-words text-xs font-medium text-slate-800">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>

                {detail.tenant.address ? (
                  <p className="mt-3 text-[11px] text-slate-500">
                    Alamat: {detail.tenant.address}
                  </p>
                ) : null}
              </section>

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
                  Ringkasan Aktivitas Penggunaan
                </h3>
                <p className="text-[11px] text-slate-500">
                  Indikator kesehatan toko: aktif bertransaksi, baru mulai, atau
                  butuh bantuan setup.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {[
                    ["Cabang", String(detail.activity.branchCount)],
                    ["Kasir", String(detail.activity.cashierCount)],
                    ["Staf Dapur", String(detail.activity.kitchenCount)],
                    ["Menu Diinput", String(detail.activity.productCount)],
                    ["Total Transaksi", String(detail.activity.orderCount)],
                    [
                      "Terakhir Transaksi",
                      formatDate(detail.activity.lastPaidOrderAt),
                    ],
                    [
                      "Terakhir Ada Pesanan",
                      formatDate(detail.activity.lastOrderAt),
                    ],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5"
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        {label}
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-slate-900">
                        {value}
                      </p>
                    </div>
                  ))}
                </div>
                {detail.activity.orderCount === 0 ? (
                  <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
                    Toko ini belum pernah bertransaksi. Prioritaskan bantuan
                    setup menu dan pelatihan kasir.
                  </p>
                ) : null}
              </section>

              <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
                <div className="flex items-center gap-2">
                  <StickyNote className="h-4 w-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Catatan &amp; Label Marketing
                  </h3>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Catatan ini hanya terlihat oleh pengelola aplikasi, tidak
                  tampil ke pemilik toko.
                </p>

                <div className="mt-3 space-y-1.5">
                  <Label htmlFor="marketing-notes" className="text-xs">
                    Catatan Follow-up
                  </Label>
                  <textarea
                    id="marketing-notes"
                    value={notesDraft}
                    onChange={(event) => setNotesDraft(event.target.value)}
                    rows={3}
                    maxLength={5000}
                    placeholder="Contoh: sudah dihubungi 2x, minta demo ulang minggu depan."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>

                <div className="mt-3 space-y-1.5">
                  <p className="text-xs font-medium text-slate-700">
                    Label Segmen
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {MARKETING_TAG_CHOICES.map((tag) => {
                      const active = tagsDraft.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleMarketingTag(tag)}
                          className={
                            active
                              ? "rounded-full bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                              : "rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-700"
                          }
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-3 flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => void saveMarketing()}
                    disabled={savingMarketing}
                  >
                    {savingMarketing ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    Simpan Catatan Marketing
                  </Button>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 p-4">
                <h3 className="text-sm font-bold text-slate-900">
                  Riwayat Tagihan &amp; Pembayaran Langganan
                </h3>
                <p className="text-[11px] text-slate-500">
                  Seluruh tagihan paket, perpanjangan, add-on cabang, dan promo
                  yang pernah dipakai.
                </p>

                {detail.subscription ? (
                  <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    Paket saat ini{" "}
                    <span className="font-semibold text-slate-900">
                      {detail.subscription.planLabel}
                    </span>{" "}
                    · berlaku sampai{" "}
                    {formatDate(detail.subscription.currentPeriodEnd)}
                    {remainingDays(detail.subscription.currentPeriodEnd) !== null
                      ? ` · sisa ${remainingDays(
                          detail.subscription.currentPeriodEnd
                        )} hari`
                      : ""}
                  </p>
                ) : null}

                <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  Tagihan
                </p>
                {detail.invoices.length === 0 ? (
                  <p className="mt-1.5 text-xs text-slate-500">
                    Belum ada tagihan langganan.
                  </p>
                ) : (
                  <div className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {detail.invoices.map((invoice) => (
                      <div
                        key={invoice.id}
                        className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono text-[11px] font-semibold text-slate-800">
                            {invoice.invoiceNumber}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {INVOICE_TYPE_LABELS[invoice.type] ?? invoice.type} ·{" "}
                            {invoice.targetPlanCode} · {formatDate(invoice.createdAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {formatRupiah(invoice.amount)}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {BILLING_STATUS_LABELS[invoice.status] ?? invoice.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  Transaksi &amp; Promo
                </p>
                {detail.transactions.length === 0 ? (
                  <p className="mt-1.5 text-xs text-slate-500">
                    Belum ada transaksi langganan.
                  </p>
                ) : (
                  <div className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {detail.transactions.map((transaction) => (
                      <div
                        key={transaction.id}
                        className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-800">
                            {transaction.planName} · {transaction.billingCycle}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {transaction.invoiceNumber} ·{" "}
                            {formatDate(transaction.paidAt ?? transaction.createdAt)}
                            {transaction.promoCode
                              ? ` · promo ${transaction.promoCode}`
                              : ""}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {formatRupiah(transaction.amount)}
                          </span>
                          {transaction.discountAmount > 0 ? (
                            <span className="text-[10px] font-semibold text-emerald-600">
                              −{formatRupiah(transaction.discountAmount)}
                            </span>
                          ) : null}
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {BILLING_STATUS_LABELS[transaction.status] ??
                              transaction.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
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

              <section className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Fitur &amp; Kuota Cabang
                  </h3>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Atur hak fitur toko ini tanpa mengubah kode. &quot;Ikut paket&quot;
                  memakai pengaturan paket; &quot;Paksa buka/kunci&quot; menimpa
                  paket dan berlaku langsung.
                </p>

                {featureLoading && !featureState ? (
                  <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Memuat status fitur…
                  </div>
                ) : featureState ? (
                  <>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <div className="rounded-lg border border-indigo-100 bg-white p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Kuota cabang
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900">
                          {featureState.branchQuota.used} terpakai /{" "}
                          {featureState.branchQuota.limit}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {featureState.branchQuota.includedBranches} cabang dasar
                          + {featureState.branchQuota.activeAddons} add-on lunas
                        </p>
                      </div>
                      <div className="rounded-lg border border-indigo-100 bg-white p-2.5">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Harga Add-On Cabang
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900">
                          {featureState.branchQuota.addonBranchMonthly > 0
                            ? `${formatRupiah(
                                featureState.branchQuota.addonBranchMonthly
                              )}/bulan`
                            : "Tidak dijual"}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {featureState.branchQuota.canBuyAddon
                            ? "Bisa dibeli dari menu Paket & Tagihan toko."
                            : "Paket ini belum bisa membeli add-on."}
                        </p>
                      </div>
                    </div>

                    {featureState.branchQuota.subscriptionBlocked ? (
                      <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
                        Langganan tidak aktif: fitur paket terkunci dan add-on
                        cabang tidak dihitung. Override &quot;Paksa buka&quot; tetap
                        berlaku.
                      </p>
                    ) : null}

                    <div className="mt-3 space-y-1.5">
                      {featureState.features.map((feature) => (
                        <div
                          key={feature.key}
                          className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                              {feature.label}
                              <span
                                className={
                                  feature.enabled
                                    ? "rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700"
                                    : "rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700"
                                }
                              >
                                {feature.enabled ? "Aktif" : "Terkunci"}
                              </span>
                              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-500">
                                {feature.source === "PLAN"
                                  ? "sumber: paket"
                                  : feature.source === "OVERRIDE"
                                    ? "sumber: override"
                                    : "sumber: langganan"}
                              </span>
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {feature.group} · paket{" "}
                              {feature.planIncluded ? "termasuk" : "tidak termasuk"}
                              {feature.reason ? ` · ${feature.reason}` : ""}
                            </p>
                            {feature.note ? (
                              <p className="text-[10px] italic text-slate-400">
                                Catatan: {feature.note}
                              </p>
                            ) : null}
                          </div>
                          <select
                            aria-label={`Override fitur ${feature.label}`}
                            value={feature.overrideMode}
                            disabled={savingFeatureKey === feature.key}
                            onChange={(event) =>
                              void saveFeatureOverride(
                                feature.key,
                                event.target.value as
                                  | "INHERIT"
                                  | "FORCE_ON"
                                  | "FORCE_OFF"
                              )
                            }
                            className="h-8 w-full shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 sm:w-36"
                          >
                            <option value="INHERIT">Ikut paket</option>
                            <option value="FORCE_ON">Paksa buka</option>
                            <option value="FORCE_OFF">Paksa kunci</option>
                          </select>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="mt-3 rounded-lg bg-white px-3 py-2 text-[11px] text-slate-500">
                    Status fitur belum tersedia. Tutup dan buka ulang detail
                    toko.
                  </p>
                )}
              </section>

              <section className="rounded-xl border border-red-200 bg-red-50/30 p-4">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-red-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Zona Berbahaya
                  </h3>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Dua tindakan berbeda: menutup toko tetap menyimpan riwayat
                  keuangan, sedangkan menghapus permanen membuang seluruh data.
                </p>

                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col rounded-lg border border-amber-200 bg-white p-3">
                    <p className="text-xs font-bold text-slate-900">
                      Tutup &amp; Anonimkan
                    </p>
                    <p className="mt-1 flex-1 text-[11px] leading-relaxed text-slate-500">
                      Untuk toko produksi. Menonaktifkan toko, mencabut sesi &
                      kredensial staf, dan menganonimkan data pelanggan. Omzet,
                      HPP, dan laporan keuangan tetap utuh (UU PDP).
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-3 self-start border-amber-300 text-amber-800 hover:bg-amber-50"
                      onClick={openCloseDialog}
                    >
                      <Ban className="mr-1.5 h-3.5 w-3.5" />
                      Tutup &amp; Anonimkan
                    </Button>
                  </div>

                  <div className="flex flex-col rounded-lg border border-red-200 bg-white p-3">
                    <p className="text-xs font-bold text-red-700">
                      Hapus Permanen
                    </p>
                    <p className="mt-1 flex-1 text-[11px] leading-relaxed text-slate-500">
                      Khusus bersih-bersih akun uji. Menghapus toko beserta
                      seluruh order, menu, cabang, staf, tagihan, dan riwayat
                      keuangan secara permanen. Tidak dapat dibatalkan.
                    </p>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="mt-3 self-start"
                      onClick={openDeleteDialog}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                      Hapus Permanen
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Tutup & Anonimkan — preserves every financial row. */}
      <Dialog
        open={closeDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setCloseDialogOpen(false);
            setCloseSlug("");
            setCloseReason("");
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Ban className="h-4 w-4 text-amber-600" />
              Tutup &amp; Anonimkan Tenant
            </DialogTitle>
            <DialogDescription>
              Toko akan dinonaktifkan dan data pelanggan dianonimkan. Seluruh
              order, pembayaran, HPP, dan laporan keuangan tetap tersimpan.
            </DialogDescription>
          </DialogHeader>

          {detail ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Tindakan ini mencabut akses seluruh akun staf dan tidak dapat
                dibuka kembali dari panel ini. Gunakan untuk tenant yang sudah
                berhenti beroperasi.
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="close-slug" className="text-xs">
                  Ketik slug tenant{" "}
                  <span className="font-mono font-bold">
                    {detail.tenant.slug}
                  </span>{" "}
                  untuk konfirmasi
                </Label>
                <Input
                  id="close-slug"
                  value={closeSlug}
                  onChange={(event) => setCloseSlug(event.target.value)}
                  autoComplete="off"
                  placeholder={detail.tenant.slug}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="close-reason" className="text-xs">
                  Alasan (opsional)
                </Label>
                <textarea
                  id="close-reason"
                  value={closeReason}
                  onChange={(event) => setCloseReason(event.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder="Contoh: toko tutup permanen sejak November."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              {closeError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                >
                  {closeError}
                </div>
              ) : null}

              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={closing}
                  onClick={() => setCloseDialogOpen(false)}
                >
                  Batal
                </Button>
                <Button
                  size="sm"
                  disabled={
                    closing ||
                    closeSlug !== detail.tenant.slug
                  }
                  onClick={() => void submitCloseTenant()}
                >
                  {closing ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Tutup &amp; Anonimkan
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Hapus Permanen — test-tenant clean-up; irreversible. */}
      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteDialogOpen(false);
            setDeleteSlug("");
            setDeletePassword("");
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <Trash2 className="h-4 w-4" />
              Hapus Permanen Tenant
            </DialogTitle>
            <DialogDescription>
              Khusus membersihkan akun uji. Tindakan ini tidak dapat dibatalkan.
            </DialogDescription>
          </DialogHeader>

          {detail ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <p className="font-bold">
                  Semua data berikut akan hilang permanen:
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  <li>seluruh order dan riwayat pembayaran;</li>
                  <li>menu, kategori, resep, dan stok;</li>
                  <li>cabang, meja, dan seluruh akun staf;</li>
                  <li>tagihan SaaS, langganan, dan saldo dompet.</li>
                </ul>
                <p className="mt-2 font-semibold">
                  Untuk tenant produksi gunakan &quot;Tutup &amp;
                  Anonimkan&quot; agar laporan keuangan tetap aman.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="delete-slug" className="text-xs">
                  Ketik ulang slug tenant{" "}
                  <span className="font-mono font-bold text-red-700">
                    {detail.tenant.slug}
                  </span>
                </Label>
                <Input
                  id="delete-slug"
                  value={deleteSlug}
                  onChange={(event) => setDeleteSlug(event.target.value)}
                  autoComplete="off"
                  placeholder={detail.tenant.slug}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="delete-password" className="text-xs">
                  Password akun Super Admin Anda
                </Label>
                <Input
                  id="delete-password"
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(event) => setDeletePassword(event.target.value)}
                  placeholder="Masukkan password untuk konfirmasi"
                />
                <p className="text-[10px] text-slate-500">
                  Password hanya dipakai untuk verifikasi ulang dan tidak
                  disimpan.
                </p>
              </div>

              {deleteError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                >
                  {deleteError}
                </div>
              ) : null}

              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={deleting}
                  onClick={() => setDeleteDialogOpen(false)}
                >
                  Batal
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={
                    deleting ||
                    deleteSlug !== detail.tenant.slug ||
                    deletePassword.length === 0
                  }
                  onClick={() => void submitDeleteTenant()}
                >
                  {deleting ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Hapus Permanen
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
