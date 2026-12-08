/**
 * Receipt tab helpers for the kasir order flow.
 *
 * Cash opens the tab inside the "Bayar" click gesture (blank first) and
 * redirects it once the server confirms payment. QRIS opens NOTHING when the
 * order is created: `openConfirmedReceiptTab()` is only called from `onPaid`,
 * i.e. after the iPaymu webhook has marked the order PAID.
 *
 * `openConfirmedReceiptTab()` performs NO placeholder side effects — it never
 * writes into the tab it opens — so a pending QRIS never leaves a blank or
 * "menunggu pembayaran" tab behind. The window opener is injected so the
 * opened-vs-blocked decision is unit testable without a real browser.
 */

export const RECEIPT_WINDOW_NAME = "tersaji-receipt";

export type ReceiptTabOutcome = "opened" | "blocked";

/** The subset of `Window` used here (helps tests pass a plain fake). */
export interface ReceiptWindowLike {
  closed: boolean;
  location: { replace(url: string): void };
  close?: () => void;
}

export function receiptHrefFor(
  orderNumber: string,
  autoprint: boolean
): string {
  const path = `/admin/orders/${encodeURIComponent(orderNumber)}/receipt`;
  return autoprint ? `${path}?autoprint=1` : path;
}

function defaultOpen(url: string, name: string): ReceiptWindowLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.open(url, name);
  } catch {
    return null;
  }
}

/**
 * Open a receipt tab on the payment confirmation and send it straight to the
 * `?autoprint=1` receipt page (which prints exactly once).
 *
 * - `"opened"` → the tab exists and is already on the receipt URL.
 * - `"blocked"` → the popup blocker refused the tab (or navigation failed);
 *   the caller must show the fallback receipt link dialog instead.
 */
export function openConfirmedReceiptTab(
  orderNumber: string,
  open: (url: string, name: string) => ReceiptWindowLike | null = defaultOpen
): { outcome: ReceiptTabOutcome; window: ReceiptWindowLike | null } {
  let win: ReceiptWindowLike | null;
  try {
    win = open("", RECEIPT_WINDOW_NAME);
  } catch {
    win = null;
  }
  if (!win || win.closed) {
    return { outcome: "blocked", window: null };
  }
  try {
    win.location.replace(receiptHrefFor(orderNumber, true));
    return { outcome: "opened", window: win };
  } catch {
    try {
      win.close?.();
    } catch {
      // Window already gone.
    }
    return { outcome: "blocked", window: null };
  }
}
