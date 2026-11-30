"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  CircleDollarSign,
  Loader2,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Store,
  TrendingUp,
  Users,
} from "lucide-react";
import { formatRupiah } from "@/components/landing/landing-data";
import { Button } from "@/components/ui/button";

interface Overview {
  totalTenants: number;
  activeTenants: number;
  inactiveTenants: number;
  today: { orders: number; revenue: number };
  month: { orders: number; revenue: number };
  recentRestaurants: {
    id: string;
    name: string;
    slug: string;
    isActive: boolean;
    createdAt: string;
    planCode: string | null;
    subscriptionStatus: string | null;
    ownerName: string | null;
    ownerEmail: string | null;
    branchCount: number;
    staffCount: number;
  }[];
  recentOrders: {
    id: string;
    orderNumber: string;
    amount: number;
    createdAt: string;
    restaurantName: string;
    restaurantSlug: string;
  }[];
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function SuperAdminOverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/super-admin/overview", {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: Overview;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat ringkasan aplikasi.");
        return;
      }
      setData(payload.data);
    } catch {
      setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            Pengelola Aplikasi
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            Ringkasan Aplikasi
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Pantau seluruh pemilik usaha, toko, dan transaksi dalam satu
            halaman.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void load()}
          disabled={loading}
          className="self-start sm:self-auto"
        >
          {loading ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="mr-1.5 h-4 w-4" />
          )}
          Muat Ulang
        </Button>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Store}
          tone="indigo"
          label="Total Pemilik Usaha / Toko"
          value={loading && !data ? "…" : String(data?.totalTenants ?? 0)}
          hint="Seluruh toko yang terdaftar"
        />
        <StatCard
          icon={CheckCircle2}
          tone="emerald"
          label="Toko Aktif"
          value={loading && !data ? "…" : String(data?.activeTenants ?? 0)}
          hint="Bisa diakses pemilik & pelanggan"
        />
        <StatCard
          icon={Ban}
          tone="amber"
          label="Toko Nonaktif"
          value={loading && !data ? "…" : String(data?.inactiveTenants ?? 0)}
          hint="Ditangguhkan atau masa aktif habis"
        />
        <StatCard
          icon={Receipt}
          tone="violet"
          label="Total Transaksi"
          value={
            loading && !data
              ? "…"
              : `${data?.today.orders ?? 0} hari ini`
          }
          hint={
            data
              ? `${data.month.orders} pesanan bulan ini · ${formatRupiah(
                  data.month.revenue
                )}`
              : "Seluruh toko"
          }
        />
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <TrendingUp className="h-4 w-4 text-emerald-600" />
            Omzet Tercatat Hari Ini
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {formatRupiah(data?.today.revenue ?? 0)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {data?.today.orders ?? 0} pesanan sudah dibayar dari seluruh toko.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <CircleDollarSign className="h-4 w-4 text-indigo-600" />
            Omzet Bulan Ini
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {formatRupiah(data?.month.revenue ?? 0)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {data?.month.orders ?? 0} pesanan sudah dibayar bulan ini.
          </p>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Pendaftaran Toko Terbaru
              </h2>
              <p className="text-[11px] text-slate-500">
                Toko yang baru bergabung dengan aplikasi.
              </p>
            </div>
            <Link
              href="/super-admin/tenants"
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
            >
              Lihat semua
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Memuat data toko…
            </div>
          ) : data && data.recentRestaurants.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {data.recentRestaurants.map((restaurant) => (
                <li
                  key={restaurant.id}
                  className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {restaurant.name}
                      </p>
                      <span
                        className={
                          restaurant.isActive
                            ? "rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700"
                            : "rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700"
                        }
                      >
                        {restaurant.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-slate-500">
                      {restaurant.ownerName ?? "Tanpa pemilik"} ·{" "}
                      {restaurant.slug} · {restaurant.branchCount} cabang ·{" "}
                      {restaurant.staffCount} akun
                    </p>
                  </div>
                  <div className="shrink-0 text-left text-[11px] text-slate-400 sm:text-right">
                    <p>{formatDate(restaurant.createdAt)}</p>
                    <p className="font-medium text-slate-500">
                      {restaurant.planCode ?? "Tanpa paket"}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-8 text-center text-sm text-slate-500">
              Belum ada toko yang terdaftar.
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-bold text-slate-900">
              Aktivitas Transaksi Terbaru
            </h2>
            <p className="text-[11px] text-slate-500">
              Pesanan terakhir dari seluruh toko.
            </p>
          </div>
          {data && data.recentOrders.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {data.recentOrders.map((order) => (
                <li key={order.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {order.orderNumber}
                    </p>
                    <span className="shrink-0 text-xs font-bold text-slate-800">
                      {formatRupiah(order.amount)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">
                    {order.restaurantName} · {formatTime(order.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-8 text-center text-sm text-slate-500">
              Belum ada transaksi.
            </p>
          )}
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/super-admin/tenants"
          className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
            <Users className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">
              Kelola Pemilik Usaha &amp; Toko
            </p>
            <p className="text-[11px] text-slate-500">
              Cari toko, aktifkan/nonaktifkan, atur paket, reset kata sandi.
            </p>
          </div>
          <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" />
        </Link>
        <Link
          href="/super-admin/settings"
          className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">
              Pengaturan Aplikasi
            </p>
            <p className="text-[11px] text-slate-500">
              Nama aplikasi, kontak bantuan, pendaftaran toko, akun Anda.
            </p>
          </div>
          <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </section>
    </div>
  );
}

const TONES = {
  indigo: { box: "bg-indigo-50 text-indigo-600" },
  emerald: { box: "bg-emerald-50 text-emerald-600" },
  amber: { box: "bg-amber-50 text-amber-600" },
  violet: { box: "bg-violet-50 text-violet-600" },
} as const;

function StatCard({
  icon: Icon,
  tone,
  label,
  value,
  hint,
}: {
  icon: typeof Store;
  tone: keyof typeof TONES;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-500">{label}</p>
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${TONES[tone].box}`}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
        {value}
      </p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{hint}</p>
    </div>
  );
}
