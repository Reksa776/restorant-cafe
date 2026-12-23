"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Check,
  Clock,
  ChefHat,
  Package,
  CheckCircle,
  CreditCard,
  Loader2,
  Table2,
  Users,
  Truck,
  Phone,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/axios";
import { QrCodeDisplay } from "@/components/qr-code-display";
import { StatusBadge } from "@/components/ui/saas-surface";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import type { RealtimeEvent } from "@/lib/realtime/types";
import { courierServiceLabel } from "@/lib/delivery";

// ============================================================
// Types
// ============================================================

interface CustomizationSnapshot {
  productName: string;
  basePrice: number;
  selections: Array<{
    groupId: string;
    groupName: string;
    optionId: string;
    optionName: string;
    priceAdjustment: number;
  }>;
  addons: Array<{
    addonId: string;
    name: string;
    price: number;
    quantity: number;
  }>;
  notes: string | null;
}

interface OrderData {
  orderNumber: string;
  status: string;
  paymentStatus: string;
  orderType: string;
  grandTotal: string;
  subtotal: string;
  tax: string;
  serviceCharge: string;
  discount: string;
  deliveryFee?: number | string;
  deliveryAddress?: string | null;
  deliveryNotes?: string | null;
  visitorCount: number | null;
  notes?: string;
  createdAt: string;
  shipment?: {
    provider: string;
    courierCode: string;
    serviceType: string;
    status: string;
    fee: number;
    waybillId: string | null;
    driverName: string | null;
    driverPhone: string | null;
    driverPlate: string | null;
    trackingUrl: string | null;
  } | null;
  customer: { name?: string; phone?: string };
  table?: { number: number; name: string };
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: string;
    totalPrice: string;
    notes?: string;
    customizations?: CustomizationSnapshot;
  }>;
  payments?: Array<{
    id: string;
    method: string | null;
    provider: string | null;
    status: string;
    amount: string;
    paymentUrl?: string | null;
    paidAt?: string | null;
  }>;
  statusHistory: Array<{
    status: string;
    notes?: string;
    createdAt: string;
  }>;
}

// ============================================================
// Status Config
// ============================================================

const SHIPMENT_STATUS_META: Record<
  string,
  { label: string; cls: string }
> = {
  PENDING: { label: "Menunggu Kurir", cls: "bg-slate-100 text-slate-600" },
  ALLOCATING: { label: "Mencari Driver", cls: "bg-amber-100 text-amber-700" },
  PICKING_UP: { label: "Driver Menuju Outlet", cls: "bg-blue-100 text-blue-700" },
  IN_DELIVERY: { label: "Sedang Diantar", cls: "bg-indigo-100 text-indigo-700" },
  DELIVERED: { label: "Terkirim", cls: "bg-emerald-100 text-emerald-700" },
  CANCELLED: { label: "Dibatalkan", cls: "bg-rose-100 text-rose-700" },
  FAILED: { label: "Gagal Memanggil Driver", cls: "bg-rose-100 text-rose-700" },
  CANCEL_FAILED: { label: "Menunggu Tindak Lanjut", cls: "bg-amber-100 text-amber-800" },
  ON_HOLD: { label: "Ditahan Kurir", cls: "bg-amber-100 text-amber-800" },
  RETURNING: { label: "Dikembalikan ke Outlet", cls: "bg-orange-100 text-orange-800" },
  RETURNED: { label: "Dikembalikan", cls: "bg-slate-100 text-slate-700" },
  DISPOSED: { label: "Tidak Dapat Diantar", cls: "bg-slate-100 text-slate-700" },
};

const STATUS_STEPS = [
  { key: "PENDING", label: "Pesanan Diterima", icon: Clock },
  { key: "CONFIRMED", label: "Pesanan Diproses", icon: Check },
  { key: "PROCESSING", label: "Sedang Dimasak", icon: ChefHat },
  { key: "READY", label: "Siap Disajikan / Diambil", icon: Package },
  { key: "COMPLETED", label: "Selesai", icon: CheckCircle },
];

/**
 * Customer-facing copy for an order status transition (live SSE toast).
 * Returns null when no toast should be shown (no-op / unknown target).
 */
function statusTransitionMessage(
  orderType: string,
  fromStatus: string,
  toStatus: string
): string | null {
  if (!toStatus || toStatus === fromStatus) return null;
  switch (toStatus) {
    case "CONFIRMED":
      return "Pesanan telah dikonfirmasi";
    case "PROCESSING":
      return "Pesanan sedang diproses oleh dapur";
    case "READY":
      return orderType === "DELIVERY"
        ? "Pesanan siap diantar"
        : "Pesanan siap diambil";
    case "COMPLETED":
      return "Pesanan telah selesai";
    case "CANCELLED":
      return "Pesanan dibatalkan";
    default:
      return null;
  }
}

// ============================================================
// Component
// ============================================================

export default function OrderTrackingPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const router = useRouter();
  const [order, setOrder] = useState<OrderData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPaying, setIsPaying] = useState(false);

  // Resolved order number (params is a Promise in the App Router).
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  // Becomes true after the first successful load — the SSE stream is only
  // opened for a real order (an unknown order just shows the not-found UI).
  const [orderReady, setOrderReady] = useState(false);

  // Latest-value refs so the realtime handlers never act on stale state
  // without forcing the SSE stream to re-subscribe.
  const orderRef = useRef<OrderData | null>(null);
  const loadOrderRef = useRef<() => Promise<void>>(async () => {});
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Declared before the effects that reference it and always reached through
  // `loadOrderRef`, so the polling interval below can never close over a stale
  // loader (the ref is refreshed on every render right here).
  const loadOrder = async () => {
    try {
      const { orderNumber } = await params;
      const res = await api.get(`/public/orders/${orderNumber}`);
      setOrder(res.data.data);
      setOrderReady(true);
    } catch (error) {
      console.error("Failed to load order:", error);
      // Use the latest order (ref) — a transient error must not toast
      // "not found" while a previously loaded order is on screen.
      if (!orderRef.current) {
        toast.error("Pesanan tidak ditemukan");
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    orderRef.current = order;
  });
  useEffect(() => {
    loadOrderRef.current = loadOrder;
  });

  // Resolve the order number from the route params exactly once.
  useEffect(() => {
    let cancelled = false;
    params.then(({ orderNumber: num }) => {
      if (!cancelled) setOrderNumber(num);
    });
    return () => {
      cancelled = true;
    };
  }, [params]);

  useEffect(() => {
    loadOrderRef.current();
    // Poll for status updates every 10 seconds — stays as the offline
    // fallback; live updates arrive over the SSE stream below. Going through
    // the ref keeps the interval on the latest loader without re-subscribing.
    const interval = setInterval(() => loadOrderRef.current(), 10000);
    return () => clearInterval(interval);
  }, []);

  // ============================================================
  // Realtime (SSE) — admin status/payment changes reach this page
  // without a refresh. Server filters the stream to this order only.
  // ============================================================
  useEffect(() => {
    if (!orderNumber || !orderReady) return;

    const seenIds = new Set<string>();

    // Debounced authoritative refetch (picks up statusHistory/payments that
    // events intentionally do not carry). Also serves as the reconnect sync.
    const scheduleRefetch = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        loadOrderRef.current();
      }, 800);
    };

    const es = new EventSource(`/api/public/orders/${orderNumber}/stream`);

    es.onopen = () => {
      // First connect or automatic reconnect — reconcile anything missed
      // while the stream was down.
      scheduleRefetch();
    };

    es.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as RealtimeEvent;
        if (!event || typeof event.type !== "string") return;

        // De-duplicate repeated deliveries of the same event.
        if (event.id) {
          if (seenIds.has(event.id)) return;
          seenIds.add(event.id);
          if (seenIds.size > 400) {
            // Drop the oldest half to keep memory bounded.
            const toRemove = [...seenIds].slice(0, 200);
            toRemove.forEach((id) => seenIds.delete(id));
          }
        }

        const data = event.data ?? {};
        // Never touch another order's view (belt & braces — the stream is
        // already server-filtered to this order number).
        if (
          data.orderNumber !== undefined &&
          String(data.orderNumber) !== orderNumber
        ) {
          return;
        }

        if (
          event.type === REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED
        ) {
          const toStatus = String(data.toStatus ?? "");
          const fromStatus = String(data.fromStatus ?? "");
          if (!toStatus) return;

          // Patch the local state immediately — no wait for the refetch.
          setOrder((prev) =>
            prev ? { ...prev, status: toStatus } : prev
          );

          const message = statusTransitionMessage(
            orderRef.current?.orderType || "DINE_IN",
            fromStatus,
            toStatus
          );
          if (message) {
            toast.success(message, {
              duration: 4000,
            });
          }
          scheduleRefetch();
          return;
        }

        if (
          event.type === REALTIME_EVENT_TYPES.PAYMENT_STATUS_CHANGED ||
          event.type === REALTIME_EVENT_TYPES.PAYMENT_UPDATED ||
          event.type === REALTIME_EVENT_TYPES.PAYMENT_CREATED
        ) {
          const paymentStatus = String(data.status ?? "");
          if (!paymentStatus) return;
          // Patch payment state live (UNPAID → PAID etc.).
          setOrder((prev) =>
            prev ? { ...prev, paymentStatus } : prev
          );
          scheduleRefetch();
          return;
        }

        // ORDER_UPDATED or anything else → light authoritative refetch.
        scheduleRefetch();
      } catch {
        // Ignore malformed frames.
      }
    };

    // es.onerror: the browser auto-reconnects with native backoff; the 10s
    // polling interval above stays as an extra safety net.

    return () => {
      es.close();
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [orderNumber, orderReady]);

  /**
   * Create a payment with an explicit method. DINE-IN orders may pay online
   * (QRIS) or create the UNPAID cashier payment. TAKEAWAY/DELIVERY never use
   * this helper — they keep the legacy gateway flow below.
   */
  const handleCreatePayment = async (method: "QRIS" | "KASIR") => {
    if (!order) return;
    setIsPaying(true);
    try {
      await api.post("/public/payments", {
        orderNumber: order.orderNumber,
        method,
      });
      if (method === "KASIR") {
        toast.success("Silakan lakukan pembayaran di kasir.");
        await loadOrder();
      } else {
        // QRIS — the customer pays on the app's own payment page, not on
        // the raw gateway page.
        router.push(`/payment/${order.orderNumber}`);
        return;
      }
    } catch (error) {
      const serverMessage = (
        error as { response?: { data?: { message?: string } } }
      )?.response?.data?.message;
      const message =
        serverMessage ||
        (method === "KASIR"
          ? "Gagal mencatat pembayaran kasir"
          : "Gagal membuat pembayaran QRIS");
      toast.error(message);
    } finally {
      setIsPaying(false);
    }
  };

  // Legacy pay-again (failed/expired gateway payment). DINE-IN retries via
  // QRIS; TAKEAWAY/DELIVERY keep the original no-method gateway request.
  const handlePayNow = async () => {
    if (!order) return;
    setIsPaying(true);
    try {
      const res = await api.post("/public/payments", {
        orderNumber: order.orderNumber,
        method: order.orderType === "DINE_IN" ? "QRIS" : undefined,
      });
      if (order.orderType === "DINE_IN") {
        // DINE-IN retries on the app's own QRIS payment page.
        router.push(`/payment/${order.orderNumber}`);
        return;
      }
      const paymentUrl = res.data.data.paymentUrl;
      if (paymentUrl) {
        window.location.href = paymentUrl;
      }
    } catch (error) {
      const serverMessage = (
        error as { response?: { data?: { message?: string } } }
      )?.response?.data?.message;
      const message =
        serverMessage ||
        (error instanceof Error ? error.message : "Gagal membuat pembayaran");
      toast.error(message);
    } finally {
      setIsPaying(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-slate-500">Memuat pesanan...</p>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="flex flex-col items-center justify-center h-64 space-y-4">
        <p className="text-slate-500 text-lg">Pesanan tidak ditemukan</p>
        <Link
          href="/menu"
          className="bg-brand-primary text-brand-primary-foreground px-6 py-2 rounded-lg font-medium hover:bg-brand-primary/90 transition-colors"
        >
          Kembali ke Menu
        </Link>
      </div>
    );
  }

  const currentStepIndex = STATUS_STEPS.findIndex(
    (s) => s.key === order.status
  );
  const isCancelled = order.status === "CANCELLED";
  const orderStatusLabel = isCancelled
    ? "Dibatalkan"
    : (STATUS_STEPS[currentStepIndex]?.label ?? "Menunggu Konfirmasi");
  const orderStatusTone: "success" | "info" | "warning" | "danger" = isCancelled
    ? "danger"
    : order.status === "COMPLETED"
      ? "success"
      : order.status === "READY"
        ? "info"
        : "warning";
  const paymentStatus = order.paymentStatus || "UNPAID";
  const isPaid = paymentStatus === "PAID";
  const isPaymentPending = paymentStatus === "PENDING";
  const isPaymentFailed =
    paymentStatus === "FAILED" || paymentStatus === "EXPIRED";
  const isDineIn = order.orderType === "DINE_IN";

  // Latest payment row (method + state) drives the payment guidance box.
  const latestPayment =
    order.payments && order.payments.length > 0 ? order.payments[0] : null;
  const paymentMethod = latestPayment?.method || null;
  const isCashierPayment = paymentMethod === "KASIR";
  // Cashier intent pending collection (either chosen at checkout or switched
  // from an expired/failed QRIS on the same order).
  const isCashierPending =
    isCashierPayment && latestPayment?.status === "UNPAID";
  const paymentMethodLabel =
    paymentMethod === "KASIR"
      ? "Kasir"
      : paymentMethod === "QRIS"
        ? "QRIS"
        : paymentMethod || null;
  // DINE-IN order, not paid yet, no live payment row → offer QRIS / Kasir.
  const showPaymentChoices =
    isDineIn && !isPaid && !latestPayment;

  let paymentMessage = "Menunggu Pembayaran";
  if (isPaid) {
    paymentMessage = "✓ Pembayaran berhasil";
  } else if (isPaymentFailed) {
    paymentMessage = "Pembayaran gagal";
  } else if (isPaymentPending) {
    paymentMessage = "Menunggu Pembayaran";
  } else if (isCashierPayment) {
    paymentMessage = "Silakan lakukan pembayaran di kasir.";
  }

  return (
    <div className="space-y-6">
      {/* Success Header */}
      <div className="text-center py-4">
        <div className="text-4xl mb-2">
          {isCancelled ? "❌" : currentStepIndex >= 3 ? "✅" : "⏳"}
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {isCancelled ? "Pesanan Dibatalkan" : "Pesanan Dibuat!"}
        </h1>
        <div className="mt-2 flex justify-center">
          <StatusBadge label={orderStatusLabel} tone={orderStatusTone} />
        </div>
        {!isCancelled && (
          <p className="text-slate-500 mt-1">Terima kasih telah memesan</p>
        )}
      </div>

      {/* Payment Status */}
      <div
        className={`rounded-lg p-4 space-y-3 ${
          isPaid
            ? "bg-emerald-50 border border-emerald-200"
            : isPaymentFailed
              ? "bg-rose-50 border border-rose-200"
              : "bg-amber-50 border border-amber-200"
        }`}
      >
        <div className="flex items-center gap-3">
          <CreditCard
            className={`h-5 w-5 ${
              isPaid
                ? "text-emerald-600"
                : isPaymentFailed
                  ? "text-rose-600"
                  : "text-amber-600"
            }`}
          />
          <div className="flex-1">
            <p
              className={`text-sm font-medium ${
                isPaid
                  ? "text-emerald-800"
                  : isPaymentFailed
                    ? "text-rose-800"
                    : "text-amber-800"
              }`}
            >
              {paymentMessage}
            </p>
            {!isPaid && (
              <p className="text-xs text-slate-500 mt-0.5">
                Total: Rp{Number(order.grandTotal).toLocaleString("id-ID")}
              </p>
            )}
            {isPaid && paymentMethodLabel && (
              <p className="text-xs text-emerald-700 mt-0.5">
                Dibayar dengan {paymentMethodLabel}
              </p>
            )}
          </div>
          {isPaymentFailed && (
            <button
              onClick={handlePayNow}
              disabled={isPaying}
              className="bg-brand-primary text-brand-primary-foreground text-xs font-medium px-3 py-1.5 rounded-lg hover:bg-brand-primary/90 transition-colors disabled:opacity-50 flex items-center gap-1"
            >
              {isPaying ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : null}
              Bayar Lagi
            </button>
          )}
          {isPaymentPending && isDineIn && (
            <button
              onClick={() => router.push(`/payment/${order.orderNumber}`)}
              className="bg-brand-primary text-brand-primary-foreground text-xs font-medium px-3 py-1.5 rounded-lg hover:bg-brand-primary/90 transition-colors flex items-center gap-1"
            >
              Bayar Sekarang
            </button>
          )}
        </div>

        {/* Cashier pending — show the order number the customer must give to
            the cashier (covers both direct KASIR and QRIS→KASIR fallback). */}
        {isCashierPending && (
          <div className="bg-white/70 border border-amber-200 rounded-lg px-4 py-3 space-y-0.5">
            <p className="text-xs text-slate-500">Nomor Pesanan</p>
            <p className="text-base font-bold font-mono">
              {order.orderNumber}
            </p>
            <p className="text-xs text-slate-500">
              Tunjukkan nomor pesanan ini kepada kasir.
            </p>
          </div>
        )}

        {/* Order QR — every order carries its order number as a scannable QR
            so the cashier can open the payment page instantly. */}
        {!isCancelled && (
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 flex items-center gap-4">
            <QrCodeDisplay
              value={order.orderNumber}
              size={132}
              ariaLabel={`QR pesanan ${order.orderNumber}`}
            />
            <div className="space-y-0.5 min-w-0">
              <p className="text-sm font-semibold">QR Pesanan</p>
              <p className="text-xs text-slate-500">
                Tunjukkan QR ini ke kasir saat melakukan pembayaran di tempat.
              </p>
              <p className="text-sm font-mono font-semibold">
                {order.orderNumber}
              </p>
            </div>
          </div>
        )}

        {/* DINE-IN with no live payment yet → QRIS or Kasir */}
        {showPaymentChoices && (
          <div className="flex gap-2 pt-1">
            <button
              onClick={() => handleCreatePayment("QRIS")}
              disabled={isPaying}
              className="flex-1 bg-brand-primary text-brand-primary-foreground text-xs font-medium px-3 py-2 rounded-lg hover:bg-brand-primary/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-1"
            >
              {isPaying ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : null}
              Bayar QRIS
            </button>
            <button
              onClick={() => handleCreatePayment("KASIR")}
              disabled={isPaying}
              className="flex-1 border border-slate-300 bg-white text-slate-700 text-xs font-medium px-3 py-2 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 flex items-center justify-center gap-1"
            >
              Bayar di Kasir
            </button>
          </div>
        )}
      </div>

      {/* Order Info Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-4">
        <div className="flex justify-between items-start">
          <div>
            <p className="text-sm text-slate-500">Nomor Pesanan</p>
            <p className="font-bold text-lg">{order.orderNumber}</p>
          </div>
          <div className="text-right">
            <p className="text-sm text-slate-500">Tipe</p>
            <p className="font-medium">
              {order.orderType === "DINE_IN"
                ? "Dine In"
                : order.orderType === "TAKEAWAY"
                  ? "Takeaway"
                  : "Delivery"}
            </p>
          </div>
        </div>

        {order.table && (
          <div className="flex items-center gap-2">
            <Table2 className="h-4 w-4 text-slate-500" />
            <div>
              <p className="text-sm text-slate-500">Meja</p>
              <p className="font-medium">{order.table.name}</p>
            </div>
          </div>
        )}

        {order.visitorCount && (
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-500" />
            <div>
              <p className="text-sm text-slate-500">Pengunjung</p>
              <p className="font-medium">{order.visitorCount} orang</p>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <p className="text-sm text-slate-500">Atas Nama</p>
          <p className="font-medium">{order.customer?.name || "Guest"}</p>
        </div>
      </div>

      {/* Delivery / courier tracking */}
      {order.orderType === "DELIVERY" && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-slate-500" />
              <h2 className="font-medium">Pengiriman</h2>
            </div>
            {order.shipment && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  SHIPMENT_STATUS_META[order.shipment.status]?.cls ||
                  "bg-slate-100 text-slate-600"
                }`}
              >
                {SHIPMENT_STATUS_META[order.shipment.status]?.label ||
                  order.shipment.status}
              </span>
            )}
          </div>

          {order.deliveryAddress && (
            <div>
              <p className="text-xs text-slate-500">Alamat Antar</p>
              <p className="text-sm text-slate-700 whitespace-pre-line">
                {order.deliveryAddress}
              </p>
            </div>
          )}

          {order.shipment ? (
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Kurir</span>
                <span className="font-medium">
                  {courierServiceLabel(
                    order.shipment.courierCode,
                    order.shipment.serviceType
                  )}
                </span>
              </div>

              {order.shipment.driverName && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Driver</span>
                  <span className="font-medium">
                    {order.shipment.driverName}
                    {order.shipment.driverPlate
                      ? ` · ${order.shipment.driverPlate}`
                      : ""}
                  </span>
                </div>
              )}

              {order.shipment.driverPhone && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Telepon Driver</span>
                  <a
                    href={`tel:${order.shipment.driverPhone.replace(/[^0-9+]/g, "")}`}
                    className="inline-flex items-center gap-1 font-medium text-brand-primary hover:underline"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    {order.shipment.driverPhone}
                  </a>
                </div>
              )}

              {order.shipment.waybillId && (
                <div className="flex justify-between">
                  <span className="text-slate-500">No. Resi</span>
                  <span className="font-mono text-xs">
                    {order.shipment.waybillId}
                  </span>
                </div>
              )}

              {order.shipment.trackingUrl && (
                <a
                  href={order.shipment.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand-primary px-3 py-2 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary/90"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Lacak Kurir (Live Tracking)
                </a>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              Driver belum dipanggil. Status akan diperbarui otomatis setelah
              pembayaran/kesiapan pesanan.
            </p>
          )}

          {order.deliveryNotes && (
            <p className="text-xs text-slate-500">
              Catatan kurir: {order.deliveryNotes}
            </p>
          )}
        </div>
      )}

      {/* Status Timeline */}
      {!isCancelled && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
          <h2 className="font-medium mb-4">Status Pesanan</h2>
          <div className="space-y-4">
            {STATUS_STEPS.map((step, index) => {
              const isCompleted = index <= currentStepIndex;
              const isCurrent = index === currentStepIndex;
              const Icon = step.icon;

              return (
                <div key={step.key} className="flex items-center gap-3">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                      isCompleted
                        ? "bg-emerald-500 text-white"
                        : "bg-slate-100 text-slate-400"
                    } ${isCurrent ? "ring-2 ring-emerald-200" : ""}`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="flex-1">
                    <p
                      className={`text-sm font-medium ${
                        isCompleted ? "text-emerald-600" : "text-slate-400"
                      }`}
                    >
                      {step.label}
                    </p>
                  </div>
                  {isCompleted && !isCurrent && (
                    <Check className="h-4 w-4 text-emerald-500" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Order Items */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
        <h2 className="font-medium">Item Pesanan</h2>
        <div className="space-y-3">
          {order.items.map((item, index) => (
            <div key={index} className="space-y-1">
              <div className="flex justify-between text-sm">
                <span className="font-medium">
                  {item.name} x{item.quantity}
                </span>
                <span>
                  Rp{Number(item.totalPrice).toLocaleString("id-ID")}
                </span>
              </div>

              {/* Customization details */}
              {item.customizations && (
                <div className="pl-2 space-y-0.5">
                  {item.customizations.selections.map((s, i) => (
                    <p key={i} className="text-[11px] text-slate-500">
                      {s.groupName}: {s.optionName}
                      {s.priceAdjustment > 0 && (
                        <span className="text-slate-400">
                          {" "}
                          +Rp{s.priceAdjustment.toLocaleString("id-ID")}
                        </span>
                      )}
                    </p>
                  ))}
                  {item.customizations.addons.map((a, i) => (
                    <p key={i} className="text-[11px] text-slate-500">
                      + {a.name} x{a.quantity}
                      {a.price > 0 && (
                        <span className="text-slate-400">
                          {" "}
                          +Rp{(a.price * a.quantity).toLocaleString("id-ID")}
                        </span>
                      )}
                    </p>
                  ))}
                </div>
              )}

              {/* Item notes */}
              {item.notes && (
                <p className="pl-2 text-[11px] text-slate-400 italic">
                  Catatan: {item.notes}
                </p>
              )}
            </div>
          ))}
        </div>

        {/* Price Breakdown */}
        <div className="border-t pt-3 space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-500">Subtotal</span>
            <span>
              Rp{Number(order.subtotal).toLocaleString("id-ID")}
            </span>
          </div>
          {Number(order.discount) > 0 && (
            <div className="flex justify-between text-emerald-600">
              <span>Diskon</span>
              <span>
                -Rp{Number(order.discount).toLocaleString("id-ID")}
              </span>
            </div>
          )}
          {Number(order.deliveryFee ?? 0) > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-500">Ongkir</span>
              <span>Rp{Number(order.deliveryFee).toLocaleString("id-ID")}</span>
            </div>
          )}
          {/* Tax/service rows only when they apply (DINE_IN orders are free) */}
          {Number(order.tax) > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-500">Pajak</span>
              <span>
                Rp{Number(order.tax).toLocaleString("id-ID")}
              </span>
            </div>
          )}
          {Number(order.serviceCharge) > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-500">Service Charge</span>
              <span>
                Rp{Number(order.serviceCharge).toLocaleString("id-ID")}
              </span>
            </div>
          )}
          <div className="border-t pt-2 flex justify-between font-bold">
            <span>Total</span>
            <span>
              Rp{Number(order.grandTotal).toLocaleString("id-ID")}
            </span>
          </div>
        </div>

        {/* Payment method */}
        {paymentMethodLabel && (
          <div className="border-t pt-3">
            <p className="text-xs text-slate-500">
              Metode Pembayaran: {paymentMethodLabel}
            </p>
          </div>
        )}
      </div>

      {/* Notes */}
      {order.notes && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4">
          <h2 className="font-medium mb-1">Catatan</h2>
          <p className="text-sm text-slate-600">{order.notes}</p>
        </div>
      )}

      {/* Back to Menu */}
      <Link
        href="/menu"
        className="block w-full bg-slate-100 text-center py-3 rounded-xl font-medium text-slate-600 hover:bg-slate-200 transition-colors"
      >
        Kembali ke Menu
      </Link>
    </div>
  );
}
