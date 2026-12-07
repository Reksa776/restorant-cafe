import { Prisma } from "@prisma/client";
import type { OrderShipment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ConflictError,
  DeliveryError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { emitRealtime } from "@/lib/realtime/bus";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import {
  PLATFORM_BITESHIP_DISABLED_MESSAGE,
  PLATFORM_BITESHIP_NOT_CONFIGURED_MESSAGE,
  resolveBiteshipApiKey,
} from "@/lib/shipping/biteship";
import { auditService } from "@/services/audit/audit.service";
import { BiteshipDeliveryProvider } from "./biteship.provider";
import { MockDeliveryProvider } from "./mock-delivery.provider";
import type {
  CreateShipmentResult,
  DeliveryDestination,
  DeliveryOrigin,
  DeliveryProviderClient,
  DeliveryRate,
  ShipmentItem,
} from "./delivery.interface";

// ============================================================
// DELIVERY SERVICE — tenant-scoped quoting, dispatch and tracking.
//
// Guarantees:
//  1. TENANT ISOLATION — every read starts from the session/tenant
//     restaurantId; a branch, order or shipment of another merchant is never
//     reachable.
//  2. ONE DRIVER PER ORDER — dispatch claims the shipment row inside a
//     `SELECT ... FOR UPDATE` on the order, flips it to ALLOCATING, and only
//     then calls the courier API OUTSIDE the lock. A repeated webhook or a
//     double click therefore sees ALLOCATING and never books a second driver.
//  3. MONEY IS SERVER-SIDE — the fee charged is always `order.deliveryFee`
//     (recomputed from the provider quote at checkout), never client input.
//  4. FAILURE IS RECORDED — a courier/API failure marks the shipment FAILED
//     so the dashboard can offer "Panggil Ulang Driver"; it never rolls back
//     a committed PAID order.
// ============================================================

export const DELIVERY_PROVIDERS = ["MOCK", "BITESHIP", "GRABEXPRESS"] as const;
export type DeliveryProviderCode = (typeof DELIVERY_PROVIDERS)[number];

export const DELIVERY_AUTO_DISPATCH_OPTIONS = ["PAID", "READY"] as const;
export type DeliveryAutoDispatchOn =
  (typeof DELIVERY_AUTO_DISPATCH_OPTIONS)[number];

const DEFAULT_COURIER = "grab";
const DEFAULT_SERVICE = "instant";
const DEFAULT_ITEM_WEIGHT_GRAM = 250;

/** A crash after the lock/claim must not lock a booking forever. */
export const ALLOCATING_STALE_MS = 2 * 60_000;

/** Statuses that mean a courier is actively moving (or about to). */
const ACTIVE_SHIPMENT_STATUSES = [
  "ALLOCATING",
  "PICKING_UP",
  "IN_DELIVERY",
  "ON_HOLD",
  "RETURNING",
  "DELIVERED",
  // A failed cancel may still have a live provider booking; never auto-book a
  // second driver until staff resolve it.
  "CANCEL_FAILED",
] as const;

/** A cancel needs explicit confirmation once the courier may already move. */
const COURIER_IN_PROGRESS_STATUSES = new Set([
  "PICKING_UP",
  "PICKED",
  "PICKED_UP",
  "IN_DELIVERY",
]);

const CANCELLABLE_SHIPMENT_STATUSES = new Set([
  "PENDING",
  "ALLOCATING",
  "PICKING_UP",
  "IN_DELIVERY",
  "ON_HOLD",
  "RETURNING",
  "FAILED",
  "CANCEL_FAILED",
]);

/**
 * Order of forward progress. A late `picking_up` after `in_delivery` must not
 * regress the shipment. `ON_HOLD` shares the IN_DELIVERY rank so a hold that is
 * released can resume; terminal failure statuses are handled separately.
 */
const SHIPMENT_STATUS_RANK: Record<string, number> = {
  PENDING: 0,
  ALLOCATING: 1,
  PICKING_UP: 2,
  IN_DELIVERY: 3,
  ON_HOLD: 3,
  RETURNING: 4,
  RETURNED: 5,
  DELIVERED: 9,
  CANCELLED: 9,
  FAILED: 9,
  CANCEL_FAILED: 9,
  DISPOSED: 9,
};

const TERMINAL_SHIPMENT_STATUSES = new Set([
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
  "DISPOSED",
]);

/**
 * Provider codes are stored uppercase. Unknown/empty values are RESOLVED as an
 * error at execution time (never silently MOCK); `normalizeProvider` remains a
 * display/legacy helper for the admin settings DTO only.
 */
export function normalizeProvider(value: string | null | undefined): DeliveryProviderCode {
  const upper = (value || "").trim().toUpperCase();
  return (DELIVERY_PROVIDERS as readonly string[]).includes(upper)
    ? (upper as DeliveryProviderCode)
    : "MOCK";
}

/** Strict provider resolution used by quote/dispatch/tracking execution. */
export function resolveDeliveryProvider(
  value: string | null | undefined
): DeliveryProviderCode {
  const upper = (value || "").trim().toUpperCase();
  if (upper === "BITESHIP" || upper === "GRABEXPRESS") {
    return upper;
  }
  if (upper === "MOCK") {
    const allowedInProduction =
      process.env.NODE_ENV !== "production" ||
      (process.env.DELIVERY_ALLOW_MOCK || "").trim().toLowerCase() === "true";
    if (!allowedInProduction) {
      throw new ValidationError(
        "Provider pengiriman MOCK tidak diizinkan di production. Pilih BITESHIP/GRABEXPRESS atau set DELIVERY_ALLOW_MOCK=true hanya untuk demo internal."
      );
    }
    return "MOCK";
  }
  throw new ValidationError(
    "Provider pengiriman belum dikonfigurasi dengan benar. Pilih BITESHIP atau GRABEXPRESS di pengaturan pengiriman."
  );
}

/** Never expose the full secret: "****1234" (last four characters). */
export function maskApiKey(apiKey: string | null | undefined): string | null {
  if (!apiKey) return null;
  const trimmed = apiKey.trim();
  if (!trimmed) return null;
  const tail = trimmed.slice(-4);
  return `****${tail}`;
}

/** JSON-safe value for Prisma's Json columns. */
function asJson(value: unknown): Prisma.InputJsonValue {
  try {
    return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;
  } catch {
    return {};
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * PLATFORM-OWNED credentials. The key comes from PlatformSetting (Super Admin)
 * with an env fallback; a tenant's legacy `deliveryApiKey` is never read. The
 * resolved secret is only handed to the provider client — it is never logged
 * or returned by an API.
 */
const MOCK_PROVIDER: DeliveryProviderCode = "MOCK";

/**
 * MOCK is a simulated courier. BITESHIP and the legacy GRABEXPRESS setting
 * both talk to the same Biteship account (GRABEXPRESS is pinned to grab), so a
 * Biteship webhook must update either tenant.
 */
function providerFamily(code: string | null | undefined): string {
  return (code || "").trim().toUpperCase() === "MOCK" ? "MOCK" : "BITESHIP";
}

/**
 * Normalize courier/aggregator status strings into the OrderShipment
 * lifecycle. Unknown values return null (and are ignored by the webhook
 * handler) so a provider-specific status is never mislabeled as IN_DELIVERY.
 */
export function normalizeShipmentStatus(raw: string): string | null {
  const status = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["delivered", "completed", "done", "finished"].includes(status)) {
    return "DELIVERED";
  }
  if (["cancelled", "canceled", "rejected", "void"].includes(status)) {
    return "CANCELLED";
  }
  if (
    ["failed", "failure", "error", "courier_not_found", "no_driver"].includes(
      status
    )
  ) {
    return "FAILED";
  }
  if (status === "disposed") return "DISPOSED";
  if (status === "returned") return "RETURNED";
  if (status === "return_in_transit" || status === "returning") {
    return "RETURNING";
  }
  if (status === "on_hold" || status === "hold") return "ON_HOLD";
  if (
    [
      "in_delivery",
      "in_transit",
      "dropping_off",
      "on_delivery",
      "on_the_way",
      "picked",
      "picked_up",
      "pickedup",
    ].includes(status)
  ) {
    return "IN_DELIVERY";
  }
  if (
    [
      "picking_up",
      "picking",
      "confirmed",
      "scheduled",
      "allocated",
      "allocating",
      "finding_driver",
      "searching_driver",
      "placed",
    ].includes(status)
  ) {
    return status === "allocated" || status === "allocating"
      ? "ALLOCATING"
      : "PICKING_UP";
  }
  if (status === "pending") return "PENDING";
  // Unknown provider status must never be reported as "on the way" (the old
  // IN_DELIVERY fallback did exactly that, including for returned/disposed).
  return null;
}

/** True when an incoming webhook should update the stored shipment status. */
export function shouldApplyShipmentStatus(
  current: string,
  next: string
): boolean {
  if (current === next) return false;
  if (current === "DELIVERED" || current === "CANCELLED") return false;
  if (current === "RETURNED" || current === "DISPOSED") return false;
  if (current === "FAILED" || current === "CANCEL_FAILED") {
    return next === "CANCELLED" || next === "DELIVERED";
  }
  if (TERMINAL_SHIPMENT_STATUSES.has(next)) return true;
  const currentRank = SHIPMENT_STATUS_RANK[current] ?? 0;
  const nextRank = SHIPMENT_STATUS_RANK[next] ?? 0;
  return nextRank >= currentRank;
}

export interface DeliveryWebhookUpdate {
  provider?: string | null;
  externalShipmentId?: string | null;
  waybillId?: string | null;
  orderNumber?: string | null;
  status: string;
  driverName?: string | null;
  driverPhone?: string | null;
  driverPlate?: string | null;
  trackingUrl?: string | null;
  raw?: unknown;
}

export type CourierCancellationOutcome =
  | "NO_SHIPMENT"
  | "NOT_ACTIVE"
  | "ALREADY_DELIVERED"
  | "CANCELLED"
  | "CANCEL_FAILED";

export interface CourierCancellationResult {
  outcome: CourierCancellationOutcome;
  shipmentId: string | null;
  message: string | null;
}

export class DeliveryService {
  /** Build the provider client for ONE tenant's stored configuration. */
  private buildProvider(
    providerCode: string,
    apiKey: string | null
  ): DeliveryProviderClient {
    const provider = providerCode.trim().toUpperCase();
    if (provider === "BITESHIP") {
      return new BiteshipDeliveryProvider(apiKey, { code: "BITESHIP" });
    }
    if (provider === "GRABEXPRESS") {
      return new BiteshipDeliveryProvider(apiKey, {
        code: "GRABEXPRESS",
        pinnedCourier: "grab",
      });
    }
    return new MockDeliveryProvider();
  }

  /**
   * Resolve the platform Biteship key for a provider. MOCK needs none; a real
   * courier is only reachable when the Super Admin enabled the platform
   * integration AND a key exists (panel or env).
   */
  private async resolveApiKeyFor(
    providerCode: DeliveryProviderCode
  ): Promise<string | null> {
    if (providerCode === MOCK_PROVIDER) return null;

    const resolution = await resolveBiteshipApiKey();
    if (!resolution.enabled || !resolution.apiKey) {
      throw new ValidationError(
        resolution.reason === "NOT_CONFIGURED"
          ? PLATFORM_BITESHIP_NOT_CONFIGURED_MESSAGE
          : PLATFORM_BITESHIP_DISABLED_MESSAGE
      );
    }
    return resolution.apiKey;
  }

  private async loadSettings(restaurantId: string) {
    const settings = await prisma.restaurantSettings.findUnique({
      where: { restaurantId },
    });
    if (!settings?.deliveryEnabled) {
      throw new ValidationError(
        "Layanan pengiriman belum diaktifkan untuk restoran ini."
      );
    }
    // Fail fast on an empty/unknown/MOCK-in-production provider. This is the
    // single gate used by quotes and order creation; never silently simulate a
    // real delivery because a DB value is missing.
    resolveDeliveryProvider(settings.deliveryProvider);
    return settings;
  }

  private buildOrigin(branch: {
    id: string;
    name: string;
    address: string | null;
    phone?: string | null;
    postalCode: string | null;
    contactPhone: string | null;
    latitude: number | null;
    longitude: number | null;
  }): DeliveryOrigin {
    const missing: string[] = [];
    if (!branch.address?.trim()) missing.push("alamat");
    if (!branch.postalCode?.trim()) missing.push("kode pos");
    if (branch.latitude === null || branch.longitude === null) {
      missing.push("koordinat (latitude/longitude)");
    }
    if (!branch.contactPhone?.trim() && !branch.phone?.trim()) {
      missing.push("nomor telepon penjemputan");
    }
    if (missing.length > 0) {
      throw new ValidationError(
        `Titik jemput cabang ${branch.name} belum lengkap: ${missing.join(
          ", "
        )}. Lengkapi di Pengaturan → Cabang sebelum memakai delivery.`
      );
    }
    return {
      branchId: branch.id,
      name: branch.name,
      address: branch.address,
      postalCode: branch.postalCode,
      contactName: branch.name,
      // The driver calls the pickup number: dedicated courier phone first,
      // then the branch's main phone.
      contactPhone: branch.contactPhone || branch.phone || null,
      latitude: branch.latitude!,
      longitude: branch.longitude!,
    };
  }

  /**
   * Resolve the exact rate the customer selected. GoSend and GrabExpress both
   * expose an "instant" service, so the COURIER must be matched together with
   * the service — matching on service alone could silently book (and charge)
   * the other courier than the one the customer picked.
   */
  private pickRate(
    rates: DeliveryRate[],
    courierCode?: string | null,
    serviceType?: string | null
  ): DeliveryRate {
    if (rates.length === 0) {
      throw new ValidationError(
        "Tidak ada layanan kurir instan yang tersedia untuk alamat ini."
      );
    }
    const courier = (courierCode || "").trim().toLowerCase();
    const service = (serviceType || "").trim().toLowerCase();
    const matchesCourier = (rate: DeliveryRate) =>
      !courier || rate.courierCode.toLowerCase() === courier;
    const matchesService = (rate: DeliveryRate) =>
      !service || rate.serviceType.toLowerCase() === service;

    const exact = rates.find(
      (rate) => matchesCourier(rate) && matchesService(rate)
    );
    if (exact) return exact;

    // A stale/renamed service: stay with the chosen courier when possible.
    const byCourier = rates.find(matchesCourier);
    if (byCourier) return byCourier;

    return rates.find(matchesService) ?? rates[0];
  }

  /**
   * Public quote — used by POST /api/public/delivery/rates. The branch is
   * resolved inside the tenant; an unknown branch or an inactive delivery
   * feature is a validation error.
   */
  async getRates(input: {
    restaurantId: string;
    branchId?: string | null;
    branchCode?: string | null;
    destination: DeliveryDestination;
    courierCode?: string | null;
    serviceType?: string | null;
    items?: ShipmentItem[] | null;
  }): Promise<DeliveryRate[]> {
    const settings = await this.loadSettings(input.restaurantId);

    if (!input.branchId && !input.branchCode) {
      throw new ValidationError("Cabang pengiriman wajib dipilih.");
    }

    const branch = await prisma.branch.findFirst({
      where: {
        restaurantId: input.restaurantId,
        isActive: true,
        ...(input.branchId
          ? { id: input.branchId }
          : { code: (input.branchCode || "").trim().toUpperCase() }),
      },
    });
    if (!branch) {
      throw new NotFoundError("Cabang tidak ditemukan atau tidak aktif.");
    }

    const origin = this.buildOrigin(branch);
    const providerCode = resolveDeliveryProvider(settings.deliveryProvider);
    const provider = this.buildProvider(
      providerCode,
      await this.resolveApiKeyFor(providerCode)
    );
    const rates = await provider.getRates(origin, input.destination, {
      courierCode: input.courierCode,
      serviceType: input.serviceType,
      items: input.items ?? null,
    });
    return rates;
  }

  /**
   * Server-authoritative quote used while creating a DELIVERY order. Returns
   * the chosen rate (its fee is what the customer is charged) plus the
   * provider code that must be persisted on the shipment intent.
   */
  async quoteForOrder(input: {
    restaurantId: string;
    branchId: string;
    destination: DeliveryDestination;
    courierCode?: string | null;
    serviceType?: string | null;
    items?: ShipmentItem[] | null;
  }): Promise<{ rate: DeliveryRate; provider: DeliveryProviderCode }> {
    const settings = await this.loadSettings(input.restaurantId);
    const branch = await prisma.branch.findFirst({
      where: {
        id: input.branchId,
        restaurantId: input.restaurantId,
        isActive: true,
      },
    });
    if (!branch) {
      throw new NotFoundError("Cabang tidak ditemukan atau tidak aktif.");
    }

    const origin = this.buildOrigin(branch);
    const providerCode = resolveDeliveryProvider(settings.deliveryProvider);
    const provider = this.buildProvider(
      providerCode,
      await this.resolveApiKeyFor(providerCode)
    );
    const rates = await provider.getRates(origin, input.destination, {
      courierCode: input.courierCode,
      serviceType: input.serviceType,
      items: input.items ?? null,
    });
    const rate = this.pickRate(
      rates,
      input.courierCode,
      input.serviceType
    );
    return { rate, provider: providerCode };
  }

  /**
   * Preflight for order/refund cancellation. An in-progress courier may already
   * be moving; require an explicit confirmation before touching it and record
   * the blocked attempt in the audit log.
   */
  async assertOrderShipmentCancellable(input: {
    orderId: string;
    restaurantId: string;
    confirmInProgress?: boolean;
    userId?: string | null;
    reason?: string | null;
  }): Promise<void> {
    const shipment = await prisma.orderShipment.findFirst({
      where: { orderId: input.orderId, restaurantId: input.restaurantId },
      select: {
        id: true,
        status: true,
        restaurantId: true,
        order: { select: { branchId: true, orderNumber: true } },
      },
    });
    if (!shipment) return;
    if (
      COURIER_IN_PROGRESS_STATUSES.has(shipment.status) &&
      input.confirmInProgress !== true
    ) {
      await auditService.log({
        restaurantId: shipment.restaurantId,
        branchId: shipment.order.branchId,
        userId: input.userId ?? null,
        action: "DELIVERY_CANCEL_BLOCKED",
        entityType: "OrderShipment",
        entityId: shipment.id,
        details: {
          orderNumber: shipment.order.orderNumber,
          shipmentStatus: shipment.status,
          reason: input.reason ?? null,
        },
      });
      throw new ConflictError(
        `Kurir sudah dalam perjalanan (status ${shipment.status}). Konfirmasi eksplisit diperlukan; jika paket sudah pickup, batalkan lewat dashboard Biteship lalu tandai manual.`,
        "COURIER_IN_PROGRESS"
      );
    }
  }

  /**
   * Cancel the provider booking after an order/refund has been cancelled.
   *
   * - No external id → nothing was booked; mark the local intent CANCELLED.
   * - Provider cancel succeeds → CANCELLED.
   * - Provider cancel fails → CANCEL_FAILED + cancellationError + audit, so the
   *   dashboard can show a clear manual follow-up instead of pretending the
   *   courier stopped.
   */
  async cancelOrderShipment(input: {
    orderId: string;
    restaurantId: string;
    confirmInProgress?: boolean;
    userId?: string | null;
    reason?: string | null;
    source: string;
  }): Promise<CourierCancellationResult> {
    const shipment = await prisma.orderShipment.findFirst({
      where: { orderId: input.orderId, restaurantId: input.restaurantId },
      include: {
        order: { select: { branchId: true, orderNumber: true, status: true } },
      },
    });
    if (!shipment) {
      return { outcome: "NO_SHIPMENT", shipmentId: null, message: null };
    }
    if (shipment.status === "DELIVERED") {
      return {
        outcome: "ALREADY_DELIVERED",
        shipmentId: shipment.id,
        message: "Kurir sudah menyelesaikan pengiriman; booking tidak dibatalkan.",
      };
    }
    if (shipment.status === "CANCELLED") {
      return {
        outcome: "CANCELLED",
        shipmentId: shipment.id,
        message: "Booking kurir sudah dibatalkan.",
      };
    }
    if (!CANCELLABLE_SHIPMENT_STATUSES.has(shipment.status)) {
      return {
        outcome: "NOT_ACTIVE",
        shipmentId: shipment.id,
        message: `Status pengiriman ${shipment.status} tidak memerlukan pembatalan kurir.`,
      };
    }

    const markFailed = async (message: string) => {
      const updated = await prisma.orderShipment.update({
        where: { id: shipment.id },
        data: {
          status: "CANCEL_FAILED",
          cancellationError: message.slice(0, 1000),
        },
      });
      await auditService.log({
        restaurantId: shipment.restaurantId,
        branchId: shipment.order.branchId,
        userId: input.userId ?? null,
        action: "DELIVERY_CANCEL_FAILED",
        entityType: "OrderShipment",
        entityId: shipment.id,
        details: {
          orderNumber: shipment.order.orderNumber,
          shipmentStatus: shipment.status,
          source: input.source,
          reason: input.reason ?? null,
          error: message.slice(0, 500),
        },
      });
      emitRealtime(
        shipment.restaurantId,
        REALTIME_EVENT_TYPES.ORDER_UPDATED,
        `${shipment.orderId}-cancel-failed-${Date.now()}`,
        {
          orderId: shipment.orderId,
          shipmentStatus: "CANCEL_FAILED",
          message,
        }
      );
      return updated;
    };

    if (
      COURIER_IN_PROGRESS_STATUSES.has(shipment.status) &&
      input.confirmInProgress !== true
    ) {
      await auditService.log({
        restaurantId: shipment.restaurantId,
        branchId: shipment.order.branchId,
        userId: input.userId ?? null,
        action: "DELIVERY_CANCEL_BLOCKED",
        entityType: "OrderShipment",
        entityId: shipment.id,
        details: {
          orderNumber: shipment.order.orderNumber,
          shipmentStatus: shipment.status,
          source: input.source,
          reason: input.reason ?? null,
        },
      });

      // Race-safe post-commit path: the order may have been cancelled after a
      // successful preflight while the courier moved to pickup. Never report a
      // silent success — persist CANCEL_FAILED for manual follow-up.
      if (shipment.order.status === "CANCELLED") {
        const message = `Kurir sudah dalam perjalanan (status ${shipment.status}); pembatalan otomatis tidak dijalankan. Tindak lanjuti manual di dashboard Biteship.`;
        const failed = await markFailed(message);
        return {
          outcome: "CANCEL_FAILED",
          shipmentId: failed.id,
          message,
        };
      }

      throw new ConflictError(
        `Kurir sudah dalam perjalanan (status ${shipment.status}). Konfirmasi pembatalan kurir diperlukan.`,
        "COURIER_IN_PROGRESS"
      );
    }

    // No provider booking id means the create call never reached the courier;
    // there is nothing remote to cancel.
    if (!shipment.externalShipmentId) {
      const updated = await prisma.orderShipment.update({
        where: { id: shipment.id },
        data: { status: "CANCELLED", cancellationError: null },
      });
      await auditService.log({
        restaurantId: shipment.restaurantId,
        branchId: shipment.order.branchId,
        userId: input.userId ?? null,
        action: "DELIVERY_CANCELLED",
        entityType: "OrderShipment",
        entityId: shipment.id,
        details: {
          orderNumber: shipment.order.orderNumber,
          previousStatus: shipment.status,
          externalShipmentId: null,
          source: input.source,
          reason: input.reason ?? null,
        },
      });
      emitRealtime(
        shipment.restaurantId,
        REALTIME_EVENT_TYPES.ORDER_UPDATED,
        `${shipment.orderId}-cancelled-${Date.now()}`,
        { orderId: shipment.orderId, shipmentStatus: updated.status }
      );
      return {
        outcome: "CANCELLED",
        shipmentId: shipment.id,
        message: "Belum ada booking remote; pengiriman ditandai batal.",
      };
    }

    try {
      const providerCode = resolveDeliveryProvider(shipment.provider);
      const provider = this.buildProvider(
        providerCode,
        await this.resolveApiKeyFor(providerCode)
      );
      await provider.cancelShipment({
        externalShipmentId: shipment.externalShipmentId,
        waybillId: shipment.waybillId,
      });
    } catch (error) {
      const message = errorMessage(error);
      const updated = await markFailed(message);
      return {
        outcome: "CANCEL_FAILED",
        shipmentId: updated.id,
        message: `Gagal membatalkan kurir: ${message}. Tindak lanjuti manual di dashboard Biteship.`,
      };
    }

    const updated = await prisma.orderShipment.update({
      where: { id: shipment.id },
      data: { status: "CANCELLED", cancellationError: null },
    });
    await auditService.log({
      restaurantId: shipment.restaurantId,
      branchId: shipment.order.branchId,
      userId: input.userId ?? null,
      action: "DELIVERY_CANCELLED",
      entityType: "OrderShipment",
      entityId: shipment.id,
      details: {
        orderNumber: shipment.order.orderNumber,
        previousStatus: shipment.status,
        externalShipmentId: shipment.externalShipmentId,
        source: input.source,
        reason: input.reason ?? null,
      },
    });
    emitRealtime(
      shipment.restaurantId,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      `${shipment.orderId}-cancelled-${Date.now()}`,
      { orderId: shipment.orderId, shipmentStatus: updated.status }
    );
    return {
      outcome: "CANCELLED",
      shipmentId: shipment.id,
      message: "Booking kurir berhasil dibatalkan.",
    };
  }

  /**
   * Apply the Biteship `order.price` event. The customer-facing fee already
   * charged on the order is intentionally NOT changed; the shipment records the
   * actual courier fee and the difference for the merchant.
   */
  async applyProviderPriceUpdate(input: {
    externalShipmentId: string;
    actualFee: number;
    raw?: unknown;
  }): Promise<{ shipment: OrderShipment; feeDifference: number }> {
    if (!Number.isFinite(input.actualFee) || input.actualFee < 0) {
      throw new ValidationError("Harga aktual Biteship tidak valid.");
    }
    const shipment = await prisma.orderShipment.findFirst({
      where: { externalShipmentId: input.externalShipmentId },
    });
    if (!shipment) {
      throw new NotFoundError("Data pengiriman tidak ditemukan.");
    }

    const actualFee = Math.round(input.actualFee);
    const feeDifference = actualFee - shipment.fee;
    if (shipment.actualFee === actualFee) {
      return { shipment, feeDifference: shipment.feeDifference ?? feeDifference };
    }

    const updated = await prisma.orderShipment.update({
      where: { id: shipment.id },
      data: {
        actualFee,
        feeDifference,
        priceUpdatedAt: new Date(),
        ...(input.raw !== undefined ? { rawResponse: asJson(input.raw) } : {}),
      },
    });
    await auditService.log({
      restaurantId: shipment.restaurantId,
      userId: null,
      action: "DELIVERY_PRICE_UPDATED",
      entityType: "OrderShipment",
      entityId: shipment.id,
      details: {
        orderId: shipment.orderId,
        quotedFee: shipment.fee,
        actualFee,
        feeDifference,
      },
    });
    emitRealtime(
      shipment.restaurantId,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      `${shipment.orderId}-price-${actualFee}-${Date.now()}`,
      { orderId: shipment.orderId, actualFee, feeDifference }
    );
    return { shipment: updated, feeDifference };
  }

  /**
   * Book a courier for a DELIVERY order — idempotent and safe to call from a
   * payment webhook, the READY transition, or the admin retry button.
   *
   * The shipment row is the booking INTENT (created with the order). The
   * claim → ALLOCATING flip happens under the order row lock; the network
   * call happens after the transaction, so a slow/failing courier can never
   * hold a DB lock or roll back a PAID order.
   */
  async dispatchOrderShipment(
    orderId: string,
    restaurantId: string,
    options?: { branchFilters?: string[] | null }
  ): Promise<OrderShipment> {
    const order = await prisma.order.findFirst({
      where: {
        id: orderId,
        restaurantId,
        ...(options?.branchFilters?.length
          ? { branchId: { in: options.branchFilters } }
          : {}),
      },
      include: {
        branch: true,
        customer: { select: { name: true, phone: true } },
        restaurant: { select: { name: true, settings: true } },
        items: {
          include: { product: { select: { name: true } } },
        },
        shipment: true,
      },
    });

    if (!order) {
      throw new NotFoundError("Pesanan tidak ditemukan.");
    }
    if (order.orderType !== "DELIVERY") {
      throw new ValidationError(
        "Pemanggilan kurir hanya tersedia untuk pesanan delivery."
      );
    }
    if (order.status === "CANCELLED") {
      throw new ConflictError("Pesanan sudah dibatalkan.");
    }
    if (order.paymentStatus !== "PAID") {
      throw new ConflictError(
        "Pesanan belum lunas — driver hanya dapat dipanggil setelah pembayaran diterima."
      );
    }

    const settings = order.restaurant.settings;
    if (!settings?.deliveryEnabled) {
      throw new ValidationError(
        "Layanan pengiriman belum diaktifkan untuk restoran ini."
      );
    }
    if (!order.branch) {
      throw new ValidationError("Pesanan tidak memiliki cabang asal.");
    }
    if (
      !order.deliveryAddress ||
      order.deliveryLatitude === null ||
      order.deliveryLongitude === null
    ) {
      throw new ValidationError(
        "Alamat dan koordinat pengiriman pesanan tidak lengkap."
      );
    }

    const origin = this.buildOrigin(order.branch);
    const destination: DeliveryDestination = {
      address: order.deliveryAddress,
      latitude: order.deliveryLatitude,
      longitude: order.deliveryLongitude,
      contactName: order.customer?.name || "Pelanggan",
      contactPhone: order.customer?.phone || null,
      postalCode: null,
    };

    const providerCode = resolveDeliveryProvider(
      order.shipment?.provider ?? settings.deliveryProvider
    );
    const courierCode = order.shipment?.courierCode || DEFAULT_COURIER;
    const serviceType = order.shipment?.serviceType || DEFAULT_SERVICE;

    // Resolve the platform key BEFORE claiming the shipment: a disabled
    // platform must not leave the row stuck in ALLOCATING.
    const apiKey = await this.resolveApiKeyFor(providerCode);

    // ---- Claim the shipment under the order row lock (idempotency) ----
    // The order status/payment are re-read INSIDE the lock: a concurrent
    // cancellation/refund must prevent a courier booking that the outer read
    // did not see.
    const claim = await prisma.$transaction(
      async (tx): Promise<
        | { claimed: true; shipmentId: string; fee: number }
        | { claimed: false; shipment: OrderShipment }
      > => {
        const freshRows = await tx.$queryRaw<
          Array<{
            status: string;
            paymentStatus: string;
            deliveryFee: number | bigint;
          }>
        >`SELECT status, paymentStatus, deliveryFee FROM \`order\` WHERE id = ${order.id} FOR UPDATE`;
        const fresh = freshRows[0];
        if (!fresh) {
          throw new NotFoundError("Pesanan tidak ditemukan.");
        }
        if (fresh.status === "CANCELLED" || fresh.status === "COMPLETED") {
          throw new ConflictError(
            fresh.status === "CANCELLED"
              ? "Pesanan sudah dibatalkan."
              : "Pesanan sudah selesai."
          );
        }
        if (fresh.paymentStatus !== "PAID") {
          throw new ConflictError(
            "Pesanan belum lunas — driver hanya dapat dipanggil setelah pembayaran diterima."
          );
        }
        const fee = Number(fresh.deliveryFee);

        const existing = await tx.orderShipment.findUnique({
          where: { orderId: order.id },
        });

        if (existing) {
          const staleAllocating =
            existing.status === "ALLOCATING" &&
            Date.now() - existing.updatedAt.getTime() >= ALLOCATING_STALE_MS;

          if (
            (ACTIVE_SHIPMENT_STATUSES as readonly string[]).includes(
              existing.status
            ) &&
            !staleAllocating
          ) {
            return { claimed: false, shipment: existing };
          }

          // A crash after the provider accepted the booking but before the
          // final status write leaves ALLOCATING + externalShipmentId. Recover
          // it without creating a second booking.
          if (staleAllocating && existing.externalShipmentId) {
            const recovered = await tx.orderShipment.update({
              where: { orderId: order.id },
              data: {
                status: "PICKING_UP",
                cancellationError: null,
              },
            });
            return { claimed: false, shipment: recovered };
          }
        }

        const data = {
          provider: providerCode,
          courierCode,
          serviceType,
          status: "ALLOCATING",
          fee,
          externalShipmentId: null,
          waybillId: null,
          driverName: null,
          driverPhone: null,
          driverPlate: null,
          trackingUrl: null,
          cancellationError: null,
          actualFee: null,
          feeDifference: null,
          priceUpdatedAt: null,
        };

        const shipment = existing
          ? await tx.orderShipment.update({
              where: { orderId: order.id },
              data,
            })
          : await tx.orderShipment.create({
              data: {
                ...data,
                restaurantId,
                orderId: order.id,
              },
            });

        return { claimed: true, shipmentId: shipment.id, fee };
      }
    );

    if (!claim.claimed) {
      return claim.shipment;
    }

    const shipmentId = claim.shipmentId;
    const shipmentFee = claim.fee;

    // ---- Call the courier OUTSIDE the lock ----
    const items: ShipmentItem[] = order.items.map((item) => ({
      name: item.product?.name || "Menu",
      quantity: item.quantity,
      value: Number(item.unitPrice) || 0,
      weightGram: DEFAULT_ITEM_WEIGHT_GRAM,
    }));

    let result: CreateShipmentResult;
    try {
      const provider = this.buildProvider(providerCode, apiKey);
      result = await provider.createShipment({
        orderNumber: order.orderNumber,
        restaurantName: order.restaurant.name,
        origin,
        destination,
        courierCode,
        serviceType,
        items,
        fee: shipmentFee,
        notes: order.deliveryNotes ?? null,
      });
    } catch (error) {
      const message = errorMessage(error);
      await prisma.orderShipment.updateMany({
        where: { id: shipmentId, status: "ALLOCATING" },
        data: {
          status: "FAILED",
          rawResponse: asJson({ error: message, failedAt: new Date().toISOString() }),
        },
      });
      await auditService.log({
        restaurantId,
        branchId: order.branchId,
        userId: null,
        action: "DELIVERY_DISPATCH_FAILED",
        entityType: "OrderShipment",
        entityId: shipmentId,
        details: { orderNumber: order.orderNumber, error: message.slice(0, 500) },
      });
      throw error instanceof DeliveryError
        ? error
        : new DeliveryError(message);
    }

    // Persist the remote id IMMEDIATELY. If the process dies before the final
    // status write, the stale-ALLOCATING recovery can reconcile this booking
    // instead of creating a duplicate or losing the remote id.
    await prisma.orderShipment.updateMany({
      where: { id: shipmentId, status: "ALLOCATING" },
      data: { externalShipmentId: result.externalShipmentId },
    });

    await prisma.orderShipment.updateMany({
      where: { id: shipmentId, status: "ALLOCATING" },
      data: {
        status: result.status || "PICKING_UP",
        externalShipmentId: result.externalShipmentId,
        waybillId: result.waybillId,
        driverName: result.driverName,
        driverPhone: result.driverPhone,
        driverPlate: result.driverPlate,
        trackingUrl: result.trackingUrl,
        rawResponse: asJson(result.rawResponse),
      },
    });
    await auditService.log({
      restaurantId,
      branchId: order.branchId,
      userId: null,
      action: "DELIVERY_DISPATCHED",
      entityType: "OrderShipment",
      entityId: shipmentId,
      details: {
        orderNumber: order.orderNumber,
        provider: providerCode,
        courierCode,
        serviceType,
        externalShipmentId: result.externalShipmentId,
      },
    });

    const shipment = await prisma.orderShipment.findUnique({
      where: { id: shipmentId },
    });
    if (!shipment) {
      throw new NotFoundError("Data pengiriman tidak ditemukan.");
    }
    return shipment;
  }

  /**
   * Pull the latest status/driver from Biteship for ONE order and apply it
   * through the same webhook pipeline (so DELIVERED still completes the
   * order). Used by the cashier/admin "refresh tracking" action when a
   * webhook was missed or delayed.
   */
  async refreshShipmentTracking(
    orderId: string,
    restaurantId: string,
    options?: { branchFilters?: string[] | null }
  ): Promise<OrderShipment> {
    const shipment = await prisma.orderShipment.findFirst({
      where: {
        orderId,
        restaurantId,
        ...(options?.branchFilters?.length
          ? { order: { branchId: { in: options.branchFilters } } }
          : {}),
      },
    });
    if (!shipment) {
      throw new NotFoundError("Data pengiriman tidak ditemukan.");
    }
    if (!shipment.externalShipmentId) {
      return shipment;
    }

    const settings = await prisma.restaurantSettings.findUnique({
      where: { restaurantId },
      select: {
        deliveryEnabled: true,
        deliveryProvider: true,
      },
    });
    if (!settings?.deliveryEnabled) {
      throw new ValidationError(
        "Layanan pengiriman belum diaktifkan untuk restoran ini."
      );
    }

    const providerCode = resolveDeliveryProvider(shipment.provider);
    const provider = this.buildProvider(
      providerCode,
      await this.resolveApiKeyFor(providerCode)
    );
    // The mock provider has no external tracking API.
    if (!provider.trackShipment) {
      return shipment;
    }

    const tracking = await provider.trackShipment({
      externalShipmentId: shipment.externalShipmentId,
      waybillId: shipment.waybillId,
    });

    const result = await this.handleProviderUpdate({
      provider: shipment.provider,
      externalShipmentId: shipment.externalShipmentId,
      waybillId: tracking.waybillId,
      status: tracking.status,
      driverName: tracking.driverName,
      driverPhone: tracking.driverPhone,
      driverPlate: tracking.driverPlate,
      trackingUrl: tracking.trackingUrl,
      raw: tracking.raw,
    });
    return result.shipment;
  }

  /**
   * Apply a courier webhook update. The shipment is located by external id,
   * waybill, or (MOCK only) order number. DELIVERED completes the order when
   * it is still in a completable state — a delivery never consumes stock for
   * a cancelled order.
   */
  async handleProviderUpdate(
    update: DeliveryWebhookUpdate
  ): Promise<{ shipment: OrderShipment; orderCompleted: boolean }> {
    let shipment: OrderShipment | null = null;

    if (update.externalShipmentId) {
      shipment = await prisma.orderShipment.findFirst({
        where: { externalShipmentId: update.externalShipmentId },
      });
    }
    if (!shipment && update.waybillId) {
      shipment = await prisma.orderShipment.findFirst({
        where: { waybillId: update.waybillId },
      });
    }
    if (!shipment && update.orderNumber) {
      // Order numbers are high-entropy but only unique per tenant. The
      // fallback is therefore MOCK-only; real courier events must carry the
      // external shipment id or waybill.
      shipment = await prisma.orderShipment.findFirst({
        where: {
          provider: "MOCK",
          order: { orderNumber: update.orderNumber },
        },
      });
    }

    if (!shipment) {
      throw new NotFoundError("Data pengiriman tidak ditemukan.");
    }
    if (
      update.provider &&
      providerFamily(update.provider) !== providerFamily(shipment.provider)
    ) {
      throw new ValidationError("Provider pengiriman tidak sesuai.");
    }

    const nextStatus = normalizeShipmentStatus(update.status);
    if (!nextStatus) {
      await auditService.log({
        restaurantId: shipment.restaurantId,
        userId: null,
        action: "DELIVERY_STATUS_IGNORED",
        entityType: "OrderShipment",
        entityId: shipment.id,
        details: { rawStatus: update.status, reason: "unknown_status" },
      });
      return { shipment, orderCompleted: false };
    }

    // Duplicate callbacks are a no-op. Out-of-order callbacks (e.g. a late
    // `picking_up` after `in_delivery`) must not regress the shipment or
    // overwrite its timestamp/history.
    if (!shouldApplyShipmentStatus(shipment.status, nextStatus)) {
      if (shipment.status !== nextStatus) {
        await auditService.log({
          restaurantId: shipment.restaurantId,
          userId: null,
          action: "DELIVERY_STATUS_IGNORED",
          entityType: "OrderShipment",
          entityId: shipment.id,
          details: {
            rawStatus: update.status,
            normalizedStatus: nextStatus,
            currentStatus: shipment.status,
            reason: "out_of_order_or_terminal",
          },
        });
      }
      return { shipment, orderCompleted: false };
    }

    const updated = await prisma.orderShipment.update({
      where: { id: shipment.id },
      data: {
        status: nextStatus,
        ...(update.externalShipmentId
          ? { externalShipmentId: update.externalShipmentId }
          : {}),
        ...(update.waybillId ? { waybillId: update.waybillId } : {}),
        ...(update.driverName ? { driverName: update.driverName } : {}),
        ...(update.driverPhone ? { driverPhone: update.driverPhone } : {}),
        ...(update.driverPlate ? { driverPlate: update.driverPlate } : {}),
        ...(update.trackingUrl ? { trackingUrl: update.trackingUrl } : {}),
        ...(update.raw !== undefined
          ? { rawResponse: asJson(update.raw) }
          : {}),
        ...(nextStatus === "CANCELLED" || nextStatus === "DELIVERED"
          ? { cancellationError: null }
          : {}),
      },
    });

    await auditService.log({
      restaurantId: updated.restaurantId,
      userId: null,
      action: "DELIVERY_STATUS_UPDATED",
      entityType: "OrderShipment",
      entityId: updated.id,
      details: {
        orderId: updated.orderId,
        rawStatus: update.status,
        fromStatus: shipment.status,
        toStatus: nextStatus,
      },
    });
    emitRealtime(
      updated.restaurantId,
      REALTIME_EVENT_TYPES.ORDER_UPDATED,
      `${updated.orderId}-shipment-${nextStatus}-${Date.now()}`,
      { orderId: updated.orderId, shipmentStatus: nextStatus }
    );

    // Operational attention states. The order is deliberately NOT cancelled:
    // a paid order that needs a new courier is a re-dispatch decision for staff.
    if (["ON_HOLD", "RETURNING", "RETURNED", "DISPOSED"].includes(nextStatus)) {
      await auditService.log({
        restaurantId: updated.restaurantId,
        userId: null,
        action: "DELIVERY_STATUS_ALERT",
        entityType: "OrderShipment",
        entityId: updated.id,
        details: {
          orderId: updated.orderId,
          rawStatus: update.status,
          shipmentStatus: nextStatus,
        },
      });
    }
    if (nextStatus === "CANCELLED" || nextStatus === "FAILED") {
      await auditService.log({
        restaurantId: updated.restaurantId,
        userId: null,
        action: "DELIVERY_SHIPMENT_FAILED",
        entityType: "OrderShipment",
        entityId: updated.id,
        details: {
          orderId: updated.orderId,
          rawStatus: update.status,
          shipmentStatus: nextStatus,
          needsRedispatch: nextStatus === "FAILED",
        },
      });
    }

    let orderCompleted = false;
    if (nextStatus === "DELIVERED") {
      const order = await prisma.order.findUnique({
        where: { id: updated.orderId },
        select: {
          id: true,
          status: true,
          restaurantId: true,
          paymentStatus: true,
        },
      });
      if (
        order &&
        order.status !== "COMPLETED" &&
        order.status !== "CANCELLED"
      ) {
        if (order.paymentStatus !== "PAID") {
          await auditService.log({
            restaurantId: order.restaurantId,
            userId: null,
            action: "DELIVERY_ORDER_COMPLETION_FAILED",
            entityType: "OrderShipment",
            entityId: updated.id,
            details: {
              orderId: order.id,
              reason: "order_not_paid",
              orderStatus: order.status,
              paymentStatus: order.paymentStatus,
            },
          });
        } else {
          try {
            const { orderService } = await import(
              "@/services/order/order.service"
            );
            await orderService.updateOrderStatus(
              order.id,
              {
                status: "COMPLETED",
                notes: "Kurir telah mengantar pesanan (webhook pengiriman).",
              },
              order.restaurantId,
              undefined,
              null,
              // A courier proof-of-delivery is authoritative even if the order
              // has not been flipped to READY yet (e.g. paid while still
              // PREPARING). This option does not change manual transitions.
              { allowDeliveredCompletion: true }
            );
            orderCompleted = true;
          } catch (error) {
            await auditService.log({
              restaurantId: order.restaurantId,
              userId: null,
              action: "DELIVERY_ORDER_COMPLETION_FAILED",
              entityType: "OrderShipment",
              entityId: updated.id,
              details: {
                orderId: order.id,
                reason: "transition_failed",
                error: errorMessage(error).slice(0, 500),
              },
            });
            console.warn(
              `[Delivery] Order ${updated.orderId} delivered but could not be completed automatically: ${errorMessage(
                error
              )}`
            );
          }
        }
      }
    }

    return { shipment: updated, orderCompleted };
  }
}

export const deliveryService = new DeliveryService();
