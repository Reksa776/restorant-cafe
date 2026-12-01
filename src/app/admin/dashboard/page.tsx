"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { orderService, type Order } from "@/services/order.service";
import { ingredientService } from "@/services/ingredient.service";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useUserRole } from "@/hooks/use-user-role";
import { usePublicPlatformSettings } from "@/hooks/use-public-platform-settings";
import { OrderScanner } from "@/components/admin/order-scanner";
import { DashboardAnalytics } from "@/components/admin/analytics/dashboard-analytics";
import {
  ShoppingCart,
  Clock,
  ChefHat,
  Package,
  CheckCircle,
  DollarSign,
  CreditCard,
  AlertCircle,
  RefreshCw,
  Plus,
  UtensilsCrossed,
  BarChart3,
  Boxes,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  // Application brand for the OWNER header only; staff screens never render
  // central SaaS branding (they keep the store identity from the sidebar).
  const platform = usePublicPlatformSettings();
  const isOwner = role === "ADMIN";
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [stockAlertCount, setStockAlertCount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [statsError, setStatsError] = useState<NormalizedApiError | null>(null);
  const [ordersError, setOrdersError] = useState<NormalizedApiError | null>(null);

  // Load stats and recent orders independently so a failure in one section
  // (e.g. an authorization 403) is surfaced with its own error instead of
  // blanking the whole dashboard. A rejected section is never shown as "no
  // data" — the error is displayed explicitly.
  const loadStats = async () => {
    setStatsError(null);
    try {
      const statsData = await orderService.getDashboardStats();
      setStats(statsData);
    } catch (error) {
      if (isUnauthorized(error)) return; // 401 handled by the axios interceptor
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
      if (isUnauthorized(error)) return; // 401 handled by the axios interceptor
      console.error("Failed to load recent orders:", error);
      setOrdersError(normalizeApiError(error));
    }
  };

  // "Bahan hampir habis" — counts ingredient stock rows that are already
  // empty at the branches this account can see. The product data model has no
  // minimum-stock field, so an empty shelf is the only reliable signal.
  const loadStockAlert = async () => {
    try {
      const { items } = await ingredientService.getStock();
      setStockAlertCount(
        items.filter((row) => Number(row.stock) <= 0).length
      );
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
    // Wait for the branch context to resolve first so a stale
    // admin_branch_id in localStorage has already been cleared/validated
    // before data requests fire. Without this, a leftover branch id from a
    // previous session is sent as x-branch-id and the server correctly
    // rejects it with 403 (root cause of the Main Outlet cashier 403s).
    if (branchCtxLoading) return;
    loadDashboardData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchCtxLoading]);

  // Realtime: refresh stats + recent orders without a page reload whenever
  // orders/payments change (e.g. a QR-table customer places an order).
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
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-gray-500">Sedang memuat…</p>
      </div>
    );
  }

  const revenue = Number(stats?.todayRevenue || 0);
  const inProgress =
    (stats?.pendingOrders || 0) + (stats?.processingOrders || 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {isOwner ? (
            <p className="mb-1 truncate text-[11px] font-semibold text-gray-400">
              {platform.appName}
              <span className="ml-1.5 font-normal">· {platform.tagline}</span>
            </p>
          ) : null}
          <h1 className="text-3xl font-bold">Ringkasan Hari Ini</h1>
          <p className="text-gray-500">
            Penjualan, pesanan, dan stok bahan toko Anda hari ini.
          </p>
        </div>
        <OrderScanner
          onScan={(num) => router.push(`/admin/orders/${num}`)}
          triggerLabel="Scan QR Pesanan"
        />
      </div>

      {/* Quick actions — the three things an owner does most often. */}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => router.push("/admin/orders/new")}>
          <Plus className="mr-2 h-4 w-4" />
          Buat Pesanan Kasir
        </Button>
        <Button variant="outline" onClick={() => router.push("/admin/menu")}>
          <UtensilsCrossed className="mr-2 h-4 w-4" />
          Tambah Menu Baru
        </Button>
        <Button variant="outline" onClick={() => router.push("/admin/reports")}>
          <BarChart3 className="mr-2 h-4 w-4" />
          Lihat Laporan
        </Button>
      </div>

      {statsError && (
        <DashboardErrorBanner error={statsError} onRetry={loadStats} />
      )}

      {/* The four numbers an owner checks first. */}
      {!statsError && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Penjualan Hari Ini
              </CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tabular-nums">
                Rp{revenue.toLocaleString("id-ID")}
              </div>
              <p className="mt-1 text-xs text-gray-500">
                {stats?.completedOrders || 0} pesanan selesai
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Jumlah Pesanan Hari Ini
              </CardTitle>
              <ShoppingCart className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tabular-nums">
                {stats?.todayOrders || 0}
              </div>
              <p className="mt-1 text-xs text-gray-500">
                {stats?.paidOrders || 0} sudah dibayar
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Pesanan Sedang Diproses
              </CardTitle>
              <ChefHat className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tabular-nums text-orange-600">
                {inProgress}
              </div>
              <p className="mt-1 text-xs text-gray-500">
                Menunggu konfirmasi atau sedang dimasak
              </p>
            </CardContent>
          </Card>

          <Link
            href="/admin/stock/ingredients"
            className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-2"
          >
            <Card className="h-full transition-colors group-hover:border-gray-300">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">
                  Bahan yang Hampir Habis
                </CardTitle>
                <Boxes className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold tabular-nums text-red-600">
                  {stockAlertCount ?? "—"}
                </div>
                <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                  Stok sudah kosong — klik untuk melihat daftar bahan
                  <ArrowRight className="h-3 w-3" />
                </p>
              </CardContent>
            </Card>
          </Link>
        </div>
      )}

      {/* Secondary numbers — available without competing with the four above. */}
      {!statsError && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs text-gray-500">Perlu Dikonfirmasi</p>
                <p className="text-xl font-semibold tabular-nums">
                  {stats?.pendingOrders || 0}
                </p>
              </div>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs text-gray-500">Siap Disajikan</p>
                <p className="text-xl font-semibold tabular-nums">
                  {stats?.readyOrders || 0}
                </p>
              </div>
              <Package className="h-4 w-4 text-muted-foreground" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs text-gray-500">Selesai Hari Ini</p>
                <p className="text-xl font-semibold tabular-nums">
                  {stats?.completedOrders || 0}
                </p>
              </div>
              <CheckCircle className="h-4 w-4 text-muted-foreground" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs text-gray-500">Belum Dibayar</p>
                <p className="text-xl font-semibold tabular-nums">
                  {stats?.pendingPayments || 0}
                </p>
              </div>
              <CreditCard className="h-4 w-4 text-muted-foreground" />
            </CardContent>
          </Card>
        </div>
      )}

      {/* Analytics — role-aware (kasir tidak melihat modal bahan/pembelian) */}
      <DashboardAnalytics />

      {/* Recent Orders */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Pesanan Terbaru</CardTitle>
          {ordersError && ordersError.retryable && (
            <Button variant="outline" size="sm" onClick={loadRecentOrders}>
              <RefreshCw className="h-4 w-4 mr-2" />
              Coba Lagi
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {ordersError ? (
            <div className="flex flex-col items-center justify-center py-6 space-y-3 text-center">
              <AlertCircle className="h-8 w-8 text-red-500" />
              <p className="text-sm text-gray-600">{ordersError.message}</p>
              {!ordersError.retryable && (
                <p className="text-xs text-gray-400">
                  Silakan pilih cabang yang sesuai dengan akun Anda, atau hubungi
                  pemilik usaha.
                </p>
              )}
              {ordersError.retryable && (
                <Button variant="outline" size="sm" onClick={loadRecentOrders}>
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Coba Lagi
                </Button>
              )}
            </div>
          ) : recentOrders.length === 0 ? (
            <p className="text-gray-500 text-center py-8">
              Belum ada pesanan
            </p>
          ) : (
            <div className="space-y-4">
              {recentOrders.map((order) => (
                <div
                  key={order.id}
                  className="flex items-center justify-between border-b pb-4 last:border-0"
                >
                  <div>
                    <p className="font-medium">{order.orderNumber}</p>
                    <p className="text-sm text-gray-500">
                      {order.customer.name || "Tamu"}
                      {order.table && ` • Meja ${order.table.number}`}
                      {order.branch &&
                        ` • ${order.branch.name || order.branch.code}`}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-medium">
                      Rp{Number(order.grandTotal).toLocaleString("id-ID")}
                    </p>
                    <p className="text-sm text-gray-500">
                      {ORDER_STATUS_LABEL[order.status] ?? order.status}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Reusable inline error banner for a dashboard section that failed to load.
 * Differentiates a hard 403 (do not retry, point the user to their branch)
 * from transient failures (429/5xx/network) that offer "Coba Lagi".
 */
function DashboardErrorBanner({
  error,
  onRetry,
}: {
  error: NormalizedApiError;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-red-200 bg-red-50 px-4 py-6 space-y-3 text-center">
      <AlertCircle className="h-8 w-8 text-red-500" />
      <p className="text-sm text-gray-700">{error.message}</p>
      {error.retryable ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="h-4 w-4 mr-2" />
          Coba Lagi
        </Button>
      ) : (
        <p className="text-xs text-gray-400">
          Silakan pilih cabang yang sesuai dengan akun Anda, atau hubungi pemilik
          usaha.
        </p>
      )}
    </div>
  );
}
