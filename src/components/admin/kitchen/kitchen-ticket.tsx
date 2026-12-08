"use client";

import { useState, useCallback } from "react";
import {
  UtensilsCrossed,
  ShoppingBag,
  Truck,
  Clock,
  Loader2,
} from "lucide-react";
import type { Order } from "@/services/order.service";
import { orderService } from "@/services/order.service";
import type { OrderStatusValue } from "@/lib/order-status";
import {
  courierAccentClass,
  courierServiceLabel,
  shipmentStatusLabel,
} from "@/lib/delivery";
import { getErrorMessage } from "@/lib/api-error-handler";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

// ============================================================
// Customization snapshot shape (matches OrderItem.customizations)
// ============================================================

interface CustomizationSnapshot {
  productName?: string;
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

// ============================================================
// Wait time (server clock) + urgency thresholds
//
// `nowMs` is the SERVER clock (device clock + measured offset), so a tablet
// whose clock is off still shows the true wait duration.
// ============================================================

const WAIT_WARNING_MS = 10 * 60_000;
const WAIT_URGENT_MS = 20 * 60_000;

type WaitLevel = "normal" | "warning" | "urgent";

export function waitLevelFor(elapsedMs: number): WaitLevel {
  if (elapsedMs >= WAIT_URGENT_MS) return "urgent";
  if (elapsedMs >= WAIT_WARNING_MS) return "warning";
  return "normal";
}

function formatWait(elapsedMs: number): string {
  const mins = Math.floor(Math.max(0, elapsedMs) / 60_000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

const WAIT_BADGE_CLASS: Record<WaitLevel, string> = {
  normal: "text-muted-foreground",
  warning: "rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800",
  urgent: "rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700",
};

const WAIT_CARD_CLASS: Record<WaitLevel, string> = {
  normal: "",
  warning: "border-amber-300",
  urgent: "border-red-400 ring-1 ring-red-200",
};

// ============================================================
// Order type badge
// ============================================================

const TYPE_META: Record<
  string,
  { label: string; Icon: typeof UtensilsCrossed; cls: string }
> = {
  DINE_IN: {
    label: "Makan di Tempat",
    Icon: UtensilsCrossed,
    cls: "bg-blue-50 text-blue-700",
  },
  TAKEAWAY: {
    label: "Bawa Pulang",
    Icon: ShoppingBag,
    cls: "bg-amber-50 text-amber-700",
  },
  DELIVERY: {
    label: "Diantar",
    Icon: Truck,
    cls: "bg-purple-50 text-purple-700",
  },
};

// ============================================================
// Ticket card
// ============================================================

interface KitchenTicketProps {
  order: Order;
  /** Server-based "now" in epoch ms (never the raw device clock). */
  nowMs: number;
  /** What the action button does for this ticket. */
  action: {
    label: string;
    /** The target status to send to the API (exact enum value). */
    targetStatus: OrderStatusValue;
    /** If the order needs a two-step transition (PENDING→CONFIRMED→PROCESSING),
     *  provide the intermediate step. The component handles both in sequence. */
    intermediateStatus?: OrderStatusValue;
  };
  /** Visual accent class for the column header area. */
  accentClass?: string;
  onActionDone: () => void;
}

export function KitchenTicket({
  order,
  nowMs,
  action,
  accentClass,
  onActionDone,
}: KitchenTicketProps) {
  const [loading, setLoading] = useState(false);

  const handleAction = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    try {
      // Two-step transition: PENDING → CONFIRMED → PROCESSING
      if (action.intermediateStatus) {
        await orderService.updateOrderStatus(
          order.id,
          action.intermediateStatus
        );
        await orderService.updateOrderStatus(order.id, action.targetStatus);
      } else {
        await orderService.updateOrderStatus(order.id, action.targetStatus);
      }
      onActionDone();
    } catch (err: unknown) {
      // Surface the server's reason (e.g. "Stok bahan baku Meat tidak cukup")
      // instead of the generic axios message.
      const msg =
        getErrorMessage(err) ||
        (err instanceof Error ? err.message : "Gagal mengupdate status");
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [loading, order.id, action, onActionDone]);

  const typeMeta = TYPE_META[order.orderType] || TYPE_META.DINE_IN;
  const TypeIcon = typeMeta.Icon;
  const elapsedMs = Math.max(0, nowMs - new Date(order.createdAt).getTime());
  const level = waitLevelFor(elapsedMs);

  return (
    <div
      className={`rounded-xl border bg-white shadow-sm overflow-hidden flex flex-col ${WAIT_CARD_CLASS[level]}`}
    >
      {/* Header accent strip */}
      <div className={`h-1.5 ${accentClass || "bg-gray-200"}`} />

      <div className="p-3.5 flex flex-col gap-2.5 flex-1">
        {/* Row 1: Order number + elapsed */}
        <div className="flex items-center justify-between">
          <span className="font-mono font-bold text-base text-slate-900 truncate">
            #{order.orderNumber}
          </span>
          <span
            className={`flex items-center gap-1 text-xs shrink-0 ${WAIT_BADGE_CLASS[level]}`}
            title="Waktu tunggu dihitung dari jam server"
          >
            <Clock className="h-3 w-3" />
            {formatWait(elapsedMs)}
            {level === "urgent" ? " · URGENT" : level === "warning" ? " · LAMA" : ""}
          </span>
        </div>

        {/* Row 2: Type badge + table / customer */}
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${typeMeta.cls}`}
          >
            <TypeIcon className="h-3 w-3" />
            {typeMeta.label}
          </span>
          {order.orderType === "DINE_IN" && order.table && (
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
              Meja {order.table.number}
            </span>
          )}
          {order.customer?.name && (
            <span className="text-xs text-muted-foreground truncate">
              {order.customer.name}
            </span>
          )}
          {order.orderType === "DELIVERY" && order.shipment && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${courierAccentClass(
                order.shipment.courierCode
              )}`}
            >
              {courierServiceLabel(
                order.shipment.courierCode,
                order.shipment.serviceType
              )}{" "}
              · {shipmentStatusLabel(order.shipment.status)}
            </span>
          )}
        </div>

        {/* Row 3: Delivery destination — the kitchen packs per this address */}
        {order.orderType === "DELIVERY" && order.deliveryAddress && (
          <div className="rounded-md border border-purple-200 bg-purple-50 px-2.5 py-1.5">
            <p className="text-[11px] font-semibold text-purple-700">
              🛵 Antar ke
            </p>
            <p className="line-clamp-3 text-xs leading-relaxed text-purple-900">
              {order.deliveryAddress}
            </p>
            {order.deliveryNotes && (
              <p className="mt-0.5 line-clamp-2 text-[11px] italic text-purple-700">
                {order.deliveryNotes}
              </p>
            )}
          </div>
        )}

        {/* Row 3: Items */}
        <div className="space-y-1.5 min-h-0 flex-1">
          {order.items.map((item) => {
            const cust = parseCustomizations(item.customizations);
            return (
              <div key={item.id} className="text-sm">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-semibold text-slate-900">
                    {item.quantity}x
                  </span>
                  <span className="text-gray-800 truncate">
                    {item.product.name}
                  </span>
                </div>
                {/* Variants */}
                {cust?.selections && cust.selections.length > 0 && (
                  <div className="pl-5 text-xs text-slate-500">
                    {cust.selections.map((s, i) => (
                      <p key={i}>
                        {s.groupName}: {s.optionName}
                      </p>
                    ))}
                  </div>
                )}
                {/* Addons */}
                {cust?.addons && cust.addons.length > 0 && (
                  <div className="pl-5 text-xs text-slate-500">
                    {cust.addons.map((a, i) => (
                      <p key={i}>
                        +{a.name}
                        {a.quantity > 1 ? ` x${a.quantity}` : ""}
                      </p>
                    ))}
                  </div>
                )}
                {/* Notes */}
                {(item.notes || cust?.notes) && (
                  <p className="pl-5 text-xs text-amber-600 italic">
                    {item.notes || cust?.notes}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Action button */}
      <div className="px-3.5 pb-3.5 pt-1">
        <Button
          onClick={handleAction}
          disabled={loading}
          className="w-full font-semibold text-sm h-9"
          size="sm"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            action.label
          )}
        </Button>
      </div>
    </div>
  );
}
