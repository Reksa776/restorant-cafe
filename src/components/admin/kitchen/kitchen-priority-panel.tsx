"use client";

import { ChefHat, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatWaitDuration,
  type KitchenPriority,
  type KitchenWaitLevel,
} from "@/lib/kitchen-priority";
import { useKitchenAdvance } from "./use-kitchen-advance";

// ============================================================
// Prioritas dapur — ONE order, the one waiting the longest.
//
// This panel replaces the old empty auto-refresh box: it is compact (a single
// row on desktop), shows only what the kitchen needs to start the next order,
// and carries the SAME status action as that order's kanban card. The order
// itself stays in its column — the panel is a shortcut, not a separate queue.
// ============================================================

const TYPE_LABEL: Record<string, string> = {
  DINE_IN: "Makan di Tempat",
  TAKEAWAY: "Bawa Pulang",
  DELIVERY: "Diantar",
};

const BADGE_CLASS: Record<KitchenWaitLevel, string> = {
  urgent: "bg-red-100 text-red-700",
  warning: "bg-amber-100 text-amber-800",
  normal: "bg-slate-100 text-slate-700",
};

const CARD_CLASS: Record<KitchenWaitLevel, string> = {
  urgent: "border-red-300 ring-1 ring-red-100",
  warning: "border-amber-300",
  normal: "border-slate-200",
};

export function KitchenPriorityPanel({
  priority,
  onActionDone,
}: {
  priority: KitchenPriority | null;
  onActionDone: () => void;
}) {
  // Nothing cooking: collapse to one thin line instead of an empty tall box.
  if (!priority) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-white px-3 py-2 text-xs text-slate-500">
        <ChefHat className="h-3.5 w-3.5" />
        Tidak ada antrean masak
      </div>
    );
  }

  return <PriorityCard priority={priority} onActionDone={onActionDone} />;
}

function PriorityCard({
  priority,
  onActionDone,
}: {
  priority: KitchenPriority;
  onActionDone: () => void;
}) {
  const { order, elapsedMs, level, label, action } = priority;
  const { loading, advance } = useKitchenAdvance(order.id, action, onActionDone);

  const typeLabel = TYPE_LABEL[order.orderType] || order.orderType;
  const tableLabel =
    order.orderType === "DINE_IN" && order.table
      ? `Meja ${order.table.number}`
      : null;

  return (
    <section
      className={`rounded-2xl border bg-white p-3 shadow-sm ${CARD_CLASS[level]}`}
      aria-label="Pesanan prioritas dapur"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Pesanan prioritas
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${BADGE_CLASS[level]}`}
              title="Waktu tunggu dihitung dari jam server"
            >
              <Clock className="h-3 w-3" />
              {label} · {formatWaitDuration(elapsedMs)}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-mono text-lg font-bold text-slate-900">
              #{order.orderNumber}
            </span>
            <span className="text-xs font-medium text-slate-600">
              {typeLabel}
              {tableLabel ? ` · ${tableLabel}` : ""}
            </span>
            {order.customer?.name ? (
              <span className="text-xs text-slate-400">{order.customer.name}</span>
            ) : null}
          </div>

          <ul className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-slate-700">
            {order.items.map((item) => (
              <li key={item.id} className="inline-flex items-baseline gap-1">
                <span className="font-semibold">{item.quantity}×</span>
                <span>{item.product.name}</span>
                {item.notes ? (
                  <span className="italic text-amber-700">· {item.notes}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>

        <Button
          onClick={advance}
          disabled={loading}
          size="sm"
          className="w-full shrink-0 font-semibold sm:w-auto"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : action.label}
        </Button>
      </div>
    </section>
  );
}
