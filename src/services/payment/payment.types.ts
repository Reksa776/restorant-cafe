export interface PaymentItem {
  name: string;
  quantity: number;
  price: number;
}

export interface CreatePaymentInput {
  orderId: string;
  orderNumber: string;
  amount: number;
  customerName: string;
  customerPhone: string | null;
  /**
   * Buyer email. The iPaymu direct endpoint rejects requests with an empty
   * `email` (returning a misleading "unauthorized signature"), so the caller
   * should provide a real fallback (e.g. the restaurant's email) whenever the
   * customer has none.
   */
  customerEmail?: string | null;
  items: PaymentItem[];
  /**
   * iPaymu direct-payment channel: "va" (existing BCA virtual account) or
   * "qris". Defaults to "va" when omitted so legacy callers are unchanged.
   */
  channel?: "va" | "qris";
  /** Optional description override (e.g. SaaS invoice description). */
  description?: string;
  /** Optional per-call callback URL override. */
  callbackUrl?: string;
  /** Optional per-call return URL override. */
  returnUrl?: string;
}

export interface PaymentResult {
  reference: string;
  transactionId?: string | null;
  paymentUrl: string;
  /**
   * QR image for QRIS payments — either a direct image URL or a data URI
   * (already resolved from the gateway's HTML-wrapped QrImage when possible).
   */
  qrImage?: string | null;
  /** Raw QRIS payload string — used only as a fallback to re-render the QR. */
  qrString?: string | null;
  expiresAt?: Date;
  /** Provider response body (non-secret, for audit/rawResponse storage). */
  raw?: Record<string, unknown>;
}

export interface PaymentStatusResult {
  status: "PAID" | "PENDING" | "FAILED" | "EXPIRED" | "CANCELLED";
  amount: number;
  reference: string | null;
  raw: Record<string, unknown>;
}

export interface WebhookData {
  reference: string;
  status: "PAID" | "PENDING" | "FAILED" | "EXPIRED" | "CANCELLED";
  amount: number;
  rawData: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly name?: "ipaymu" | "duitku";
  createPayment(input: CreatePaymentInput): Promise<PaymentResult>;
  /** Optional gateway transaction status inquiry. */
  checkStatus?(merchantOrderId: string): Promise<PaymentStatusResult>;
  validateWebhook(payload: Record<string, unknown>, signatureHeader?: string): Promise<boolean>;
  parseWebhookPayload(payload: Record<string, unknown>): Promise<WebhookData>;
}
