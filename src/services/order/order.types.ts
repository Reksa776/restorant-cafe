import { z } from "zod/v4";
import {
  ORDER_STATUSES,
  normalizeOrderStatus,
} from "@/lib/order-status";

// ============================================================
// Validation Schemas
// ============================================================

export const OrderSelectionSchema = z.object({
  groupId: z.string().min(1),
  groupName: z.string().min(1),
  optionId: z.string().min(1),
  optionName: z.string().min(1),
  // coerce: Prisma Decimal can serialize as string ("5000.00");
  // server always recomputes authoritative prices from DB anyway.
  priceAdjustment: z.coerce.number().default(0),
});

export const OrderAddonSchema = z.object({
  addonId: z.string().min(1),
  name: z.string().min(1),
  // coerce: Prisma Decimal can serialize as string.
  price: z.coerce.number(),
  quantity: z.number().int().positive().default(1),
});

export const OrderItemInputSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().positive(),
  selections: z.array(OrderSelectionSchema).optional(),
  addons: z.array(OrderAddonSchema).optional(),
  /** Empty strings unify with "not provided" (see optionalText above). */
  notes: z
    .string()
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : undefined;
    })
    .optional(),
});

export const CreateOrderSchema = z.object({
  customerId: z.string().min(1),
  tableId: z.string().optional(),
  orderType: z.enum(["DINE_IN", "TAKEAWAY", "DELIVERY"]).default("DINE_IN"),
  items: z
    .array(OrderItemInputSchema)
    .min(1),
  notes: z.string().optional(),
});

/**
 * Optional free-text field.
 *
 * The storefront sends `undefined` for inputs the customer never touched, but
 * a cleared input, a persisted cart record or a third-party caller can just as
 * easily produce `null`, `""` or a whitespace-only string. All of these mean
 * "not provided" and must NOT fail a UUID/string/min-length check — otherwise
 * a perfectly valid dine-in/takeaway order is rejected before the server can
 * derive the tenant from the QR table or the storefront host.
 *
 * Real values are trimmed; empty values normalize to `undefined`.
 */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => {
      if (value === null || value === undefined) return undefined;
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed;
    })
    // Keeps the field OPTIONAL in the inferred input/output type (the
    // transform alone would make it a required key holding `undefined`).
    .optional();

/**
 * Optional coordinate that accepts a number OR a numeric string, while
 * `null` / `""` / whitespace normalize to `undefined`.
 *
 * This matters: `z.coerce.number()` alone turns `null` and `""` into `0`, so a
 * delivery order with a blank latitude would silently be quoted from 0,0
 * (Gulf of Guinea) instead of failing with "koordinat wajib diisi".
 */
const optionalCoordinate = (
  min: number,
  max: number,
  label: string
) =>
  z
    .preprocess(
      (value) => {
        if (value === null || value === undefined) return undefined;
        if (typeof value === "string") {
          const trimmed = value.trim();
          return trimmed === "" ? undefined : trimmed;
        }
        return value;
      },
      z.coerce
        .number()
        .refine(
          (value) =>
            Number.isFinite(value) && value >= min && value <= max,
          `${label} harus berupa angka antara ${min} dan ${max}`
        )
        .optional()
    )
    .optional();

/**
 * Public customer order creation schema.
 * Does NOT require customerId — server creates/finds customer.
 */
export const CreateCustomerOrderSchema = z.object({
  customerName: z.string().trim().min(1, "Nama harus diisi"),
  customerPhone: optionalText(40),
  /** Accepted for compatibility, never persisted (orders have no email). */
  customerEmail: optionalText(191),
  orderType: z.enum(["DINE_IN", "TAKEAWAY", "DELIVERY"]).default("DINE_IN"),
  /** Optional — a walk-in dine-in customer may not know their table yet. */
  tableId: optionalText(64),
  /**
   * Restaurant scope for tableless (TAKEAWAY/DELIVERY) guest orders. The
   * server validates it against an active restaurant and prefers the
   * authenticated customer's session restaurant when available — this body
   * field is a client hint only, never trusted blindly.
   */
  restaurantId: optionalText(64),
  /**
   * Branch scope for tableless (TAKEAWAY/DELIVERY or picked-branch) orders.
   * A client hint only — the server resolves it to a real ACTIVE branch
   * that belongs to the resolved restaurant and compares the two; table
   * context always overrides this value.
   */
  branchId: optionalText(64),
  branchCode: optionalText(50),
  visitorCount: z
    .preprocess(
      (value) => {
        if (value === null || value === undefined) return undefined;
        if (typeof value === "string") {
          const trimmed = value.trim();
          return trimmed === "" ? undefined : trimmed;
        }
        return value;
      },
      z.coerce
        .number()
        .int("Jumlah pengunjung harus bilangan bulat")
        .min(1, "Jumlah pengunjung minimal 1")
        .max(100, "Jumlah pengunjung maksimal 100")
        .optional()
    )
    .optional(),
  notes: optionalText(2000),
  /**
   * DELIVERY destination. Required when orderType = DELIVERY: the server
   * validates the branch has an origin, quotes the courier and RECOMPUTES the
   * fee — the client can never send its own deliveryFee.
   */
  deliveryAddress: optionalText(500),
  deliveryLatitude: optionalCoordinate(-90, 90, "Latitude"),
  deliveryLongitude: optionalCoordinate(-180, 180, "Longitude"),
  deliveryNotes: optionalText(300),
  /** Courier/service the customer picked from the server quote (hints only). */
  deliveryCourier: optionalText(40),
  deliveryService: optionalText(40),
  /**
   * Compatibility aliases accepted from older/custom checkout clients. They
   * are only courier/service HINTS; the server re-quotes and re-books with its
   * own provider, so a client can never choose the billed courier. Any
   * `courierProvider` value is accepted and ignored (server-configured).
   */
  courierCompany: optionalText(40),
  courierType: optionalText(40),
  courierProvider: optionalText(40),
  items: z
    .array(OrderItemInputSchema)
    .min(1, "Minimal 1 item harus dipilih"),
  /**
   * DINE_IN-only payment intent: "QRIS" or "KASIR". When "KASIR" the
   * server records an UNPAID KASIR payment atomically with the order (no
   * gateway call). TAKEAWAY/DELIVERY must NOT send this field — the server
   * rejects it so their legacy gateway flow stays untouched.
   */
  paymentMethod: z
    .enum(["QRIS", "KASIR"])
    .nullish()
    .transform((value) => value ?? undefined)
    .optional(),
  /**
   * Optional promo code (F3). Using a promo REQUIRES the logged-in
   * customer — the discount is always computed server-side from the DB
   * (never trusted from the client).
   */
  promoCode: optionalText(50),
}).superRefine((value, ctx) => {
  // DELIVERY needs a real destination, coordinates for the courier quote and
  // a reachable recipient phone (the driver calls it). Enforced here so a
  // malformed request never reaches the pricing/quote engine.
  if (value.orderType !== "DELIVERY") return;

  if (!value.deliveryAddress || value.deliveryAddress.trim().length < 5) {
    ctx.addIssue({
      code: "custom",
      path: ["deliveryAddress"],
      message: "Alamat pengantaran wajib diisi untuk pesanan antar.",
    });
  }
  if (
    value.deliveryLatitude === undefined ||
    value.deliveryLongitude === undefined
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["deliveryLatitude"],
      message:
        "Lokasi pengantaran wajib diisi (gunakan tombol \"Gunakan Lokasi Saya\").",
    });
  }
  const phoneDigits = (value.customerPhone ?? "").replace(/\D/g, "");
  if (phoneDigits.length < 9) {
    ctx.addIssue({
      code: "custom",
      path: ["customerPhone"],
      message:
        "Nomor WhatsApp penerima wajib diisi (minimal 9 digit) untuk pesanan antar.",
    });
  }
});

export const UpdateOrderStatusSchema = z.object({
  /**
   * Normalize BEFORE the enum check: a client may send `"completed"` or
   * `" Selesai "` and still reach the same, clearly-explained validation
   * result instead of an accidental enum failure.
   */
  status: z.preprocess(
    normalizeOrderStatus,
    z.enum(ORDER_STATUSES, {
      error: () =>
        `Status pesanan tidak valid. Gunakan salah satu nilai: ${ORDER_STATUSES.join(
          ", "
        )}.`,
    })
  ),
  notes: z
    .string()
    .trim()
    .max(1000, "Catatan maksimal 1000 karakter")
    .optional(),
});

/** Every order status a list filter may select. */
export const ORDER_STATUS_VALUES = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "READY",
  "COMPLETED",
  "CANCELLED",
] as const;

export const GetOrdersSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  status: z.enum(ORDER_STATUS_VALUES).optional(),
  /**
   * Comma-separated status list (e.g. the KDS active board:
   * `PENDING,CONFIRMED,PROCESSING,READY`). Filtered server-side so finished
   * orders never reach the kitchen screen at all.
   */
  statuses: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean)
        : undefined
    )
    .pipe(z.array(z.enum(ORDER_STATUS_VALUES)).min(1).optional()),
  /** `oldest` = longest-waiting first (kitchen board). Default newest. */
  sort: z.enum(["newest", "oldest"]).default("newest"),
  search: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  branchId: z.string().optional(),
});

// ============================================================
// Types
// ============================================================

export type CreateOrderInput = z.infer<typeof CreateOrderSchema>;
export type CreateCustomerOrderInput = z.infer<typeof CreateCustomerOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof UpdateOrderStatusSchema>;
export type GetOrdersInput = z.infer<typeof GetOrdersSchema>;

export interface OrderItemData {
  productId: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  selections?: Array<{
    groupId: string;
    groupName: string;
    optionId: string;
    optionName: string;
    priceAdjustment: number;
  }>;
  addons?: Array<{
    addonId: string;
    name: string;
    price: number;
    quantity: number;
  }>;
  notes?: string;
}

export interface OrderWithRelations {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  orderType: string;
  subtotal: string;
  discount: string;
  tax: string;
  serviceCharge: string;
  grandTotal: string;
  notes?: string | null;
  notifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  customer: {
    id: string;
    name: string | null;
    phone: string | null;
  };
  table?: {
    id: string;
    number: number;
    name: string;
  } | null;
  items: Array<{
    id: string;
    quantity: number;
    unitPrice: string;
    totalPrice: string;
    product: {
      name: string;
    };
  }>;
}
