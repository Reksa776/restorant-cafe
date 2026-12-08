/**
 * Auto-print guard for the standalone receipt tab
 * (`/admin/orders/[orderNumber]/receipt?autoprint=1`).
 *
 * The receipt page is opened right after a successful payment, and must call
 * `window.print()` EXACTLY once — never on a plain preview visit, never before
 * the order data has rendered, and never again on a re-render / React
 * StrictMode double-effect. The page keeps the "already printed" flag in a
 * `useRef`; this module only holds the pure decision so it can be unit tested
 * without a DOM.
 */

/** Only the literal `autoprint=1` requests printing. */
export function isAutoPrintRequested(
  value: string | null | undefined
): boolean {
  return value === "1";
}

export function shouldAutoPrintReceipt({
  requested,
  ready,
  alreadyPrinted,
}: {
  /** Query string asked for `autoprint=1`. */
  requested: boolean;
  /** Order data is rendered (loading/error/not-found are NOT ready). */
  ready: boolean;
  /** The one-shot ref has already fired for this page view. */
  alreadyPrinted: boolean;
}): boolean {
  return requested && ready && !alreadyPrinted;
}
