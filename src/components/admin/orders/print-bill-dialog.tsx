"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Printer } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatPhoneDisplay } from "@/lib/phone";
import { printReceiptSmart } from "@/lib/desktop-bridge";
import type { Order } from "@/services/order.service";

// ============================================================
// Print Bill Dialog
// ============================================================
// Renders a print-ready bill for an order (thermal 80mm). Pure client-side:
// printing never mutates the order or its payments — the bill is built
// entirely from the already-loaded order data (admin endpoints are
// tenant-scoped server-side).
//
// Printing goes through `printReceiptSmart()`: inside RestoPOS Kasir Desktop
// the receipt is sent straight to the selected thermal printer (silent), while
// a normal browser keeps the standard window.print() dialog.
//
// Two print modes:
//   1. "Cetak Semua"       — one full bill (items, totals, payment, audit).
//   2. "Cetak per Produk" — one TICKET per product UNIT (quantity 3 →
//      3 individual tickets, each "Qty: 1"), for sticking onto the
//      finished physical product. Each ticket is forced onto its own
//      printed page via break-after: page.
//
// Per-product tickets intentionally show ONLY what the kitchen/outlet
// needs to match a product to its order: product name, variant, addons,
// notes, order number, time, order type, table, customer. NO totals, NO
// payment method/status and no payment secrets (providerRef / qrString /
// paymentUrl) ever appear on a product ticket.
// ============================================================

type PrintMode = "all" | "perProduct";

const MODE_OPTIONS: Array<{ value: PrintMode; label: string }> = [
  { value: "all", label: "Cetak Semua" },
  { value: "perProduct", label: "Cetak per Produk" },
];

const rupiah = (v: string | number) => `Rp${Number(v).toLocaleString("id-ID")}`;

const ORDER_TYPE_LABEL: Record<string, string> = {
  DINE_IN: "Makan di Tempat",
  TAKEAWAY: "Bawa Pulang",
  DELIVERY: "Diantar",
};

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  UNPAID: "Belum Bayar",
  PENDING: "Menunggu Pembayaran",
  PAID: "Lunas",
  FAILED: "Gagal",
  EXPIRED: "Kedaluwarsa",
  REFUNDED: "Dikembalikan",
  CANCELLED: "Dibatalkan",
};

interface CustomizationSnapshot {
  selections?: Array<{
    groupName: string;
    optionName: string;
    priceAdjustment?: number;
  }>;
  addons?: Array<{ name: string; price: number; quantity: number }>;
  notes?: string;
}

function parseCustomizations(
  value?: string | Record<string, unknown> | null
): CustomizationSnapshot | null {
  if (!value) return null;
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return null;
  }
}

/** Paper width applied to the bill body (screen + print share the same box). */
function paperWidthClass(): string {
  // Thermal tickets are fixed-physical-width — keep the paper width on every
  // viewport so a small-screen (mobile) preview stays honest about the actual
  // printed size instead of collapsing to the full container width.
  return "mx-auto w-[72mm] max-w-[72mm]";
}

/**
 * Pull the cashier audit (received / change) out of the payment
 * transactions — same convention the order detail page uses.
 */
function getCashierAudit(payment: NonNullable<Order["payments"]>[number]) {
  const cashierTxn = (payment.transactions || []).find(
    (t) => t.type === "cashier_payment" && t.status === "PAID"
  );
  if (!cashierTxn) return null;
  let rd = cashierTxn.rawData;
  if (typeof rd === "string") {
    try {
      rd = JSON.parse(rd);
    } catch {
      rd = null;
    }
  }
  if (rd && rd.amountReceived !== undefined) {
    return {
      amountReceived: Number(rd.amountReceived),
      changeAmount: Number(rd.changeAmount || 0),
    };
  }
  return null;
}

// ============================================================
// Shared header (restaurant identity) for both bill modes.
// ============================================================

function BillHeader({
  siteName,
  logoUrl,
  restAddress,
  restPhone,
  compact = false,
}: {
  siteName: string;
  logoUrl: string | null;
  restAddress: string | null;
  restPhone: string | null;
  compact?: boolean;
}) {
  return (
    <div
      className={`text-center border-b-2 border-dashed border-gray-300 pb-3 mb-3 ${
        compact ? "border-b pb-2 mb-2" : ""
      }`}
    >
      {logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt={siteName}
          className="mx-auto h-12 w-12 object-contain mb-1.5"
        />
      )}
      <h1 className="text-base font-bold uppercase tracking-wide">{siteName}</h1>
      {restAddress && <p className="text-xs text-slate-600">{restAddress}</p>}
      {restPhone && <p className="text-xs text-slate-600">Telp: {restPhone}</p>}
    </div>
  );
}

// ============================================================
// Per-product ticket — one per physical unit (Qty: 1).
// Shows only what the kitchen needs to match product → order.
// Never shows totals or payment info.
// ============================================================

interface TicketInput {
  item: NonNullable<Order["items"]>[number];
  order: Order;
  siteName: string;
  logoUrl: string | null;
  restAddress: string | null;
  restPhone: string | null;
}

function ProductTicket({
  item,
  order,
  siteName,
  logoUrl,
  restAddress,
  restPhone,
}: TicketInput) {
  const customizations = parseCustomizations(item.customizations);
  const typeLabel = ORDER_TYPE_LABEL[order.orderType] || order.orderType;
  const orderDate = new Date(order.createdAt).toLocaleString("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
  });

  return (
    <div className="bg-white text-slate-900 text-[13px] leading-relaxed">
      <BillHeader
        siteName={siteName}
        logoUrl={logoUrl}
        restAddress={restAddress}
        restPhone={restPhone}
        compact
      />

      {/* Ticket badge + product */}
      <div className="text-center mb-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Ticket Produk
        </p>
        <h2 className="text-lg font-bold leading-snug">{item.product.name}</h2>
        <p className="text-sm font-medium">
          Qty: <span className="font-bold">1</span>
        </p>
      </div>

      {/* Order context — the identifier that ties the ticket to the order */}
      <div className="space-y-0.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">No. Order</span>
          <span className="font-mono font-medium">{order.orderNumber}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Waktu</span>
          <span>{orderDate}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Tipe</span>
          <span>{typeLabel}</span>
        </div>
        {order.orderType === "DINE_IN" && order.table && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Meja</span>
            <span>
              {order.table.name} ({order.table.number})
            </span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Pelanggan</span>
          <span>{order.customer?.name || "Tamu"}</span>
        </div>
      </div>

      {/* Customization — must follow the physical product */}
      {(customizations?.selections && customizations.selections.length > 0) ||
      (customizations?.addons && customizations.addons.length > 0) ||
      item.notes ||
      customizations?.notes ? (
        <div className="mt-2 border-t border-dashed border-gray-300 pt-2 space-y-0.5">
          {customizations?.selections &&
            customizations.selections.length > 0 && (
              <div className="text-[12px] text-slate-700">
                {customizations.selections.map((s, i) => (
                  <p key={i}>
                    <span className="text-slate-500">{s.groupName}:</span>{" "}
                    {s.optionName}
                  </p>
                ))}
              </div>
            )}
          {customizations?.addons && customizations.addons.length > 0 && (
            <div className="text-[12px] text-slate-700">
              {customizations.addons.map((a, i) => (
                <p key={i}>
                  <span className="text-slate-500">Addon:</span> + {a.name} x
                  {a.quantity}
                </p>
              ))}
            </div>
          )}
          {(item.notes || customizations?.notes) && (
            <p className="text-[12px] text-slate-700 italic">
              Catatan: {item.notes || customizations?.notes}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-slate-400 italic">
          Tanpa variasi
        </p>
      )}

      {/* Footer */}
      <div className="mt-4 pt-2 border-t-2 border-dashed border-gray-300 text-center text-xs text-slate-500">
        <p>{order.orderNumber}</p>
        <p className="mt-0.5 font-mono text-[11px]">
          {item.product.name} — Qty 1
        </p>
      </div>
    </div>
  );
}

// ============================================================
// Full bill ("Cetak Semua") — shared with the standalone receipt page.
//
// The receipt NEVER recalculates totals/tax/discount: every number below is
// read straight from the server-priced Order row returned by the API.
// ============================================================

export function OrderReceipt({
  order,
  siteName,
  logoUrl,
  restAddress,
  restPhone,
}: {
  order: Order;
  siteName: string;
  logoUrl: string | null;
  restAddress: string | null;
  restPhone: string | null;
}) {
  const orderDate = new Date(order.createdAt).toLocaleString("id-ID", {
    dateStyle: "long",
    timeStyle: "short",
  });

  const typeLabel = ORDER_TYPE_LABEL[order.orderType] || order.orderType;
  const payLabel =
    PAYMENT_STATUS_LABEL[order.paymentStatus] || order.paymentStatus;

  // Latest payment drives the method/audit line (KASIR received/change).
  const payments = (order.payments || [])
    .slice()
    .sort(
      (a, b) =>
        new Date(b.createdAt || 0).getTime() -
        new Date(a.createdAt || 0).getTime()
    );
  const latestPayment = payments[0] || null;
  const cashierAudit = latestPayment ? getCashierAudit(latestPayment) : null;

  const methodLabel = (() => {
    if (!latestPayment) return null;
    if (latestPayment.method === "KASIR") return "Kasir";
    if (latestPayment.method === "QRIS") return "QRIS";
    if (latestPayment.provider === "ipaymu" && !latestPayment.method)
      return "VA iPaymu";
    return latestPayment.method || "Pembayaran";
  })();

  return (
    <div className="bg-white text-slate-900 text-[13px] leading-relaxed">
      <BillHeader
        siteName={siteName}
        logoUrl={logoUrl}
        restAddress={restAddress}
        restPhone={restPhone}
      />

      {/* Order meta */}
      <div className="space-y-0.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">No. Order</span>
          <span className="font-mono font-medium">{order.orderNumber}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Tanggal</span>
          <span>{orderDate}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Tipe</span>
          <span>{typeLabel}</span>
        </div>
        {order.orderType === "DINE_IN" && order.table && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Meja</span>
            <span>
              {order.table.name} ({order.table.number})
            </span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Pelanggan</span>
          <span>{order.customer?.name || "Tamu"}</span>
        </div>
        {/* Customer phone — only when the order actually carries one (the
            admin payload includes Customer.phone; guests without a phone
            simply omit the row). Rendered with the shared display formatter
            (falls back to the raw value when it is not a valid ID number). */}
        {order.customer?.phone && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">No. HP</span>
            <span>{formatPhoneDisplay(order.customer.phone)}</span>
          </div>
        )}
        {/* Branch — only when the order carries it (admin endpoints already
            include name/code). Absent branch simply omits the row. */}
        {order.branch?.name && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Cabang</span>
            <span>{order.branch.name}</span>
          </div>
        )}
      </div>

      {/* Items */}
      <div className="mt-3 border-t-2 border-dashed border-gray-300 pt-2">
        <div className="flex justify-between font-semibold text-[13px] border-b border-slate-200 pb-1 mb-1">
          <span>Item</span>
          <span>Total</span>
        </div>
        {(order.items || []).map((item) => {
          const customizations = parseCustomizations(item.customizations);
          return (
            <div key={item.id} className="py-1">
              <div className="flex justify-between gap-2">
                <span>
                  <span className="font-medium">{item.quantity}x</span>{" "}
                  {item.product.name}
                </span>
                <span className="tabular-nums whitespace-nowrap">
                  {rupiah(item.totalPrice)}
                </span>
              </div>
              {customizations?.selections &&
                customizations.selections.length > 0 && (
                  <div className="pl-3 text-[12px] text-slate-600">
                    {customizations.selections.map((s, i) => (
                      <p key={i}>
                        {s.groupName}: {s.optionName}
                        {Number(s.priceAdjustment) !== 0 && (
                          <span>
                            {" "}
                            ({Number(s.priceAdjustment) > 0 ? "+" : ""}
                            {rupiah(Math.abs(Number(s.priceAdjustment)))})
                          </span>
                        )}
                      </p>
                    ))}
                  </div>
                )}
              {customizations?.addons &&
                customizations.addons.length > 0 && (
                  <div className="pl-3 text-[12px] text-slate-600">
                    {customizations.addons.map((a, i) => (
                      <p key={i}>
                        + {a.name} x{a.quantity}
                      </p>
                    ))}
                  </div>
                )}
              {item.notes && (
                <p className="pl-3 text-[12px] text-slate-600 italic">
                  Catatan: {item.notes}
                </p>
              )}
              {/* Unit price: shown for any multi-unit line (quantity ≠ 1) and
                  for single-unit lines whose line total differs from the base
                  unit price (line-level discount/adjustment). Values come
                  straight from the server-priced OrderItem. */}
              {(item.quantity > 1 ||
                Number(item.unitPrice) !==
                  Number(item.totalPrice) / Math.max(item.quantity, 1)) && (
                <p className="pl-3 text-[11px] text-slate-500">
                  @ {rupiah(item.unitPrice)}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Totals */}
      <div className="mt-2 border-t-2 border-dashed border-gray-300 pt-2 space-y-0.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Subtotal</span>
          <span className="tabular-nums">{rupiah(order.subtotal)}</span>
        </div>
        {/* Promo code — the server-stored code only; the discount amount is
            never recomputed here (order.discount is the server value). */}
        {order.promoCode && order.promoCode.trim().length > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Promo</span>
            <span className="font-mono">{order.promoCode}</span>
          </div>
        )}
        {Number(order.discount) > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Diskon</span>
            <span className="tabular-nums">-{rupiah(order.discount)}</span>
          </div>
        )}
        {Number(order.tax) > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Pajak</span>
            <span className="tabular-nums">{rupiah(order.tax)}</span>
          </div>
        )}
        {Number(order.serviceCharge) > 0 && (
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Biaya Layanan</span>
            <span className="tabular-nums">{rupiah(order.serviceCharge)}</span>
          </div>
        )}
        <div className="flex justify-between gap-2 font-bold text-[15px] border-t border-gray-300 pt-1 mt-1">
          <span>Total</span>
          <span className="tabular-nums">{rupiah(order.grandTotal)}</span>
        </div>
      </div>

      {/* Payment */}
      <div className="mt-3 border-t-2 border-dashed border-gray-300 pt-2 space-y-0.5">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Status Pembayaran</span>
          <span className="font-medium">{payLabel}</span>
        </div>
        {latestPayment && (
          <>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Metode</span>
              <span>{methodLabel || "—"}</span>
            </div>
            {latestPayment.paidAt && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Dibayar</span>
                <span>
                  {new Date(latestPayment.paidAt).toLocaleString("id-ID", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </span>
              </div>
            )}
            {/* Expiry of an UNSETTLED payment intent (e.g. a QRIS awaiting
                payment). Safe, non-secret timestamp already present in the
                admin order payload — no providerRef / paymentUrl / qrString
                / qrImage / rawData is ever printed. */}
            {!latestPayment.paidAt &&
              latestPayment.expiresAt &&
              !Number.isNaN(new Date(latestPayment.expiresAt).getTime()) && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Berlaku s/d</span>
                  <span>
                    {new Date(latestPayment.expiresAt).toLocaleString("id-ID", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                </div>
              )}
          </>
        )}
        {cashierAudit && (
          <>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Uang Diterima</span>
              <span className="tabular-nums">
                {rupiah(cashierAudit.amountReceived)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Kembalian</span>
              <span className="tabular-nums">
                {rupiah(cashierAudit.changeAmount)}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      <div className="mt-4 pt-2 border-t-2 border-dashed border-gray-300 text-center text-xs text-slate-500">
        <p>Terima kasih atas kunjungan Anda</p>
        <p className="mt-0.5 font-mono text-[11px]">{order.orderNumber}</p>
      </div>
    </div>
  );
}

// ============================================================
// Dialog
// ============================================================

export function PrintBillDialog({
  order,
  open,
  onOpenChange,
  autoPrint = false,
  receiptHref,
  receiptAutoPrintHref,
  popupBlocked = false,
}: {
  order: Order | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the browser print dialog once for a newly paid order. */
  autoPrint?: boolean;
  /**
   * Direct link to the standalone receipt page. Rendered as a real
   * `target="_blank"` anchor (never window.open), so the receipt can still be
   * opened when the browser blocks popups.
   */
  receiptHref?: string | null;
  /**
   * Same receipt page with `?autoprint=1` — the fallback used when the
   * cashier's popup blocker refused the tab opened on the payment click.
   */
  receiptAutoPrintHref?: string | null;
  /** True when the payment click could not open the receipt tab. */
  popupBlocked?: boolean;
}) {
  const [mode, setMode] = useState<PrintMode>("all");
  const autoPrintedOrder = useRef<string | null>(null);

  useEffect(() => {
    if (!autoPrint || !open || !order || autoPrintedOrder.current === order.id) {
      return;
    }
    let closed = false;
    const finishPrint = () => {
      if (closed) return;
      closed = true;
      onOpenChange(false);
    };
    const timer = window.setTimeout(async () => {
      autoPrintedOrder.current = order.id;
      window.addEventListener("afterprint", finishPrint, { once: true });
      const outcome = await printReceiptSmart();
      // Silent printing never fires `afterprint` — close the preview ourselves.
      if (outcome === "desktop") window.setTimeout(finishPrint, 500);
    }, 300);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", finishPrint);
    };
  }, [autoPrint, open, order, onOpenChange]);

  if (!order) return null;

  const siteName =
    order.restaurant?.settings?.siteName || order.restaurant?.name || "Restoran";
  const logoUrl = order.restaurant?.settings?.logoUrl || null;
  const restAddress = order.restaurant?.address || null;
  const restPhone = order.restaurant?.phone || null;

  // Per-product: expand every item into one ticket per UNIT (quantity).
  // quantity 3 → 3 individual tickets, each with Qty: 1 — one per page.
  const tickets: Array<{ item: NonNullable<Order["items"]>[number]; key: string }> =
    (order.items || []).flatMap((item) =>
      Array.from({ length: Math.max(item.quantity, 1) }, (_, i) => ({
        item,
        key: `${item.id}-${i}`,
      }))
    );

  const billBody =
    mode === "all" ? (
      <div
        className={`bill-inner mx-auto bg-white text-slate-900 ${paperWidthClass()} px-1 py-2 text-[13px] leading-relaxed`}
      >
        <OrderReceipt
          order={order}
          siteName={siteName}
          logoUrl={logoUrl}
          restAddress={restAddress}
          restPhone={restPhone}
        />
      </div>
    ) : (
      <div className="print:block">
        {tickets.map(({ item, key }, index) => (
          <div
            key={key}
            className={`bill-inner mx-auto bg-white text-slate-900 ${paperWidthClass()} px-1 py-2 text-[13px] leading-relaxed ${
              index < tickets.length - 1 ? "print:break-after-page" : ""
            }`}
          >
            <ProductTicket
              item={item}
              order={order}
              siteName={siteName}
              logoUrl={logoUrl}
              restAddress={restAddress}
              restPhone={restPhone}
            />
          </div>
        ))}
      </div>
    );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl">
        {/* Toolbar (never printed) */}
        <div className="print:hidden flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {MODE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMode(opt.value)}
                className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                  mode === opt.value
                    ? "bg-gray-900 text-white border-gray-900"
                    : "border-gray-300 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="rounded-full border border-gray-300 px-3 py-1 text-xs text-slate-600">Thermal 80 mm</span>
          <div className="flex items-center gap-2">
            {receiptHref ? (
              <a
                href={receiptHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                <ExternalLink className="h-4 w-4 mr-1" />
                Buka di Tab Baru
              </a>
            ) : null}
            <Button onClick={() => void printReceiptSmart()}>
              <Printer className="h-4 w-4 mr-1" />
              Cetak
            </Button>
          </div>
        </div>

        {/* Popup blocked — the tab opened on the payment click was refused by
            the browser. A real anchor still opens the receipt (and its one-shot
            print) with no popup involved; the dialog stays closable. */}
        {popupBlocked ? (
          <div className="print:hidden shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <p className="font-semibold">Tab struk otomatis diblokir browser.</p>
            <p className="mt-0.5 text-amber-800">
              Buka struk lewat tautan di bawah — halaman itu mencetak sendiri
              satu kali.
            </p>
            {receiptAutoPrintHref ? (
              <a
                href={receiptAutoPrintHref}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1.5 inline-flex items-center gap-1 font-semibold text-amber-900 underline underline-offset-2"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Buka struk &amp; cetak otomatis
              </a>
            ) : null}
          </div>
        ) : null}

        {/* Hint (never printed) */}
        {mode === "perProduct" && (
          <p className="print:hidden text-xs text-slate-500 shrink-0">
            {tickets.length} ticket akan dicetak — 1 halaman per unit produk
            (Qty 1 per ticket).
          </p>
        )}

        {/* ==================================================
            BILL — screen preview (scrollable, the only visible copy
            on screen). A duplicate is rendered into #print-root at
            the top of <body> for actual printing — see below.
            ================================================== */}
        <div
          id="bill-print-root"
          className="min-h-0 flex-1 overflow-y-auto print:overflow-visible"
        >
          {billBody}
        </div>
      </DialogContent>
      </Dialog>

      {/* ==================================================
          PRINT COPY — portal straight to <body>, hidden on screen.
          In print media every other <body> child is display:none, so
          this copy sits in NORMAL FLOW at the top of the page and
            paginates naturally (thermal 80mm, or one page per ticket).
          This avoids the fragile absolute/visibility math against a
          centered print containing-block that clipped the left half
          of the bill (Chrome print emulation quirk).
          ================================================== */}
      {createPortal(
        <div id="print-root" className="hidden">
          {billBody}
        </div>,
        document.body
      )}
    </>
  );
}
