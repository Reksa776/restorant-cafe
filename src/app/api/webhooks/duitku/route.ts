import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, NotFoundError } from "@/lib/errors";
import {
  DuitkuProvider,
  DuitkuConfigError,
} from "@/services/payment/providers/duitku/duitku.provider";
import { paymentService } from "@/services/payment/payment.service";
import { billingService } from "@/services/billing/billing.service";

/**
 * POST /api/webhooks/duitku
 *
 * Duitku callback endpoint (form-urlencoded or JSON). Verifies the callback
 * signature, then settles a customer order payment first and a SaaS billing
 * invoice second. Both handlers are idempotent, so repeated callbacks are safe.
 * Public route (middleware allows /api/webhooks*).
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = rawBody ? JSON.parse(rawBody) : {};
      body =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch {
      body = Object.fromEntries(new URLSearchParams(rawBody));
    }

    let provider: DuitkuProvider;
    try {
      provider = new DuitkuProvider();
    } catch (error) {
      if (error instanceof DuitkuConfigError) {
        return errorResponse(error.message, error.code, error.statusCode);
      }
      throw error;
    }

    const isValid = await provider.validateWebhook(body);
    if (!isValid) {
      return errorResponse("Signature tidak valid", "UNAUTHORIZED", 401);
    }

    const webhookData = await provider.parseWebhookPayload(body);
    const merchantOrderId =
      typeof body.merchantOrderId === "string"
        ? body.merchantOrderId
        : webhookData.reference;
    const reference =
      typeof body.reference === "string" ? body.reference : null;

    console.log("Received Duitku webhook:", {
      merchantOrderId,
      resultCode: body.resultCode ?? null,
      status: webhookData.status,
      hasReference: Boolean(reference),
      timestamp: new Date().toISOString(),
    });

    // merchantOrderId is unambiguous by prefix: SaaS invoices are
    // `INV-SAAS-...`, customer orders are order numbers. Route by prefix so
    // an order and an invoice can never settle each other, with the other
    // handler kept as a fallback only on NotFound.
    const isSaasInvoice = /^INV-SAAS-/i.test(merchantOrderId);

    const handleOrder = async () => {
      const payment = await paymentService.handleWebhook(
        body,
        undefined,
        provider
      );
      return successResponse(
        {
          kind: "order",
          paymentId: payment.id,
          orderId: payment.orderId,
          status: payment.status,
        },
        "Webhook processed successfully"
      );
    };

    const handleSaasInvoice = async () => {
      const invoice = await billingService.handleWebhook({
        invoiceNumber: merchantOrderId,
        merchantOrderId,
        externalRef: reference,
        status: webhookData.status,
        amount: webhookData.amount,
        rawPayload: body,
      });
      if (!invoice) {
        return successResponse({ ignored: true }, "Status pembayaran diabaikan");
      }
      return successResponse(
        { kind: "saas_invoice", invoice },
        "Pembayaran langganan diterima"
      );
    };

    if (isSaasInvoice) {
      try {
        return await handleSaasInvoice();
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      try {
        return await handleOrder();
      } catch (error) {
        if (error instanceof NotFoundError) {
          return errorResponse("Transaksi tidak ditemukan", "NOT_FOUND", 404);
        }
        throw error;
      }
    }

    // 1. Customer order payment (providerRef = Duitku reference, or
    //    merchantOrderId = orderNumber fallback).
    try {
      return await handleOrder();
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }

    // 2. SaaS billing invoice (merchantOrderId = invoiceNumber).
    try {
      return await handleSaasInvoice();
    } catch (error) {
      if (error instanceof NotFoundError) {
        return errorResponse("Transaksi tidak ditemukan", "NOT_FOUND", 404);
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error(
      "Error processing Duitku webhook:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return errorResponse("Failed to process webhook", "INTERNAL_ERROR", 500);
  }
}
