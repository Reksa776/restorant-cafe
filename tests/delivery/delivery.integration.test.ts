/**
 * Biteship delivery integration tests — REAL database + fake HTTP provider.
 *
 * Covers the six sandbox-readiness scenarios:
 *   1. webhook URL verification, signature and duplicate events
 *   2. tenant/origin isolation + no cross-tenant dispatch
 *   3. `order.price` drift without changing the customer's total
 *   4. dispatch idempotency + stale ALLOCATING recovery
 *   5. out-of-order status, delivered-before-READY, courier_not_found re-dispatch
 *   6. cancel before vs after pickup, provider failure, direct order cancel
 *
 * The fake server is selected with BITESHIP_BASE_URL; no request ever reaches
 * the real Biteship API.
 */
import "../setup";

import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { OrderStatus, PaymentStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { deliveryService } from "@/services/delivery/delivery.service";
import { orderService } from "@/services/order/order.service";
import { POST as biteshipWebhook } from "@/app/api/webhooks/biteship/route";

const RUN_ID = `dlv-${Date.now().toString(36)}-${Math.floor(
  Math.random() * 1e6
).toString(36)}`;
const WEBHOOK_SECRET = "delivery-test-webhook-secret";

function externalId(label: string): string {
  return `${RUN_ID}-${label}`;
}

type Tenant = {
  id: string;
  branchId: string;
  customerId: string;
  address: string;
  latitude: number;
  longitude: number;
};

type CreateOrderOptions = {
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paid?: boolean;
  shipmentStatus?: string;
  externalShipmentId?: string;
  fee?: number;
  latitude?: number;
  longitude?: number;
};

type RecordedRequest = {
  method: string;
  path: string;
  body: Record<string, unknown>;
};

let server: ReturnType<typeof createServer> | null = null;
let previousPlatform: {
  biteshipEnabled: boolean;
  biteshipApiKey: string | null;
  biteshipWebhookSecret: string | null;
} | null = null;

let createCount = 0;
let cancelCount = 0;
let cancelShouldFail = false;
let createRequests: RecordedRequest[] = [];
let rateRequests: RecordedRequest[] = [];

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => resolve(body));
    request.on("error", reject);
  });
}

function sendJson(
  response: ServerResponse,
  status: number,
  payload: unknown
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(payload));
}

async function startFakeBiteship(): Promise<string> {
  server = createServer(async (request, response) => {
    const path = (request.url || "").split("?")[0];
    const raw = await readBody(request);
    let body: Record<string, unknown> = {};
    if (raw.trim()) {
      body = JSON.parse(raw) as Record<string, unknown>;
    }

    if (request.method === "POST" && path === "/v1/orders") {
      createCount += 1;
      createRequests.push({ method: request.method, path, body });
      return sendJson(response, 200, {
        success: true,
        id: `fake-order-${createCount}`,
        status: "confirmed",
        courier: {
          waybill_id: `WB-${createCount}`,
          name: "Driver Test",
          phone: "081200000000",
          plate_number: "B 1234 TEST",
          link: `https://track.example/${createCount}`,
        },
      });
    }

    if (request.method === "POST" && path === "/v1/rates/couriers") {
      rateRequests.push({ method: request.method, path, body });
      return sendJson(response, 200, {
        success: true,
        pricing: [
          {
            company: "grab",
            courier_service_code: "instant",
            courier_service_name: "Instant",
            price: 21000,
            duration: "30 minutes",
          },
        ],
      });
    }

    if (
      request.method === "POST" &&
      /^\/v1\/orders\/[^/]+\/cancel$/.test(path)
    ) {
      cancelCount += 1;
      if (cancelShouldFail) {
        return sendJson(response, 500, {
          success: false,
          error: "cancel declined by courier",
        });
      }
      return sendJson(response, 200, { success: true });
    }

    if (request.method === "GET" && path.startsWith("/v1/trackings/")) {
      return sendJson(response, 200, {
        success: true,
        status: "in_delivery",
        courier: { waybill_id: "WB-TRACK" },
      });
    }

    return sendJson(response, 404, { success: false, error: "not found" });
  });

  await new Promise<void>((resolve) => {
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function createTenant(label: string): Promise<Tenant> {
  const suffix = `${RUN_ID}-${label}`;
  const restaurantId = `rest-${suffix}`;
  const branchId = `branch-${suffix}`;
  const customerId = `cust-${suffix}`;
  const latitude = label.includes("b") ? -6.3 : -6.2;
  const longitude = label.includes("b") ? 106.9 : 106.8;
  const address = `Jl. ${label} No. 1, Jakarta`;

  await prisma.restaurant.create({
    data: { id: restaurantId, slug: restaurantId, name: `Delivery ${label}` },
  });
  await prisma.branch.create({
    data: {
      id: branchId,
      restaurantId,
      code: "MAIN",
      name: `Cabang ${label}`,
      address,
      postalCode: "12345",
      contactPhone: "081234567890",
      phone: "021123456",
      latitude,
      longitude,
    },
  });
  await prisma.restaurantSettings.create({
    data: {
      restaurantId,
      deliveryEnabled: true,
      deliveryProvider: "BITESHIP",
      deliveryAutoDispatchOn: "PAID",
    },
  });
  await prisma.customer.create({
    data: {
      id: customerId,
      restaurantId,
      name: `Customer ${label}`,
      phone: `0812${Math.floor(Math.random() * 1e8)
        .toString()
        .padStart(8, "0")}`,
    },
  });

  return { id: restaurantId, branchId, customerId, address, latitude, longitude };
}

async function createOrder(
  tenant: Tenant,
  label: string,
  options: CreateOrderOptions
): Promise<{ orderId: string; orderNumber: string }> {
  const orderId = `order-${RUN_ID}-${label}`;
  const orderNumber = `ORD-${RUN_ID}-${label}`.toUpperCase();
  const fee = options.fee ?? 20000;

  await prisma.order.create({
    data: {
      id: orderId,
      restaurantId: tenant.id,
      branchId: tenant.branchId,
      orderNumber,
      customerId: tenant.customerId,
      status: options.status,
      paymentStatus: options.paymentStatus,
      subtotal: 100000,
      grandTotal: 100000 + fee,
      discount: 0,
      tax: 0,
      serviceCharge: 0,
      orderType: "DELIVERY",
      deliveryFee: fee,
      deliveryAddress: "Jl. Tujuan No. 9, Jakarta",
      deliveryLatitude: -6.4,
      deliveryLongitude: 106.7,
    },
  });

  if (options.paid) {
    await prisma.payment.create({
      data: {
        id: `pay-${RUN_ID}-${label}`,
        restaurantId: tenant.id,
        branchId: tenant.branchId,
        orderId,
        amount: 100000 + fee,
        method: "KASIR",
        status: "PAID",
        paidAt: new Date(),
      },
    });
  }

  if (options.shipmentStatus) {
    await prisma.orderShipment.create({
      data: {
        id: `ship-${RUN_ID}-${label}`,
        restaurantId: tenant.id,
        orderId,
        provider: "BITESHIP",
        courierCode: "grab",
        serviceType: "instant",
        status: options.shipmentStatus,
        fee,
        externalShipmentId: options.externalShipmentId ?? null,
      },
    });
  }

  return { orderId, orderNumber };
}

function webhookRequest(
  body: Record<string, unknown>,
  signature: string | null
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (signature) headers["x-biteship-signature"] = signature;
  return biteshipWebhook(
    new NextRequest("http://localhost/api/webhooks/biteship", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  );
}

async function postStatus(
  externalShipmentId: string,
  status: string
): Promise<Response> {
  return webhookRequest(
    {
      event: "order.status",
      order_id: externalShipmentId,
      status,
      courier_waybill_id: `WB-${externalShipmentId}`,
    },
    WEBHOOK_SECRET
  );
}

before(async () => {
  process.env.BITESHIP_API_KEY = "biteship_test_fake_key";
  process.env.BITESHIP_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.BITESHIP_BASE_URL = await startFakeBiteship();

  previousPlatform = await prisma.platformSetting.findUnique({
    where: { id: "platform" },
    select: {
      biteshipEnabled: true,
      biteshipApiKey: true,
      biteshipWebhookSecret: true,
    },
  });
  await prisma.platformSetting.upsert({
    where: { id: "platform" },
    update: {
      biteshipEnabled: true,
      biteshipApiKey: null,
      biteshipWebhookSecret: null,
    },
    create: {
      id: "platform",
      biteshipEnabled: true,
      biteshipApiKey: null,
      biteshipWebhookSecret: null,
    },
  });
});

beforeEach(() => {
  createCount = 0;
  cancelCount = 0;
  cancelShouldFail = false;
  createRequests = [];
  rateRequests = [];
});

after(async () => {
  if (previousPlatform) {
    await prisma.platformSetting.update({
      where: { id: "platform" },
      data: previousPlatform,
    });
  } else {
    await prisma.platformSetting.deleteMany({ where: { id: "platform" } });
  }
  await prisma.$disconnect();
  await new Promise<void>((resolve, reject) => {
    if (!server) return resolve();
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("webhook ping is 200 without DB changes; real events require the header signature; duplicates are no-ops", async () => {
  const tenant = await createTenant("webhook");
  const { orderId } = await createOrder(tenant, "webhook", {
    status: "PROCESSING",
    paymentStatus: "PAID",
    paid: true,
    shipmentStatus: "PENDING",
    externalShipmentId: externalId("webhook-1"),
  });
  const before = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId },
  });

  const ping = await webhookRequest({}, null);
  assert.equal(ping.status, 200);
  const afterPing = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId },
  });
  assert.equal(afterPing.status, before.status);
  assert.equal(afterPing.updatedAt.toISOString(), before.updatedAt.toISOString());

  const unsigned = await webhookRequest(
    { event: "order.status", order_id: externalId("webhook-1"), status: "picking_up" },
    null
  );
  assert.equal(unsigned.status, 401);

  const first = await postStatus(externalId("webhook-1"), "picking_up");
  assert.equal(first.status, 200);
  const afterFirst = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId },
  });
  assert.equal(afterFirst.status, "PICKING_UP");

  const duplicate = await postStatus(externalId("webhook-1"), "picking_up");
  assert.equal(duplicate.status, 200);
  const afterDuplicate = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId },
  });
  assert.equal(afterDuplicate.status, "PICKING_UP");
  assert.equal(
    afterDuplicate.updatedAt.toISOString(),
    afterFirst.updatedAt.toISOString()
  );
});

test("quotes and bookings use each tenant's own branch origin; cross-tenant dispatch is rejected", async () => {
  const tenantA = await createTenant("origin-a");
  const tenantB = await createTenant("origin-b");
  const orderA = await createOrder(tenantA, "origin-a", {
    status: "READY",
    paymentStatus: "PAID",
    paid: true,
  });
  const orderB = await createOrder(tenantB, "origin-b", {
    status: "READY",
    paymentStatus: "PAID",
    paid: true,
  });

  const rates = await deliveryService.getRates({
    restaurantId: tenantA.id,
    branchId: tenantA.branchId,
    destination: {
      address: "Jl. Tujuan",
      latitude: -6.4,
      longitude: 106.7,
      contactName: "Test",
      contactPhone: "081200000000",
    },
    courierCode: "grab",
    serviceType: "instant",
  });
  assert.equal(rates[0]?.fee, 21000);
  assert.equal(rateRequests.length, 1);
  assert.equal(rateRequests[0].body.origin_latitude, tenantA.latitude);
  assert.equal(rateRequests[0].body.origin_postal_code, "12345");

  await deliveryService.dispatchOrderShipment(orderA.orderId, tenantA.id);
  await deliveryService.dispatchOrderShipment(orderB.orderId, tenantB.id);
  assert.equal(createCount, 2);
  assert.equal(createRequests[0].body.origin_address, tenantA.address);
  assert.equal(createRequests[1].body.origin_address, tenantB.address);
  assert.notEqual(
    createRequests[0].body.origin_latitude,
    createRequests[1].body.origin_latitude
  );

  await assert.rejects(
    () => deliveryService.dispatchOrderShipment(orderA.orderId, tenantB.id),
    /tidak ditemukan/i
  );
  assert.equal(createCount, 2);
});

test("order.price records the actual fee and difference without changing the customer total", async () => {
  const tenant = await createTenant("price");
  const { orderId } = await createOrder(tenant, "price", {
    status: "READY",
    paymentStatus: "PAID",
    paid: true,
    shipmentStatus: "PICKING_UP",
    externalShipmentId: externalId("price-1"),
    fee: 20000,
  });

  const response = await webhookRequest(
    { event: "order.price", order_id: externalId("price-1"), price: 25500 },
    WEBHOOK_SECRET
  );
  assert.equal(response.status, 200);

  const shipment = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId },
  });
  assert.equal(shipment.fee, 20000);
  assert.equal(shipment.actualFee, 25500);
  assert.equal(shipment.feeDifference, 5500);

  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  assert.equal(order.deliveryFee, 20000);
  assert.equal(Number(order.grandTotal), 120000);

  const timestamp = shipment.priceUpdatedAt?.toISOString();
  const duplicate = await webhookRequest(
    { event: "order.price", order_id: externalId("price-1"), price: 25500 },
    WEBHOOK_SECRET
  );
  assert.equal(duplicate.status, 200);
  const afterDuplicate = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId },
  });
  assert.equal(afterDuplicate.priceUpdatedAt?.toISOString(), timestamp);
});

test("dispatch is idempotent and recovers a stale ALLOCATING booking without a second driver", async () => {
  const tenant = await createTenant("idem");
  const { orderId } = await createOrder(tenant, "idem", {
    status: "READY",
    paymentStatus: "PAID",
    paid: true,
  });

  const first = await deliveryService.dispatchOrderShipment(orderId, tenant.id);
  assert.equal(first.status, "PICKING_UP");
  assert.equal(createCount, 1);

  const second = await deliveryService.dispatchOrderShipment(orderId, tenant.id);
  assert.equal(second.id, first.id);
  assert.equal(createCount, 1);

  await prisma.$executeRaw`
    UPDATE \`ordershipment\`
    SET status = 'ALLOCATING', updatedAt = DATE_SUB(NOW(3), INTERVAL 3 MINUTE)
    WHERE orderId = ${orderId}
  `;

  const recovered = await deliveryService.dispatchOrderShipment(orderId, tenant.id);
  assert.equal(recovered.status, "PICKING_UP");
  assert.equal(recovered.externalShipmentId, first.externalShipmentId);
  assert.equal(createCount, 1);
});

test("late status cannot regress; delivered completes a non-READY paid order; courier_not_found opens re-dispatch", async () => {
  const tenant = await createTenant("status");
  const deliveredOrder = await createOrder(tenant, "delivered", {
    status: "PROCESSING",
    paymentStatus: "PAID",
    paid: true,
    shipmentStatus: "IN_DELIVERY",
    externalShipmentId: externalId("delivered-1"),
  });

  const late = await postStatus(externalId("delivered-1"), "picking_up");
  assert.equal(late.status, 200);
  let shipment = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId: deliveredOrder.orderId },
  });
  assert.equal(shipment.status, "IN_DELIVERY");

  const delivered = await postStatus(externalId("delivered-1"), "delivered");
  assert.equal(delivered.status, 200);
  shipment = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId: deliveredOrder.orderId },
  });
  assert.equal(shipment.status, "DELIVERED");
  const completed = await prisma.order.findUniqueOrThrow({
    where: { id: deliveredOrder.orderId },
  });
  assert.equal(completed.status, "COMPLETED");

  const failedOrder = await createOrder(tenant, "notfound", {
    status: "PROCESSING",
    paymentStatus: "PAID",
    paid: true,
    shipmentStatus: "IN_DELIVERY",
    externalShipmentId: externalId("notfound-1"),
  });
  const failed = await postStatus(externalId("notfound-1"), "courier_not_found");
  assert.equal(failed.status, 200);
  const failedShipment = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId: failedOrder.orderId },
  });
  assert.equal(failedShipment.status, "FAILED");
  const notCancelled = await prisma.order.findUniqueOrThrow({
    where: { id: failedOrder.orderId },
  });
  assert.equal(notCancelled.status, "PROCESSING");

  const redispatch = await deliveryService.dispatchOrderShipment(
    failedOrder.orderId,
    tenant.id
  );
  assert.equal(redispatch.status, "PICKING_UP");
  assert.equal(createCount, 1);
});

test("cancel before pickup calls the provider; after pickup requires confirmation; provider failure is visible", async () => {
  const tenant = await createTenant("cancel");
  const beforePickup = await createOrder(tenant, "before", {
    status: "PROCESSING",
    paymentStatus: "UNPAID",
    shipmentStatus: "PENDING",
    externalShipmentId: externalId("cancel-before"),
  });
  const cancelled = await deliveryService.cancelOrderShipment({
    orderId: beforePickup.orderId,
    restaurantId: tenant.id,
    source: "TEST",
  });
  assert.equal(cancelled.outcome, "CANCELLED");
  assert.equal(cancelCount, 1);
  assert.equal(
    (
      await prisma.orderShipment.findUniqueOrThrow({
        where: { orderId: beforePickup.orderId },
      })
    ).status,
    "CANCELLED"
  );

  const afterPickup = await createOrder(tenant, "after", {
    status: "PROCESSING",
    paymentStatus: "UNPAID",
    shipmentStatus: "IN_DELIVERY",
    externalShipmentId: externalId("cancel-after"),
  });
  await assert.rejects(
    () =>
      deliveryService.cancelOrderShipment({
        orderId: afterPickup.orderId,
        restaurantId: tenant.id,
        source: "TEST",
      }),
    /perjalanan|Konfirmasi/i
  );
  assert.equal(cancelCount, 1);
  assert.equal(
    (
      await prisma.orderShipment.findUniqueOrThrow({
        where: { orderId: afterPickup.orderId },
      })
    ).status,
    "IN_DELIVERY"
  );

  const confirmed = await deliveryService.cancelOrderShipment({
    orderId: afterPickup.orderId,
    restaurantId: tenant.id,
    confirmInProgress: true,
    source: "TEST",
  });
  assert.equal(confirmed.outcome, "CANCELLED");
  assert.equal(cancelCount, 2);

  cancelShouldFail = true;
  const failure = await createOrder(tenant, "failure", {
    status: "PROCESSING",
    paymentStatus: "UNPAID",
    shipmentStatus: "IN_DELIVERY",
    externalShipmentId: externalId("cancel-failure"),
  });
  const failed = await deliveryService.cancelOrderShipment({
    orderId: failure.orderId,
    restaurantId: tenant.id,
    confirmInProgress: true,
    source: "TEST",
  });
  assert.equal(failed.outcome, "CANCEL_FAILED");
  const failedShipment = await prisma.orderShipment.findUniqueOrThrow({
    where: { orderId: failure.orderId },
  });
  assert.equal(failedShipment.status, "CANCEL_FAILED");
  assert.match(failedShipment.cancellationError || "", /cancel declined/i);
  cancelShouldFail = false;

  // Real order cancellation path: provider cancel runs after the order commit.
  const direct = await createOrder(tenant, "direct", {
    status: "PROCESSING",
    paymentStatus: "UNPAID",
    shipmentStatus: "PENDING",
    externalShipmentId: externalId("cancel-direct"),
  });
  await orderService.updateOrderStatus(
    direct.orderId,
    { status: "CANCELLED", notes: "Test direct cancel" },
    tenant.id
  );
  assert.equal(cancelCount, 4);
  assert.equal(
    (
      await prisma.orderShipment.findUniqueOrThrow({
        where: { orderId: direct.orderId },
      })
    ).status,
    "CANCELLED"
  );

  // Direct cancellation after pickup is blocked before mutating the order.
  const blocked = await createOrder(tenant, "blocked", {
    status: "PROCESSING",
    paymentStatus: "UNPAID",
    shipmentStatus: "IN_DELIVERY",
    externalShipmentId: externalId("cancel-blocked"),
  });
  await assert.rejects(
    () =>
      orderService.updateOrderStatus(
        blocked.orderId,
        { status: "CANCELLED", notes: "Should be blocked" },
        tenant.id
      ),
    /perjalanan|Konfirmasi/i
  );
  const blockedOrder = await prisma.order.findUniqueOrThrow({
    where: { id: blocked.orderId },
  });
  assert.equal(blockedOrder.status, "PROCESSING");
  assert.equal(cancelCount, 4);
});

