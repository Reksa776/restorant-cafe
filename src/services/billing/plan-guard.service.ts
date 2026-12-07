import { prisma } from "@/lib/prisma";
import { PlanLimitError } from "@/lib/errors";
import {
  STARTER_TRIAL_DAYS,
  addDays,
  branchQuota,
  getPlan,
  minimumPlanForFeature,
  type PlanFeatureKey,
} from "@/lib/subscription";
import { resolvePlanCatalog } from "@/services/saas/plan-catalog.service";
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
 * Branch quota: `1 + extraBranchesCount`. Add-on purchases are the only way to
 * raise it; the check counts ALL branch rows (active or not) because a
 * deactivated outlet still occupies a slot in the commercial quota.
 */
export async function assertCanCreateBranch(
  restaurantId: string
): Promise<void> {
  const sub = await getOrCreateSubscription(restaurantId);
  await assertSubscriptionUsable(sub);
  const limit = branchQuota(sub.extraBranchesCount);
  const used = await prisma.branch.count({ where: { restaurantId } });

  if (used >= limit) {
    const plan = getPlan(sub.planCode);
    throw new PlanLimitError(
      "PLAN_LIMIT_REACHED",
      `Kuota cabang paket ${plan.name} sudah penuh (${used} dari ${limit} cabang). ` +
        (plan.canBuyBranchAddon
          ? "Tambahkan Add-On Cabang di menu Paket & Tagihan untuk membuka cabang berikutnya."
          : "Paket Anda hanya mencakup 1 cabang. Tingkatkan ke paket BASIC atau lebih tinggi di menu Paket & Tagihan untuk membuka cabang berikutnya.")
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
 * notifications). Returns false when the feature is not included in the
 * tenant's plan, the subscription is expired/cancelled, or the lookup itself
 * fails — the caller then skips the optional work instead of failing the
 * business transaction it is attached to.
 */
export async function isPlanFeatureActive(
  restaurantId: string,
  feature: PlanFeatureKey
): Promise<boolean> {
  try {
    const sub = await getOrCreateSubscription(restaurantId);
    if (sub.status === "EXPIRED" || sub.status === "CANCELLED") return false;
    if (sub.currentPeriodEnd.getTime() <= Date.now()) return false;
    const catalog = await resolvePlanCatalog();
    const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
    return plan.features[feature] === true;
  } catch (error) {
    console.error(
      `[PlanGuard] Feature check failed for "${feature}" (restaurant ${restaurantId}); treating it as unavailable:`,
      error instanceof Error ? error.message : error
    );
    return false;
  }
}

/**
 * Feature gate for Pro/Enterprise capabilities. Also rejects expired
 * subscriptions so a lapsed tenant cannot keep using paid features.
 */
export async function requirePlanFeature(
  restaurantId: string,
  feature: PlanFeatureKey
): Promise<void> {
  const sub = await getOrCreateSubscription(restaurantId);
  await assertSubscriptionUsable(sub);

  const catalog = await resolvePlanCatalog();
  const plan = catalog[sub.planCode] ?? getPlan(sub.planCode);
  if (plan.features[feature] === true) return;

  const minimum = minimumPlanForFeature(feature);
  throw new PlanLimitError(
    "UPGRADE_REQUIRED",
    minimum
      ? `Fitur ini tersedia mulai paket ${getPlan(minimum).name} (paket aktif: ${plan.name}). ` +
        "Upgrade di menu Paket & Billing."
      : `Fitur ini tidak tersedia pada paket ${plan.name}.`
  );
}
