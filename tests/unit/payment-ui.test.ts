import assert from "node:assert/strict";
import test from "node:test";
import {
  duitkuPopScriptUrl,
  hasPendingInvoice,
  hostedPaymentUrl,
  isDuitkuHostedPayment,
  isTerminalPaymentStatus,
  providerLabel,
  resolveCallbackDestination,
  resolveDuitkuCheckoutMode,
  resolveDuitkuReference,
  resolvePaymentDialogPlan,
  resolvePendingPaymentView,
  shouldAutoRedirectToHosted,
} from "../../src/lib/payment-ui";

test("Duitku POP payment (paymentUrl only) resolves to hosted checkout", () => {
  const payment = {
    provider: "duitku",
    method: "QRIS",
    qrImage: null,
    qrString: null,
    paymentUrl: "https://sandbox.duitku.com/topup/MD0001DS123",
  };
  assert.equal(isDuitkuHostedPayment(payment), true);
  assert.equal(providerLabel(payment.provider), "Duitku");
  assert.equal(
    hostedPaymentUrl(payment),
    "https://sandbox.duitku.com/topup/MD0001DS123"
  );
  assert.equal(resolvePendingPaymentView(payment), "hosted_checkout");
  assert.equal(shouldAutoRedirectToHosted(payment), true);
});

test("QRIS payment with qrString stays on the QR view even if a URL exists", () => {
  const payment = {
    provider: "ipaymu",
    method: "QRIS",
    qrImage: null,
    qrString: "000201010212...",
    paymentUrl: "https://example.com/pay",
  };
  assert.equal(resolvePendingPaymentView(payment), "qr");
  assert.equal(shouldAutoRedirectToHosted(payment), false);
});

test("pending payment with neither QR nor paymentUrl is an error state", () => {
  const payment = {
    provider: "duitku",
    method: "QRIS",
    qrImage: null,
    qrString: null,
    paymentUrl: null,
  };
  assert.equal(resolvePendingPaymentView(payment), "qr_unavailable");
  assert.equal(shouldAutoRedirectToHosted(payment), false);
});

test("non-http paymentUrl is ignored and never redirected", () => {
  const payment = {
    provider: "duitku",
    method: "QRIS",
    qrImage: null,
    qrString: null,
    paymentUrl: "javascript:alert(1)",
  };
  assert.equal(hostedPaymentUrl(payment), null);
  assert.equal(resolvePendingPaymentView(payment), "qr_unavailable");
});

test("callback destination separates SaaS invoices from customer orders", () => {
  assert.deepEqual(resolveCallbackDestination("INV-SAAS-20261223-ABC123"), {
    kind: "billing",
    href: "/admin/billing?invoice=INV-SAAS-20261223-ABC123",
  });
  assert.deepEqual(resolveCallbackDestination("ORD-001"), {
    kind: "order",
    href: "/order/ORD-001",
  });
  assert.equal(resolveCallbackDestination("").kind, "none");
});

test("billing polling flag flips only while an invoice is PENDING", () => {
  assert.equal(hasPendingInvoice([{ status: "PAID" }]), false);
  assert.equal(
    hasPendingInvoice([{ status: "PAID" }, { status: "PENDING" }]),
    true
  );
});

test("checkout mode defaults to pop_dialog and rejects unknown values", () => {
  assert.equal(resolveDuitkuCheckoutMode("pop_dialog"), "pop_dialog");
  assert.equal(resolveDuitkuCheckoutMode("v2_modal"), "v2_modal");
  assert.equal(resolveDuitkuCheckoutMode("redirect"), "redirect");
  assert.equal(resolveDuitkuCheckoutMode("unknown"), "pop_dialog");
  assert.equal(resolveDuitkuCheckoutMode(""), "pop_dialog");
});

test("Duitku POP script URL follows the payment host and env override", () => {
  assert.equal(
    duitkuPopScriptUrl("https://sandbox.duitku.com/topup/MD1"),
    "https://sandbox.duitku.com/lib/js/duitku.js"
  );
  assert.equal(
    duitkuPopScriptUrl("https://passport.duitku.com/topup/MD1"),
    "https://passport.duitku.com/lib/js/duitku.js"
  );
  const previous = process.env.NEXT_PUBLIC_DUITKU_POP_SCRIPT_URL;
  process.env.NEXT_PUBLIC_DUITKU_POP_SCRIPT_URL =
    "https://cdn.example.com/duitku.js";
  try {
    assert.equal(
      duitkuPopScriptUrl("https://sandbox.duitku.com/topup/MD1"),
      "https://cdn.example.com/duitku.js"
    );
  } finally {
    if (previous === undefined) {
      delete process.env.NEXT_PUBLIC_DUITKU_POP_SCRIPT_URL;
    } else {
      process.env.NEXT_PUBLIC_DUITKU_POP_SCRIPT_URL = previous;
    }
  }
});

test("dialog plan uses the POP overlay when a Duitku reference exists", () => {
  const plan = resolvePaymentDialogPlan({
    provider: "duitku",
    mode: "pop_dialog",
    reference: "REF-123",
    status: "PENDING",
    paymentUrl: "https://sandbox.duitku.com/topup/MD1",
  });
  assert.equal(plan, "pop_overlay");
});

test("dialog plan falls back to same-tab redirect when POP reference is missing", () => {
  const plan = resolvePaymentDialogPlan({
    provider: "duitku",
    mode: "pop_dialog",
    reference: "",
    status: "PENDING",
    paymentUrl: "https://sandbox.duitku.com/topup/MD1",
  });
  assert.equal(plan, "same_tab_redirect");
});

test("dialog plan shows QR in v2_modal and same-tab redirect without QR", () => {
  assert.equal(
    resolvePaymentDialogPlan({
      provider: "duitku",
      mode: "v2_modal",
      reference: "REF-123",
      status: "PENDING",
      qrString: "000201010212...",
      paymentUrl: "https://sandbox.duitku.com/topup/MD1",
    }),
    "qr"
  );
  assert.equal(
    resolvePaymentDialogPlan({
      provider: "duitku",
      mode: "v2_modal",
      reference: "REF-123",
      status: "PENDING",
      paymentUrl: "https://sandbox.duitku.com/topup/MD1",
    }),
    "same_tab_redirect"
  );
});

test("dialog plan redirects in the same tab in redirect mode", () => {
  assert.equal(
    resolvePaymentDialogPlan({
      provider: "duitku",
      mode: "redirect",
      reference: "REF-123",
      status: "PENDING",
      paymentUrl: "https://sandbox.duitku.com/topup/MD1",
    }),
    "same_tab_redirect"
  );
  assert.equal(
    resolvePaymentDialogPlan({
      provider: "duitku",
      mode: "redirect",
      reference: "REF-123",
      status: "PENDING",
      paymentUrl: null,
    }),
    "error"
  );
});

test("dialog plan is an explicit error when gateway returns neither QR nor usable reference/URL", () => {
  const plan = resolvePaymentDialogPlan({
    provider: "duitku",
    mode: "pop_dialog",
    reference: "",
    status: "PENDING",
    paymentUrl: "javascript:alert(1)",
    qrImage: null,
    qrString: null,
  });
  assert.equal(plan, "error");
  // A gateway reference alone is enough for the POP overlay (no URL needed).
  assert.equal(
    resolvePaymentDialogPlan({
      provider: "duitku",
      mode: "pop_dialog",
      reference: "REF-123",
      status: "PENDING",
      paymentUrl: null,
      qrImage: null,
      qrString: null,
    }),
    "pop_overlay"
  );
});

test("dialog plan reports paid and never shows a payment action", () => {
  assert.equal(
    resolvePaymentDialogPlan({
      provider: "duitku",
      mode: "pop_dialog",
      reference: "REF-123",
      status: "paid",
      paymentUrl: "https://sandbox.duitku.com/topup/MD1",
    }),
    "paid"
  );
  assert.equal(isTerminalPaymentStatus("PAID"), true);
  assert.equal(isTerminalPaymentStatus("PENDING"), false);
});

test("Duitku reference prefers gateway reference over merchant order id", () => {
  assert.equal(
    resolveDuitkuReference({
      externalRef: "DS-REF-1",
      transactionId: "DS-REF-2",
      reference: "DS-REF-3",
      merchantOrderId: "INV-SAAS-1",
    }),
    "DS-REF-1"
  );
  assert.equal(
    resolveDuitkuReference({ merchantOrderId: "ORD-001" }),
    "ORD-001"
  );
});
