import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { paymentService } from "@/services/payment/payment.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { requireRequestTenant } from "@/lib/tenant";

/**
 * POST /api/public/payments
 * Create a payment for an order (public, no auth required).
 * Customer calls this after creating an order to initiate payment.
 */
export async function POST(request: NextRequest) {
  try {
    // Anti-abuse: bound payment-intent creation per client (M2).
    await assertRateLimit(rateLimitKey("public-payment-create", request), 30, 60_000);

    const body = await request.json();

    if (!body.orderNumber) {
      throw new ValidationError("orderNumber is required");
    }

    // Optional DINE-IN payment method: "QRIS" or "KASIR". Absent = the
    // legacy gateway flow (used by TAKEAWAY/DELIVERY and old callers).
    const method = body.method;
    if (method !== undefined && method !== "QRIS" && method !== "KASIR") {
      throw new ValidationError("Metode pembayaran tidak valid");
    }

    // Phase 2 — resolve the tenant from the customer's QR/link context
    // (tenant cookie, ?slug= or explicit restaurantId) and require the order
    // to belong to it. No cross-tenant order-number lookup.
    const tenant = await requireRequestTenant(request, {
      slug: typeof body.slug === "string" ? body.slug : null,
      id: typeof body.restaurantId === "string" ? body.restaurantId : null,
    });

    // Find order by order number WITHIN the tenant
    const order = await prisma.order.findFirst({
      where: { orderNumber: body.orderNumber, restaurantId: tenant.id },
      select: {
        id: true,
        restaurantId: true,
        branchId: true,
        paymentStatus: true,
        orderType: true,
      },
    });

    if (!order) {
      throw new AppError("Order not found", 404, "NOT_FOUND");
    }

    // Check if already paid
    if (order.paymentStatus === "PAID") {
      throw new ValidationError("Order already paid");
    }

    // QRIS/KASIR are DINE_IN-only intents — TAKEAWAY/DELIVERY must keep the
    // legacy gateway flow untouched.
    if (method && order.orderType !== "DINE_IN") {
      throw new ValidationError(
        "Metode pembayaran hanya tersedia untuk dine-in"
      );
    }

    // Regenerating a QR after the gateway never delivered an EXPIRED webhook:
    // a PENDING payment whose expiresAt has passed is terminal before a new QR
    // can be created — otherwise the old PENDING row would block the new one
    // forever and the customer could never pay. Guarded update (PENDING-only)
    // keeps this race-safe against a late webhook. Legacy/KASIR flows are
    // untouched — this only ever fires for a QRIS regeneration request.
    if (method === "QRIS") {
      const stale = await prisma.payment.findFirst({
        where: { orderId: order.id, status: "PENDING" },
        select: { id: true, expiresAt: true },
        orderBy: { createdAt: "desc" },
      });
      if (
        stale &&
        stale.expiresAt !== null &&
        stale.expiresAt.getTime() <= Date.now()
      ) {
        await prisma.payment.updateMany({
          where: { id: stale.id, status: "PENDING" },
          data: { status: "EXPIRED" },
        });
        await prisma.order.update({
          where: { id: order.id },
          data: { paymentStatus: "EXPIRED" },
        });
      }
    }

    // Create payment (amount recomputed server-side from the order row).
    // The order's own branch is authoritative — the payment is created for
    // that branch only.
    const payment = await paymentService.createPayment(
      order.id,
      order.restaurantId,
      method ? { method } : undefined,
      order.branchId ? [order.branchId] : undefined
    );

    return successResponse(
      {
        orderNumber: body.orderNumber,
        paymentId: payment.id,
        paymentUrl: payment.paymentUrl,
        status: payment.status,
        method: payment.method || null,
        amount: payment.amount,
      },
      "Payment created successfully"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error creating payment:", error);
    return errorResponse("Failed to create payment", "INTERNAL_ERROR", 500);
  }
}
