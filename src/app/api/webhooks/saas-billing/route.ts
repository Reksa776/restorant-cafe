import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import {
  billingService,
  extractWebhookAmount,
} from "@/services/billing/billing.service";
import {
  isSaasPaymentMockMode,
  verifySaasWebhookSignature,
} from "@/services/billing/saas-payment";
import {
  DuitkuProvider,
  DuitkuConfigError,
} from "@/services/payment/providers/duitku/duitku.provider";

/**
 * POST /api/webhooks/saas-billing
 *
 * Master-iPaymu callback for SaaS invoices (plan upgrade / branch add-on).
 * Public route (the middleware lets /api/webhooks through).
 *
 * Authentication:
 *   1. `SAAS_BILLING_WEBHOOK_SECRET` set → `x-webhook-secret` must match.
 *   2. otherwise, with real iPaymu credentials → `x-signature` must be the
 *      HMAC-SHA256 of the raw body.
 *   3. otherwise (mock mode) the request is rejected: simulated invoices can
 *      only be settled through the authenticated confirm-mock endpoint.
 *
 * Settlement is idempotent — a re-delivered callback cannot double-apply a
 * branch add-on or extend a period twice.
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();

    let payload: Record<string, unknown> = {};
    try {
      payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      // iPaymu may post form-encoded callbacks.
      payload = Object.fromEntries(new URLSearchParams(rawBody));
    }

    // Duitku callbacks carry merchantCode + signature in the body. Validate
    // them with the Duitku provider so this endpoint also works when Duitku
    // is configured to notify the generic SaaS billing URL.
    const isDuitkuCallback =
      typeof payload.merchantOrderId === "string" &&
      typeof payload.signature === "string" &&
      (payload.merchantCode !== undefined ||
        payload.resultCode !== undefined ||
        payload.reference !== undefined);

    let invoiceNumber: string | null = null;
    let externalRef: string | null = null;
    let status: string | null = null;
    let amount: number | null = null;

    if (isDuitkuCallback) {
      let provider: DuitkuProvider;
      try {
        provider = new DuitkuProvider();
      } catch (error) {
        if (error instanceof DuitkuConfigError) {
          return errorResponse(error.message, error.code, error.statusCode);
        }
        throw error;
      }
      if (!(await provider.validateWebhook(payload))) {
        return errorResponse("Signature tidak valid", "UNAUTHORIZED", 401);
      }
      const webhookData = await provider.parseWebhookPayload(payload);
      invoiceNumber = String(payload.merchantOrderId || "") || null;
      externalRef =
        typeof payload.reference === "string" ? payload.reference : null;
      status = webhookData.status;
      amount = webhookData.amount;
    } else {
      const secret = (process.env.SAAS_BILLING_WEBHOOK_SECRET || "").trim();
      if (secret) {
        if (request.headers.get("x-webhook-secret") !== secret) {
          return errorResponse("Signature tidak valid", "UNAUTHORIZED", 401);
        }
      } else if (!isSaasPaymentMockMode()) {
        if (
          !verifySaasWebhookSignature(rawBody, request.headers.get("x-signature"))
        ) {
          return errorResponse("Signature tidak valid", "UNAUTHORIZED", 401);
        }
      } else {
        return errorResponse(
          "Webhook billing belum dikonfigurasi",
          "SERVICE_UNAVAILABLE",
          503
        );
      }

      invoiceNumber =
        (payload.invoiceNumber as string | undefined) ||
        (payload.referenceId as string | undefined) ||
        (payload.reference_id as string | undefined) ||
        null;
      externalRef =
        (payload.externalRef as string | undefined) ||
        (payload.transactionId as string | undefined) ||
        (payload.transaction_id as string | undefined) ||
        (payload.sid as string | undefined) ||
        null;
      status =
        (payload.status as string | undefined) ||
        (payload.Status as string | undefined) ||
        null;
      amount = extractWebhookAmount(payload);
    }

    const invoice = await billingService.handleWebhook({
      invoiceNumber,
      merchantOrderId: invoiceNumber,
      externalRef,
      status,
      amount,
      rawPayload: payload,
    });

    if (!invoice) {
      return successResponse({ ignored: true }, "Status pembayaran diabaikan");
    }

    return successResponse(invoice, "Pembayaran langganan diterima");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error handling SaaS billing webhook:", error);
    return errorResponse(
      "Gagal memproses webhook billing",
      "INTERNAL_ERROR",
      500
    );
  }
}
