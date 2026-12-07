import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { emitRealtime } from "@/lib/realtime/bus";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import { auditService } from "@/services/audit/audit.service";
import { deliveryService } from "@/services/delivery/delivery.service";
import { round2, MONEY_EPSILON } from "@/lib/money";
import { applyStockMovement } from "@/services/stock/stock.service";
import {
  orderHasStockDeduction,
  releaseOrderStock,
} from "@/services/stock/order-stock.service";
import {
  applyIngredientStockMovement,
  IngredientStockRefType,
} from "@/services/ingredient/ingredient-stock.service";
import type { RequestStatus } from "@prisma/client";

// ============================================================
// Shared helpers
// ============================================================

/** The caller's open shift (used to tie cash operations to a drawer). */
async function openShiftOf(restaurantId: string, userId: string) {
  return prisma.cashierShift.findFirst({
    where: { restaurantId, userId, status: "OPEN" },
  });
}

/**
 * H4.5-B2 — COLLECTED payment statuses. Refund eligibility (both at request
 * and at approval) must only ever count money actually collected, using the
 * SAME basis as revenue reporting. PENDING / FAILED / EXPIRED / CANCELLED /
 * UNPAID payments are never refundable.
 */
export const COLLECTED_PAYMENT_STATUSES = ["PAID", "REFUNDED"] as const;

/**
 * H3.7-b — the SINGLE "money still held" basis, shared by every cancellation
 * path: `ApprovalService.decideCancellation` and
 * `OrderService.updateOrderStatus`. One formula, no second predicate:
 *
 *   netCollected = Σ collected payments (PAID | REFUNDED) − Σ APPROVED refunds
 *
 * So a FULLY refunded order has `netCollected <= MONEY_EPSILON` and may be
 * cancelled, while anything still holding collected money may not. Amounts are
 * always read from the database — never from a client payload.
 */
export async function computeNetCollected(
  client: Pick<Prisma.TransactionClient, "payment" | "refund">,
  orderId: string
): Promise<number> {
  const [payments, approvedAgg] = await Promise.all([
    client.payment.findMany({
      where: { orderId, status: { in: [...COLLECTED_PAYMENT_STATUSES] } },
      select: { amount: true },
    }),
    client.refund.aggregate({
      where: { orderId, status: "APPROVED" },
      _sum: { amount: true },
    }),
  ]);
  const totalPaid = round2(
    payments.reduce((sum, p) => sum + Number(p.amount), 0)
  );
  return round2(totalPaid - Number(approvedAgg._sum.amount ?? 0));
}

/**
 * H3.7 — a PAID (or partially refunded) order must never be cancelled: the
 * collected money has to be returned through the refund workflow first.
 */
export const ORDER_STILL_HOLDS_MONEY_MESSAGE =
  "Order sudah dibayar — selesaikan refund terlebih dahulu sebelum membatalkan";

/** H5.1 — clamp a refund ratio to the 0..1 interval (Decimal-safe). */
function clampUnitInterval(value: Prisma.Decimal): Prisma.Decimal {
  if (value.lt(0)) return new Prisma.Decimal(0);
  if (value.gt(1)) return new Prisma.Decimal(1);
  return value;
}

/** H3.2 — a client may request quantities only; prices come from the DB. */
export interface RefundItemAllocationInput {
  orderItemId: string;
  quantity: number;
}

interface ResolvedAllocation {
  orderItemId: string;
  quantity: number;
  amount: number;
}

// ============================================================
// Approval service — refunds & cancellations
// ============================================================

export class ApprovalService {
  // ----------------------------------------------------------
  // REFUNDS
  // ----------------------------------------------------------

  /**
   * Cashier initiates a refund request for a paid order. Approval (with the
   * admin's password) happens in decideRefund. Rules:
   * - Order must exist, belong to the restaurant, and NOT be cancelled.
   * - The order must have at least one PAID payment.
   * - amount > 0 and <= the paid total (no over-refund).
   * - Only one PENDING refund per order at a time.
   * - When the cashier has an open shift the refund is drawer-linked
   *   (counted against expected cash at shift close).
   */
  async requestRefund(input: {
    restaurantId: string;
    userId: string;
    orderId: string;
    amount: number;
    reason: string;
    // Cara dana dikembalikan. Opsional: bila kosong, metode disimpulkan dari
    // pembayaran asli (KASIR → tunai, selain itu → transfer).
    method?: "CASH" | "TRANSFER" | null;
    // H3.2 — optional quantity-based allocation. When present, the refund
    // amount is derived SERVER-SIDE from the order items (the client may only
    // ask for quantities); every allocation is validated against the item.
    items?: RefundItemAllocationInput[];
    // Server-validated branch scope; when set the order must belong to it.
    branchFilters?: string[] | null;
  }) {
    if (!input.reason || input.reason.trim().length < 5) {
      throw new ValidationError("Alasan refund minimal 5 karakter");
    }

    const order = await prisma.order.findFirst({
      where: { id: input.orderId, restaurantId: input.restaurantId },
      include: {
        // H3.0 — REFUNDED payments are included too: a refunded payment still
        // represents money that was collected (and may be partially refunded).
        // H4.5-B2 — collected-only basis (never PENDING/FAILED/EXPIRED/etc.).
        payments: { where: { status: { in: [...COLLECTED_PAYMENT_STATUSES] } } },
        items: {
          select: {
            id: true,
            productId: true,
            quantity: true,
            unitPrice: true,
            totalPrice: true,
          },
        },
      },
    });
    if (!order) {
      throw new NotFoundError("Order tidak ditemukan");
    }
    // Branch guard: a branch-scoped cashier can only refund orders of their
    // own branches (a headerless scoped request is never widened).
    if (
      input.branchFilters?.length &&
      !input.branchFilters.includes(order.branchId ?? "")
    ) {
      throw new NotFoundError("Order tidak ditemukan");
    }
    if (order.status === "CANCELLED") {
      throw new ConflictError("Order sudah dibatalkan — tidak bisa refund");
    }
    if (order.payments.length === 0) {
      throw new ConflictError("Belum ada pembayaran lunas untuk order ini");
    }

    // H3.0 — refundable = total collected (PAID + REFUNDED payments) minus
    // every already-APPROVED refund. Never derived from one payment alone, and
    // never from the original payment amount only (that allowed over-refund).
    const totalPaid = round2(
      order.payments.reduce((sum, p) => sum + Number(p.amount), 0)
    );
    const approvedAgg = await prisma.refund.aggregate({
      where: { orderId: order.id, status: "APPROVED" },
      _sum: { amount: true },
    });
    const alreadyRefunded = round2(Number(approvedAgg._sum.amount ?? 0));
    const refundableAmount = round2(totalPaid - alreadyRefunded);
    if (refundableAmount <= MONEY_EPSILON) {
      throw new ConflictError("Order ini sudah direfund penuh");
    }

    // Only a KASIR (cash) payment can be refunded in cash from a drawer; an
    // online payment (QRIS/VA) refund stays admin-approved without a drawer.
    const cashPayment = order.payments.find((p) => p.method === "KASIR");

    // H3.2 — quantity-based allocation (validated + priced server-side).
    const allocations = await this.resolveRefundAllocations(
      order,
      input.items
    );

    let refundAmount: number;
    if (allocations) {
      refundAmount = allocations.totalAmount;
      if (refundAmount <= MONEY_EPSILON) {
        throw new ValidationError("Total refund tidak valid");
      }
      if (refundAmount > refundableAmount + MONEY_EPSILON) {
        throw new ConflictError(
          `Jumlah refund melebihi sisa yang dapat direfund (Rp${refundableAmount.toLocaleString("id-ID")})`
        );
      }
    } else {
      if (!Number.isFinite(input.amount) || input.amount <= 0) {
        throw new ValidationError("Jumlah refund harus lebih dari 0");
      }
      if (input.amount > refundableAmount + MONEY_EPSILON) {
        throw new ConflictError(
          `Jumlah refund melebihi sisa yang dapat direfund (Rp${refundableAmount.toLocaleString("id-ID")})`
        );
      }
      refundAmount = round2(input.amount);
    }

    // CASHIER WORKSPACE — metode pengembalian.
    //
    // Uang hanya keluar dari LACI bila pengembaliannya tunai. Refund transfer
    // tidak pernah menyentuh laci, jadi ia sengaja TIDAK ditautkan ke shift:
    // laporan kas shift hanya memuat refund yang benar-benar mengurangi uang
    // fisik. Tanpa metode (data lama) perilakunya sama seperti sebelumnya.
    const refundMethod: "CASH" | "TRANSFER" =
      input.method ?? (cashPayment ? "CASH" : "TRANSFER");

    // The cash refund is drawer-linked to the shift that COLLECTED the cash
    // payment (payment.shiftId) so the drawer math reconciles correctly at
    // shift close. Falls back to the requester's open shift when the
    // collected payment has no shift recorded yet (legacy admin entries).
    let refundShiftId: string | null = null;
    if (refundMethod === "CASH") {
      refundShiftId = cashPayment?.shiftId ?? null;
      if (!refundShiftId) {
        const openShift = await openShiftOf(input.restaurantId, input.userId);
        refundShiftId = openShift?.id ?? null;
      }
    }

    // H2 (G8) / H3.0 — the "one PENDING refund per order" check and the insert
    // are atomic under a per-order row lock, so two concurrent requests can
    // never both create a PENDING refund (which would also bypass the
    // cumulative over-refund guard).
    const refund = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`order\` WHERE id = ${order.id} FOR UPDATE`;
      const pending = await tx.refund.findFirst({
        where: { orderId: order.id, status: "PENDING" },
      });
      if (pending) {
        throw new ConflictError(
          "Refund untuk order ini masih menunggu persetujuan"
        );
      }
      return tx.refund.create({
        data: {
          restaurantId: input.restaurantId,
          // The refund belongs to the ORDER's branch (same principle as
          // payments following their order).
          branchId: order.branchId,
          orderId: order.id,
          paymentId: cashPayment?.id || null,
          shiftId: refundShiftId,
          amount: refundAmount,
          reason: input.reason,
          refundMethod,
          status: "PENDING",
          requestedByCashierId: input.userId,
          ...(allocations
            ? {
                items: {
                  create: allocations.items.map((i) => ({
                    orderItemId: i.orderItemId,
                    quantity: i.quantity,
                    amount: i.amount,
                  })),
                },
              }
            : {}),
        },
        include: {
          order: { select: { orderNumber: true } },
          requester: { select: { id: true, name: true } },
        },
      });
    });

    emitRealtime(
      input.restaurantId,
      REALTIME_EVENT_TYPES.REFUND_REQUESTED,
      refund.id,
      {
        refundId: refund.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: input.amount,
        requestedBy: input.userId,
        reason: input.reason,
      }
    );
    emitRealtime(input.restaurantId, REALTIME_EVENT_TYPES.DASHBOARD_UPDATED, order.id);

    await auditService.log({
      restaurantId: input.restaurantId,
      branchId: order.branchId,
      userId: input.userId,
      action: "REFUND_REQUESTED",
      entityType: "Refund",
      entityId: refund.id,
      details: {
        orderNumber: order.orderNumber,
        amount: refundAmount,
        reason: input.reason,
        refundMethod,
        shiftId: refund.shiftId,
        itemAllocations: allocations?.items.length ?? 0,
      },
    });

    return refund;
  }

  /**
   * H3.2 — validate + price a quantity-based refund allocation. The client
   * may only request quantities; every price comes from the database
   * (effective unit price = OrderItem.totalPrice / OrderItem.quantity, so any
   * line discount is respected). Returns null for a legacy amount-only refund.
   */
  private async resolveRefundAllocations(
    order: {
      id: string;
      items: Array<{
        id: string;
        quantity: number;
        totalPrice: unknown;
      }>;
    },
    input: RefundItemAllocationInput[] | undefined
  ): Promise<{ items: ResolvedAllocation[]; totalAmount: number } | null> {
    if (!input || input.length === 0) return null;

    const itemMap = new Map(order.items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    for (const raw of input) {
      if (!raw || typeof raw.orderItemId !== "string") {
        throw new ValidationError("orderItemId tidak valid");
      }
      if (seen.has(raw.orderItemId)) {
        throw new ValidationError("Item refund duplikat");
      }
      seen.add(raw.orderItemId);
      const item = itemMap.get(raw.orderItemId);
      // Ownership: the item must belong to THIS order (never trust the client).
      if (!item) {
        throw new ValidationError("Item tidak ditemukan pada order ini");
      }
      if (!Number.isInteger(raw.quantity) || raw.quantity <= 0) {
        throw new ValidationError("Jumlah item refund harus bilangan bulat > 0");
      }
      if (raw.quantity > item.quantity) {
        throw new ValidationError("Jumlah item refund melebihi jumlah dibeli");
      }
    }

    // Remaining per-item quantity = purchased − already-APPROVED allocations.
    const approvedAlloc = await prisma.refundItem.groupBy({
      by: ["orderItemId"],
      where: {
        orderItemId: { in: input.map((i) => i.orderItemId) },
        refund: { status: "APPROVED" },
      },
      _sum: { quantity: true },
    });
    const allocatedMap = new Map(
      approvedAlloc.map((r) => [r.orderItemId, Number(r._sum.quantity ?? 0)])
    );

    const resolved: ResolvedAllocation[] = [];
    let totalAmount = 0;
    for (const raw of input) {
      const item = itemMap.get(raw.orderItemId)!;
      const already = allocatedMap.get(raw.orderItemId) ?? 0;
      if (raw.quantity > item.quantity - already) {
        throw new ConflictError(
          "Jumlah item refund melebihi sisa yang dapat direfund"
        );
      }
      const unit =
        item.quantity > 0 ? Number(item.totalPrice) / item.quantity : 0;
      const lineAmount = round2(unit * raw.quantity);
      totalAmount = round2(totalAmount + lineAmount);
      resolved.push({
        orderItemId: raw.orderItemId,
        quantity: raw.quantity,
        amount: lineAmount,
      });
    }
    return { items: resolved, totalAmount };
  }

  /**
   * Admin approves/rejects a refund request. The route verifies the admin
   * password first. On approval:
   * - Refund row → APPROVED (approvedAt set).
   * - Payment (KASIR cash collected) is voided/refunded.
   * - The order payment status reflects the remaining balance.
   */
  async decideRefund(input: {
    restaurantId: string;
    adminId: string;
    refundId: string;
    approve: boolean;
    decisionNote?: string;
    branchFilters?: string[] | null;
    /** Explicit admin confirmation to cancel a courier already in progress. */
    confirmCourierCancel?: boolean;
  }) {
    const refund = await prisma.refund.findFirst({
      where: {
        id: input.refundId,
        restaurantId: input.restaurantId,
        status: "PENDING",
        ...(input.branchFilters?.length
          ? { branchId: { in: input.branchFilters } }
          : {}),
      },
      include: {
        order: { select: { id: true, orderNumber: true, status: true } },
        payment: true,
        items: { select: { id: true, orderItemId: true, quantity: true } },
      },
    });
    if (!refund) {
      throw new NotFoundError("Permintaan refund tidak ditemukan");
    }
    if (refund.requestedByCashierId === input.adminId) {
      throw new ConflictError(
        "Admin yang mengajukan refund tidak dapat memproses permintaannya sendiri"
      );
    }

    // A full refund cancels the order and therefore the courier booking. If
    // the courier is already moving, block BEFORE any money/order mutation so
    // the admin must confirm explicitly (or handle pickup manually).
    if (input.approve) {
      const [payments, approvedAgg] = await Promise.all([
        prisma.payment.findMany({
          where: {
            orderId: refund.orderId,
            status: { in: [...COLLECTED_PAYMENT_STATUSES] },
          },
          select: { amount: true },
        }),
        prisma.refund.aggregate({
          where: { orderId: refund.orderId, status: "APPROVED" },
          _sum: { amount: true },
        }),
      ]);
      const totalPaid = round2(
        payments.reduce((sum, p) => sum + Number(p.amount), 0)
      );
      const projectedNet = round2(
        totalPaid -
          Number(approvedAgg._sum.amount ?? 0) -
          Number(refund.amount)
      );
      if (totalPaid > MONEY_EPSILON && projectedNet <= MONEY_EPSILON) {
        await deliveryService.assertOrderShipmentCancellable({
          orderId: refund.orderId,
          restaurantId: input.restaurantId,
          confirmInProgress: input.confirmCourierCancel,
          userId: input.adminId,
          reason: input.decisionNote || refund.reason,
        });
      }
    }

    let orderCancelledByRefund = false;
    let fullyRefundedOrder = false;
    const decided = await prisma.$transaction(async (tx) => {
      const status: RequestStatus = input.approve ? "APPROVED" : "REJECTED";
      // H2 (G8) — GUARDED transition: only ONE request may move this refund
      // PENDING → APPROVED/REJECTED. The refund row was read as PENDING above
      // (outside the tx), so a concurrent approval / double-click would
      // otherwise both pass and double-apply the side effects below; the
      // conditional updateMany loses the race and throws instead.
      const transitioned = await tx.refund.updateMany({
        where: { id: refund.id, status: "PENDING" },
        data: {
          status,
          decisionNote: input.decisionNote || null,
          approvedByAdminId: input.approve ? input.adminId : null,
          rejectedByAdminId: input.approve ? null : input.adminId,
          decidedAt: new Date(),
          approvedAt: input.approve ? new Date() : null,
        },
      });
      if (transitioned.count === 0) {
        throw new ConflictError("Permintaan refund sudah diproses");
      }

      if (input.approve) {
        const amount = round2(Number(refund.amount));

        // H3.3 — freeze each allocation's reversed COGS from the immutable
        // OrderItemCostSnapshot (hppUnit × quantity). The snapshot is NEVER
        // mutated; NULL marks an item whose cost is not covered (never 0).
        if (refund.items.length > 0) {
          const orderItems = await tx.orderItem.findMany({
            where: { id: { in: refund.items.map((i) => i.orderItemId) } },
            select: {
              id: true,
              costSnapshot: { select: { status: true, hppUnit: true } },
            },
          });
          const snapMap = new Map(
            orderItems.map((oi) => [oi.id, oi.costSnapshot])
          );
          for (const item of refund.items) {
            const snap = snapMap.get(item.orderItemId);
            const reversedCogs =
              snap && snap.status === "SNAPSHOTTED" && snap.hppUnit != null
                ? round2(Number(snap.hppUnit) * item.quantity)
                : null;
            await tx.refundItem.update({
              where: { id: item.id },
              data: { reversedCogs },
            });
          }
        }

        // H3.0 — aggregate financial state across ALL payments (never one
        // KASIR payment). A REFUNDED payment still counts as collected, so a
        // QRIS/VA refund no longer flips the whole order to UNPAID.
        const orderPayments = await tx.payment.findMany({
          where: {
            orderId: refund.orderId,
            status: { in: [...COLLECTED_PAYMENT_STATUSES] },
          },
          select: { id: true, amount: true, status: true, method: true },
        });
        const totalPaid = round2(
          orderPayments.reduce((sum, p) => sum + Number(p.amount), 0)
        );
        const approvedAgg = await tx.refund.aggregate({
          where: { orderId: refund.orderId, status: "APPROVED" },
          _sum: { amount: true },
        });
        const cumulativeRefunded = round2(Number(approvedAgg._sum.amount ?? 0));
        const netPaid = round2(totalPaid - cumulativeRefunded);

        // Immutable refund ledger — exactly one row per successful approval
        // (the guarded transition above guarantees a single winner).
        const targetPayment =
          refund.payment ??
          orderPayments.find((p) => p.status === "PAID") ??
          orderPayments[0] ??
          null;
        if (targetPayment && amount > 0) {
          await tx.paymentTransaction.create({
            data: {
              paymentId: targetPayment.id,
              provider: targetPayment.method === "KASIR" ? "cashier" : "refund",
              type: "refund",
              status: "REFUNDED",
              amount: -amount,
              rawData: {
                refundId: refund.id,
                reason: refund.reason,
                approvedBy: input.adminId,
                approvedAt: new Date().toISOString(),
              },
            },
          });
        }

        // Fully refunded → collected payments are marked REFUNDED (history
        // preserved, never deleted). Partially refunded → they stay PAID.
        if (netPaid <= MONEY_EPSILON) {
          await tx.payment.updateMany({
            where: { orderId: refund.orderId, status: "PAID" },
            data: { status: "REFUNDED" },
          });
        }

        // The order reflects the NET collected balance. A fully refunded
        // COMPLETED order becomes UNPAID but REMAINS representable in
        // profitability (its frozen COGS is retained, never zeroed).
        await tx.order.update({
          where: { id: refund.orderId },
          data: { paymentStatus: netPaid > MONEY_EPSILON ? "PAID" : "UNPAID" },
        });
        if (totalPaid > MONEY_EPSILON && netPaid <= MONEY_EPSILON) {
          fullyRefundedOrder = true;
        }

        // H5 / K5 — STOCK RESTORE on refund approval.
        // Restore product + ingredient stock for the refunded quantities.
        // The stock is held from order creation in the new flow, so the guard
        // is "a deduction actually exists" (hold, or the legacy READY
        // deduction) rather than the old READY/COMPLETED status check.
        // Idempotency: the guarded PENDING→APPROVED transition above
        // guarantees this block runs exactly once per refund.
        if (
          refund.items.length > 0
        ) {
          const fullOrder = await tx.order.findUnique({
            where: { id: refund.orderId },
            select: { id: true, branchId: true, status: true, restaurantId: true },
          });
          const stockWasDeducted =
            fullOrder != null &&
            (["READY", "COMPLETED"].includes(fullOrder.status) ||
              (await orderHasStockDeduction(
                tx,
                input.restaurantId,
                refund.orderId
              )));
          if (fullOrder && fullOrder.branchId && stockWasDeducted) {
            await this.restoreStockForRefund(tx, {
              restaurantId: input.restaurantId,
              branchId: fullOrder.branchId,
              orderId: refund.orderId,
              refundItems: refund.items,
              adminId: input.adminId,
            });
          }
        }

        // A fully refunded active order is operationally cancelled so it
        // cannot remain stranded in the kitchen queue. Partial refunds leave
        // the order active and the remaining items can still be completed.
        if (totalPaid > MONEY_EPSILON && netPaid <= MONEY_EPSILON) {
          const activeOrder = await tx.order.findUnique({
            where: { id: refund.orderId },
            select: { status: true, tableId: true },
          });
          if (activeOrder && activeOrder.status !== "COMPLETED" && activeOrder.status !== "CANCELLED") {
            const cancelled = await tx.order.updateMany({
              where: { id: refund.orderId, status: activeOrder.status },
              data: { status: "CANCELLED" },
            });
            if (cancelled.count) {
              orderCancelledByRefund = true;
              await tx.orderStatusHistory.create({
                data: {
                  orderId: refund.orderId,
                  status: "CANCELLED",
                  notes: "Refund disetujui penuh oleh admin",
                  changedBy: input.adminId,
                },
              });
              if (activeOrder.tableId) {
                await tx.table.update({
                  where: { id: activeOrder.tableId },
                  data: { status: "AVAILABLE" },
                });
              }

              // K5 — the order is now CANCELLED: give back any stock it still
              // holds. The refund restorations written above are already
              // netted out by the ledger reconciliation.
              await releaseOrderStock(tx, {
                restaurantId: input.restaurantId,
                orderId: refund.orderId,
                reason: "Refund penuh — pesanan dibatalkan",
                userId: input.adminId,
              });
            }
          }
        }
      }

      const updated = await tx.refund.findUnique({ where: { id: refund.id } });
      if (!updated) {
        throw new NotFoundError("Permintaan refund tidak ditemukan");
      }
      return updated;
    });

    emitRealtime(
      input.restaurantId,
      REALTIME_EVENT_TYPES.REFUND_DECIDED,
      refund.id,
      {
        refundId: refund.id,
        orderId: refund.orderId,
        orderNumber: refund.order?.orderNumber,
        status: decided.status,
        decidedBy: input.adminId,
      }
    );
    emitRealtime(
      input.restaurantId,
      REALTIME_EVENT_TYPES.DASHBOARD_UPDATED,
      refund.orderId
    );
    if (orderCancelledByRefund) {
      emitRealtime(
        input.restaurantId,
        REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED,
        refund.orderId,
        { orderId: refund.orderId, status: "CANCELLED", reason: "REFUND_APPROVED" }
      );
    }

    // Provider cancellation runs after the refund/order commit. A failure is
    // recorded as CANCEL_FAILED on the shipment (visible in the dashboard) and
    // never rolls back an approved refund.
    let courierCancellation = null;
    if (input.approve && fullyRefundedOrder) {
      courierCancellation = await deliveryService.cancelOrderShipment({
        orderId: refund.orderId,
        restaurantId: input.restaurantId,
        confirmInProgress: input.confirmCourierCancel,
        userId: input.adminId,
        reason: input.decisionNote || refund.reason,
        source: "REFUND_APPROVED",
      });
      if (courierCancellation.outcome === "CANCEL_FAILED") {
        console.error(
          `[Refund] Courier cancel failed for order ${refund.order?.orderNumber}: ${courierCancellation.message}`
        );
      }
    }

    await auditService.log({
      restaurantId: input.restaurantId,
      branchId: refund.branchId,
      userId: input.adminId,
      action: input.approve ? "REFUND_APPROVED" : "REFUND_DENIED",
      entityType: "Refund",
      entityId: refund.id,
      details: {
        orderNumber: refund.order?.orderNumber,
        amount: Number(refund.amount),
        reason: refund.reason,
        decisionNote: input.decisionNote || null,
      },
    });

    return { ...decided, courierCancellation };
  }

  // ----------------------------------------------------------
  // CANCELLATIONS
  // ----------------------------------------------------------

  /**
   * Cashier requests to cancel an order (admin password approval follows).
   */
  async requestCancellation(input: {
    restaurantId: string;
    userId: string;
    orderId: string;
    reason: string;
    branchFilters?: string[] | null;
  }) {
    if (!input.reason || input.reason.trim().length < 5) {
      throw new ValidationError("Alasan pembatalan minimal 5 karakter");
    }
    const order = await prisma.order.findFirst({
      where: { id: input.orderId, restaurantId: input.restaurantId },
    });
    if (!order) {
      throw new NotFoundError("Order tidak ditemukan");
    }
    // Branch guard: a branch-scoped cashier can only cancel orders of their
    // own branches (a headerless scoped request is never widened).
    if (
      input.branchFilters?.length &&
      !input.branchFilters.includes(order.branchId ?? "")
    ) {
      throw new NotFoundError("Order tidak ditemukan");
    }
    if (["COMPLETED", "CANCELLED"].includes(order.status)) {
      throw new ConflictError(
        order.status === "COMPLETED"
          ? "Order sudah selesai — tidak bisa dibatalkan"
          : "Order sudah dibatalkan"
      );
    }
    // H2 (G8) — atomic "one PENDING cancellation per order" check + insert
    // under a per-order row lock (same pattern as requestRefund).
    const request = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`order\` WHERE id = ${order.id} FOR UPDATE`;
      const pending = await tx.cancellationRequest.findFirst({
        where: { orderId: order.id, status: "PENDING" },
      });
      if (pending) {
        throw new ConflictError(
          "Permintaan pembatalan masih menunggu persetujuan"
        );
      }
      return tx.cancellationRequest.create({
        data: {
          restaurantId: input.restaurantId,
          branchId: order.branchId,
          orderId: order.id,
          reason: input.reason,
          status: "PENDING",
          requestedByCashierId: input.userId,
        },
        include: {
          order: { select: { orderNumber: true } },
          requester: { select: { id: true, name: true } },
        },
      });
    });

    emitRealtime(
      input.restaurantId,
      REALTIME_EVENT_TYPES.CANCELLATION_REQUESTED,
      request.id,
      {
        requestId: request.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        requestedBy: input.userId,
        reason: input.reason,
      }
    );
    emitRealtime(input.restaurantId, REALTIME_EVENT_TYPES.DASHBOARD_UPDATED, order.id);

    await auditService.log({
      restaurantId: input.restaurantId,
      branchId: order.branchId,
      userId: input.userId,
      action: "CANCELLATION_REQUESTED",
      entityType: "CancellationRequest",
      entityId: request.id,
      details: { orderNumber: order.orderNumber, reason: input.reason },
    });

    return request;
  }

  /**
   * Admin approves/rejects a cancellation request (password verified by the
   * route). Approval sets the order status to CANCELLED + status history,
   * frees the table, and voids any live (UNPAID/PENDING) payments.
   */
  async decideCancellation(input: {
    restaurantId: string;
    adminId: string;
    requestId: string;
    approve: boolean;
    decisionNote?: string;
    branchFilters?: string[] | null;
    /** Explicit admin confirmation to cancel a courier already in progress. */
    confirmCourierCancel?: boolean;
  }) {
    const request = await prisma.cancellationRequest.findFirst({
      where: {
        id: input.requestId,
        restaurantId: input.restaurantId,
        status: "PENDING",
        ...(input.branchFilters?.length
          ? { branchId: { in: input.branchFilters } }
          : {}),
      },
      include: {
        order: {
          include: {
            payments: true,
            restaurant: { select: { name: true } },
            customer: { select: { name: true, phone: true } },
          },
        },
      },
    });
    if (!request) {
      throw new NotFoundError("Permintaan pembatalan tidak ditemukan");
    }
    const order = request.order;
    if (["COMPLETED", "CANCELLED"].includes(order.status)) {
      throw new ConflictError("Order sudah berada di status akhir");
    }

    if (input.approve) {
      await deliveryService.assertOrderShipmentCancellable({
        orderId: order.id,
        restaurantId: input.restaurantId,
        confirmInProgress: input.confirmCourierCancel,
        userId: input.adminId,
        reason: input.decisionNote || request.reason,
      });
    }

    const decided = await prisma.$transaction(async (tx) => {
      const status: RequestStatus = input.approve ? "APPROVED" : "REJECTED";
      // H2 (G8) — GUARDED transition: only ONE request may decide a PENDING
      // cancellation request (concurrent approvals / double-click).
      const transitioned = await tx.cancellationRequest.updateMany({
        where: { id: request.id, status: "PENDING" },
        data: {
          status,
          decisionNote: input.decisionNote || null,
          approvedByAdminId: input.approve ? input.adminId : null,
          rejectedByAdminId: input.approve ? null : input.adminId,
          decidedAt: new Date(),
          approvedAt: input.approve ? new Date() : null,
        },
      });
      if (transitioned.count === 0) {
        throw new ConflictError("Permintaan pembatalan sudah diproses");
      }

      if (input.approve) {
        // H3.7 — a PAID order can NOT be cancelled while it still holds
        // collected money. The payment must be resolved/refunded first; we
        // never silently turn PAID → CANCELLED (which would drop the revenue
        // with no financial event) and never auto-create a refund here.
        const netPaid = await computeNetCollected(tx, order.id);
        if (netPaid > MONEY_EPSILON) {
          throw new ConflictError(ORDER_STILL_HOLDS_MONEY_MESSAGE);
        }

        // GUARDED order transition: never overwrite a concurrent COMPLETED /
        // CANCELLED terminal state with this cancellation.
        const orderUpdated = await tx.order.updateMany({
          where: { id: order.id, status: { notIn: ["COMPLETED", "CANCELLED"] } },
          data: { status: "CANCELLED" },
        });
        if (orderUpdated.count === 0) {
          throw new ConflictError(
            "Status order sudah berubah — pembatalan tidak dapat diterapkan"
          );
        }
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            status: "CANCELLED",
            notes: `Dibatalkan — ${input.decisionNote || request.reason}`,
            changedBy: input.adminId,
          },
        });

        // Free the table.
        if (order.tableId) {
          await tx.table.update({
            where: { id: order.tableId },
            data: { status: "AVAILABLE" },
          });
        }

        // Void live intents (never delete — history preserved).
        await tx.payment.updateMany({
          where: { orderId: order.id, status: { in: ["UNPAID", "PENDING"] } },
          data: { status: "FAILED" },
        });

        // K5 / H5 — STOCK RELEASE on cancellation.
        // The ledger reconciliation gives back exactly what this order still
        // holds: the hold written at creation (new flow), the legacy READY
        // deduction, minus anything an approved refund already restored. It is
        // a no-op for an order that never deducted stock, and idempotent.
        await releaseOrderStock(tx, {
          restaurantId: input.restaurantId,
          orderId: order.id,
          reason: `Pembatalan disetujui — ${input.decisionNote || request.reason}`,
          userId: input.adminId,
        });

        // H5 — ingredient stock was consumed at COMPLETED; reverse exactly the
        // historical ORDER_COMPLETED ledger (the current BOM is never read).
        if (["READY", "COMPLETED"].includes(order.status) && order.branchId) {
          await this.reverseHistoricalIngredientConsumption(tx, {
            restaurantId: input.restaurantId,
            orderId: order.id,
            fractionBefore: new Prisma.Decimal(0),
            fractionAfter: new Prisma.Decimal(1),
            refType: "CANCELLATION_RESTORE",
            adminId: input.adminId,
          });
        }
      }

      const updated = await tx.cancellationRequest.findUnique({
        where: { id: request.id },
      });
      if (!updated) {
        throw new NotFoundError("Permintaan pembatalan tidak ditemukan");
      }
      return updated;
    });

    emitRealtime(
      input.restaurantId,
      REALTIME_EVENT_TYPES.CANCELLATION_DECIDED,
      request.id,
      {
        requestId: request.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: decided.status,
        decidedBy: input.adminId,
      }
    );
    emitRealtime(
      input.restaurantId,
      REALTIME_EVENT_TYPES.ORDER_STATUS_CHANGED,
      `${order.id}-CANCELLED`,
      {
        orderId: order.id,
        orderNumber: order.orderNumber,
        fromStatus: order.status,
        toStatus: "CANCELLED",
      }
    );
    emitRealtime(input.restaurantId, REALTIME_EVENT_TYPES.DASHBOARD_UPDATED, order.id);
    if (order.tableId) {
      emitRealtime(
        input.restaurantId,
        REALTIME_EVENT_TYPES.TABLE_STATUS_CHANGED,
        `${order.tableId}-AVAILABLE`,
        { tableId: order.tableId, status: "AVAILABLE" }
      );
    }

    // Best-effort provider cancel AFTER the order/request commit. Failure is
    // recorded on the shipment and surfaced to staff; it never rolls back the
    // approved cancellation.
    let courierCancellation = null;
    if (input.approve) {
      courierCancellation = await deliveryService.cancelOrderShipment({
        orderId: order.id,
        restaurantId: input.restaurantId,
        confirmInProgress: input.confirmCourierCancel,
        userId: input.adminId,
        reason: input.decisionNote || request.reason,
        source: "CANCELLATION_APPROVED",
      });
      if (courierCancellation.outcome === "CANCEL_FAILED") {
        console.error(
          `[Cancellation] Courier cancel failed for order ${order.orderNumber}: ${courierCancellation.message}`
        );
      }
    }

    await auditService.log({
      restaurantId: input.restaurantId,
      branchId: request.branchId,
      userId: input.adminId,
      action: input.approve ? "ORDER_CANCELLED" : "CANCELLATION_REJECTED",
      entityType: "CancellationRequest",
      entityId: request.id,
      details: {
        orderNumber: order.orderNumber,
        reason: request.reason,
        decisionNote: input.decisionNote || null,
      },
    });

    return { ...decided, courierCancellation };
  }

  // ----------------------------------------------------------
  // H5 — STOCK RESTORE HELPERS
  // ----------------------------------------------------------

  /**
   * H5 — Restore product + ingredient stock for refund allocations.
   * H5.1 — ingredient restoration no longer resolves the CURRENT BOM. It
   * EXACTLY reverses the historical IngredientStockMovement ledger written
   * when the order reached COMPLETED (see
   * reverseHistoricalIngredientConsumption).
   *
   * Called inside the decideRefund transaction. For each RefundItem:
   * 1. Restore BranchProduct.stock (IN movement, quantity = RefundItem.quantity)
   *    — unchanged H5 behaviour, through the existing StockMovement engine.
   * 2. Restore BranchIngredient.stock from the historical ORDER_COMPLETED
   *    movements, proportional to the order quantity refunded so far.
   *
   * This restores PHYSICAL stock only — it does NOT modify reversedCogs,
   * financial revenue, or any cost snapshot.
   *
   * Idempotency: guaranteed by the guarded PENDING→APPROVED transition
   * that must succeed before this method is called (the updateMany with
   * status: PENDING ensures exactly one winner).
   */
  private async restoreStockForRefund(
    tx: Prisma.TransactionClient,
    input: {
      restaurantId: string;
      branchId: string;
      orderId: string;
      refundItems: Array<{ orderItemId: string; quantity: number }>;
      adminId: string;
    }
  ): Promise<void> {
    const { restaurantId, branchId, orderId, refundItems, adminId } = input;

    // ALL order items — needed for the product aggregation AND for the
    // order-quantity denominator of the ingredient restoration ratio.
    const allOrderItems = await tx.orderItem.findMany({
      where: { orderId },
      select: { id: true, productId: true, quantity: true },
    });
    const orderItemMap = new Map(allOrderItems.map((oi) => [oi.id, oi]));
    const totalOrderQty = allOrderItems.reduce(
      (sum, oi) => sum.add(oi.quantity),
      new Prisma.Decimal(0)
    );

    // Aggregate refunded quantity per product (same product may appear in
    // multiple RefundItems if refunded in batches).
    const refundQtyByProduct = new Map<string, number>();
    let thisRefundQty = new Prisma.Decimal(0);

    for (const ri of refundItems) {
      const orderItem = orderItemMap.get(ri.orderItemId);
      if (!orderItem) continue; // defensive — should never happen
      refundQtyByProduct.set(
        orderItem.productId,
        (refundQtyByProduct.get(orderItem.productId) ?? 0) + ri.quantity
      );
      thisRefundQty = thisRefundQty.add(ri.quantity);
    }

    // 1. Restore BranchProduct.stock via atomic StockMovement IN.
    for (const [pid, qty] of refundQtyByProduct) {
      if (qty <= 0) continue;
      await applyStockMovement(tx, {
        restaurantId,
        branchId,
        productId: pid,
        type: "IN",
        quantity: qty,
        refType: "REFUND_RESTORE",
        refId: orderId,
        reason: `Refund restore — order ${orderId}`,
        userId: adminId,
      });
    }

    // 2. Restore BranchIngredient.stock from the HISTORICAL ledger.
    //
    // refundRatio = RefundItem.quantity / OrderItem.quantity, applied to the
    // ingredient consumption recorded at COMPLETED time. The ledger is
    // aggregated per ingredient for the whole order, so the ratio is a
    // quantity-weighted aggregate:
    //   fraction = Σ approved RefundItem.quantity / Σ OrderItem.quantity
    // Restoration is INCREMENTAL (this approval's fraction minus every
    // previously approved refund's fraction), so cumulative restorations can
    // never exceed what the order actually consumed.
    if (totalOrderQty.gt(0)) {
      // Includes THIS refund: its allocations were flipped to APPROVED by the
      // guarded transition above, in this same transaction.
      const approvedAgg = await tx.refundItem.aggregate({
        where: { refund: { orderId, status: "APPROVED" } },
        _sum: { quantity: true },
      });
      const cumRefunded = new Prisma.Decimal(approvedAgg._sum.quantity ?? 0);
      const cumBefore = cumRefunded.sub(thisRefundQty);

      await this.reverseHistoricalIngredientConsumption(tx, {
        restaurantId,
        orderId,
        fractionBefore: clampUnitInterval(cumBefore.div(totalOrderQty)),
        fractionAfter: clampUnitInterval(cumRefunded.div(totalOrderQty)),
        refType: "REFUND_RESTORE",
        adminId,
      });
    }
  }

  /**
   * H5.1 — reverse HISTORICAL ingredient consumption.
   *
   * SOURCE OF TRUTH: the IngredientStockMovement rows with refType =
   * ORDER_COMPLETED and refId = orderId, written once (one movement per
   * ingredient) when the order reached COMPLETED. The CURRENT Recipe /
   * RecipeItem / AddonIngredient / OptionIngredient are NEVER consulted, so
   * later master-data edits (recipe grams, addon/option BOM, deactivated
   * ingredient, deactivated product, product removed from the branch) can
   * never distort the restoration.
   *
   * `fractionBefore` / `fractionAfter` are the proportion of the order's
   * historical consumption already restored BEFORE / once this approval
   * lands (0..1, clamped by the caller). Only the difference is restored:
   * - fraction 0 → 1 reverses every movement exactly (× 1),
   * - a partial refund reverses its proportional share,
   * - cumulative restorations never exceed the historical consumption,
   * - restoring the same share twice applies nothing.
   *
   * With no historical movement (order never COMPLETED, or a ledger-less
   * legacy order) this is a NO-OP — quantities are never invented.
   *
   * Physical stock only — no financial field, snapshot or COGS is touched.
   * Runs inside the caller's approval transaction, so any failure rolls the
   * whole refund/cancellation decision back.
   */
  private async reverseHistoricalIngredientConsumption(
    tx: Prisma.TransactionClient,
    input: {
      restaurantId: string;
      orderId: string;
      /** 0..1 — already restored by previous approvals. */
      fractionBefore: Prisma.Decimal;
      /** 0..1 — restored once this approval lands. */
      fractionAfter: Prisma.Decimal;
      refType: string;
      adminId: string;
    }
  ): Promise<void> {
    const { restaurantId, orderId, refType, adminId } = input;

    // Historical ingredient consumption of THIS order (authorized order id),
    // scoped to the authenticated restaurant.
    const movements = await tx.ingredientStockMovement.findMany({
      where: {
        restaurantId,
        refType: IngredientStockRefType.ORDER_COMPLETED,
        refId: orderId,
      },
      select: { ingredientId: true, branchId: true, quantity: true },
    });
    if (movements.length === 0) return; // no history → nothing to restore

    // The whole order is being restored and nothing was restored before →
    // exact reversal (never a proportional approximation).
    const exactFullReversal =
      input.fractionAfter.gte(1) && input.fractionBefore.isZero();
    const fraction = input.fractionAfter.sub(input.fractionBefore);
    if (!exactFullReversal && fraction.lte(0)) return;

    // Deterministic order (sorted ingredientId) — same deadlock-prevention
    // pattern as consumeOrderIngredients.
    const ordered = [...movements].sort((a, b) =>
      a.ingredientId < b.ingredientId ? -1 : a.ingredientId > b.ingredientId ? 1 : 0
    );

    for (const movement of ordered) {
      // Historical consumption is stored as a negative OUT quantity.
      const consumed = new Prisma.Decimal(movement.quantity).abs();
      if (consumed.isZero()) continue;
      const restore = exactFullReversal ? consumed : consumed.mul(fraction);
      if (restore.lte(0)) continue;
      await applyIngredientStockMovement(tx, {
        restaurantId,
        // The branch that actually consumed the ingredient (historical).
        branchId: movement.branchId,
        ingredientId: movement.ingredientId,
        type: "IN",
        quantity: Number(restore),
        refType,
        refId: orderId,
        reason: `${refType} — order ${orderId}`,
        userId: adminId,
      });
    }
  }

  // ----------------------------------------------------------
  // Lists (used by UI)
  // ----------------------------------------------------------

  async listPendingForRestaurant(restaurantId: string, branchFilters?: string[] | null) {
    const branchWhere =
      branchFilters?.length ? { branchId: { in: branchFilters } } : {};
    const [refunds, cancellations, overrides] = await Promise.all([
      prisma.refund.findMany({
        where: { ...branchWhere, restaurantId, status: "PENDING" },
        include: {
          order: { select: { id: true, orderNumber: true } },
          requester: { select: { id: true, name: true } },
        },
        orderBy: { requestedAt: "desc" },
      }),
      prisma.cancellationRequest.findMany({
        where: { ...branchWhere, restaurantId, status: "PENDING" },
        include: {
          order: { select: { id: true, orderNumber: true } },
          requester: { select: { id: true, name: true } },
        },
        orderBy: { requestedAt: "desc" },
      }),
      prisma.shiftOverride.findMany({
        where: {
          restaurantId,
          status: "PENDING",
          ...branchWhere,
        },
        include: {
          shift: { select: { id: true, shiftNumber: true } },
          requester: { select: { id: true, name: true } },
        },
        orderBy: { requestedAt: "desc" },
      }),
    ]);
    return { refunds, cancellations, overrides };
  }

  async listPendingRefundsForCashier(
    restaurantId: string,
    userId: string,
    branchFilters?: string[] | null
  ) {
    return prisma.refund.findMany({
      where: {
        restaurantId,
        requestedByCashierId: userId,
        status: "PENDING",
        ...(branchFilters?.length ? { branchId: { in: branchFilters } } : {}),
      },
      include: {
        order: { select: { id: true, orderNumber: true } },
      },
      orderBy: { requestedAt: "desc" },
    });
  }
}

export const approvalService = new ApprovalService();
