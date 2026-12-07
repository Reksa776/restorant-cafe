import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { orderService } from "@/services/order/order.service";
import {
  CreateCustomerOrderSchema,
  type CreateCustomerOrderInput,
} from "@/services/order/order.types";
import { createdResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { tryGetCustomerSessionFromRequest } from "@/lib/customer-session.server";
import { resolveRequestTenant } from "@/lib/tenant";

/**
 * POST /api/public/orders
 * Create a new order from customer website.
 * No authentication required.
 * restaurantId is derived from the first table's restaurant or from request body.
 */
export async function POST(request: NextRequest) {
  try {
    // Anti-abuse: bound order creation per client (M2).
    await assertRateLimit(rateLimitKey("public-order-create", request), 30, 60_000);

    // A malformed body must never surface as an opaque 500.
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Format permintaan tidak valid (JSON tidak terbaca).");
    }
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      throw new ValidationError("Format permintaan tidak valid.");
    }
    const body = rawBody as Record<string, unknown>;

    // Validate input with Zod
    const parsed = CreateCustomerOrderSchema.safeParse(body);
    if (!parsed.success) {
      // Return the exact fields that failed so the checkout can show a
      // specific message instead of "Failed to create order".
      const issues = parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || "body",
        message: issue.message,
      }));
      const detail = issues
        .map((issue) => `${fieldLabel(issue.field)}: ${issue.message}`)
        .join("; ");
      return errorResponse(
        detail
          ? `Data pesanan belum lengkap atau tidak valid — ${detail}`
          : "Data pesanan tidak valid.",
        "VALIDATION_ERROR",
        400,
        issues
      );
    }

    // Compatibility aliases (older/custom clients send courierCompany /
    // courierType). They are hints only — the server still re-quotes.
    const input: CreateCustomerOrderInput = {
      ...parsed.data,
      deliveryCourier:
        parsed.data.deliveryCourier ?? parsed.data.courierCompany,
      deliveryService: parsed.data.deliveryService ?? parsed.data.courierType,
    };

    // Determine restaurantId and branchId — NEVER trust the client alone:
    // 1. tableId wins (server-validated; branch is derived from the table)
    // 2. the authenticated customer's session restaurant (an active restaurant)
    // 3. the client-claimed body.restaurantId (only when it maps to an
    //    ACTIVE restaurant)
    // 4. legacy fallback: the first active restaurant
    const session = tryGetCustomerSessionFromRequest(request);
    let restaurantId: string | null = null;
    let branchId: string | null = null;

    if (input.tableId) {
      // Look up table to get restaurantId + branchId. The table's restaurant
      // must be ACTIVE — a deactivated tenant cannot receive orders.
      const { prisma } = await import("@/lib/prisma");
      const table = await prisma.table.findUnique({
        where: { id: input.tableId },
        select: {
          restaurantId: true,
          branchId: true,
          isActive: true,
          restaurant: { select: { isActive: true } },
        },
      });

      if (!table || !table.isActive || !table.restaurant?.isActive) {
        throw new ValidationError("Meja tidak valid");
      }

      restaurantId = table.restaurantId;
      branchId = table.branchId;
    }

    if (!restaurantId) {
      // Phase 2 — EXPLICIT tenant only: the authenticated customer session,
      // an explicit restaurantId/slug from the body, ?slug= or the tenant
      // cookie set by the tenant's QR/store link. The dangerous "first active
      // restaurant" fallback is gone: no tenant context → 400.
      const tenant = await resolveRequestTenant(request, {
        slug: typeof body.slug === "string" ? body.slug : null,
        id:
          session?.restaurantId ??
          (typeof input.restaurantId === "string" ? input.restaurantId : null),
      });

      if (!tenant) {
        throw new ValidationError(
          "Konteks restoran tidak ditemukan. Pindai QR meja atau gunakan link restoran."
        );
      }

      restaurantId = tenant.id;
    }

    // Resolve a client-hinted branchCode only when the table did not already
    // pin the branch. The code must map to an ACTIVE branch that belongs to
    // the resolved restaurant — never trusted blindly.
    if (!branchId && (input.branchCode || input.branchId)) {
      const { prisma } = await import("@/lib/prisma");
      const branch = await prisma.branch.findFirst({
        where: {
          restaurantId,
          isActive: true,
          // A branchCode is the public/storefront handle; branchId is the
          // explicit id some clients send. Both resolve to the SAME active
          // branch of the resolved tenant — never trusted as-is.
          ...(input.branchCode
            ? { code: input.branchCode }
            : { id: input.branchId as string }),
        },
        select: { id: true },
      });
      // A branchCode that does not resolve is an explicit conflict — do not
      // silently fall back to a legacy no-branch order.
      if (!branch) {
        throw new ValidationError("Cabang yang dipilih tidak valid atau tidak aktif");
      }
      branchId = branch.id;
    }

    // Create order. The verified customer session (httpOnly cookie) is only
    // used when a promoCode is present — guest checkout stays anonymous.
    const order = await orderService.createCustomerOrder(
      input,
      restaurantId,
      session?.customerId,
      branchId
    );

    // KASIR orders get their UNPAID payment row atomically with the order —
    // surface it so the checkout never needs a second request.
    let payment = null;
    if (input.paymentMethod === "KASIR") {
      const { prisma } = await import("@/lib/prisma");
      payment = await prisma.payment.findFirst({
        where: { orderId: order.id, method: "KASIR" },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          status: true,
          method: true,
          amount: true,
        },
      });
    }

    return createdResponse(
      {
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        orderType: order.orderType,
        grandTotal: order.grandTotal,
        deliveryFee: order.deliveryFee,
        deliveryAddress: order.deliveryAddress,
        deliveryNotes: order.deliveryNotes,
        items: order.items,
        payment,
        customer: {
          name: order.customer.name,
          phone: order.customer.phone?.startsWith("guest-")
            ? null
            : order.customer.phone,
        },
        table: order.table
          ? { number: order.table.number, name: order.table.name }
          : null,
      },
      "Order created successfully"
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }

    // Full detail (including the Prisma stack/meta) in the server log — the
    // customer only ever sees a safe, actionable message.
    console.error("[POST /api/public/orders]", error);

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      switch (error.code) {
        case "P2022":
          // Schema drift: code writes a column the database does not have.
          // Almost always a migration that was not deployed.
          console.error(
            "[POST /api/public/orders] Schema drift (P2022). Run `prisma migrate deploy`.",
            error.meta
          );
          return errorResponse(
            "Skema database belum sinkron dengan aplikasi. Hubungi admin untuk menjalankan migrasi database (prisma migrate deploy) lalu coba lagi.",
            "DATABASE_SCHEMA_OUT_OF_SYNC",
            500
          );
        case "P2002":
          return errorResponse(
            "Pesanan bentrok dengan data yang sudah tersimpan. Muat ulang halaman lalu coba lagi.",
            "DUPLICATE_ORDER_DATA",
            409
          );
        case "P2003":
          return errorResponse(
            "Pesanan merujuk data yang sudah tidak tersedia (cabang, meja, atau produk). Muat ulang halaman lalu coba lagi.",
            "INVALID_ORDER_REFERENCE",
            400
          );
        default:
          break;
      }
    }

    return errorResponse(
      "Pesanan gagal dibuat karena kesalahan server. Silakan coba lagi; jika masih gagal, hubungi admin restoran.",
      "INTERNAL_ERROR",
      500
    );
  }
}

/** Indonesian label for a Zod issue path (e.g. `items.0.productId`). */
const FIELD_LABELS: Record<string, string> = {
  customerName: "Nama pelanggan",
  customerPhone: "Nomor WhatsApp",
  customerEmail: "Email",
  orderType: "Jenis pesanan",
  tableId: "Meja",
  restaurantId: "Restoran",
  branchId: "Cabang",
  branchCode: "Cabang",
  visitorCount: "Jumlah pengunjung",
  notes: "Catatan",
  deliveryAddress: "Alamat pengantaran",
  deliveryLatitude: "Latitude alamat",
  deliveryLongitude: "Longitude alamat",
  deliveryNotes: "Catatan untuk kurir",
  deliveryCourier: "Kurir",
  deliveryService: "Layanan kurir",
  items: "Item pesanan",
  productId: "Produk",
  quantity: "Jumlah item",
  paymentMethod: "Metode pembayaran",
  promoCode: "Kode voucher",
};

function fieldLabel(path: string): string {
  const [head, index, tail] = path.split(".");
  if (head === "items") {
    const itemNo = Number(index) + 1;
    const leaf = tail ? FIELD_LABELS[tail] ?? tail : "Item";
    return `Item #${Number.isFinite(itemNo) ? itemNo : 1} (${leaf})`;
  }
  return FIELD_LABELS[head] ?? head;
}
