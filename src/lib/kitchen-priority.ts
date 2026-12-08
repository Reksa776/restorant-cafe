/**
 * KDS priority helpers.
 *
 * The kitchen board (`/admin/kitchen`) highlights ONE order: the active order
 * that has been waiting the longest. Everything here is pure so the selection
 * can be unit tested without React or the network.
 *
 * Waiting time is always measured against the SERVER clock (`nowMs` is the
 * device clock + the offset measured from `serverTime`), so a tablet with a
 * wrong clock cannot distort the queue order or the labels.
 */

import type { Order } from "@/services/order.service";
import type { OrderStatusValue } from "@/lib/order-status";

/** Statuses that still need the kitchen. READY/COMPLETED/CANCELLED are out. */
export const KITCHEN_PRIORITY_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
] as const;

export type KitchenWaitLevel = "normal" | "warning" | "urgent";
export type KitchenPriorityLabel = "TERLAMA" | "LAMA" | "URGENT";

export const WAIT_WARNING_MS = 10 * 60_000;
export const WAIT_URGENT_MS = 20 * 60_000;

/** > 20 menit urgent, > 10 menit warning, sisanya normal. */
export function kitchenWaitLevel(elapsedMs: number): KitchenWaitLevel {
  if (elapsedMs >= WAIT_URGENT_MS) return "urgent";
  if (elapsedMs >= WAIT_WARNING_MS) return "warning";
  return "normal";
}

/**
 * Label shown on the priority panel. "TERLAMA" marks the head of the queue
 * even while it is still under 10 minutes old.
 */
export function kitchenPriorityLabel(
  level: KitchenWaitLevel
): KitchenPriorityLabel {
  if (level === "urgent") return "URGENT";
  if (level === "warning") return "LAMA";
  return "TERLAMA";
}

export interface KitchenStatusAction {
  label: "MULAI" | "SIAP" | "SELESAI";
  /** Exact enum value sent to the API. */
  targetStatus: OrderStatusValue;
  /** Two-step transition (PENDING → CONFIRMED → PROCESSING). */
  intermediateStatus?: OrderStatusValue;
}

/**
 * The SAME action the kanban column would render for this order. Returns null
 * for statuses the kitchen board does not act on.
 */
export function kitchenStatusAction(
  status: string
): KitchenStatusAction | null {
  switch (status) {
    case "PENDING":
      return {
        label: "MULAI",
        targetStatus: "PROCESSING",
        intermediateStatus: "CONFIRMED",
      };
    case "CONFIRMED":
      return { label: "MULAI", targetStatus: "PROCESSING" };
    case "PROCESSING":
      return { label: "SIAP", targetStatus: "READY" };
    case "READY":
      return { label: "SELESAI", targetStatus: "COMPLETED" };
    default:
      return null;
  }
}

/** Compact duration label for the wait badges ("<1m", "7m", "1h 5m"). */
export function formatWaitDuration(elapsedMs: number): string {
  const mins = Math.floor(Math.max(0, elapsedMs) / 60_000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export interface KitchenPriority {
  order: Order;
  elapsedMs: number;
  level: KitchenWaitLevel;
  label: KitchenPriorityLabel;
  action: KitchenStatusAction;
}

/**
 * Pick the single order that has been waiting the longest among the loaded
 * orders (no extra fetch). `READY`, `COMPLETED` and `CANCELLED` are ignored,
 * as are rows with an unparsable `createdAt`. Returns null when the queue is
 * empty so the caller can collapse the panel to one thin line.
 */
export function selectKitchenPriority(
  orders: readonly Order[],
  nowMs: number
): KitchenPriority | null {
  let oldest: Order | null = null;
  let oldestCreatedMs = Number.POSITIVE_INFINITY;

  for (const order of orders) {
    if (
      !(KITCHEN_PRIORITY_STATUSES as readonly string[]).includes(order.status)
    ) {
      continue;
    }
    const createdMs = new Date(order.createdAt).getTime();
    if (!Number.isFinite(createdMs)) continue;
    if (createdMs < oldestCreatedMs) {
      oldest = order;
      oldestCreatedMs = createdMs;
    }
  }

  if (!oldest) return null;
  const action = kitchenStatusAction(oldest.status);
  if (!action) return null;

  const elapsedMs = Math.max(0, nowMs - oldestCreatedMs);
  const level = kitchenWaitLevel(elapsedMs);

  return {
    order: oldest,
    elapsedMs,
    level,
    label: kitchenPriorityLabel(level),
    action,
  };
}
