"use client";

import { UtensilsCrossed, ChefHat, PackageCheck } from "lucide-react";
import type { Order } from "@/services/order.service";
import { kitchenStatusAction } from "@/lib/kitchen-priority";
import { KitchenTicket } from "./kitchen-ticket";

// ============================================================
// Column definitions
// ============================================================

interface ColumnDef {
  key: string;
  label: string;
  Icon: typeof UtensilsCrossed;
  /** CSS class for the column header accent. */
  headerClass: string;
  /** CSS class for ticket top accent strip. */
  ticketAccent: string;
  /** Which statuses belong in this column. */
  statuses: string[];
}

const COLUMNS: ColumnDef[] = [
  {
    key: "new",
    label: "BARU",
    Icon: UtensilsCrossed,
    headerClass: "bg-amber-500",
    ticketAccent: "bg-amber-400",
    statuses: ["PENDING", "CONFIRMED"],
  },
  {
    key: "preparing",
    label: "SEDANG DIBUAT",
    Icon: ChefHat,
    headerClass: "bg-blue-500",
    ticketAccent: "bg-blue-500",
    statuses: ["PROCESSING"],
  },
  {
    key: "ready",
    label: "SIAP",
    Icon: PackageCheck,
    headerClass: "bg-emerald-500",
    ticketAccent: "bg-emerald-500",
    statuses: ["READY"],
  },
];

// ============================================================
// Board component
// ============================================================

interface KitchenBoardProps {
  orders: Order[];
  /** Server-based "now" in epoch ms, used for the wait-duration badges. */
  nowMs: number;
  onActionDone: () => void;
}

export function KitchenBoard({ orders, nowMs, onActionDone }: KitchenBoardProps) {
  // Group orders into columns
  const grouped = COLUMNS.map((col) => ({
    ...col,
    items: orders.filter((o) => col.statuses.includes(o.status)),
  }));

  const totalActive = orders.length;

  return (
    <div className="flex flex-col h-full">
      {/* Column headers with counts */}
      <div className="grid grid-cols-3 gap-3 mb-3">
        {grouped.map((col) => (
          <div
            key={col.key}
            className="flex items-center justify-between rounded-lg bg-white border px-3 py-2.5"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`flex items-center justify-center h-7 w-7 rounded-md text-white shrink-0 ${col.headerClass}`}
              >
                <col.Icon className="h-4 w-4" />
              </div>
              <span className="font-semibold text-sm text-gray-800 truncate">
                {col.label}
              </span>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600">
              {col.items.length}
            </span>
          </div>
        ))}
      </div>

      {/* Empty state */}
      {totalActive === 0 && (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-16">
          <ChefHat className="h-16 w-16 text-gray-300 mb-4" />
          <p className="text-lg font-medium text-slate-400">
            Belum ada pesanan di dapur
          </p>
          <p className="text-sm text-gray-300 mt-1">
            Pesanan baru akan muncul di sini
          </p>
        </div>
      )}

      {/* Kanban columns */}
      {totalActive > 0 && (
        <div className="grid grid-cols-3 gap-3 flex-1 min-h-0">
          {grouped.map((col) => (
            <div
              key={col.key}
              className="flex flex-col min-h-0"
            >
              <div className="flex-1 overflow-y-auto space-y-3 pr-1 kitchen-scroll">
                {col.items.length === 0 && (
                  <div className="flex items-center justify-center h-24 text-xs text-slate-400">
                    Kosong
                  </div>
                )}
                {col.items.map((order) => {
                  const action = kitchenStatusAction(order.status);
                  if (!action) return null;
                  return (
                    <KitchenTicket
                      key={order.id}
                      order={order}
                      nowMs={nowMs}
                      action={action}
                      accentClass={col.ticketAccent}
                      onActionDone={onActionDone}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
