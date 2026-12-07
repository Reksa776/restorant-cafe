import { NextRequest } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { guardCronRequest } from "@/lib/cron-auth";
import { processSaasBillingLifecycle } from "@/services/billing/subscription-lifecycle.service";
import { sendBillingDunningReminders } from "@/services/email/billing-email.service";

// ============================================================
// POST /api/internal/cron/saas-billing
//
// VPS crontab (daily is enough, hourly is harmless):
//
//   15 * * * * curl -fsS -X POST \
//     -H "x-cron-secret: $CRON_SECRET" \
//     https://YOUR_DOMAIN/api/internal/cron/saas-billing
//
// Protected by CRON_SECRET (fails closed when unset). The worker:
//   - expires stale PENDING invoices;
//   - flips lapsed trials/paid periods to PAST_DUE inside the grace window;
//   - downgrades past-grace tenants to STARTER/EXPIRED without deleting data.
//
// All passes are idempotent, so a retried cron call is safe.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const denied = guardCronRequest(request);
  if (denied) return denied;

  try {
    const result = await processSaasBillingLifecycle();
    // Reminders are best-effort and de-duplicated per subscription/day; they
    // can never fail the lifecycle pass.
    const reminders = await sendBillingDunningReminders().catch((error) => {
      console.error("Dunning reminder pass failed:", error);
      return { scanned: 0, sent: 0, skipped: 0, failed: 1 };
    });

    return successResponse(
      { ...result, reminders },
      `Lifecycle selesai: ${result.invoices.expired} invoice kedaluwarsa, ` +
        `${result.subscriptions.markedPastDue} PAST_DUE, ` +
        `${result.subscriptions.downgraded} diturunkan ke Starter, ` +
        `${reminders.sent} pengingat diproses.`
    );
  } catch (error) {
    console.error("Error processing SaaS billing lifecycle:", error);
    return errorResponse(
      "Gagal memproses lifecycle langganan",
      "INTERNAL_ERROR",
      500
    );
  }
}
