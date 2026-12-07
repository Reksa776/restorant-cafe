import { prisma } from "@/lib/prisma";
import { daysRemaining, getPlan } from "@/lib/subscription";
import { auditService } from "@/services/audit/audit.service";
import { emailService } from "./email.service";
import type { EmailSendResult } from "./types";
import { billingReceiptEmail, billingReminderEmail } from "./templates";

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}

/** Send the payment receipt for a freshly PAID SaaS invoice. Best-effort. */
export async function sendInvoiceReceipt(
  invoiceId: string
): Promise<EmailSendResult | null> {
  const invoice = await prisma.saasInvoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      invoiceNumber: true,
      restaurantId: true,
      targetPlanCode: true,
      billingCycle: true,
      amount: true,
      paidAt: true,
      restaurant: { select: { name: true, email: true } },
    },
  });
  if (!invoice?.restaurant.email) return null;

  const content = billingReceiptEmail({
    restaurantName: invoice.restaurant.name,
    invoiceNumber: invoice.invoiceNumber,
    amount: invoice.amount,
    targetPlanCode: invoice.targetPlanCode,
    billingCycle: invoice.billingCycle,
    paidAt: invoice.paidAt ?? new Date(),
  });

  const result = await emailService.send({
    to: invoice.restaurant.email,
    subject: content.subject,
    html: content.html,
    text: content.text,
  });

  await auditService.log({
    restaurantId: invoice.restaurantId,
    action: "SAAS_RECEIPT_EMAIL",
    entityType: "SaasInvoice",
    entityId: invoice.id,
    details: {
      delivered: result.delivered,
      queued: result.queued,
      provider: result.provider,
      error: result.error ?? null,
    },
  });

  return result;
}

export interface DunningResult {
  scanned: number;
  sent: number;
  skipped: number;
  failed: number;
}

/**
 * Send renewal reminders for subscriptions ending within 7 days, or already
 * past due. De-duplicated per subscription/day using the audit log (not a new
 * table), so re-running the cron cannot spam tenants. A queued (outbox) email
 * still counts as "handled" for the day.
 */
export async function sendBillingDunningReminders(
  now: Date = new Date()
): Promise<DunningResult> {
  const horizon = new Date(now.getTime() + 7 * 86_400_000);
  const earliest = new Date(now.getTime() - 30 * 86_400_000);

  const subscriptions = await prisma.restaurantSubscription.findMany({
    where: {
      status: { in: ["TRIAL", "ACTIVE", "PAST_DUE"] },
      currentPeriodEnd: { lte: horizon, gte: earliest },
    },
    select: {
      id: true,
      restaurantId: true,
      planCode: true,
      status: true,
      currentPeriodEnd: true,
      restaurant: { select: { name: true, email: true } },
    },
    take: 200,
    orderBy: { currentPeriodEnd: "asc" },
  });

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const sub of subscriptions) {
    if (!sub.restaurant.email) {
      skipped += 1;
      continue;
    }

    const alreadySent = await prisma.auditLog.findFirst({
      where: {
        restaurantId: sub.restaurantId,
        action: "SAAS_DUNNING_SENT",
        entityId: sub.id,
        createdAt: { gte: new Date(now.getTime() - 20 * 60 * 60 * 1000) },
      },
      select: { id: true },
    });
    if (alreadySent) {
      skipped += 1;
      continue;
    }

    const plan = getPlan(sub.planCode);
    const content = billingReminderEmail({
      restaurantName: sub.restaurant.name,
      planName: plan.name,
      periodEnd: sub.currentPeriodEnd,
      daysRemaining: daysRemaining(sub.currentPeriodEnd, now),
      billingUrl: `${appUrl()}/admin/billing`,
    });

    const result = await emailService.send({
      to: sub.restaurant.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
    });

    if (result.delivered || result.queued) sent += 1;
    else failed += 1;

    await auditService.log({
      restaurantId: sub.restaurantId,
      action: "SAAS_DUNNING_SENT",
      entityType: "RestaurantSubscription",
      entityId: sub.id,
      details: {
        status: sub.status,
        planCode: sub.planCode,
        periodEnd: sub.currentPeriodEnd.toISOString(),
        delivered: result.delivered,
        queued: result.queued,
        provider: result.provider,
        error: result.error ?? null,
      },
    });
  }

  return { scanned: subscriptions.length, sent, skipped, failed };
}
