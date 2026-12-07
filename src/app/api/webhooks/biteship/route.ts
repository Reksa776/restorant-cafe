import crypto from "crypto";
import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { deliveryService } from "@/services/delivery/delivery.service";
import { getPlatformBiteshipConfig } from "@/lib/shipping/biteship";

// ============================================================
// POST /api/webhooks/biteship
//
// Biteship Order Status webhook (dashboard → Webhook Settings):
//   Events  : order.status (lifecycle), order.price (actual courier fee),
//             order.waybill_id (acknowledged; no lifecycle change)
//   Headers : X-Biteship-Signature = <Headers Signature Secret>
//
// Payload (https://biteship.com/en/docs/api/webhook/overview):
//   { event, order_id, status, courier_waybill_id, courier_tracking_id,
//     courier_company, courier_driver_name, courier_driver_phone,
//     courier_driver_plate_number, courier_link, ... }
//
// SECURITY: the signature secret is owned by the PLATFORM. It is read from
// `PlatformSetting.biteshipWebhookSecret` (Super Admin panel) with an env
// fallback to BITESHIP_WEBHOOK_SECRET / DELIVERY_WEBHOOK_SECRET. When it is
// not configured the route refuses every call (503) so an anonymous caller
// can never mark a real order delivered.
// ============================================================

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

function pickNumber(source: RawBody, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

/** Constant-time comparison of the shared secret. */
function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Biteship may send "track.biteship.com/x" without a scheme. */
function normalizeTrackingUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

export async function POST(request: NextRequest) {
  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const body = asRecord(rawBody);

    // Biteship sends an empty body (or `{}`) when an admin saves/verifies the
    // webhook URL. Acknowledge it without touching the DB and without
    // requiring the signature: there is no event to authenticate yet.
    if (Object.keys(body).length === 0) {
      return successResponse({ verified: true }, "Webhook Biteship aktif");
    }

    const platform = await getPlatformBiteshipConfig();
    const secret = (platform.webhookSecret || "").trim();
    if (!secret) {
      return errorResponse(
        "Webhook secret Biteship belum dikonfigurasi di Super Admin — webhook ditolak.",
        "WEBHOOK_NOT_CONFIGURED",
        503
      );
    }

    // Real events MUST be authenticated. Biteship sends the configured
    // signature secret in the `X-Biteship-Signature` header; the old
    // `?secret=` query fallback is intentionally removed.
    const provided = request.headers.get("x-biteship-signature") || "";
    if (!secretMatches(provided, secret)) {
      return errorResponse("Signature webhook tidak valid", "UNAUTHORIZED", 401);
    }

    const event = pickString(body, ["event"]) || "order.status";
    if (event === "order.price") {
      const externalShipmentId = pickString(body, ["order_id", "id"]);
      const nestedOrder = asRecord(body.order);
      const actualFee =
        pickNumber(body, ["price", "order_price", "actual_price", "fee"]) ??
        pickNumber(nestedOrder, ["price", "order_price", "actual_price"]);
      if (!externalShipmentId || actualFee === undefined) {
        throw new ValidationError(
          "order_id dan price wajib ada pada webhook order.price"
        );
      }
      await deliveryService.applyProviderPriceUpdate({
        externalShipmentId,
        actualFee,
        raw: rawBody,
      });
      return successResponse(
        { updated: true, event },
        "Ongkir aktual diperbarui"
      );
    }

    if (event !== "order.status") {
      // order.waybill_id carries no lifecycle transition here; order.status
      // already syncs waybill + driver details.
      return successResponse(
        { ignored: true, event },
        "Event diterima tanpa perubahan status"
      );
    }

    const orderId = pickString(body, ["order_id", "id"]);
    const status = pickString(body, ["status"]);
    if (!orderId || !status) {
      throw new ValidationError("order_id dan status wajib ada pada webhook");
    }

    const result = await deliveryService.handleProviderUpdate({
      provider: "BITESHIP",
      externalShipmentId: orderId,
      waybillId: pickString(body, ["courier_waybill_id", "waybill_id"]),
      status,
      driverName: pickString(body, ["courier_driver_name"]),
      driverPhone: pickString(body, ["courier_driver_phone"]),
      driverPlate: pickString(body, ["courier_driver_plate_number"]),
      trackingUrl: normalizeTrackingUrl(pickString(body, ["courier_link"])),
      raw: rawBody,
    });

    return successResponse(
      {
        shipmentId: result.shipment.id,
        orderId: result.shipment.orderId,
        status: result.shipment.status,
        orderCompleted: result.orderCompleted,
      },
      "Status pengiriman diperbarui"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error processing Biteship webhook:", error);
    return errorResponse(
      "Gagal memproses webhook Biteship",
      "INTERNAL_ERROR",
      500
    );
  }
}
