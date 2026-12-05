/**
 * Single source of truth for the order statuses a PATCH to
 * `/api/orders/[id]/status` may target.
 *
 * This list is deliberately narrower than `Prisma.OrderStatus`: PENDING is the
 * initial state an order is created in and can never be written back as a
 * transition target. Keeping ONE constant lets the Zod schema (server), the
 * API error message and the admin/kitchen UI agree on the exact strings —
 * the previous UI sent display labels ("Dikonfirmasi", "Selesai") and every
 * update was rejected with an enum error.
 */
export const ORDER_STATUSES = [
  "CONFIRMED",
  "PROCESSING",
  "READY",
  "COMPLETED",
  "CANCELLED",
] as const;

export type OrderStatusValue = (typeof ORDER_STATUSES)[number];

/** Human-readable list appended to API error messages. */
export const ORDER_STATUS_HINT = `Gunakan salah satu nilai: ${ORDER_STATUSES.join(
  ", "
)}.`;

/**
 * Trim + upper-case a status sent by a client so `"confirmed"` or
 * `" Selesai "` is normalized before the enum check instead of failing with
 * an opaque "invalid option". Non-string values are returned untouched so the
 * enum's type error still explains the problem.
 */
export function normalizeOrderStatus(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return value.trim().toUpperCase();
}

/** Type guard for values that are already a valid transition target. */
export function isOrderStatusValue(value: unknown): value is OrderStatusValue {
  return (
    typeof value === "string" &&
    (ORDER_STATUSES as readonly string[]).includes(value)
  );
}
