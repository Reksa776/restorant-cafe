import { prisma } from "@/lib/prisma";
import { auditService } from "@/services/audit/audit.service";
import {
  decideSubscriptionLifecycle,
  resolveSubscriptionGraceDays,
} from "@/lib/subscription-policy";

// ============================================================
// SAAS SUBSCRIPTION LIFECYCLE (cron-driven, idempotent)
//
// Runs several small, independent passes:
//
//   1. Expire PENDING invoices older than SAAS_INVOICE_EXPIRY_HOURS.
//   2. Mark ACTIVE/TRIAL subscriptions whose period just ended as PAST_DUE
//      while they are inside the grace window.
//   3. Downgrade subscriptions past `periodEnd + grace` to STARTER/EXPIRED,
//      clearing paid branch add-ons. NO tenant data (orders, products,
//      customers, accounting rows) is deleted — the tenant is only locked out
//      of creating new chargeable resources until it renews.
//
// Every pass is idempotent: re-running the cron cannot double-downgrade or
// expire an already-processed row.
// ============================================================

export const DEFAULT_INVOICE_EXPIRY_HOURS = 24;
export const DEFAULT_GRACE_DAYS = 3;

export function resolveInvoiceExpiryHours(): number {
  const parsed = Number.parseInt(
    (process.env.SAAS_INVOICE_EXPIRY_HOURS || "").trim(),
    10
  );
  if (!Number.isFinite(parsed)) return DEFAULT_INVOICE_EXPIRY_HOURS;
  return Math.min(720, Math.max(1, parsed));
}

export { decideSubscriptionLifecycle };
export type {
  SubscriptionLifecycleAction,
  SubscriptionLifecycleState,
} from "@/lib/subscription-policy";

export interface SubscriptionLifecycleResult {
  invoices: {
    scanned: number;
    expired: number;
  };
  subscriptions: {
    scanned: number;
    markedPastDue: number;
    downgraded: number;
    skipped: number;
  };
  graceDays: number;
  invoiceExpiryHours: number;
  now: string;
}

export interface LifecycleOptions {
  now?: Date;
  invoiceExpiryHours?: number;
  graceDays?: number;
}

export async function processSaasBillingLifecycle(
  options: LifecycleOptions = {}
): Promise<SubscriptionLifecycleResult> {
  const now = options.now ?? new Date();
  const invoiceExpiryHours =
    options.invoiceExpiryHours ?? resolveInvoiceExpiryHours();
  const graceDays = options.graceDays ?? resolveSubscriptionGraceDays();
  const invoiceCutoff = new Date(
    now.getTime() - invoiceExpiryHours * 60 * 60 * 1000
  );

  // 1. PENDING invoices past their payment window.
  const pendingInvoices = await prisma.saasInvoice.findMany({
    where: {
      status: "PENDING",
      createdAt: { lt: invoiceCutoff },
    },
    select: { id: true, restaurantId: true, invoiceNumber: true, amount: true },
  });

  let invoicesExpired = 0;
  if (pendingInvoices.length > 0) {
    const update = await prisma.saasInvoice.updateMany({
      where: {
        id: { in: pendingInvoices.map((invoice) => invoice.id) },
        status: "PENDING",
      },
      data: { status: "EXPIRED" },
    });
    invoicesExpired = update.count;

    for (const invoice of pendingInvoices) {
      await auditService.log({
        restaurantId: invoice.restaurantId,
        action: "SAAS_INVOICE_EXPIRED",
        entityType: "SaasInvoice",
        entityId: invoice.id,
        details: {
          invoiceNumber: invoice.invoiceNumber,
          amount: invoice.amount,
          expiryHours: invoiceExpiryHours,
        },
      });
    }
  }

  // 2 + 3. Subscription grace and downgrade.
  const subscriptions = await prisma.restaurantSubscription.findMany({
    where: {
      status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "CANCELLED"] },
    },
    select: {
      id: true,
      restaurantId: true,
      planCode: true,
      status: true,
      billingCycle: true,
      extraBranchesCount: true,
      currentPeriodEnd: true,
    },
  });

  let markedPastDue = 0;
  let downgraded = 0;
  let skipped = 0;

  for (const sub of subscriptions) {
    const action = decideSubscriptionLifecycle(
      {
        status: sub.status,
        planCode: sub.planCode,
        currentPeriodEnd: sub.currentPeriodEnd,
      },
      now,
      graceDays
    );

    if (action === "NONE") {
      skipped += 1;
      continue;
    }

    if (action === "PAST_DUE") {
      const updated = await prisma.restaurantSubscription.updateMany({
        where: {
          id: sub.id,
          status: { in: ["TRIAL", "ACTIVE"] },
        },
        data: { status: "PAST_DUE" },
      });
      if (updated.count > 0) {
        markedPastDue += 1;
        await auditService.log({
          restaurantId: sub.restaurantId,
          action: "SAAS_SUBSCRIPTION_PAST_DUE",
          entityType: "RestaurantSubscription",
          entityId: sub.id,
          details: {
            planCode: sub.planCode,
            periodEnd: sub.currentPeriodEnd.toISOString(),
            graceDays,
          },
        });
      }
      continue;
    }

    // DOWNGRADE: reduce entitlement, keep every business row.
    const updated = await prisma.restaurantSubscription.updateMany({
      where: {
        id: sub.id,
        status: { in: ["TRIAL", "ACTIVE", "PAST_DUE", "CANCELLED"] },
      },
      data: {
        planCode: "STARTER",
        billingCycle: "MONTHLY",
        status: "EXPIRED",
        extraBranchesCount: 0,
      },
    });
    if (updated.count > 0) {
      downgraded += 1;
      await auditService.log({
        restaurantId: sub.restaurantId,
        action: "SAAS_SUBSCRIPTION_DOWNGRADED",
        entityType: "RestaurantSubscription",
        entityId: sub.id,
        details: {
          fromPlanCode: sub.planCode,
          toPlanCode: "STARTER",
          fromStatus: sub.status,
          previousPeriodEnd: sub.currentPeriodEnd.toISOString(),
          removedAddonBranches: sub.extraBranchesCount,
          dataPreserved: true,
        },
      });
    } else {
      skipped += 1;
    }
  }

  return {
    invoices: {
      scanned: pendingInvoices.length,
      expired: invoicesExpired,
    },
    subscriptions: {
      scanned: subscriptions.length,
      markedPastDue,
      downgraded,
      skipped,
    },
    graceDays,
    invoiceExpiryHours,
    now: now.toISOString(),
  };
}

/** Prisma helper for tests/tools that need to force a period end. */
export function lifecyclePeriodEnd(
  start: Date,
  months: number
): Date {
  const next = new Date(start);
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, lastDay));
  return next;
}

