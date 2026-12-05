"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { orderService, type Order } from "@/services/order.service";
import { paymentService } from "@/services/payment.service";
import { OrderScanner } from "@/components/admin/order-scanner";
import { toast } from "sonner";
import { AlertCircle, RefreshCw, Plus, ShoppingCart } from "lucide-react";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import { useBranchContext } from "@/hooks/use-branch-context";
import {
  normalizeApiError,
  getErrorMessage,
  isUnauthorized,
  isShiftNotOpen,
  type NormalizedApiError,
} from "@/lib/api-error-handler";
import { notifyShiftNotOpen } from "@/lib/notify-shift";
import type { OrderStatusValue } from "@/lib/order-status";
import { Button } from "@/components/ui/button";
import { OrderSummary } from "@/components/admin/orders/order-summary";
import { OrderFilters } from "@/components/admin/orders/order-filters";
import { OrderCard } from "@/components/admin/orders/order-card";
import { OrderDetail } from "@/components/admin/orders/order-detail";
import { PrintBillDialog } from "@/components/admin/orders/print-bill-dialog";
import {
  OrderCardSkeleton,
  OrderSummarySkeleton,
} from "@/components/admin/orders/order-skeleton";
import {
  EmptyStateCard,
  FilterToolbar,
  PageHeader,
  PageStack,
} from "@/components/ui/saas-surface";

const AUTO_PRINT_STORAGE_KEY = "restaurant-auto-printed-orders";

function wasOrderAutoPrinted(orderId: string) {
  try {
    const ids = JSON.parse(window.localStorage.getItem(AUTO_PRINT_STORAGE_KEY) || "[]");
    return Array.isArray(ids) && ids.includes(orderId);
  } catch {
    return false;
  }
}

function rememberAutoPrintedOrder(orderId: string) {
  try {
    const stored = JSON.parse(window.localStorage.getItem(AUTO_PRINT_STORAGE_KEY) || "[]");
    const ids = Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
    window.localStorage.setItem(
      AUTO_PRINT_STORAGE_KEY,
      JSON.stringify([...ids.filter((id) => id !== orderId), orderId].slice(-300))
    );
  } catch {
    // Printing still proceeds if browser storage is unavailable.
  }
}

export default function OrdersPage() {
  const router = useRouter();
  const { isLoading: branchCtxLoading } = useBranchContext();

  // Data state
  const [orders, setOrders] = useState<Order[]>([]);
  const [stats, setStats] = useState<{
    pendingOrders: number;
    processingOrders: number;
    readyOrders: number;
    todayOrders: number;
  } | null>(null);

  // UI state
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<NormalizedApiError | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  // Filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");

  // Detail drawer state
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [autoPrintOrder, setAutoPrintOrder] = useState<Order | null>(null);

  // ============================================================
  // Data Loading
  // ============================================================

  const loadOrders = useCallback(
    async (showRefresh = false) => {
      if (showRefresh) setIsRefreshing(true);
      setError(null);

      try {
        const [ordersResult, statsResult] = await Promise.all([
          orderService.getOrders({
            status: statusFilter === "all" ? undefined : statusFilter,
            search: search || undefined,
          }),
          orderService.getDashboardStats(),
        ]);

        let filteredOrders = ordersResult.items;

        // Client-side filter by order type
        if (typeFilter !== "all") {
          filteredOrders = filteredOrders.filter(
            (o) => o.orderType === typeFilter
          );
        }

        setOrders(filteredOrders);
        setStats(statsResult);
      } catch (err) {
        if (isUnauthorized(err)) return; // 401 handled by the axios interceptor
        console.error("Failed to load orders:", err);
        setError(normalizeApiError(err));
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [statusFilter, search, typeFilter]
  );

  useEffect(() => {
    // Wait for branch context so a stale admin_branch_id is cleared before
    // firing scoped order requests (Main Outlet cashier 403 root cause).
    if (branchCtxLoading) return;
    loadOrders();
  }, [branchCtxLoading, loadOrders]);

  // ============================================================
  // Realtime updates (no page refresh)
  // ============================================================
  useRealtimeListener(
    [
      REALTIME_EVENT_TYPES.ORDER_CREATED,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.PAYMENT_CREATED,
      REALTIME_EVENT_TYPES.PAYMENT_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.OFFLINE_POLL,
    ],
    (evt) => {
      const orderId = evt.data?.orderId as string | undefined;
      const isPaidEvent =
        evt.data?.status === "PAID" &&
        (evt.type === REALTIME_EVENT_TYPES.PAYMENT_STATUS_CHANGED ||
          evt.type === REALTIME_EVENT_TYPES.PAYMENT_CREATED ||
          evt.type === REALTIME_EVENT_TYPES.OFFLINE_POLL);
      if (orderId && isPaidEvent) {
        if (!wasOrderAutoPrinted(orderId)) {
          void orderService
            .getOrder(orderId)
            .then((freshOrder) => {
              if (freshOrder.paymentStatus !== "PAID") return;
              rememberAutoPrintedOrder(orderId);
              setAutoPrintOrder(freshOrder);
            })
            .catch((error) => {
              console.error("Failed to load paid order for automatic bill:", error);
              toast.error("Pembayaran berhasil, tetapi bill otomatis gagal dimuat");
            });
        }
      }
      // Keep an open detail sheet live without waiting for the refetch.
      if (orderId) {
        setSelectedOrder((prev) => {
          if (!prev || prev.id !== orderId) return prev;
          const next = { ...prev };
          if (
            evt.type === REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED &&
            evt.data?.toStatus
          ) {
            next.status = String(evt.data.toStatus) as Order["status"];
          }
          if (
            (evt.type === REALTIME_EVENT_TYPES.PAYMENT_STATUS_CHANGED ||
              evt.type === REALTIME_EVENT_TYPES.PAYMENT_CREATED) &&
            evt.data?.status
          ) {
            next.paymentStatus = String(
              evt.data.status
            ) as Order["paymentStatus"];
          }
          return next;
        });
      }
      if (!isLoading) loadOrders();
    }
  );

  // ============================================================
  // Handlers
  // ============================================================

  const handleSearchSubmit = () => {
    loadOrders();
  };

  const handleStatusChange = (value: string) => {
    setStatusFilter(value);
  };

  const handleTypeChange = (value: string) => {
    setTypeFilter(value);
  };

  const handleDetail = (order: Order) => {
    setSelectedOrder(order);
    setIsDetailOpen(true);
  };

  const handleAutoPrintOpenChange = useCallback((open: boolean) => {
    if (!open) setAutoPrintOrder(null);
  }, []);

  const handleStatusUpdate = async (
    orderId: string,
    status: OrderStatusValue
  ) => {
    setIsUpdating(true);
    try {
      const result = await orderService.updateOrderStatus(orderId, status);
      toast.success("Status pesanan berhasil diupdate");
      if (result.whatsappTriggered) {
        toast.info("Notifikasi WhatsApp dikirim ke pelanggan");
      }
      loadOrders();
    } catch (err) {
      console.error("Failed to update order status:", err);
      // Surface the server's reason (e.g. ingredient shortage / missing recipe)
      // so the cashier knows WHY completion was rejected.
      toast.error(getErrorMessage(err) || "Gagal mengupdate status pesanan");
    } finally {
      setIsUpdating(false);
    }
  };

  /** Quick card action — cashier collects exact KASIR payment (never twice). */
  const handleMarkPaid = async (paymentId: string, orderId: string) => {
    setIsUpdating(true);
    try {
      await paymentService.markCashierPaymentPaid(paymentId);
      toast.success("Pembayaran kasir berhasil ditandai lunas");
      await loadOrders();
      // Refresh the open detail sheet with the freshest order too.
      const fresh = await orderService.getOrder(orderId);
      setSelectedOrder(fresh);
    } catch (err) {
      console.error("Failed to mark cashier payment paid:", err);
      // Missing open shift is the actionable "Shift belum dibuka" toast, not a
      // generic failure. The payment stays UNPAID in the DB.
      if (isShiftNotOpen(err)) {
        notifyShiftNotOpen();
        return;
      }
      toast.error("Gagal menandai pembayaran kasir");
    } finally {
      setIsUpdating(false);
    }
  };

  /** Cashier payment form completed in the detail sheet → refresh data. */
  const handleCashierCompleted = async (paymentId: string, orderId: string) => {
    setIsUpdating(true);
    try {
      toast.success("Pembayaran kasir berhasil");
      await loadOrders();
      const fresh = await orderService.getOrder(orderId);
      setSelectedOrder(fresh);
    } catch (err) {
      console.error("Failed to refresh after cashier payment:", err);
    } finally {
      setIsUpdating(false);
    }
  };

  // ============================================================
  // Loading State
  // ============================================================

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">Pesanan</h1>
          <p className="text-muted-foreground">Kelola pesanan restoran</p>
        </div>
        <OrderSummarySkeleton />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <OrderCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  // ============================================================
  // Error State
  // ============================================================

  if (error) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">Pesanan</h1>
          <p className="text-muted-foreground">Kelola pesanan restoran</p>
        </div>
        <div className="flex flex-col items-center justify-center py-16 space-y-4">
          <AlertCircle className="h-12 w-12 text-destructive" />
          <p className="text-lg font-medium">{error.message}</p>
          {!error.retryable && (
            <p className="text-sm text-muted-foreground max-w-md text-center">
              Silakan pilih cabang yang sesuai dengan akun Anda, atau hubungi admin.
            </p>
          )}
          {error.retryable && (
            <Button onClick={() => loadOrders()} variant="outline">
              <RefreshCw className="h-4 w-4 mr-2" />
              Coba Lagi
            </Button>
          )}
        </div>
      </div>
    );
  }

  // ============================================================
  // Empty State
  // ============================================================

  const hasOrders = orders.length > 0;
  const hasActiveFilters =
    statusFilter !== "all" || typeFilter !== "all" || search !== "";

  // ============================================================
  // Render
  // ============================================================

  return (
    <PageStack>
      <PageHeader
        eyebrow="Operasional Harian"
        title="Daftar Pesanan"
        description="Pantau pesanan yang masuk, sedang dibuat, dan siap disajikan — semuanya di satu tempat."
        actions={
          <>
            <OrderScanner
              onScan={(num) => router.push(`/admin/orders/${num}`)}
              triggerLabel="Scan QR Pesanan"
            />
            <Button
              onClick={() => router.push("/admin/orders/new")}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Buat Pesanan
            </Button>
            <Button
              variant="outline"
              onClick={() => loadOrders(true)}
              disabled={isRefreshing}
            >
              <RefreshCw
                className={`mr-1.5 h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
              />
              Muat Ulang
            </Button>
          </>
        }
      />

      {/* Summary Cards */}
      {stats && (
        <OrderSummary
          pending={stats.pendingOrders}
          processing={stats.processingOrders}
          ready={stats.readyOrders}
          todayTotal={stats.todayOrders}
        />
      )}

      {/* Filters */}
      <FilterToolbar>
        <OrderFilters
          search={search}
          statusFilter={statusFilter}
          typeFilter={typeFilter}
          onSearchChange={setSearch}
          onSearchSubmit={handleSearchSubmit}
          onStatusChange={handleStatusChange}
          onTypeChange={handleTypeChange}
        />
      </FilterToolbar>

      {/* Order Cards Grid */}
      {!hasOrders ? (
        <EmptyStateCard
          icon={ShoppingCart}
          title={
            hasActiveFilters
              ? "Tidak ada pesanan yang cocok"
              : "Belum ada pesanan"
          }
          description={
            hasActiveFilters
              ? "Coba ubah kata pencarian atau filter status dan tipe pesanan."
              : "Pesanan dari kasir maupun QR meja akan muncul di sini begitu masuk."
          }
          action={
            hasActiveFilters ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setTypeFilter("all");
                }}
              >
                Hapus Filter
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => router.push("/admin/orders/new")}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Buat Pesanan Pertama
              </Button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {orders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onDetail={handleDetail}
              onStatusChange={handleStatusUpdate}
              onMarkPaid={handleMarkPaid}
              isUpdating={isUpdating}
            />
          ))}
        </div>
      )}

      {/* Detail Drawer */}
      <OrderDetail
        order={selectedOrder}
        open={isDetailOpen}
        onOpenChange={setIsDetailOpen}
        onCashierCompleted={handleCashierCompleted}
        onActionDone={async () => {
          await loadOrders();
          if (selectedOrder) {
            try {
              const fresh = await orderService.getOrder(selectedOrder.id);
              setSelectedOrder(fresh);
            } catch {
              // Order may have been cancelled — keep the stale copy.
            }
          }
        }}
      />

      <PrintBillDialog
        order={autoPrintOrder}
        open={!!autoPrintOrder}
        autoPrint
        onOpenChange={handleAutoPrintOpenChange}
      />
    </PageStack>
  );
}
