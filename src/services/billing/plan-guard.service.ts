import { prisma } from "@/lib/prisma";
import { PlanLimitError } from "@/lib/errors";
import {
  STARTER_TRIAL_DAYS,
  addDays,
  getPlan,
  type PlanFeatureKey,
} from "@/lib/subscription";
import { resolvePlanCatalog } from "@/services/saas/plan-catalog.service";
import {
  getTenantBranchQuota,
  isFeatureEnabled,
  requireFeature,
} from "./feature-entitlement.service";
import {
  evaluateSubscriptionUsability,
  resolveSubscriptionGraceDays,
  type SubscriptionUsabilityReason,
} from "@/lib/subscription-policy";

// ============================================================
// PLAN / QUOTA GUARDS (server-side enforcement)
//
// Every function is tenant-scoped by `restaurantId` supplied by the caller
// from the authenticated session — never from a request body. A tenant without
// a subscription row is self-healed into a STARTER trial (14 days), so
// pre-Phase-4 data keeps working and new tenants are never locked out.
//
// Failures throw PlanLimitError (HTTP 403) with a semantic code:
//   PLAN_LIMIT_REACHED — branch / staff / monthly transaction quota
//   UPGRADE_REQUIRED   — feature missing from the plan, or subscription
//                        expired/cancelled
// ============================================================

type SubscriptionRow = {
  id: string;
  restaurantId: string;
  planCode: "STARTER" | "BASIC" | "PRO" | "ENTERPRISE";
  billingCycle: "MONTHLY" | "YEARLY";
  status: "TRIAL" | "ACTIVE" | "PAST_DUE" | "CANCELLED" | "EXPIRED";
  extraBranchesCount: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
};

const subscriptionSelect = {
  id: true,
  restaurantId: true,
  planCode: true,
  billingCycle: true,
  status: true,
  extraBranchesCount: true,
  currentPeriodStart: true,
  currentPeriodEnd: true,
} as const;

/**
 * Read the tenant's subscription, creating the STARTER trial on first access.
 * The create is idempotent-safe: a concurrent create loses the unique race and
 * the winner's row is re-read.
 */
export async function getOrCreateSubscription(
  restaurantId: string
): Promise<SubscriptionRow> {
  const existing = await prisma.restaurantSubscription.findUnique({
    where: { restaurantId },
    select: subscriptionSelect,
  });
  if (existing) return existing;

  try {
    return await prisma.restaurantSubscription.create({
      data: {
        restaurantId,
        planCode: "STARTER",
        status: "TRIAL",
        currentPeriodEnd: addDays(new Date(), STARTER_TRIAL_DAYS),
      },
      select: subscriptionSelect,
    });
  } catch {
    // Unique race (another request created it) or FK failure. Re-read; if the
    // row is genuinely absent the original error is the real problem.
    const raced = await prisma.restaurantSubscription.findUnique({
      where: { restaurantId },
      select: subscriptionSelect,
    });
    if (!raced) {
      throw new PlanLimitError(
        "UPGRADE_REQUIRED",
        "Langganan restoran tidak ditemukan. Muat ulang halaman billing."
      );
    }
    return raced;
  }
}

export {
  evaluateSubscriptionUsability,
  resolveSubscriptionGraceDays,
  type SubscriptionUsabilityReason,
};

/**
 * Reject expired/cancelled subscriptions (and lazily persist EXPIRED).
 * During the short grace window the subscription remains usable and is
 * marked PAST_DUE so the billing UI can show the renewal prompt.
 */
export async function assertSubscriptionUsable(
  sub: SubscriptionRow
): Promise<void> {
  const usability = evaluateSubscriptionUsability(sub);

  if (!usability.usable) {
    await prisma.restaurantSubscription
      .update({
        where: { restaurantId: sub.restaurantId },
        data: { status: "EXPIRED" },
      })
      .catch(() => {
        // Best-effort status write; the rejection below is what matters.
      });
    throw new PlanLimitError(
      "UPGRADE_REQUIRED",
      "Masa langganan telah berakhir. Data Anda tetap aman — perpanjang paket di menu Paket & Billing."
    );
  }

  if (usability.inGrace && (sub.status === "ACTIVE" || sub.status === "TRIAL")) {
    await prisma.restaurantSubscription
      .update({
        where: { restaurantId: sub.restaurantId },
        data: { status: "PAST_DUE" },
      })
      .catch(() => {
        // Best-effort only; access is still allowed during grace.
      });
  }
}

/**
 * Branch quota: exactly ONE bundled branch + PAID add-ons.
 *
 * The plan's legacy `maxOutlets` is deliberately ignored — no tier grants
 * free multi-branch. Only an add-on invoice that is already PAID raises the
 * quota; a PENDING/FAILED/EXPIRED invoice does not. The check counts ALL
 * branch rows (active or not) because a deactivated outlet still occupies a
 * slot in the commercial quota.
 *
 * Each extra branch is billed at 1× the ACTIVE plan price of the current
 * cycle (`monthlyPrice` / `yearlyPrice`); the legacy per-plan add-on tariff
 * and the display-only strike prices are never used.
 */
export async function assertCanCreateBranch(
  restaurantId: string
): Promise<void> {
  const sub = await getOrCreateSubscription(restaurantId);
  await assertSubscriptionUsable(sub);
  const quota = await getTenantBranchQuota(restaurantId, sub);

  if (quota.used >= quota.limit) {
    const addonPrice = quota.addonBranchMonthly;
    const priceLabel = new Intl.NumberFormat("id-ID").format(addonPrice);
    throw new PlanLimitError(
      "PLAN_LIMIT_REACHED",
      `Kuota cabang paket ${quota.planName} sudah penuh (${quota.used} dari ${quota.limit} cabang). ` +
        `Setiap paket termasuk ${quota.includedBranches} cabang utama; cabang berikutnya memerlukan Add-On Cabang yang sudah lunas sebesar 1× harga paket aktif (Rp${priceLabel}/bulan per cabang). ` +
        (quota.canBuyAddon
          ? "Beli Add-On Cabang di menu Paket & Tagihan."
          : "Upgrade ke paket BASIC atau lebih tinggi, lalu beli Add-On Cabang di menu Paket & Tagihan."),
      {
        code: "BRANCH_QUOTA_EXCEEDED",
        includedBranches: quota.includedBranches,
        activeAddons: quota.activeAddons,
        used: quota.used,
        limit: quota.limit,
        canBuyAddon: quota.canBuyAddon,
        // 1× active plan price of the same cycle (never a strike price).
        extraBranchUnitPrice: quota.addonBranchMonthly,
        addonBranchMonthly: quota.addonBranchMonthly,
        addonBranchYearly: quota.addonBranchYearly,
      }
    );
  }
}

/**
 * Staff quota. Limits are read from the DB catalog (managed in
 * /super-admin/pricing/plans), falling back to the static defaults.
 */
export async function assertCanCreateStaff(
  restaurantId: string
): Promise<void> {
  const sub = await getOrCreateSubscription(restaurantId);
  await assertSubscriptionUsable(sub);
  const catalog = await resolvePlanCatalog();
  const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
  if (plan.maxStaff === null) return;

  const used = await prisma.user.count({ where: { restaurantId } });
  if (used >= plan.maxStaff) {
    throw new PlanLimitError(
      "PLAN_LIMIT_REACHED",
      `Kuota akun staf tercapai (${used}/${plan.maxStaff}) untuk paket ${plan.name}. ` +
        "Upgrade paket di menu Paket & Billing untuk menambah staf."
    );
  }
}

/**
 * Monthly transaction quota (STARTER: 150/month) + subscription validity.
 * Cancelled orders do not consume quota; the window is the current calendar
 * month (server time).
 */
export async function assertCanCreateOrder(
  restaurantId: string
): Promise<void> {
  const sub = await getOrCreateSubscription(restaurantId);
  await assertSubscriptionUsable(sub);

  const catalog = await resolvePlanCatalog();
  const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
  if (plan.maxTransactionsPerMonth === null) return;

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const used = await prisma.order.count({
    where: {
      restaurantId,
      createdAt: { gte: monthStart },
      status: { not: "CANCELLED" },
    },
  });

  if (used >= plan.maxTransactionsPerMonth) {
    throw new PlanLimitError(
      "PLAN_LIMIT_REACHED",
      `Batas ${plan.maxTransactionsPerMonth} transaksi/bulan paket ${plan.name} sudah tercapai. ` +
        "Upgrade paket di menu Paket & Billing untuk melanjutkan."
    );
  }
}

/**
 * Non-throwing feature check for OPTIONAL, best-effort paths (e.g. WhatsApp
 * notifications). Resolves the SAME entitlement as the throwing guard, so an
 * override/plan edit takes effect here too. Returns false when the feature is
 * off or the lookup fails — the caller skips the optional work.
 */
export async function isPlanFeatureActive(
  restaurantId: string,
  feature: PlanFeatureKey
): Promise<boolean> {
  return isFeatureEnabled(restaurantId, feature);
}

/**
 * Feature gate for every plan-gated capability.
 *
 * Delegates to the central resolver (subscription → override → DB plan) so a
 * Super Admin plan edit or tenant override applies without a rebuild. RBAC is
 * NOT handled here: routes must run their role guard first.
 */
export async function requirePlanFeature(
  restaurantId: string,
  feature: PlanFeatureKey
): Promise<void> {
  await requireFeature(restaurantId, feature);
}
