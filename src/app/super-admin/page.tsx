"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarClock,
  CreditCard,
  Loader2,
  RefreshCw,
  Store,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  StatCard,
  StatusPill,
  SUBSCRIPTION_TONE,
  formatDate,
  formatRupiah,
} from "./_components/ui";
import { HeroMetricCard } from "@/components/ui/saas-surface";

interface Dashboard {
  cards: {
    revenueThisMonth: number;
    revenueTotal: number;
    paidInvoicesThisMonth: number;
    activeSubscribers: number;
    expiringSoon: number;
    newStoresThisMonth: number;
    trialStores: number;
    suspendedStores: number;
  };
  revenueSeries: {
    key: string;
    label: string;
    revenue: number;
    newStores: number;
  }[];
  planDistribution: { code: string; name: string; count: number }[];
  cycleDistribution: { monthly: number; yearly: number; trial: number };
  expiringSubscriptions: {
    restaurantId: string;
    name: string;
    slug: string;
    ownerName: string | null;
    planName: string;
    billingCycle: string;
    currentPeriodEnd: string;
    daysLeft: number;
  }[];
}

const PIE_COLORS = ["#B08D57", "#4F6B49", "#A7761F", "#6A5578", "#A8443E", "#4A6579"];

function compactRupiah(value: number): string {
  const n = Number(value) || 0;
  if (n >= 1_000_000_000) return `Rp${(n / 1_000_000_000).toFixed(1)}M`;
  if (n >= 1_000_000) return `Rp${(n / 1_000_000).toFixed(1)}jt`;
  if (n >= 1_000) return `Rp${Math.round(n / 1_000)}rb`;
  return `Rp${n}`;
}

export default function SuperAdminOverviewPage() {
  const [data, setData] = useState<Dashboard | null>(null);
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
        data?: Dashboard;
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

  const cards = data?.cards;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        badge="Pengelola Aplikasi"
        icon={TrendingUp}
        title="Ringkasan & Analitik"
        description="Pantau pemasukan langganan, pertumbuhan toko baru, dan masa aktif yang segera berakhir."
        actions={
          <Button
            variant="outline"
            onClick={() => void load()}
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

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      <HeroMetricCard
        label="Pemasukan Langganan Bulan Ini"
        value={formatRupiah(cards?.revenueThisMonth ?? 0)}
        hint={
          cards && cards.paidInvoicesThisMonth > 0
            ? `${cards.paidInvoicesThisMonth} tagihan sudah lunas bulan ini.`
            : "Belum ada tagihan yang lunas bulan ini."
        }
        icon={Wallet}
        tone="indigo"
        stats={[
          {
            label: "Total sepanjang waktu",
            value: formatRupiah(cards?.revenueTotal ?? 0),
          },
          { label: "Pemilik aktif", value: String(cards?.activeSubscribers ?? 0) },
          { label: "Masa percobaan", value: String(cards?.trialStores ?? 0) },
        ]}
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Wallet}
          tone="emerald"
          label="Pemasukan Langganan Bulan Ini"
          value={formatRupiah(cards?.revenueThisMonth ?? 0)}
          hint={`Total sepanjang waktu ${formatRupiah(
            cards?.revenueTotal ?? 0
          )} · ${cards?.paidInvoicesThisMonth ?? 0} tagihan lunas`}
        />
        <StatCard
          icon={CreditCard}
          tone="indigo"
          label="Pemilik Aktif Berlangganan"
          value={String(cards?.activeSubscribers ?? 0)}
          hint={`${cards?.trialStores ?? 0} toko masih masa percobaan`}
        />
        <StatCard
          icon={CalendarClock}
          tone="amber"
          label="Masa Aktif Hampir Habis"
          value={String(cards?.expiringSoon ?? 0)}
          hint="Berakhir dalam 7 hari ke depan"
        />
        <StatCard
          icon={Store}
          tone="violet"
          label="Pendaftaran Baru Bulan Ini"
          value={String(cards?.newStoresThisMonth ?? 0)}
          hint="Toko yang baru bergabung"
        />
      </section>

      <section className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <SectionCard
          title="Tren 6 Bulan Terakhir"
          description="Pemasukan langganan (batang) dan jumlah toko baru (garis)."
        >
          <div className="h-72 px-2 py-3">
            {loading && !data ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Memuat grafik…
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={data?.revenueSeries ?? []}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="revenue"
                    tickFormatter={(value: number) => compactRupiah(value)}
                    tick={{ fontSize: 11, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <YAxis
                    yAxisId="stores"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "#64748b" }}
                    axisLine={false}
                    tickLine={false}
                    width={28}
                  />
                  <Tooltip
                    formatter={(value, name) =>
                      name === "Pemasukan"
                        ? formatRupiah(Number(value))
                        : `${Number(value)} toko`
                    }
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid #e2e8f0",
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    yAxisId="revenue"
                    dataKey="revenue"
                    name="Pemasukan"
                    fill="#4f46e5"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={42}
                  />
                  <Line
                    yAxisId="stores"
                    type="monotone"
                    dataKey="newStores"
                    name="Toko Baru"
                    stroke="#4F6B49"
                    strokeWidth={2.5}
                    dot={{ r: 3, fill: "#4F6B49" }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </SectionCard>

        <SectionCard
          title="Distribusi Paket"
          description="Jumlah toko per paket langganan."
        >
          {data && data.planDistribution.length > 0 ? (
            <>
              <div className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.planDistribution}
                      dataKey="count"
                      nameKey="name"
                      innerRadius={38}
                      outerRadius={62}
                      paddingAngle={3}
                    >
                      {data.planDistribution.map((entry, index) => (
                        <Cell
                          key={entry.code}
                          fill={PIE_COLORS[index % PIE_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: unknown) => `${Number(value)} toko`}
                      contentStyle={{
                        borderRadius: 12,
                        border: "1px solid #e2e8f0",
                        fontSize: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="space-y-1.5 px-4 pb-4">
                {data.planDistribution.map((plan, index) => (
                  <li
                    key={plan.code}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="flex items-center gap-2 text-slate-600">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor:
                            PIE_COLORS[index % PIE_COLORS.length],
                        }}
                      />
                      {plan.name}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {plan.count} toko
                    </span>
                  </li>
                ))}
              </ul>
              <div className="grid grid-cols-3 gap-2 border-t border-slate-100 px-4 py-3 text-center">
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">
                    Bulanan
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    {data.cycleDistribution.monthly}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">
                    Tahunan
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    {data.cycleDistribution.yearly}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">
                    Masa Coba
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    {data.cycleDistribution.trial}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <EmptyState message="Belum ada data paket langganan." />
          )}
        </SectionCard>
      </section>

      <SectionCard
        title="Masa Aktif Segera Berakhir"
        description="Toko yang perlu dihubungi untuk perpanjangan dalam 7 hari."
        action={
          <Link
            href="/super-admin/subscriptions"
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
          >
            Kelola semua
            <ArrowRight className="h-3 w-3" />
          </Link>
        }
      >
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Memuat data…
          </div>
        ) : data && data.expiringSubscriptions.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {data.expiringSubscriptions.map((row) => (
              <li
                key={row.restaurantId}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {row.name}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {row.ownerName ?? "Tanpa pemilik"} · Paket {row.planName} ·{" "}
                    berakhir {formatDate(row.currentPeriodEnd)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill
                    label={`${row.daysLeft} hari lagi`}
                    tone={row.daysLeft <= 3 ? "red" : "amber"}
                  />
                  <Link
                    href={`/super-admin/subscriptions?focus=${row.restaurantId}`}
                    className="inline-flex h-8 items-center rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50"
                  >
                    Perpanjang
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState message="Tidak ada langganan yang berakhir dalam 7 hari ke depan." />
        )}
      </SectionCard>

      <section className="grid gap-3 sm:grid-cols-3">
        <QuickLink
          href="/super-admin/subscriptions"
          icon={CreditCard}
          title="Kelola Langganan"
          description="Ubah paket, perpanjang, tangguhkan akses."
        />
        <QuickLink
          href="/super-admin/transactions"
          icon={Wallet}
          title="Transaksi Langganan"
          description="Catat transfer manual & konfirmasi tagihan."
        />
        <QuickLink
          href="/super-admin/pricing/plans"
          icon={Store}
          title="Daftar Harga Paket"
          description="Atur harga, batas cabang & fasilitas."
        />
      </section>
    </div>
  );
}

function QuickLink({
  href,
  icon: Icon,
  title,
  description,
}: {
  href: string;
  icon: typeof Store;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-900">{title}</p>
        <p className="text-[11px] text-slate-500">{description}</p>
      </div>
      <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
