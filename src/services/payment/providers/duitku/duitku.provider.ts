import crypto from "crypto";
import { AppError, PaymentError } from "@/lib/errors";
import type {
  PaymentProvider,
  CreatePaymentInput,
  PaymentResult,
  PaymentStatusResult,
  WebhookData,
} from "../../payment.types";

// ============================================================
// DUITKU PAYMENT PROVIDER (POP API)
//
// Implements the existing PaymentProvider contract with Duitku's hosted
// checkout (POP createInvoice), transaction status inquiry, and callback
// signature verification. No secrets are ever logged.
//
// Environment:
//   DUITKU_ENV=sandbox    -> api-sandbox.duitku.com / sandbox.duitku.com
//   DUITKU_ENV=production -> api-prod.duitku.com / passport.duitku.com
//   DUITKU_MERCHANT_CODE, DUITKU_API_KEY (required for API calls)
//   DUITKU_CALLBACK_URL (fallback: <NEXT_PUBLIC_APP_URL>/api/webhooks/duitku)
//   DUITKU_RETURN_URL   (fallback: <NEXT_PUBLIC_APP_URL>/payment/callback)
//   DUITKU_EXPIRY_MINUTES (optional, default 60)
//   DUITKU_PAYMENT_METHOD_QRIS / DUITKU_PAYMENT_METHOD_VA (optional codes)
// ============================================================

export type DuitkuEnvironment = "sandbox" | "production";

export interface DuitkuConfig {
  environment: DuitkuEnvironment;
  merchantCode: string;
  apiKey: string;
  callbackUrl: string;
  returnUrl: string;
  createInvoiceUrl: string;
  transactionStatusUrl: string;
  expiryMinutes: number;
  qrisPaymentMethod: string;
  vaPaymentMethod: string;
  configured: boolean;
}

export class DuitkuConfigError extends AppError {
  constructor(message: string) {
    super(message, 500, "DUITKU_CONFIG_INVALID");
    this.name = "DuitkuConfigError";
  }
}

function readEnv(name: string): string {
  return (process.env[name] || "").trim();
}

/**
 * Public storefront origin used for callback/return URLs. Mirrors the iPaymu
 * provider so a blank NEXT_PUBLIC_APP_URL never produces an invalid URL.
 */
export function resolvePublicBaseUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.AUTH_URL,
    process.env.NEXTAUTH_URL,
  ];
  for (const candidate of candidates) {
    const value = (candidate || "").trim().replace(/\/+$/, "");
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "http:" || url.protocol === "https:") return value;
    } catch {
      // Not an absolute URL — try the next candidate.
    }
  }
  return "http://localhost:3000";
}

export function resolveDuitkuEnvironment(): DuitkuEnvironment {
  const raw = readEnv("DUITKU_ENV").toLowerCase();
  if (!raw || raw === "sandbox" || raw === "test" || raw === "development") {
    return "sandbox";
  }
  if (raw === "production" || raw === "live") return "production";
  throw new DuitkuConfigError(
    `DUITKU_ENV tidak valid ("${raw}"). Gunakan "sandbox" atau "production".`
  );
}

export function resolveDuitkuConfig(): DuitkuConfig {
  const environment = resolveDuitkuEnvironment();
  const baseUrl = resolvePublicBaseUrl();
  const rawExpiry = Number(readEnv("DUITKU_EXPIRY_MINUTES"));
  const expiryMinutes =
    Number.isFinite(rawExpiry) && rawExpiry > 0 ? Math.trunc(rawExpiry) : 60;
  const merchantCode = readEnv("DUITKU_MERCHANT_CODE");
  const apiKey = readEnv("DUITKU_API_KEY");

  return {
    environment,
    merchantCode,
    apiKey,
    callbackUrl:
      readEnv("DUITKU_CALLBACK_URL") || `${baseUrl}/api/webhooks/duitku`,
    returnUrl: readEnv("DUITKU_RETURN_URL") || `${baseUrl}/payment/callback`,
    createInvoiceUrl:
      environment === "production"
        ? "https://api-prod.duitku.com/api/merchant/createInvoice"
        : "https://api-sandbox.duitku.com/api/merchant/createInvoice",
    transactionStatusUrl:
      environment === "production"
        ? "https://passport.duitku.com/webapi/api/merchant/transactionStatus"
        : "https://sandbox.duitku.com/webapi/api/merchant/transactionStatus",
    expiryMinutes,
    qrisPaymentMethod: readEnv("DUITKU_PAYMENT_METHOD_QRIS"),
    vaPaymentMethod: readEnv("DUITKU_PAYMENT_METHOD_VA"),
    configured: Boolean(merchantCode && apiKey),
  };
}

// ------------------------------------------------------------
// Pure signature helpers (also used by unit tests)
// ------------------------------------------------------------

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf-8").digest("hex").toLowerCase();
}

function md5Hex(value: string): string {
  return crypto.createHash("md5").update(value, "utf-8").digest("hex").toLowerCase();
}

function hmacHex(message: string, apiKey: string): string {
  return crypto
    .createHmac("sha256", apiKey)
    .update(message, "utf-8")
    .digest("hex")
    .toLowerCase();
}

/**
 * POP createInvoice V2 header signature:
 * stringToSign = merchantCode + timestamp + sha256(minifiedJsonBody)
 * signature = HMAC_SHA256(stringToSign, apiKey)
 */
export function createInvoiceSignatureV2(
  merchantCode: string,
  timestamp: string,
  jsonBody: string,
  apiKey: string
): string {
  return hmacHex(`${merchantCode}${timestamp}${sha256Hex(jsonBody)}`, apiKey);
}

/** POP createInvoice legacy V1 header signature: merchantCode + timestamp. */
export function createInvoiceSignatureV1(
  merchantCode: string,
  timestamp: string,
  apiKey: string
): string {
  return hmacHex(`${merchantCode}${timestamp}`, apiKey);
}

/** Transaction status inquiry: HMAC_SHA256(merchantCode + merchantOrderId). */
export function transactionStatusSignature(
  merchantCode: string,
  merchantOrderId: string,
  apiKey: string
): string {
  return hmacHex(`${merchantCode}${merchantOrderId}`, apiKey);
}

/**
 * Callback signature V2:
 * merchantCode + amount + merchantOrderId + reference + paymentCode +
 * resultCode + publisherOrderId
 */
export function callbackSignatureV2(
  payload: Record<string, unknown>,
  apiKey: string
): string {
  const raw = (key: string) =>
    payload[key] === undefined || payload[key] === null ? "" : String(payload[key]);
  return hmacHex(
    `${raw("merchantCode")}${raw("amount")}${raw("merchantOrderId")}${raw(
      "reference"
    )}${raw("paymentCode")}${raw("resultCode")}${raw("publisherOrderId")}`,
    apiKey
  );
}

/** Callback signature V1: merchantCode + amount + merchantOrderId. */
export function callbackSignatureV1(
  payload: Record<string, unknown>,
  apiKey: string
): string {
  const raw = (key: string) =>
    payload[key] === undefined || payload[key] === null ? "" : String(payload[key]);
  return hmacHex(`${raw("merchantCode")}${raw("amount")}${raw("merchantOrderId")}`, apiKey);
}

/** Legacy callback signature: MD5(merchantCode + amount + merchantOrderId + apiKey). */
export function callbackSignatureLegacyMd5(
  payload: Record<string, unknown>,
  apiKey: string
): string {
  const raw = (key: string) =>
    payload[key] === undefined || payload[key] === null ? "" : String(payload[key]);
  return md5Hex(
    `${raw("merchantCode")}${raw("amount")}${raw("merchantOrderId")}${apiKey}`
  );
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf-8");
  const right = Buffer.from(b, "utf-8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export class DuitkuProvider implements PaymentProvider {
  readonly name = "duitku" as const;
  private config: DuitkuConfig;

  constructor(config?: DuitkuConfig) {
    this.config = config ?? resolveDuitkuConfig();
  }

  private requireConfig(): DuitkuConfig {
    const config = this.config;
    if (config.configured) return config;
    const prefix = config.environment === "production" ? "production" : "sandbox";
    throw new DuitkuConfigError(
      `Kredensial Duitku ${prefix} belum lengkap. Set DUITKU_MERCHANT_CODE dan ` +
        `DUITKU_API_KEY untuk DUITKU_ENV=${config.environment}.`
    );
  }

  async createPayment(input: CreatePaymentInput): Promise<PaymentResult> {
    const config = this.requireConfig();
    const preview = (text: string, max = 400) =>
      text.length > max ? `${text.slice(0, max)}…` : text;

    const amount = Math.round(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new PaymentError("Nominal pembayaran tidak valid");
    }

    const orderNumber = (input.orderNumber || "").trim().slice(0, 50);
    if (!orderNumber) {
      throw new PaymentError("Nomor pesanan wajib diisi");
    }

    const buyerEmail =
      (input.customerEmail || "").trim() || "customer@example.com";
    const buyerPhone =
      (input.customerPhone || "").replace(/\D/g, "") || "081000000000";
    const customerVaName =
      (input.customerName || "Customer").trim().slice(0, 20) || "Customer";
    const productDetails = (
      input.description || `Pesanan ${orderNumber}`
    ).slice(0, 255);

    // Duitku rejects the invoice (HTTP 409) when the sum of itemDetails does
    // not equal paymentAmount. Use the item list only when it matches exactly;
    // otherwise fall back to one summary line for the full amount (covers
    // discounts, tax, delivery fees).
    const mappedItems = (input.items || [])
      .map((item) => ({
        name: (item.name || "Item").trim().slice(0, 100) || "Item",
        price: Math.round(Number(item.price)),
        quantity: Math.max(1, Math.trunc(Number(item.quantity) || 1)),
      }))
      .filter((item) => Number.isFinite(item.price) && item.price > 0);
    const itemsTotal = mappedItems.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0
    );
    const itemDetails =
      mappedItems.length > 0 && itemsTotal === amount
        ? mappedItems
        : [{ name: productDetails, price: amount, quantity: 1 }];

    const channel = input.channel === "qris" ? "qris" : "va";
    const paymentMethod =
      channel === "qris"
        ? config.qrisPaymentMethod
        : config.vaPaymentMethod;

    const body: Record<string, unknown> = {
      merchantCode: config.merchantCode,
      paymentAmount: amount,
      merchantOrderId: orderNumber,
      productDetails,
      email: buyerEmail,
      phoneNumber: buyerPhone,
      customerVaName,
      itemDetails,
      customerDetail: {
        firstName: customerVaName,
        lastName: "",
        email: buyerEmail,
        phoneNumber: buyerPhone,
        billingAddress: {
          firstName: customerVaName,
          lastName: "",
          address: "-",
          city: "-",
          postalCode: "00000",
          phoneNumber: buyerPhone,
          countryCode: "ID",
        },
      },
      callbackUrl: input.callbackUrl || config.callbackUrl,
      returnUrl: input.returnUrl || config.returnUrl,
      expiryPeriod: config.expiryMinutes,
      ...(paymentMethod ? { paymentMethod } : {}),
    };

    const jsonBody = JSON.stringify(body);
    const timestamp = String(Date.now());
    const signature = createInvoiceSignatureV2(
      config.merchantCode,
      timestamp,
      jsonBody,
      config.apiKey
    );

    try {
      const response = await fetch(config.createInvoiceUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-duitku-timestamp": timestamp,
          "x-duitku-merchantcode": config.merchantCode,
          "x-duitku-signature-version": "2",
          "x-duitku-signature": signature,
        },
        body: jsonBody,
        signal: AbortSignal.timeout(20_000),
      });

      const responseText = await response.text();
      let result: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = responseText.trim()
          ? JSON.parse(responseText)
          : null;
        result =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
      } catch {
        result = null;
      }

      const statusCode =
        result?.statusCode != null ? String(result.statusCode) : "";
      const statusMessage =
        typeof result?.statusMessage === "string" ? result.statusMessage : "";
      const paymentUrl =
        typeof result?.paymentUrl === "string" ? result.paymentUrl : "";

      if (!response.ok || !result || !paymentUrl || (statusCode && statusCode !== "00")) {
        console.error("[Duitku] createInvoice failed", {
          httpStatus: response.status,
          statusCode: statusCode || null,
          statusMessage: statusMessage ? preview(statusMessage, 300) : "",
          rawBody: preview(responseText, 1000),
        });
        throw new PaymentError(
          `Gagal membuat pembayaran Duitku${
            statusMessage || (response.status ? ` (HTTP ${response.status})` : "")
          }`
        );
      }

      const reference =
        (typeof result.reference === "string" && result.reference) ||
        orderNumber;

      return {
        reference,
        transactionId: reference,
        paymentUrl,
        qrImage: null,
        qrString: null,
        expiresAt: new Date(Date.now() + config.expiryMinutes * 60_000),
        raw: result,
      };
    } catch (error) {
      if (error instanceof PaymentError || error instanceof DuitkuConfigError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error("[Duitku] Network error during createInvoice", {
        message: preview(message, 300),
      });
      throw new PaymentError(
        `Failed to communicate with payment provider: ${preview(message, 200)}`
      );
    }
  }

  async checkStatus(merchantOrderId: string): Promise<PaymentStatusResult> {
    const config = this.requireConfig();
    const orderId = (merchantOrderId || "").trim();
    if (!orderId) {
      throw new PaymentError("merchantOrderId wajib diisi");
    }

    const body = {
      merchantCode: config.merchantCode,
      merchantOrderId: orderId,
      signature: transactionStatusSignature(
        config.merchantCode,
        orderId,
        config.apiKey
      ),
    };

    try {
      const response = await fetch(config.transactionStatusUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const text = await response.text();
      let result: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = text.trim() ? JSON.parse(text) : null;
        result =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
      } catch {
        result = null;
      }
      if (!response.ok || !result) {
        throw new PaymentError(
          `Gagal memeriksa status Duitku (HTTP ${response.status})`
        );
      }

      const statusCode =
        result.statusCode != null ? String(result.statusCode).trim() : "";
      let status: PaymentStatusResult["status"];
      if (statusCode === "00") status = "PAID";
      else if (statusCode === "01") status = "PENDING";
      else status = "FAILED";

      const amountRaw = result.amount;
      const amount = Number(amountRaw);

      return {
        status,
        amount: Number.isFinite(amount) ? amount : 0,
        reference:
          typeof result.reference === "string" ? result.reference : null,
        raw: result,
      };
    } catch (error) {
      if (error instanceof PaymentError || error instanceof DuitkuConfigError) {
        throw error;
      }
      throw new PaymentError(
        `Gagal menghubungi Duitku: ${
          error instanceof Error ? error.message : "unknown error"
        }`
      );
    }
  }

  async validateWebhook(
    payload: Record<string, unknown>,
    _signatureHeader?: string
  ): Promise<boolean> {
    try {
      const config = this.config;
      if (!config.configured) return false;

      const merchantCode =
        payload.merchantCode != null ? String(payload.merchantCode) : "";
      if (!merchantCode || !constantTimeEqual(merchantCode, config.merchantCode)) {
        return false;
      }

      const provided =
        typeof payload.signature === "string"
          ? payload.signature.trim().toLowerCase()
          : "";
      if (!provided) return false;

      // POP callback V2 (current), V1 (legacy API), and legacy MD5 callback.
      const candidates = [
        callbackSignatureV2(payload, config.apiKey),
        callbackSignatureV1(payload, config.apiKey),
        callbackSignatureLegacyMd5(payload, config.apiKey),
      ];
      return candidates.some((candidate) => constantTimeEqual(candidate, provided));
    } catch {
      return false;
    }
  }

  async parseWebhookPayload(
    payload: Record<string, unknown>
  ): Promise<WebhookData> {
    const resultCode =
      payload.resultCode != null
        ? String(payload.resultCode).trim()
        : payload.statusCode != null
          ? String(payload.statusCode).trim()
          : "";

    let status: WebhookData["status"];
    switch (resultCode) {
      case "00":
        status = "PAID";
        break;
      case "01":
        status = "PENDING";
        break;
      case "02":
      default:
        status = "FAILED";
        break;
    }

    const amountValue = Number(payload.amount ?? payload.paymentAmount ?? 0);
    const reference =
      payload.merchantOrderId != null
        ? String(payload.merchantOrderId)
        : payload.reference != null
          ? String(payload.reference)
          : "";

    return {
      reference,
      status,
      amount: Number.isFinite(amountValue) ? amountValue : 0,
      rawData: payload,
    };
  }
}
