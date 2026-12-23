// ============================================================
// Pure UI helpers for hosted-checkout (Duitku POP) vs QRIS payments.
// Kept framework-free so the decision logic is unit tested.
// ============================================================

export type PendingPaymentView = "qr" | "hosted_checkout" | "qr_unavailable";

export type DuitkuCheckoutMode = "pop_dialog" | "v2_modal" | "redirect";

export type PaymentDialogPlan =
  | "paid"
  | "pop_overlay"
  | "qr"
  | "same_tab_redirect"
  | "error";

export interface PendingPaymentLike {
  provider?: string | null;
  method?: string | null;
  qrImage?: string | null;
  qrString?: string | null;
  paymentUrl?: string | null;
}

export interface PaymentDialogInput {
  provider?: string | null;
  mode?: DuitkuCheckoutMode | string | null;
  reference?: string | null;
  status?: string | null;
  qrImage?: string | null;
  qrString?: string | null;
  paymentUrl?: string | null;
}

/** Provider label shown in the payment UI. */
export function providerLabel(provider?: string | null): string {
  return (provider || "").toLowerCase() === "duitku" ? "Duitku" : "iPaymu";
}

/** True when the payment is a Duitku hosted-checkout (POP) payment. */
export function isDuitkuHostedPayment(payment: PendingPaymentLike): boolean {
  return (payment.provider || "").toLowerCase() === "duitku";
}

/** Valid absolute http(s) payment URL, or null. */
export function hostedPaymentUrl(payment: PendingPaymentLike): string | null {
  const value = (payment.paymentUrl || "").trim();
  if (!/^https?:\/\//i.test(value)) return null;
  return value;
}

/**
 * What the pending payment screen must render:
 * - "qr"              → show the QR (gateway qrImage or rendered qrString).
 * - "hosted_checkout" → Duitku POP returns only paymentUrl: link/redirect.
 * - "qr_unavailable"  → pending but the gateway returned neither QR nor URL
 *                       (error state, never an endless loading spinner).
 */
export function resolvePendingPaymentView(
  payment: PendingPaymentLike
): PendingPaymentView {
  if (payment.qrImage || payment.qrString) return "qr";
  if (hostedPaymentUrl(payment)) return "hosted_checkout";
  return "qr_unavailable";
}

/** Auto-redirect is offered only for a hosted checkout without a QR. */
export function shouldAutoRedirectToHosted(payment: PendingPaymentLike): boolean {
  return resolvePendingPaymentView(payment) === "hosted_checkout";
}

/**
 * Destination after a gateway return/callback. SaaS invoice numbers are
 * prefixed `INV-SAAS-`; everything else is treated as an order number.
 */
export function resolveCallbackDestination(ref: string | null | undefined): {
  kind: "order" | "billing" | "none";
  href: string;
} {
  const value = (ref || "").trim();
  if (!value) return { kind: "none", href: "/menu" };
  if (/^INV-SAAS-/i.test(value)) {
    return {
      kind: "billing",
      href: `/admin/billing?invoice=${encodeURIComponent(value)}`,
    };
  }
  return { kind: "order", href: `/order/${encodeURIComponent(value)}` };
}

/** Poll the billing overview while at least one invoice is still PENDING. */
export function hasPendingInvoice(invoices: Array<{ status?: string | null }>): boolean {
  return invoices.some((invoice) => (invoice.status || "") === "PENDING");
}

/** Terminal statuses that stop status polling in the payment dialog. */
export function isTerminalPaymentStatus(status?: string | null): boolean {
  return ["PAID", "EXPIRED", "FAILED", "CANCELLED"].includes(
    (status || "").trim().toUpperCase()
  );
}

/**
 * Resolve the Duitku checkout UI mode from `DUITKU_CHECKOUT_MODE` /
 * `NEXT_PUBLIC_DUITKU_CHECKOUT_MODE`. Unknown or empty values fall back to
 * the safe hosted overlay mode (`pop_dialog`).
 */
export function resolveDuitkuCheckoutMode(
  raw?: string | null
): DuitkuCheckoutMode {
  const value = (
    raw ??
    process.env.NEXT_PUBLIC_DUITKU_CHECKOUT_MODE ??
    process.env.DUITKU_CHECKOUT_MODE ??
    ""
  )
    .trim()
    .toLowerCase();
  if (value === "v2_modal" || value === "redirect" || value === "pop_dialog") {
    return value;
  }
  return "pop_dialog";
}

/**
 * Duitku POP JS overlay script URL. Derived from the hosted payment URL so
 * sandbox and production never mix; override with
 * `NEXT_PUBLIC_DUITKU_POP_SCRIPT_URL` when Duitku changes the asset host.
 */
export function duitkuPopScriptUrl(
  paymentUrl?: string | null
): string {
  const override = (
    process.env.NEXT_PUBLIC_DUITKU_POP_SCRIPT_URL || ""
  ).trim();
  if (/^https?:\/\//i.test(override)) return override;
  const url = (paymentUrl || "").toLowerCase();
  if (url.includes("sandbox.duitku.com")) {
    return "https://sandbox.duitku.com/lib/js/duitku.js";
  }
  if (url.includes("duitku.com")) {
    return "https://passport.duitku.com/lib/js/duitku.js";
  }
  return "https://sandbox.duitku.com/lib/js/duitku.js";
}

/**
 * Pick the reference Duitku expects for `checkout.process` /
 * `merchantOrderId`. Prefer the gateway reference, then the invoice/order
 * number already available in the UI.
 */
export function resolveDuitkuReference(input: {
  externalRef?: string | null;
  reference?: string | null;
  transactionId?: string | null;
  merchantOrderId?: string | null;
}): string {
  return (
    input.externalRef ||
    input.transactionId ||
    input.reference ||
    input.merchantOrderId ||
    ""
  ).trim();
}

/**
 * Decide what the unified payment dialog renders. Pure function so the
 * same-tab fallback and error state are covered by unit tests:
 * - PAID                                  → "paid"
 * - Duitku + pop_dialog + reference       → "pop_overlay"
 * - QR data available                     → "qr"
 * - valid paymentUrl (fallback)           → "same_tab_redirect"
 * - nothing usable                        → "error" (never a spinner)
 */
export function resolvePaymentDialogPlan(
  input: PaymentDialogInput
): PaymentDialogPlan {
  if ((input.status || "").trim().toUpperCase() === "PAID") return "paid";

  const mode = resolveDuitkuCheckoutMode(input.mode);
  const url = hostedPaymentUrl({
    paymentUrl: input.paymentUrl,
  });
  const hasQr = Boolean(input.qrImage || input.qrString);
  const reference = (input.reference || "").trim();
  const isDuitku = (input.provider || "").toLowerCase() === "duitku";

  if (mode === "redirect") {
    return url ? "same_tab_redirect" : "error";
  }

  if (mode === "pop_dialog" && isDuitku) {
    if (reference) return "pop_overlay";
    return url ? "same_tab_redirect" : "error";
  }

  // v2_modal (or non-Duitku provider): internal modal with QR/instructions.
  if (hasQr) return "qr";
  return url ? "same_tab_redirect" : "error";
}
