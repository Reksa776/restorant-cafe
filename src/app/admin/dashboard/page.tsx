"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { orderService, type Order } from "@/services/order.service";
import { ingredientService } from "@/services/ingredient.service";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useUserRole } from "@/hooks/use-user-role";
import { useBranding } from "@/hooks/use-branding";
import { OrderScanner } from "@/components/admin/order-scanner";
import { DashboardAnalytics } from "@/components/admin/analytics/dashboard-analytics";
import { ActivationChecklist } from "@/components/admin/activation-checklist";
import {
  ShoppingCart,
  Clock,
  ChefHat,
  Package,
  CheckCircle2,
  CreditCard,
  AlertCircle,
  RefreshCw,
  Plus,
  UtensilsCrossed,
  BarChart3,
  Boxes,
  ArrowRight,
  Wallet,
  Receipt,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  HeroMetricCard,
  PageHeader,
  PageStack,
  SectionCard,
  StatCard,
  StatusBadge,
  SummaryStatGrid,
  formatRupiah,
  COMMON_STATUS_TONE,
} from "@/components/ui/saas-surface";
import { cn } from "@/lib/utils";
import {
  normalizeApiError,
  isUnauthorized,
  type NormalizedApiError,
} from "@/lib/api-error-handler";

interface DashboardStats {
  todayOrders: number;
  pendingOrders: number;
  processingOrders: number;
  readyOrders: number;
  completedOrders: number;
  todayRevenue: string;
  pendingPayments: number;
  paidOrders: number;
}

const ORDER_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pesanan Diterima",
  CONFIRMED: "Pesanan Diproses",
  PROCESSING: "Sedang Dimasak",
  READY: "Siap Disajikan / Diambil",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan",
};

export default function DashboardPage() {
  const router = useRouter();
  const { isLoading: branchCtxLoading } = useBranchContext();
  const { role } = useUserRole();
  // The workspace header always uses the STORE identity (Restaurant.name via
  // branding.siteName), never the platform appName from /super-admin/settings.
  const { branding } = useBranding();
  const isOwner = role === "ADMIN";
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [stockAlertCount, setStockAlertCount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [statsError, setStatsError] = useState<NormalizedApiError | null>(null);
  const [ordersError, setOrdersError] = useState<NormalizedApiError | null>(null);

  // Setiap bagian dimuat sendiri-sendiri supaya satu bagian yang gagal tidak
  // mengosongkan seluruh halaman.
  const loadStats = async () => {
    setStatsError(null);
    try {
      const statsData = await orderService.getDashboardStats();
      setStats(statsData);
    } catch (error) {
      if (isUnauthorized(error)) return;
      console.error("Failed to load dashboard stats:", error);
      setStatsError(normalizeApiError(error));
    }
  };

  const loadRecentOrders = async () => {
    setOrdersError(null);
    try {
      const ordersData = await orderService.getOrders({ limit: 5 });
      setRecentOrders(ordersData.items);
    } catch (error) {
      if (isUnauthorized(error)) return;
      console.error("Failed to load recent orders:", error);
      setOrdersError(normalizeApiError(error));
    }
  };

  // "Bahan hampir habis" — bahan yang stoknya sudah kosong di cabang ini.
  const loadStockAlert = async () => {
    try {
      const { items } = await ingredientService.getStock();
      setStockAlertCount(items.filter((row) => Number(row.stock) <= 0).length);
    } catch (error) {
      if (isUnauthorized(error)) return;
      console.error("Failed to load ingredient stock:", error);
      setStockAlertCount(null);
    }
  };

  const loadDashboardData = async () => {
    setIsLoading(true);
    await Promise.allSettled([loadStats(), loadRecentOrders(), loadStockAlert()]);
    setIsLoading(false);
  };

  useEffect(() => {
    // Tunggu cabang aktif selesai divalidasi agar tidak mengirim cabang lama.
    if (branchCtxLoading) return;
    loadDashboardData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchCtxLoading]);

  // Perubahan pesanan/pembayaran langsung menyegarkan angka di halaman ini.
  useRealtimeListener(
    [
      REALTIME_EVENT_TYPES.ORDER_CREATED,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.PAYMENT_CREATED,
      REALTIME_EVENT_TYPES.PAYMENT_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.DASHBOARD_UPDATED,
      REALTIME_EVENT_TYPES.OFFLINE_POLL,
    ],
    () => {
      if (!isLoading) loadDashboardData();
    }
  );

  if (isLoading) {
    return <DashboardSkeleton />;
  }

  const revenue = Number(stats?.todayRevenue || 0);
  const inProgress =
    (stats?.pendingOrders || 0) + (stats?.processingOrders || 0);

  return (
    <PageStack>
      <PageHeader
        eyebrow={isOwner ? branding.siteName : undefined}
        title="Ringkasan Hari Ini"
        description="Penjualan, pesanan, dan stok bahan toko Anda hari ini — semuanya dalam satu layar."
        actions={
          <>
            <OrderScanner
              onScan={(num) => router.push(`/admin/orders/${num}`)}
              triggerLabel="Scan QR Pesanan"
            />
            <Button onClick={() => router.push("/admin/orders/new")}>
              <Plus className="mr-1.5 h-4 w-4" />
              Buat Pesanan
            </Button>
          </>
        }
      />

      {/* Onboarding checklist — owner only, auto-hides when all steps are done
          or the tenant has dismissed it (progress is read from the DB). */}
      <ActivationChecklist />

      {statsError ? (
        <ErrorCard error={statsError} onRetry={loadStats} />
      ) : (
        <>
          <HeroMetricCard
            label="Penjualan Hari Ini"
            value={formatRupiah(revenue)}
            hint={
              revenue > 0
                ? `${stats?.completedOrders || 0} pesanan sudah selesai dan masuk hitungan omzet.`
                : "Belum ada penjualan hari ini. Pesanan baru akan muncul di sini."
            }
            icon={Wallet}
            tone="emerald"
            stats={[
              { label: "Pesanan hari ini", value: `${stats?.todayOrders || 0}` },
              { label: "Sudah dibayar", value: `${stats?.paidOrders || 0}` },
              { label: "Belum dibayar", value: `${stats?.pendingPayments || 0}` },
            ]}
            action={
              <div className="rounded-xl bg-white p-4 text-slate-900 shadow-sm">
                <p className="text-sm font-semibold">Aksi Cepat</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Pekerjaan yang paling sering Anda lakukan.
                </p>
                <div className="mt-3 grid gap-2">
                  <Button
                    className="h-10 w-full justify-start"
                    onClick={() => router.push("/admin/orders/new")}
                  >
                    <ShoppingCart className="mr-2 h-4 w-4" />
                    Buat Pesanan Kasir
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10 w-full justify-start"
                    onClick={() => router.push("/admin/menu")}
                  >
                    <UtensilsCrossed className="mr-2 h-4 w-4" />
                    Kelola Menu
                  </Button>
                  <Button
                    variant="outline"
                    className="h-10 w-full justify-start"
                    onClick={() => router.push("/admin/reports")}
                  >
                    <BarChart3 className="mr-2 h-4 w-4" />
                    Lihat Laporan Penjualan
                  </Button>
                </div>
              </div>
            }
          />

          <SummaryStatGrid>
            <StatCard
              label="Pesanan Hari Ini"
              value={String(stats?.todayOrders || 0)}
              hint={`${stats?.paidOrders || 0} pesanan sudah dibayar`}
              icon={Receipt}
              tone="indigo"
              href="/admin/orders"
            />
            <StatCard
              label="Sedang Diproses"
              value={String(inProgress)}
              hint="Menunggu konfirmasi atau sedang dimasak"
              icon={ChefHat}
              tone="amber"
              href="/admin/kitchen"
            />
            <StatCard
              label="Siap Disajikan"
              value={String(stats?.readyOrders || 0)}
              hint="Sudah matang dan siap diantar ke meja"
              icon={Package}
              tone="violet"
              href="/admin/orders"
            />
            <StatCard
              label="Bahan Hampir Habis"
              value={stockAlertCount === null ? "—" : String(stockAlertCount)}
              hint="Stok sudah kosong — klik untuk melihat daftar"
              icon={Boxes}
              tone="rose"
              href="/admin/stock/ingredients"
            />
          </SummaryStatGrid>
        </>
      )}

      {/* Analitik mengikuti peran: kasir tidak melihat modal bahan. */}
      <DashboardAnalytics />

      <SectionCard
        title="Pesanan Terbaru"
        description="Lima pesanan terakhir yang masuk ke toko Anda."
        padded={false}
        action={
          <>
            {ordersError?.retryable ? (
              <Button variant="outline" size="sm" onClick={loadRecentOrders}>
                <RefreshCw className="mr-1.5 h-4 w-4" />
                Coba Lagi
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => router.push("/admin/orders")}>
              Semua Pesanan
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Button>
          </>
        }
      >
        {ordersError ? (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
            <AlertCircle className="h-7 w-7 text-rose-500" />
            <p className="text-sm text-slate-700">{ordersError.message}</p>
            {!ordersError.retryable ? (
              <p className="max-w-sm text-xs text-slate-500">
                Pilih cabang yang sesuai dengan akun Anda, atau hubungi pemilik
                usaha.
              </p>
            ) : null}
          </div>
        ) : recentOrders.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-400">
              <ShoppingCart className="h-5 w-5" />
            </span>
            <p className="text-sm font-semibold text-slate-900">
              Belum ada pesanan hari ini
            </p>
            <p className="max-w-xs text-xs text-slate-500">
              Pesanan dari kasir maupun QR meja akan tampil di sini begitu masuk.
            </p>
            <Button
              size="sm"
              className="mt-2"
              onClick={() => router.push("/admin/orders/new")}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Buat Pesanan Pertama
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recentOrders.map((order) => (
              <li key={order.id}>
                <Link
                  href={`/admin/orders/${order.orderNumber}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/70"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-mono text-sm font-semibold text-slate-900">
                      #{order.orderNumber}
                      <StatusBadge
                        label={
                          ORDER_STATUS_LABEL[order.status] ?? order.status
                        }
                        tone={COMMON_STATUS_TONE[order.status] ?? "neutral"}
                      />
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {order.customer.name || "Tamu"}
                      {order.table ? ` · Meja ${order.table.number}` : ""}
                      {order.branch
                        ? ` · ${order.branch.name || order.branch.code}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <p className="text-sm font-bold tabular-nums text-slate-900">
                      {formatRupiah(order.grandTotal)}
                    </p>
                    <ArrowRight className="h-4 w-4 text-slate-300" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* Angka pendukung — tidak bersaing dengan empat kartu utama. */}
      {!statsError ? (
        <SectionCard
          title="Angka Pendukung"
          description="Rincian kecil yang membantu Anda memantau hari ini."
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MiniStat
              icon={Clock}
              label="Perlu Dikonfirmasi"
              value={String(stats?.pendingOrders || 0)}
              tone="bg-amber-50 text-amber-600"
            />
            <MiniStat
              icon={Package}
              label="Siap Disajikan"
              value={String(stats?.readyOrders || 0)}
              tone="bg-sky-50 text-sky-600"
            />
            <MiniStat
              icon={CheckCircle2}
              label="Selesai Hari Ini"
              value={String(stats?.completedOrders || 0)}
              tone="bg-emerald-50 text-emerald-600"
            />
            <MiniStat
              icon={CreditCard}
              label="Belum Dibayar"
              value={String(stats?.pendingPayments || 0)}
              tone="bg-rose-50 text-rose-600"
            />
          </div>
        </SectionCard>
      ) : null}
    </PageStack>
  );
}

function MiniStat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Clock;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/50 px-3.5 py-3">
      <div className="min-w-0">
        <p className="truncate text-xs text-slate-500">{label}</p>
        <p className="text-xl font-bold tabular-nums text-slate-900">{value}</p>
      </div>
      <span className={cn("grid h-8 w-8 place-items-center rounded-lg", tone)}>
        <Icon className="h-4 w-4" />
      </span>
    </div>
  );
}

function ErrorCard({
  error,
  onRetry,
}: {
  error: NormalizedApiError;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-10 text-center">
      <AlertCircle className="h-8 w-8 text-rose-500" />
      <p className="text-sm font-medium text-rose-900">{error.message}</p>
      {error.retryable ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="mr-1.5 h-4 w-4" />
          Coba Lagi
        </Button>
      ) : (
        <p className="max-w-sm text-xs text-rose-700/80">
          Silakan pilih cabang yang sesuai dengan akun Anda, atau hubungi pemilik
          usaha.
        </p>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <PageStack>
      <div className="space-y-2">
        <div className="h-3 w-40 animate-pulse rounded bg-slate-200" />
        <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-200" />
        <div className="h-3 w-96 max-w-full animate-pulse rounded bg-slate-100" />
      </div>
      <div className="h-56 animate-pulse rounded-2xl bg-gradient-to-br from-emerald-600/80 to-teal-800/80" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="h-28 animate-pulse rounded-2xl border border-slate-200/80 bg-white"
          />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl border border-slate-200/80 bg-white" />
    </PageStack>
  );
}
