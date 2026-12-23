import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  NotFoundError,
  PlanLimitError,
  ValidationError,
} from "@/lib/errors";
import { auditService } from "@/services/audit/audit.service";
import { sendInvoiceReceipt } from "@/services/email/billing-email.service";
import {
  extractWebhookAmount,
  paidAmountMatches,
} from "@/lib/saas-billing-policy";
import {
  INCLUDED_BRANCHES,
  MAX_ADDON_BRANCHES_PER_INVOICE,
  PLAN_ORDER,
  branchQuota,
  daysRemaining,
  getPlan,
  type BillingCycleCode,
  type InvoiceType,
  type PlanCode,
} from "@/lib/subscription";
import { computeBranchCharges } from "@/lib/branch-billing";
import { resolveDuitkuCheckoutMode } from "@/lib/payment-ui";
import { getBranchBillingBreakdown } from "./branch-billing.service";
import {
  priceFromCatalog,
  resolvePlanCatalog,
} from "@/services/saas/plan-catalog.service";
import {
  evaluateSubscriptionUsability,
  getOrCreateSubscription,
  resolveSubscriptionGraceDays,
} from "./plan-guard.service";
import {
  createSaasPayment,
  isDuitkuPaymentActive,
  isMockBillingExplicitlyAllowed,
  isProductionPaymentGateway,
  isSaasPaymentMockMode,
} from "./saas-payment";

// ============================================================
// SAAS BILLING SERVICE
//
// Every amount is computed from PLAN_CATALOG on the server; `amount` is never
// accepted from the client. Invoices and subscription changes are written in
// ONE transaction on confirmation, so a paid invoice can never leave the
// subscription half-updated (and re-delivering a webhook is idempotent).
// ============================================================

export interface BillingCheckoutInput {
  type: InvoiceType;
  planCode: PlanCode;
  billingCycle: BillingCycleCode;
  addonBranchesQty?: number;
}

type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  restaurantId: string;
  type: string;
  targetPlanCode: PlanCode;
  billingCycle: BillingCycleCode;
  addonBranchesQty: number;
  amount: number;
  status: string;
  paymentUrl: string | null;
  externalRef: string | null;
  paidAt: Date | null;
  createdAt: Date;
};

function toInvoiceDto(invoice: InvoiceRow) {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    restaurantId: invoice.restaurantId,
    type: invoice.type,
    targetPlanCode: invoice.targetPlanCode,
    billingCycle: invoice.billingCycle,
    addonBranchesQty: invoice.addonBranchesQty,
    amount: invoice.amount,
    status: invoice.status,
    paymentUrl: invoice.paymentUrl,
    externalRef: invoice.externalRef,
    paidAt: invoice.paidAt,
    createdAt: invoice.createdAt,
  };
}

export { extractWebhookAmount, paidAmountMatches };

function startOfMonth(now: Date = new Date()): Date {
  const start = new Date(now);
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  return start;
}

/** Calendar-month addition that never overflows into the next month. */
function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, lastDay));
  return next;
}

const INVOICE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateInvoiceNumber(now: Date = new Date()): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}`;
  let suffix = "";
  for (let i = 0; i < 6; i += 1) {
    suffix +=
      INVOICE_ALPHABET[Math.floor(Math.random() * INVOICE_ALPHABET.length)];
  }
  return `INV-SAAS-${datePart}-${suffix}`;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export class BillingService {
  /** Current plan, quota usage and invoice history for one tenant. */
  async getOverview(restaurantId: string) {
    const [sub, catalog] = await Promise.all([
      getOrCreateSubscription(restaurantId),
      resolvePlanCatalog(),
    ]);
    const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
    const monthStart = startOfMonth();
    const graceDays = resolveSubscriptionGraceDays();
    const usability = evaluateSubscriptionUsability(sub, new Date(), graceDays);
    // Server-side recurring breakdown: base plan + 1× plan price per active
    // branch above the bundled quota. Never derived from strike prices.
    const branchBilling = await getBranchBillingBreakdown(restaurantId);

    const [branchesUsed, staffUsed, transactionsUsed, invoices] =
      await Promise.all([
        prisma.branch.count({ where: { restaurantId } }),
        prisma.user.count({ where: { restaurantId } }),
        prisma.order.count({
          where: {
            restaurantId,
            createdAt: { gte: monthStart },
            status: { not: "CANCELLED" },
          },
        }),
        prisma.saasInvoice.findMany({
          where: { restaurantId },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
      ]);

    return {
      subscription: {
        planCode: sub.planCode,
        planName: plan.name,
        billingCycle: sub.billingCycle,
        status: sub.status,
        extraBranchesCount: sub.extraBranchesCount,
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        daysRemaining: daysRemaining(sub.currentPeriodEnd),
        gracePeriodDays: graceDays,
        graceEndsAt: usability.graceEndsAt,
        inGrace: usability.inGrace,
        usable: usability.usable,
      },
      usage: {
        branches: {
          used: branchesUsed,
          limit: branchQuota(sub.extraBranchesCount),
          extra: sub.extraBranchesCount,
        },
        staff: { used: staffUsed, limit: plan.maxStaff },
        transactions: {
          used: transactionsUsed,
          limit: plan.maxTransactionsPerMonth,
          periodStart: monthStart,
        },
      },
      // Recurring charges shown to the owner: paket utama + N cabang tambahan
      // × harga paket aktif. Hardware add-ons are NOT part of this total.
      branchBilling,
      // Prices/limits shown to the owner come from the DB catalog managed in
      // /super-admin/pricing/plans (static defaults as a fallback).
      catalog: PLAN_ORDER.map((code) => catalog[code]).filter(Boolean),
      paymentMode: isSaasPaymentMockMode()
        ? "MOCK"
        : isDuitkuPaymentActive()
          ? "DUITKU"
          : "IPAYMU",
      checkoutMode: resolveDuitkuCheckoutMode(
        process.env.DUITKU_CHECKOUT_MODE ||
          process.env.NEXT_PUBLIC_DUITKU_CHECKOUT_MODE
      ),
      // The server decides whether the tenant UI may show "Simulasi Lunas".
      // In a live production gateway only a platform owner can simulate, so a
      // tenant admin never gets the button.
      simulation: {
        enabled: isMockBillingExplicitlyAllowed(),
        productionGateway: isProductionPaymentGateway(),
        tenantCanConfirm:
          isMockBillingExplicitlyAllowed() && !isProductionPaymentGateway(),
      },
      invoices: invoices.map((invoice) =>
        toInvoiceDto(invoice as unknown as InvoiceRow)
      ),
    };
  }

  /**
   * Create a PENDING invoice for a plan upgrade or branch add-on and start the
   * master-iPaymu payment. A payment failure marks the invoice FAILED (never
   * leaves a PENDING invoice the merchant cannot pay).
   */
  async checkout(restaurantId: string, input: BillingCheckoutInput) {
    const [sub, catalog] = await Promise.all([
      getOrCreateSubscription(restaurantId),
      resolvePlanCatalog(),
    ]);
    const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
    const isAddon = input.type === "BRANCH_ADDON";
    const qty = isAddon ? Math.trunc(input.addonBranchesQty ?? 0) : 0;

    if (isAddon) {
      if (!plan.canBuyBranchAddon) {
        throw new PlanLimitError(
          "UPGRADE_REQUIRED",
          "Paket Starter tidak mendukung Add-On cabang. Upgrade ke Basic atau lebih tinggi terlebih dahulu."
        );
      }
      if (qty < 1 || qty > MAX_ADDON_BRANCHES_PER_INVOICE) {
        throw new ValidationError(
          `Jumlah cabang tambahan harus antara 1 dan ${MAX_ADDON_BRANCHES_PER_INVOICE}.`
        );
      }
    } else if (input.type === "PLAN_UPGRADE") {
      if (input.planCode === "STARTER") {
        throw new ValidationError(
          "Paket Starter adalah free trial dan tidak dapat dibeli."
        );
      }
      if (sub.planCode === input.planCode && sub.status === "ACTIVE") {
        throw new ValidationError(
          `Paket ${getPlan(input.planCode).name} sudah aktif.`
        );
      }
      const currentIndex = PLAN_ORDER.indexOf(sub.planCode);
      const targetIndex = PLAN_ORDER.indexOf(input.planCode);
      const isLapsed = sub.status === "EXPIRED" || sub.status === "CANCELLED";
      if (!isLapsed && targetIndex < currentIndex) {
        throw new ValidationError(
          "Downgrade paket belum didukung. Hubungi dukungan untuk mengubah paket."
        );
      }
    }
    // RENEWAL may target the currently active plan (it extends the period).

    // BRANCH_ADDON is priced by the CURRENT plan tier; upgrades by the target.
    // The unit price is ALWAYS the ACTIVE plan price for the cycle
    // (monthlyPrice / yearlyPrice) — never a strike price, and never the
    // legacy per-plan add-on column. The client payload is ignored.
    const targetPlanCode = isAddon ? sub.planCode : input.planCode;
    const unitPrice = priceFromCatalog(
      catalog,
      targetPlanCode,
      input.billingCycle
    );
    let amount = unitPrice;
    if (isAddon) {
      // One extra branch = exactly 1× the active plan price.
      amount = unitPrice * Math.max(1, qty);
    } else {
      // Plan upgrade / renewal bills the whole recurring total for the new
      // period: paket utama + every active branch above the bundled quota at
      // 1× the plan price. Changing plan therefore reprices extra branches
      // immediately (they follow the NEW plan price).
      const billableBranchCount = await prisma.branch.count({
        where: { restaurantId, isActive: true },
      });
      amount = computeBranchCharges({
        includedBranches: INCLUDED_BRANCHES,
        billableBranchCount,
        unitPlanPrice: unitPrice,
      }).totalRecurring;
    }

    const restaurant = await prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { name: true, email: true, phone: true },
    });
    if (!restaurant) {
      throw new NotFoundError("Restoran tidak ditemukan");
    }

    let invoice: InvoiceRow | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        invoice = (await prisma.saasInvoice.create({
          data: {
            invoiceNumber: generateInvoiceNumber(),
            restaurantId,
            type: input.type,
            targetPlanCode,
            billingCycle: input.billingCycle,
            addonBranchesQty: qty,
            amount,
            status: "PENDING",
          },
        })) as unknown as InvoiceRow;
        break;
      } catch (error) {
        if (!isUniqueViolation(error) || attempt === 4) throw error;
      }
    }
    if (!invoice) {
      throw new ValidationError("Gagal membuat nomor invoice. Coba lagi.");
    }

    const targetPlanName =
      catalog[targetPlanCode]?.name ?? getPlan(targetPlanCode as PlanCode).name;
    const description = isAddon
      ? `Add-On ${qty} Cabang × harga paket — ${plan.name} (${input.billingCycle})`
      : `Paket ${targetPlanName} (${input.billingCycle})`;

    try {
      const payment = await createSaasPayment({
        invoiceNumber: invoice.invoiceNumber,
        amount,
        description,
        customerName: restaurant.name,
        customerEmail: restaurant.email || "billing@example.com",
        customerPhone: restaurant.phone || "081000000000",
      });

      const updated = (await prisma.saasInvoice.update({
        where: { id: invoice.id },
        data: {
          paymentUrl: payment.paymentUrl,
          externalRef: payment.externalRef,
          rawResponse: payment.raw as Prisma.InputJsonValue,
        },
      })) as unknown as InvoiceRow;

      return {
        invoice: toInvoiceDto(updated),
        paymentMode: payment.mode,
      };
    } catch (error) {
      await prisma.saasInvoice
        .update({ where: { id: invoice.id }, data: { status: "FAILED" } })
        .catch(() => {
          // The original payment error is what the caller must see.
        });
      throw error;
    }
  }

  /**
   * Keep PENDING recurring invoices in sync with the CURRENT branch count.
   *
   * Only BRANCH_ADDON / RENEWAL invoices that are still unpaid are touched:
   * a stale amount is cancelled (EXPIRED) and a fresh invoice is created
   * through the normal checkout/payment flow, so the payment URL always
   * matches the amount. PAID invoices are historical snapshots and are never
   * modified. With no billable extra branch, the stale invoice is simply
   * cancelled.
   */
  async syncPendingBranchInvoices(restaurantId: string) {
    const breakdown = await getBranchBillingBreakdown(restaurantId);
    if (!breakdown.subscriptionUsable) {
      return { checked: 0, cancelled: 0, recreated: false };
    }

    const pending = await prisma.saasInvoice.findMany({
      where: {
        restaurantId,
        status: "PENDING",
        type: { in: ["BRANCH_ADDON", "RENEWAL"] },
      },
      select: {
        id: true,
        type: true,
        amount: true,
        addonBranchesQty: true,
      },
    });
    if (pending.length === 0) {
      return { checked: 0, cancelled: 0, recreated: false };
    }

    const stale = pending.filter((invoice) => {
      if (invoice.type === "RENEWAL") {
        return invoice.amount !== breakdown.totalRecurring;
      }
      return (
        invoice.amount !== breakdown.extraBranchAmount ||
        invoice.addonBranchesQty !== breakdown.extraBranches
      );
    });
    if (stale.length === 0) {
      return { checked: pending.length, cancelled: 0, recreated: false };
    }

    const cancelled = await prisma.saasInvoice.updateMany({
      where: {
        id: { in: stale.map((invoice) => invoice.id) },
        status: "PENDING",
      },
      data: { status: "EXPIRED" },
    });

    // Recreate with the SAME invoice type so a renewal keeps billing the base
    // plan (totalRecurring) while an add-on only bills the extra branches.
    const recreateType = stale.some((invoice) => invoice.type === "RENEWAL")
      ? "RENEWAL"
      : "BRANCH_ADDON";
    let recreated = false;
    const canRecreate =
      recreateType === "RENEWAL" ||
      (breakdown.extraBranches > 0 &&
        breakdown.extraBranches <= MAX_ADDON_BRANCHES_PER_INVOICE);
    if (canRecreate) {
      await this.checkout(restaurantId, {
        type: recreateType,
        planCode: breakdown.planCode,
        billingCycle: breakdown.billingCycle,
        addonBranchesQty:
          recreateType === "BRANCH_ADDON" ? breakdown.extraBranches : 0,
      });
      recreated = true;
    }

    return {
      checked: pending.length,
      cancelled: cancelled.count,
      recreated,
    };
  }

  /** Platform-scoped invoice lookup (super-admin simulation only). */
  async getInvoiceById(invoiceId: string) {
    const invoice = await prisma.saasInvoice.findUnique({
      where: { id: invoiceId },
    });
    if (!invoice) {
      throw new NotFoundError("Invoice tidak ditemukan");
    }
    return toInvoiceDto(invoice as unknown as InvoiceRow);
  }

  /** Tenant-scoped invoice lookup (used by the confirm-mock endpoint). */
  async getInvoiceForRestaurant(invoiceId: string, restaurantId: string) {
    const invoice = await prisma.saasInvoice.findFirst({
      where: { id: invoiceId, restaurantId },
    });
    if (!invoice) {
      throw new NotFoundError("Invoice tidak ditemukan");
    }
    return toInvoiceDto(invoice as unknown as InvoiceRow);
  }

  /**
   * Mark an invoice PAID and apply its entitlement in ONE transaction.
   * Idempotent: an already-PAID invoice is returned untouched, so repeated
   * webhook deliveries can never double-increment branch add-ons.
   */
  async confirmInvoicePaid(invoiceId: string) {
    let becamePaid = false;

    const result = await prisma.$transaction(async (tx) => {
      const invoice = await tx.saasInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!invoice) {
        throw new NotFoundError("Invoice tidak ditemukan");
      }
      if (invoice.status === "PAID") {
        return toInvoiceDto(invoice as unknown as InvoiceRow);
      }

      const now = new Date();
      // Guarded CAS: only the transaction that flips PENDING → PAID applies
      // the entitlement. A concurrent duplicate callback loses the race and
      // returns the already-PAID invoice without double-applying anything.
      const flipped = await tx.saasInvoice.updateMany({
        where: { id: invoice.id, status: { not: "PAID" } },
        data: { status: "PAID", paidAt: now },
      });
      if (flipped.count === 0) {
        const current = await tx.saasInvoice.findUniqueOrThrow({
          where: { id: invoice.id },
        });
        return toInvoiceDto(current as unknown as InvoiceRow);
      }
      const paid = await tx.saasInvoice.findUniqueOrThrow({
        where: { id: invoice.id },
      });

      if (invoice.type === "BRANCH_ADDON") {
        const qty = Math.max(0, invoice.addonBranchesQty);
        await tx.restaurantSubscription.upsert({
          where: { restaurantId: invoice.restaurantId },
          create: {
            restaurantId: invoice.restaurantId,
            planCode: invoice.targetPlanCode,
            billingCycle: invoice.billingCycle,
            status: "ACTIVE",
            extraBranchesCount: qty,
            currentPeriodStart: now,
            currentPeriodEnd: addMonths(
              now,
              invoice.billingCycle === "YEARLY" ? 12 : 1
            ),
          },
          update: { extraBranchesCount: { increment: qty } },
        });
      } else {
        const months = invoice.billingCycle === "YEARLY" ? 12 : 1;
        const period = {
          planCode: invoice.targetPlanCode,
          billingCycle: invoice.billingCycle,
          status: "ACTIVE" as const,
          currentPeriodStart: now,
          currentPeriodEnd: addMonths(now, months),
        };
        await tx.restaurantSubscription.upsert({
          where: { restaurantId: invoice.restaurantId },
          create: { restaurantId: invoice.restaurantId, ...period },
          update: period,
        });
      }

      becamePaid = true;
      return toInvoiceDto(paid as unknown as InvoiceRow);
    });

    // Receipt is best-effort and runs AFTER the state transaction, so a mail
    // failure can never roll back a confirmed payment. A replayed webhook is
    // idempotent and does not send a second receipt.
    if (becamePaid) {
      await sendInvoiceReceipt(invoiceId).catch((error) => {
        console.error("Failed to send invoice receipt:", error);
      });
    }

    return result;
  }

  /**
   * Resolve a webhook notification to its invoice and settle it. Returns null
   * for non-success statuses (nothing to do, no error).
   */
  async handleWebhook(payload: {
    invoiceNumber?: string | null;
    /** Duitku merchantOrderId (alias of invoiceNumber). */
    merchantOrderId?: string | null;
    externalRef?: string | null;
    status?: string | null;
    /** Amount extracted from the raw callback; null/undefined = unverified. */
    amount?: number | null;
    rawPayload?: Record<string, unknown>;
  }) {
    const normalizedStatus = (payload.status || "").trim().toUpperCase();
    const successStatuses = [
      "PAID",
      "SUCCESS",
      "COMPLETED",
      "SETTLED",
      "BERHASIL",
    ];
    if (normalizedStatus && !successStatuses.includes(normalizedStatus)) {
      return null;
    }

    const filters: Array<{ invoiceNumber: string } | { externalRef: string }> =
      [];
    const invoiceRef = payload.invoiceNumber || payload.merchantOrderId;
    if (invoiceRef) {
      filters.push({ invoiceNumber: invoiceRef });
    }
    if (payload.externalRef) {
      filters.push({ externalRef: payload.externalRef });
    }
    if (filters.length === 0) {
      throw new ValidationError("Referensi invoice wajib diisi");
    }

    const invoice = await prisma.saasInvoice.findFirst({
      where: { OR: filters },
      select: {
        id: true,
        invoiceNumber: true,
        restaurantId: true,
        amount: true,
        status: true,
        externalRef: true,
      },
    });
    if (!invoice) {
      throw new NotFoundError("Invoice tidak ditemukan");
    }
    if (invoice.externalRef?.startsWith("MOCK-")) {
      // Simulated invoices must be settled through the authenticated
      // confirm-mock endpoint, never by an anonymous webhook caller.
      throw new NotFoundError("Invoice tidak ditemukan");
    }

    // The status alone is not proof of payment: a forged/replayed callback
    // could claim SUCCESS for an invoice of any amount. The callback amount
    // must equal the invoice amount stored in the DB. An already-PAID invoice
    // is idempotent and is returned without re-applying entitlement below.
    if (invoice.status !== "PAID") {
      const received = payload.amount ?? null;
      if (received === null || !paidAmountMatches(invoice.amount, received)) {
        await auditService.log({
          restaurantId: invoice.restaurantId,
          action: "SAAS_WEBHOOK_AMOUNT_MISMATCH",
          entityType: "SaasInvoice",
          entityId: invoice.id,
          details: {
            invoiceNumber: invoice.invoiceNumber,
            expectedAmount: invoice.amount,
            receivedAmount: received,
            webhookStatus: normalizedStatus || null,
          },
        });
        throw new ValidationError(
          "Nominal pembayaran tidak cocok dengan invoice. Pembayaran tidak diterima."
        );
      }
    }

    return this.confirmInvoicePaid(invoice.id);
  }
}

export const billingService = new BillingService();
