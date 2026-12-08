"use client";

import { useCallback, useEffect, useState } from "react";
import { orderService, type Order } from "@/services/order.service";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import { useBranchContext } from "@/hooks/use-branch-context";
import {
  normalizeApiError,
  isUnauthorized,
  type NormalizedApiError,
} from "@/lib/api-error-handler";
import { KitchenBoard } from "@/components/admin/kitchen/kitchen-board";
import { Loader2, AlertCircle, RefreshCw, ChefHat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, StatusBadge } from "@/components/ui/saas-surface";

// ============================================================
// Pesanan yang masih berjalan di dapur.
// ============================================================

const KDS_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "READY"] as const;
const KDS_STATUS_FILTER = KDS_STATUSES.join(",");

/** Local tick for the wait badges; the real clock stays server-based. */
const TICK_MS = 15_000;

export default function KitchenPage() {
  const { isLoading: branchCtxLoading } = useBranchContext();

  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<NormalizedApiError | null>(null);
  // Server clock − device clock. wait duration = (Date.now() + offset) − createdAt,
  // so a tablet with a wrong clock cannot distort the wait time.
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const loadOrders = useCallback(async () => {
    setError(null);
    try {
      // Active statuses are filtered AND sorted (oldest first) in SQL — the
      // kitchen board never receives finished/cancelled orders.
      const result = await orderService.getOrders({
        limit: 100,
        statuses: KDS_STATUS_FILTER,
        sort: "oldest",
      });
      if (result.serverTime) {
        const parsed = Date.parse(result.serverTime);
        if (!Number.isNaN(parsed)) setServerOffsetMs(parsed - Date.now());
      }
      setOrders(
        result.items.filter(
          (order) =>
            (KDS_STATUSES as readonly string[]).includes(order.status) &&
            !order.fullyRefunded
        )
      );
    } catch (err) {
      if (isUnauthorized(err)) return;
      console.error("Failed to load kitchen orders:", err);
      setError(normalizeApiError(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (branchCtxLoading) return;
    loadOrders();
  }, [branchCtxLoading, loadOrders]);

  useRealtimeListener(
    [
      REALTIME_EVENT_TYPES.ORDER_CREATED,
      REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      REALTIME_EVENT_TYPES.REFUND_DECIDED,
      REALTIME_EVENT_TYPES.OFFLINE_POLL,
    ],
    () => {
      if (!isLoading) loadOrders();
    },
    1000
  );

  if (isLoading) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-600" />
        <p className="text-sm text-slate-500">Memuat pesanan dapur…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-3 rounded-2xl border border-rose-200 bg-rose-50/60 text-center">
        <AlertCircle className="h-10 w-10 text-rose-400" />
        <p className="text-sm font-medium text-rose-900">{error.message}</p>
        {error.retryable ? (
          <Button variant="outline" size="sm" onClick={loadOrders}>
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Coba Lagi
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-11rem)] min-h-[520px] flex-col gap-3">
      <PageHeader
        eyebrow="Operasional Harian"
        title="Layar Dapur"
        description="Pesanan yang perlu dimasak dan disajikan. Tekan tombol besar di setiap pesanan setelah selesai."
        actions={
          <>
            <StatusBadge
              label={`${orders.length} pesanan aktif`}
              tone={orders.length > 0 ? "warning" : "success"}
            />
            <Button variant="outline" onClick={loadOrders}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Muat Ulang
            </Button>
          </>
        }
      />

      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-50/60 px-3 py-2 text-xs text-emerald-800 ring-1 ring-emerald-100">
        <ChefHat className="h-3.5 w-3.5" />
        Layar ini diperbarui otomatis setiap ada pesanan baru — tidak perlu
        menyegarkan halaman.
      </div>

      <div className="min-h-0 flex-1">
        <KitchenBoard
          orders={orders}
          nowMs={nowMs + serverOffsetMs}
          onActionDone={loadOrders}
        />
      </div>
    </div>
  );
}
