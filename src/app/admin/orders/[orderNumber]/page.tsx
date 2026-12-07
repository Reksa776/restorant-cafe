"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  CreditCard,
  Loader2,
  Printer,
  RefreshCw,
  UtensilsCrossed,
  ShoppingBag,
  Truck,
  User,
  XCircle,
  Phone,
  ExternalLink,
  MapPin,
} from "lucide-react";
import api from "@/lib/axios";
import { orderService, type Order } from "@/services/order.service";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import {
  courierBrandName,
  courierServiceLabel,
} from "@/lib/delivery";
import { OrderScanner } from "@/components/admin/order-scanner";
import { BarcodePaymentFlow } from "@/components/admin/barcode-payment-flow";
import { ApprovalActions } from "@/components/admin/orders/approval-actions";
import { PrintBillDialog } from "@/components/admin/orders/print-bill-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";

const rupiah = (v: string | number) =>
  `Rp${Number(v).toLocaleString("id-ID")}`;

const ORDER_STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Menunggu", cls: "bg-yellow-100 text-yellow-800 border-yellow-200" },
  CONFIRMED: { label: "Dikonfirmasi", cls: "bg-blue-100 text-blue-800 border-blue-200" },
  PROCESSING: { label: "Diproses", cls: "bg-purple-100 text-purple-800 border-purple-200" },
  READY: { label: "Siap", cls: "bg-orange-100 text-orange-800 border-orange-200" },
  COMPLETED: { label: "Selesai", cls: "bg-green-100 text-green-800 border-green-200" },
  CANCELLED: { label: "Dibatalkan", cls: "bg-red-100 text-red-800 border-red-200" },
};

const PAYMENT_STATUS_META: Record<string, { label: string; cls: string }> = {
  UNPAID: { label: "Belum Bayar", cls: "bg-slate-100 text-slate-600" },
  PENDING: { label: "Menunggu Pembayaran", cls: "bg-yellow-100 text-yellow-700" },
  PAID: { label: "Lunas", cls: "bg-green-100 text-green-700" },
  FAILED: { label: "Pembayaran Gagal", cls: "bg-red-100 text-red-700" },
  EXPIRED: { label: "Kedaluwarsa", cls: "bg-orange-100 text-orange-700" },
  REFUNDED: { label: "Direfund", cls: "bg-red-100 text-red-700" },
};

const SHIPMENT_STATUS_META: Record<
  string,
  { label: string; cls: string }
> = {
  PENDING: { label: "Menunggu Kurir", cls: "bg-slate-100 text-slate-600" },
  ALLOCATING: { label: "Mencari Driver", cls: "bg-yellow-100 text-yellow-700" },
  PICKING_UP: { label: "Driver Menuju Resto", cls: "bg-blue-100 text-blue-700" },
  IN_DELIVERY: { label: "Sedang Diantar", cls: "bg-indigo-100 text-indigo-700" },
  DELIVERED: { label: "Terkirim", cls: "bg-green-100 text-green-700" },
  CANCELLED: { label: "Dibatalkan", cls: "bg-red-100 text-red-700" },
  FAILED: { label: "Gagal — Panggil Ulang", cls: "bg-red-100 text-red-700" },
  CANCEL_FAILED: { label: "Gagal Batalkan Kurir", cls: "bg-red-100 text-red-700" },
  ON_HOLD: { label: "Ditahan Kurir", cls: "bg-amber-100 text-amber-800" },
  RETURNING: { label: "Dikembalikan ke Outlet", cls: "bg-orange-100 text-orange-800" },
  RETURNED: { label: "Sudah Kembali", cls: "bg-slate-100 text-slate-700" },
  DISPOSED: { label: "Dibuang Kurir", cls: "bg-slate-100 text-slate-700" },
};

const TYPE_META: Record<string, { label: string; Icon: typeof UtensilsCrossed }> = {
  DINE_IN: { label: "Makan di Tempat", Icon: UtensilsCrossed },
  TAKEAWAY: { label: "Bawa Pulang", Icon: ShoppingBag },
  DELIVERY: { label: "Diantar", Icon: Truck },
};

/**
 * /admin/orders/[orderNumber] — opened automatically after "Scan QR Pesanan".
 * Full order view for the cashier: status, items, totals, payment history
 * with cashier audit, and the "Proses Pembayaran Kasir" form.
 */
export default function AdminOrderByNumberPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const router = useRouter();
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "not_found" | "error">("loading");
  const [barcodePaymentOpen, setBarcodePaymentOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [autoPrintBill, setAutoPrintBill] = useState(false);
  const [isDispatching, setIsDispatching] = useState(false);

  useEffect(() => {
    let cancelled = false;
    params.then(({ orderNumber: num }) => {
      if (!cancelled) setOrderNumber(num);
    });
    return () => {
      cancelled = true;
    };
  }, [params]);

  const loadOrder = useCallback(async () => {
    if (!orderNumber) return;
    try {
      const data = await orderService.getOrderByNumber(orderNumber);
      setOrder(data);
      setLoadState("loaded");
    } catch (error) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((error as any)?.response?.status === 404) {
        setLoadState("not_found");
      } else {
        setLoadState("error");
      }
    }
  }, [orderNumber]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoadState("loading");
      setOrder(null);
      void loadOrder();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadOrder]);

  // Keep this page live: cashier actions + order workflow arrive via SSE.
  useRealtimeListener(
    [
      REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      REALTIME_EVENT_TYPES.PAYMENT_CREATED,
      REALTIME_EVENT_TYPES.PAYMENT_UPDATED,
      REALTIME_EVENT_TYPES.PAYMENT_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.OFFLINE_POLL,
    ],
    (evt) => {
      if (!order) return;
      if (String(evt.data?.orderId) === order.id) loadOrder();
    }
  );

  // Completion from the payment flow (CASH collect or QRIS poll → PAID). The
  // server has already confirmed PAID in EVERY success/already-paid path that
  // invokes this, so the order flips to PAID instantly and the refetch below
  // reconciles the authoritative copy. Memoized so the payment flow receives a
  // STABLE prop — the inline `() => loadOrder()` re-created on every render
  // churns the QRIS poll interval (it recreates handleQrisPaid) and can drop
  // the single PAID tick.
  const handlePaymentCompleted = useCallback(async () => {
    if (!orderNumber) return;
    try {
      const fresh = await orderService.getOrderByNumber(orderNumber);
      setOrder(fresh);
      setAutoPrintBill(true);
      setPrintOpen(true);
    } catch (error) {
      console.error("Failed to load paid order for automatic bill:", error);
      toast.error("Pembayaran berhasil, tetapi bill otomatis gagal dimuat");
      void loadOrder();
    }
  }, [orderNumber, loadOrder]);

  if (loadState === "loading") {
    return (
      <div className="flex items-center justify-center h-64 gap-2 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        Memuat pesanan...
      </div>
    );
  }

  if (loadState === "not_found") {
    return (
      <div className="flex flex-col items-center justify-center h-64 space-y-4 text-center">
        <XCircle className="h-10 w-10 text-red-500" />
        <p className="text-lg font-medium">Pesanan tidak ditemukan</p>
        <p className="text-sm text-muted-foreground">
          Tidak ada pesanan {orderNumber} pada restoran ini.
        </p>
        <Link href="/admin/orders">
          <Button variant="outline">Kembali ke Pesanan</Button>
        </Link>
      </div>
    );
  }

  if (loadState === "error" || !order) {
    return (
      <div className="flex flex-col items-center justify-center h-64 space-y-4 text-center">
        <p className="text-muted-foreground">Gagal memuat pesanan.</p>
        <Button variant="outline" onClick={loadOrder}>
          <RefreshCw className="h-4 w-4 mr-2" />
          Coba Lagi
        </Button>
      </div>
    );
  }

  const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.PENDING;
  const payMeta = PAYMENT_STATUS_META[order.paymentStatus];
  const typeMeta = TYPE_META[order.orderType] || TYPE_META.DINE_IN;
  const TypeIcon = typeMeta.Icon;

  const payments = (order.payments || [])
    .slice()
    .sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
  const cashierUnpaid = payments.find(
    (p) => p.method === "KASIR" && p.status === "UNPAID"
  );
  const isPaid = order.paymentStatus === "PAID";

  const shipment = order.shipment ?? null;
  const liveShipment = Boolean(
    shipment &&
      [
        "ALLOCATING",
        "PICKING_UP",
        "IN_DELIVERY",
        "ON_HOLD",
        "RETURNING",
        "DELIVERED",
        // The provider cancel failed: the booking may still be live, so a
        // re-dispatch would risk a second driver. Resolve manually first.
        "CANCEL_FAILED",
      ].includes(shipment.status)
  );
  const canDispatch =
    order.orderType === "DELIVERY" &&
    isPaid &&
    !liveShipment &&
    order.status !== "CANCELLED";

  const dispatchDelivery = async () => {
    setIsDispatching(true);
    try {
      await api.post(`/admin/orders/${order.id}/dispatch-delivery`);
      toast.success("Driver berhasil dipanggil");
      await loadOrder();
    } catch (error) {
      toast.error(
        (error as { response?: { data?: { message?: string } } })?.response
          ?.data?.message || "Gagal memanggil driver"
      );
    } finally {
      setIsDispatching(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href="/admin/orders" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="text-2xl font-bold font-mono">#{order.orderNumber}</h1>
        </div>
        <div className="flex gap-2">
          <OrderScanner
            onScan={(num) => router.push(`/admin/orders/${num}`)}
            triggerLabel="Pindai Pesanan Lain"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPrintOpen(true)}
          >
            <Printer className="h-4 w-4 mr-1" />
            Print Bill
          </Button>
          <Button variant="outline" size="sm" onClick={loadOrder}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Status badges */}
      <div className="flex items-center gap-2 flex-wrap">
        <Badge className={`${statusMeta.cls} border`}>
          {statusMeta.label}
        </Badge>
        {payMeta && (
          <Badge className={`${payMeta.cls} border`}>
            <CreditCard className="h-3 w-3 mr-1" />
            {payMeta.label}
          </Badge>
        )}
        <Badge variant="outline">
          <TypeIcon className="h-3 w-3 mr-1" />
          {typeMeta.label}
        </Badge>
        {order.table && (
          <Badge variant="outline">Meja {order.table.number}</Badge>
        )}
        {order.visitorCount ? (
          <Badge variant="outline">{order.visitorCount} orang</Badge>
        ) : null}
      </div>

      {/* Payment / cashier actions */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {order.customer?.name || "Tamu"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(order.createdAt).toLocaleString("id-ID")}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Total Tagihan</p>
              <p className="text-2xl font-bold tabular-nums">
                {rupiah(order.grandTotal)}
              </p>
            </div>
          </div>

          {isPaid ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-green-50 border border-green-200 px-3 py-2.5">
              <div className="flex items-center gap-2 text-sm text-green-800">
                <CheckCircle2 className="h-4 w-4" />
                Pesanan sudah lunas
              </div>
              {/* Cancellation stays in the order flow; refunds have a dedicated menu. */}
              <ApprovalActions order={order} compact onDone={loadOrder} />
            </div>
          ) : order.status === "CANCELLED" ? (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2.5 text-sm text-red-700">
              Pesanan dibatalkan — pembayaran tidak dapat diproses.
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-muted/30 border border-border px-3 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <Banknote className="h-5 w-5 text-muted-foreground flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    {cashierUnpaid
                      ? "Pembayaran kasir belum diterima"
                      : "Pembayaran belum selesai"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {cashierUnpaid
                      ? `Total tagihan ${rupiah(cashierUnpaid.amount)} — pilih Cash atau QRIS.`
                      : "Pilih Cash / Tunai atau QRIS untuk menyelesaikan pembayaran."}
                  </p>
                </div>
              </div>
              {/* Opens the payment flow WITH the order already loaded — the
                  cashier never scans twice. CASH and QRIS are offered inside. */}
              <Button
                size="sm"
                className="bg-green-600 hover:bg-green-700 flex-shrink-0"
                onClick={() => setBarcodePaymentOpen(true)}
              >
                <Banknote className="h-4 w-4 mr-1" />
                Proses Pembayaran
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delivery / courier */}
      {order.orderType === "DELIVERY" && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-muted-foreground" />
                <h2 className="font-medium">Pengiriman Kurir</h2>
              </div>
              {shipment && (
                <Badge
                  className={`${
                    SHIPMENT_STATUS_META[shipment.status]?.cls ||
                    "bg-slate-100 text-slate-600"
                  } border`}
                >
                  {SHIPMENT_STATUS_META[shipment.status]?.label ||
                    shipment.status}
                </Badge>
              )}
            </div>

            {order.deliveryAddress && (
              <div className="rounded-lg bg-muted/30 border border-border px-3 py-2">
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <MapPin className="h-3 w-3" /> Alamat antar
                </p>
                <p className="text-sm whitespace-pre-line">
                  {order.deliveryAddress}
                </p>
                {order.deliveryNotes && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Catatan: {order.deliveryNotes}
                  </p>
                )}
              </div>
            )}

            {shipment ? (
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Kurir</span>
                  <span className="font-medium">
                    {courierServiceLabel(
                      shipment.courierCode,
                      shipment.serviceType
                    )}
                  </span>
                </div>
                {shipment.driverName && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Driver</span>
                    <span className="font-medium">
                      {shipment.driverName}
                      {shipment.driverPlate
                        ? ` · ${shipment.driverPlate}`
                        : ""}
                    </span>
                  </div>
                )}
                {shipment.driverPhone && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Telepon</span>
                    <a
                      href={`tel:${shipment.driverPhone.replace(/[^0-9+]/g, "")}`}
                      className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      {shipment.driverPhone}
                    </a>
                  </div>
                )}
                {shipment.waybillId && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">No. Resi</span>
                    <span className="font-mono text-xs">
                      {shipment.waybillId}
                    </span>
                  </div>
                )}
                {Number(shipment.fee) > 0 && (
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Ongkir pelanggan</span>
                    <span className="text-right font-medium tabular-nums">
                      {rupiah(shipment.fee)}
                      {shipment.actualFee != null && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          Aktual {rupiah(shipment.actualFee)}
                        </span>
                      )}
                      {shipment.feeDifference != null &&
                        Number(shipment.feeDifference) !== 0 && (
                          <span
                            className={`block text-xs font-normal ${
                              Number(shipment.feeDifference) > 0
                                ? "text-red-600"
                                : "text-emerald-600"
                            }`}
                          >
                            Selisih{" "}
                            {Number(shipment.feeDifference) > 0 ? "+" : "-"}
                            {rupiah(Math.abs(Number(shipment.feeDifference)))}
                          </span>
                        )}
                    </span>
                  </div>
                )}
                {shipment.trackingUrl && (
                  <a
                    href={shipment.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Buka Live Tracking
                  </a>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Driver belum dipanggil untuk pesanan ini.
              </p>
            )}

            {shipment?.status === "FAILED" && (
              <p className="text-xs text-red-600">
                Pemanggilan driver gagal (mis. saldo/API kurir). Periksa
                pengaturan pengiriman lalu panggil ulang.
              </p>
            )}
            {shipment?.status === "CANCEL_FAILED" && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <p className="font-semibold">Pembatalan kurir gagal</p>
                <p className="mt-0.5">
                  {shipment.cancellationError ||
                    "Biteship menolak pembatalan. Tindak lanjuti manual di dashboard Biteship sebelum memanggil driver baru."}
                </p>
              </div>
            )}

            {canDispatch && (
              <Button
                size="sm"
                className="bg-green-600 hover:bg-green-700"
                onClick={dispatchDelivery}
                disabled={isDispatching}
              >
                {isDispatching ? (
                  <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                ) : (
                  <Truck className="h-4 w-4 mr-1" />
                )}
                {shipment?.status === "FAILED"
                  ? "Panggil Ulang Driver"
                  : shipment
                    ? `Panggil Driver ${courierBrandName(shipment.courierCode)}`
                    : "Panggil Driver"}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Print bill — pure client-side, never mutates the order */}
      <PrintBillDialog
        order={order}
        open={printOpen}
        autoPrint={autoPrintBill}
        onOpenChange={(open) => {
          setPrintOpen(open);
          if (!open) setAutoPrintBill(false);
        }}
      />

      {/* Payment flow reuses the ALREADY-FOUND order (from the scan that
          opened this page) — no second scan. The flow reloads it through the
          scoped admin endpoint so authorization is always re-enforced. */}
      <BarcodePaymentFlow
        open={barcodePaymentOpen}
        onOpenChange={setBarcodePaymentOpen}
        initialOrderNumber={order.orderNumber}
        onPaymentCompleted={handlePaymentCompleted}
      />

      {/* Payment history + audit */}
      {payments.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <h2 className="font-medium">Riwayat Pembayaran</h2>
            <div className="space-y-1.5">
              {payments
                .slice()
                .reverse()
                .map((p, idx) => {
                  const methodLabel =
                    p.method === "KASIR"
                      ? "Kasir"
                      : p.method === "QRIS"
                        ? "QRIS"
                        : p.provider === "ipaymu" && !p.method
                          ? "VA iPaymu"
                          : p.method || "Pembayaran";
                  const pMeta = PAYMENT_STATUS_META[p.status];
                  const cashierTxn = (p.transactions || []).find(
                    (t) => t.type === "cashier_payment" && t.status === "PAID"
                  );
                  let audit: {
                    amountReceived: number;
                    changeAmount: number;
                    processedAt?: string;
                  } | null = null;
                  if (cashierTxn) {
                    let rd = cashierTxn.rawData;
                    if (typeof rd === "string") {
                      try {
                        rd = JSON.parse(rd);
                      } catch {
                        rd = null;
                      }
                    }
                    if (rd && rd.amountReceived !== undefined) {
                      audit = {
                        amountReceived: Number(rd.amountReceived),
                        changeAmount: Number(rd.changeAmount || 0),
                        processedAt: rd.processedAt || cashierTxn.createdAt,
                      };
                    }
                  }
                  return (
                    <div
                      key={p.id}
                      className="rounded-lg bg-muted/40 border border-border px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs text-muted-foreground">
                            {idx + 1}. {methodLabel} ·{" "}
                            {p.createdAt
                              ? new Date(p.createdAt).toLocaleString("id-ID")
                              : ""}
                          </p>
                          <p className="text-sm font-semibold tabular-nums">
                            {rupiah(p.amount)}
                          </p>
                        </div>
                        {pMeta && (
                          <span
                            className={`shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full ${pMeta.cls}`}
                          >
                            {pMeta.label}
                          </span>
                        )}
                      </div>
                      {audit && (
                        <div className="mt-1.5 pt-1.5 border-t border-border/70 text-xs text-muted-foreground space-y-0.5">
                          <p>
                            Diterima{" "}
                            <span className="font-medium text-foreground">
                              {rupiah(audit.amountReceived)}
                            </span>{" "}
                            · Kembalian{" "}
                            <span
                              className={`font-medium ${
                                audit.changeAmount > 0
                                  ? "text-green-700"
                                  : "text-foreground"
                              }`}
                            >
                              {rupiah(audit.changeAmount)}
                            </span>
                          </p>
                          {audit.processedAt && (
                            <p>
                              Diproses{" "}
                              {new Date(audit.processedAt).toLocaleString(
                                "id-ID"
                              )}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Items + totals */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <h2 className="font-medium">Item Pesanan</h2>
          <div className="space-y-1.5">
            {(order.items || []).map((item) => (
              <div key={item.id} className="flex justify-between text-sm">
                <span>
                  <span className="font-medium">{item.quantity}x</span>{" "}
                  {item.product.name}
                </span>
                <span className="tabular-nums">
                  {rupiah(item.totalPrice)}
                </span>
              </div>
            ))}
          </div>
          <div className="border-t pt-2 space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span className="tabular-nums">{rupiah(order.subtotal)}</span>
            </div>
            {Number(order.tax) > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pajak</span>
                <span className="tabular-nums">{rupiah(order.tax)}</span>
              </div>
            )}
            {Number(order.deliveryFee ?? 0) > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Ongkir</span>
                <span className="tabular-nums">
                  {rupiah(order.deliveryFee ?? 0)}
                </span>
              </div>
            )}
            {Number(order.serviceCharge) > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Biaya Layanan</span>
                <span className="tabular-nums">
                  {rupiah(order.serviceCharge)}
                </span>
              </div>
            )}
            <div className="border-t pt-1.5 flex justify-between font-bold">
              <span>Total</span>
              <span className="tabular-nums">{rupiah(order.grandTotal)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Status timeline */}
      {order.statusHistory && order.statusHistory.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <h2 className="font-medium">Riwayat Status</h2>
            <div className="space-y-1">
              {order.statusHistory.map((h, i) => {
                const m = ORDER_STATUS_META[h.status];
                return (
                  <div key={i} className="flex gap-2 text-sm">
                    <span className="text-muted-foreground">•</span>
                    <div>
                      <span className="font-medium">
                        {m?.label || h.status}
                      </span>
                      <span className="text-muted-foreground">
                        {" "}
                        — {new Date(h.createdAt).toLocaleString("id-ID")}
                      </span>
                      {h.notes && (
                        <p className="text-xs text-muted-foreground">
                          {h.notes}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
