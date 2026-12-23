import crypto from "crypto";
import { AppError, PaymentError } from "@/lib/errors";
import {
  DuitkuConfigError,
  DuitkuProvider,
  resolveDuitkuConfig,
} from "@/services/payment/providers/duitku/duitku.provider";
import { resolvePaymentGateway } from "@/services/payment/provider-factory";

// ============================================================
// MASTER iPaymu CLIENT — SaaS billing (platform → merchant)
//
// Deliberately separate from the per-tenant order payment provider: SaaS
// invoices always use the PLATFORM's credentials, never a merchant's own
// gateway account, and their return/notify URLs point at /admin/billing +
// /api/webhooks/saas-billing.
//
// Environment selection (IPAYMU_ENV, legacy IPAYMU_ENVIRONMENT):
//   production → IPAYMU_PRODUCTION_VA / IPAYMU_PRODUCTION_API_KEY
//   sandbox    → IPAYMU_SANDBOX_VA / IPAYMU_SANDBOX_API_KEY
// Both fall back to the legacy IPAYMU_VA / IPAYMU_API_KEY pair. Production
// NEVER silently degrades to MOCK: missing live credentials raise a clear
// configuration error instead of creating an invoice that cannot be paid.
//
// Signature algorithm mirrors the official iPaymu v2 SDK:
//   hash = sha256(jsonBody) (lowercase hex)
//   sign = HMAC_SHA256(`POST:${va}:${hash}:${apiKey}`, apiKey) (hex)
//   headers: va, signature, timestamp (YYYYMMDDHHmmss)
// ============================================================

export type IpaymuEnvironment = "production" | "sandbox";

export interface SaasPaymentInput {
  invoiceNumber: string;
  amount: number;
  description: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export interface SaasPaymentResult {
  mode: "IPAYMU" | "DUITKU" | "MOCK";
  paymentUrl: string;
  externalRef: string;
  raw: Record<string, unknown>;
}

export interface SaasIpaymuConfig {
  environment: IpaymuEnvironment;
  va: string;
  apiKey: string;
  baseUrl: string;
  /** Both `va` and `apiKey` are present. */
  configured: boolean;
}

/**
 * Raised when the selected iPaymu environment is misconfigured. Kept distinct
 * from PaymentError so a deployment mistake is obvious in logs and never
 * looks like a merchant payment failure.
 */
export class IpaymuConfigError extends AppError {
  constructor(message: string) {
    super(message, 500, "IPAYMU_CONFIG_INVALID");
    this.name = "IpaymuConfigError";
  }
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}

function readEnv(name: string): string {
  return (process.env[name] || "").trim();
}

function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  // Accept both an origin (https://sandbox.ipaymu.com) and the full API base.
  return /^https?:\/\/[^/]+$/i.test(trimmed) ? `${trimmed}/api/v2` : trimmed;
}

/** Resolve the environment selected for THIS deployment. */
export function resolveIpaymuEnvironment(): IpaymuEnvironment {
  const raw = (readEnv("IPAYMU_ENV") || readEnv("IPAYMU_ENVIRONMENT") || "sandbox")
    .toLowerCase();
  if (raw === "production" || raw === "live") return "production";
  if (raw === "sandbox" || raw === "test" || raw === "development") {
    return "sandbox";
  }
  throw new IpaymuConfigError(
    `IPAYMU_ENV tidak valid ("${raw}"). Gunakan "production" atau "sandbox".`
  );
}

export function isProductionIpaymu(): boolean {
  return resolveIpaymuEnvironment() === "production";
}

/** True when Duitku is the active gateway (PAYMENT_GATEWAY/DUITKU_ENV). */
export function isDuitkuPaymentActive(): boolean {
  return resolvePaymentGateway() === "duitku";
}

/** True when the ACTIVE gateway environment is production (any provider). */
export function isProductionPaymentGateway(): boolean {
  if (resolvePaymentGateway() === "duitku") {
    return resolveDuitkuConfig().environment === "production";
  }
  return isProductionIpaymu();
}

/**
 * Resolve the credentials for the CURRENT `IPAYMU_ENV`. No network access and
 * no fallback from production to sandbox: the selected environment is the
 * only one that can be used.
 */
export function resolveSaasIpaymuConfig(): SaasIpaymuConfig {
  const environment = resolveIpaymuEnvironment();
  const va =
    environment === "production"
      ? readEnv("IPAYMU_PRODUCTION_VA") || readEnv("IPAYMU_VA")
      : readEnv("IPAYMU_SANDBOX_VA") || readEnv("IPAYMU_VA");
  const apiKey =
    environment === "production"
      ? readEnv("IPAYMU_PRODUCTION_API_KEY") || readEnv("IPAYMU_API_KEY")
      : readEnv("IPAYMU_SANDBOX_API_KEY") || readEnv("IPAYMU_API_KEY");

  const defaultBase =
    environment === "production"
      ? "https://my.ipaymu.com/api/v2"
      : "https://sandbox.ipaymu.com/api/v2";
  const baseUrl =
    environment === "production"
      ? normalizeBaseUrl(readEnv("IPAYMU_PRODUCTION_BASE_URL")) || defaultBase
      : normalizeBaseUrl(
          readEnv("IPAYMU_SANDBOX_BASE_URL") || readEnv("IPAYMU_BASE_URL")
        ) || defaultBase;

  return {
    environment,
    va,
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, ""),
    configured: Boolean(va && apiKey),
  };
}

function requireCredentials(): SaasIpaymuConfig {
  const config = resolveSaasIpaymuConfig();
  if (config.configured) return config;

  const prefix =
    config.environment === "production" ? "IPAYMU_PRODUCTION" : "IPAYMU_SANDBOX";
  throw new IpaymuConfigError(
    `Kredensial iPaymu ${config.environment} belum lengkap. ` +
      `Set ${prefix}_VA dan ${prefix}_API_KEY (atau fallback IPAYMU_VA / IPAYMU_API_KEY) ` +
      `sebelum membuat invoice berbayar.`
  );
}

/**
 * True only when the app is NOT in production and no credentials exist for
 * the selected environment. In production this is always false so the billing
 * UI/webhook never treats a missing live key as "simulation".
 */
export function isSaasPaymentMockMode(): boolean {
  // Duitku sandbox is a REAL gateway, not a mock: missing credentials raise
  // a configuration error instead of silently settling invoices locally.
  if (resolvePaymentGateway() === "duitku") return false;
  if (isProductionIpaymu()) return false;
  return !resolveSaasIpaymuConfig().configured;
}

/**
 * Explicit opt-in for simulated settlement. `confirm-mock` is disabled unless
 * this is exactly "true". Production additionally needs the deliberate
 * `SAAS_ALLOW_PRODUCTION_SIMULATION` override and a platform-owner session.
 */
export function isMockBillingExplicitlyAllowed(): boolean {
  return readEnv("SAAS_ALLOW_MOCK_BILLING").toLowerCase() === "true";
}

export function isProductionSimulationOverrideEnabled(): boolean {
  return (
    readEnv("SAAS_ALLOW_PRODUCTION_SIMULATION").toLowerCase() === "true"
  );
}

function timestamp(): string {
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, "0");
  return (
    now.getFullYear().toString() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds())
  );
}

function sign(va: string, apiKey: string, jsonBody: string): string {
  const bodyHash = crypto
    .createHash("sha256")
    .update(jsonBody)
    .digest("hex")
    .toLowerCase();
  return crypto
    .createHmac("sha256", apiKey)
    .update(Buffer.from(`POST:${va}:${bodyHash}:${apiKey}`, "utf-8"))
    .digest("hex");
}

/** HMAC of the raw webhook body — accepted as `x-signature` on callbacks. */
export function verifySaasWebhookSignature(
  rawBody: string,
  signature: string | null
): boolean {
  if (!signature) return false;
  let apiKey = "";
  try {
    apiKey = resolveSaasIpaymuConfig().apiKey;
  } catch {
    return false;
  }
  if (!apiKey) return false;
  const expected = crypto
    .createHmac("sha256", apiKey)
    .update(Buffer.from(rawBody, "utf-8"))
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature.trim());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function createSaasPayment(
  input: SaasPaymentInput
): Promise<SaasPaymentResult> {
  if (resolvePaymentGateway() === "duitku") {
    const provider = new DuitkuProvider();
    try {
      const result = await provider.createPayment({
        orderId: input.invoiceNumber,
        orderNumber: input.invoiceNumber,
        amount: input.amount,
        customerName: input.customerName,
        customerPhone: input.customerPhone || "081000000000",
        customerEmail: input.customerEmail,
        items: [
          { name: input.description, quantity: 1, price: input.amount },
        ],
        channel: "qris",
        description: input.description,
        returnUrl: `${appUrl()}/admin/billing?invoice=${encodeURIComponent(
          input.invoiceNumber
        )}`,
      });
      return {
        mode: "DUITKU",
        paymentUrl: result.paymentUrl,
        externalRef: result.reference,
        raw: {
          provider: "duitku",
          reference: result.reference,
          paymentUrl: result.paymentUrl,
          response: result.raw ?? null,
        },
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

  const config = resolveSaasIpaymuConfig();

  if (!config.configured) {
    if (config.environment === "production") {
      // Fail loudly — never create an unpayable production invoice.
      requireCredentials();
    }

    // Local / staging simulation: the invoice stays PENDING and the explicit
    // confirm-mock endpoint (guarded separately) can complete the upgrade.
    return {
      mode: "MOCK",
      paymentUrl: `${appUrl()}/admin/billing?invoice=${encodeURIComponent(
        input.invoiceNumber
      )}`,
      externalRef: `MOCK-SAAS-${input.invoiceNumber}`,
      raw: { simulated: true, amount: input.amount },
    };
  }

  const body: Record<string, unknown> = {
    name: input.customerName,
    phone: input.customerPhone.replace(/\D/g, "") || "081000000000",
    email: input.customerEmail,
    amount: String(input.amount),
    paymentMethod: "qris",
    paymentChannel: "qris",
    product: [input.description],
    qty: ["1"],
    price: [String(input.amount)],
    returnUrl: `${appUrl()}/admin/billing?invoice=${encodeURIComponent(
      input.invoiceNumber
    )}`,
    notifyUrl: `${appUrl()}/api/webhooks/saas-billing`,
    cancelUrl: `${appUrl()}/admin/billing?invoice=${encodeURIComponent(
      input.invoiceNumber
    )}`,
    referenceId: input.invoiceNumber,
    account: config.va,
  };

  const jsonBody = JSON.stringify(body);

  try {
    const response = await fetch(`${config.baseUrl}/payment/direct`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        va: config.va,
        signature: sign(config.va, config.apiKey, jsonBody),
        timestamp: timestamp(),
      },
      body: jsonBody,
    });

    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text.trim() ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    const payload = (parsed ?? {}) as {
      Status?: number;
      Message?: string;
      Data?: { Url?: string; SessionID?: string; TransactionId?: string };
    };

    const paymentUrl = payload.Data?.Url;
    if (!response.ok || !paymentUrl) {
      throw new PaymentError(
        `Gagal membuat pembayaran iPaymu${
          payload.Message ? `: ${payload.Message}` : ` (HTTP ${response.status})`
        }`
      );
    }

    return {
      mode: "IPAYMU",
      paymentUrl,
      externalRef:
        payload.Data?.TransactionId ||
        payload.Data?.SessionID ||
        input.invoiceNumber,
      raw: payload as Record<string, unknown>,
    };
  } catch (error) {
    if (error instanceof PaymentError || error instanceof IpaymuConfigError) {
      throw error;
    }
    throw new PaymentError(
      `Gagal menghubungi iPaymu: ${
        error instanceof Error ? error.message : "unknown error"
      }`
    );
  }
}
