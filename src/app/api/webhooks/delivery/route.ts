import crypto from "crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { deliveryService } from "@/services/delivery/delivery.service";

// ============================================================
// POST /api/webhooks/delivery
//
// Receives courier/aggregator status updates (driver found, plate number,
// in delivery, delivered…). Two transports are normalized here:
//   - this app's simple shape  { orderNumber, status, driverName, ... }
//   - Biteship's native shape  { order_id, status, courier: { ... } }
//
// SECURITY: a per-deployment `DELIVERY_WEBHOOK_SECRET` (header
// `x-webhook-secret`, header-only) is required for real providers. In
// production the route is closed when the secret is missing; outside
// production only MOCK shipments may be updated without it — so an anonymous
// caller can never mark a real Biteship order as delivered.
// ============================================================

const WebhookSchema = z.object({
  provider: z.string().trim().max(40).optional(),
  externalShipmentId: z.string().trim().max(200).optional(),
  waybillId: z.string().trim().max(200).optional(),
  orderNumber: z.string().trim().max(100).optional(),
  status: z.string().trim().min(1).max(60),
  driverName: z.string().trim().max(120).optional(),
  driverPhone: z.string().trim().max(40).optional(),
  driverPlate: z.string().trim().max(30).optional(),
  trackingUrl: z.string().trim().max(500).optional(),
  raw: z.unknown().optional(),
});

type RawBody = Record<string, unknown>;

function asRecord(value: unknown): RawBody {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as RawBody)
    : {};
}

function pickString(source: RawBody, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const body = asRecord(rawBody);
    const courier = asRecord(body.courier);
    const metadata = asRecord(body.metadata);

    const normalized = {
      provider: pickString(body, ["provider"]),
      externalShipmentId:
        pickString(body, ["externalShipmentId", "external_shipment_id", "order_id", "id"]) ||
        pickString(courier, ["order_id"]),
      waybillId:
        pickString(body, ["waybillId", "waybill_id"]) ||
        pickString(courier, ["waybill_id", "tracking_id"]),
      orderNumber:
        pickString(body, ["orderNumber", "order_number"]) ||
        pickString(metadata, ["orderNumber"]),
      status:
        pickString(body, ["status", "event", "state"]) || "",
      // Biteship sends flat courier_driver_* fields; accept both shapes.
      driverName:
        pickString(body, [
          "driverName",
          "driver_name",
          "courier_driver_name",
        ]) || pickString(courier, ["name", "driver_name"]),
      driverPhone:
        pickString(body, [
          "driverPhone",
          "driver_phone",
          "courier_driver_phone",
        ]) || pickString(courier, ["phone", "driver_phone"]),
      driverPlate:
        pickString(body, [
          "driverPlate",
          "driver_plate",
          "plate_number",
          "courier_driver_plate_number",
        ]) || pickString(courier, ["plate_number"]),
      trackingUrl: pickString(body, [
        "trackingUrl",
        "tracking_url",
        "courier_link",
      ]),
      raw: rawBody,
    };

    const parsed = WebhookSchema.safeParse(normalized);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.message);
    }
    const data = parsed.data;

    const provider = (data.provider || "").toUpperCase() || null;
    const secret = (process.env.DELIVERY_WEBHOOK_SECRET || "").trim();

    // Production has NO unauthenticated path, including MOCK. Deployments must
    // configure DELIVERY_WEBHOOK_SECRET before this legacy route can update
    // anything. Outside production, only MOCK remains available without it.
    if (!secret && process.env.NODE_ENV === "production") {
      throw new AppError(
        "Route webhook legacy dinonaktifkan di production karena DELIVERY_WEBHOOK_SECRET belum dikonfigurasi.",
        503,
        "WEBHOOK_NOT_CONFIGURED"
      );
    }
    if (secret) {
      const providedSecret = request.headers.get("x-webhook-secret") || "";
      if (!secretMatches(providedSecret, secret)) {
        throw new AppError("Invalid webhook secret", 401, "UNAUTHORIZED");
      }
    } else if (provider && provider !== "MOCK") {
      throw new AppError(
        "DELIVERY_WEBHOOK_SECRET belum dikonfigurasi — webhook provider nyata ditolak.",
        503,
        "WEBHOOK_NOT_CONFIGURED"
      );
    }

    const result = await deliveryService.handleProviderUpdate({
      ...data,
      // Without a configured secret only MOCK shipments are reachable. With a
      // secret, an omitted provider (e.g. a Biteship payload) stays null so
      // the service locates the shipment and skips the family comparison.
      provider: secret ? (provider ?? null) : "MOCK",
    });

    return successResponse(
      {
        shipmentId: result.shipment.id,
        orderId: result.shipment.orderId,
        status: result.shipment.status,
        orderCompleted: result.orderCompleted,
      },
      "Delivery webhook processed"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error processing delivery webhook:", error);
    return errorResponse(
      "Failed to process delivery webhook",
      "INTERNAL_ERROR",
      500
    );
  }
}
