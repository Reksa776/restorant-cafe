import { prisma } from "@/lib/prisma";
import { NotFoundError, ValidationError } from "@/lib/errors";
import {
  isPlanFeatureKey,
  planFeatureLabel,
  type PlanFeatureKey,
} from "@/lib/subscription";
import {
  getTenantBranchQuota,
  resolveTenantEntitlements,
  type FeatureOverrideMode,
} from "@/services/billing/feature-entitlement.service";
import { logPlatformAudit } from "@/services/saas/platform-audit.service";

// ============================================================
// TENANT FEATURE OVERRIDES — Super Admin only.
//
// Tenant OWNER/ADMIN never write here: they can only READ their resolved
// feature status through /api/admin/features. Every write is validated against
// the central catalog and recorded in the platform audit trail.
// ============================================================

export const FEATURE_OVERRIDE_MODES: readonly FeatureOverrideMode[] = [
  "INHERIT",
  "FORCE_ON",
  "FORCE_OFF",
] as const;

export function isFeatureOverrideMode(
  value: unknown
): value is FeatureOverrideMode {
  return (
    typeof value === "string" &&
    (FEATURE_OVERRIDE_MODES as readonly string[]).includes(value)
  );
}

/** Full decision view for one tenant (Super Admin detail panel). */
export async function getTenantFeatureState(restaurantId: string) {
  const tenant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { id: true, name: true, slug: true },
  });
  if (!tenant) {
    throw new NotFoundError("Toko tidak ditemukan");
  }

  const [entitlements, quota, overrides] = await Promise.all([
    resolveTenantEntitlements(restaurantId),
    getTenantBranchQuota(restaurantId),
    prisma.restaurantFeatureOverride.findMany({
      where: { restaurantId },
      select: { featureKey: true, mode: true, note: true, updatedAt: true },
    }),
  ]);

  const notes = new Map(overrides.map((row) => [row.featureKey, row]));

  return {
    tenant,
    subscription: entitlements.subscription,
    plan: {
      code: entitlements.plan.code,
      name: entitlements.plan.name,
      includedBranches: entitlements.plan.includedBranches,
      // 1× active plan price per extra branch (legacy add-on tariff ignored).
      addonBranchMonthly: entitlements.plan.monthlyPrice,
      addonBranchYearly: entitlements.plan.yearlyPrice,
    },
    branchQuota: quota,
    features: entitlements.list.map((feature) => ({
      ...feature,
      note: notes.get(feature.key)?.note ?? null,
      overriddenAt: notes.get(feature.key)?.updatedAt ?? null,
    })),
  };
}

export interface UpsertFeatureOverrideInput {
  restaurantId: string;
  featureKey: string;
  mode: unknown;
  note?: string | null;
  actorId?: string | null;
}

/**
 * Set (or reset to INHERIT) one tenant feature override.
 *
 * Returns the freshly resolved feature state so the caller can render the new
 * decision immediately without a second round-trip.
 */
export async function upsertTenantFeatureOverride(
  input: UpsertFeatureOverrideInput
) {
  if (!isPlanFeatureKey(input.featureKey)) {
    throw new ValidationError(
      `Kunci fitur "${input.featureKey}" tidak dikenal.`
    );
  }
  if (!isFeatureOverrideMode(input.mode)) {
    throw new ValidationError(
      "Mode override harus INHERIT, FORCE_ON, atau FORCE_OFF."
    );
  }

  const tenant = await prisma.restaurant.findUnique({
    where: { id: input.restaurantId },
    select: { id: true },
  });
  if (!tenant) {
    throw new NotFoundError("Toko tidak ditemukan");
  }

  const featureKey = input.featureKey as PlanFeatureKey;
  const note = input.note?.trim() ? input.note.trim().slice(0, 2000) : null;

  const previous = await prisma.restaurantFeatureOverride.findUnique({
    where: {
      restaurantId_featureKey: {
        restaurantId: input.restaurantId,
        featureKey,
      },
    },
    select: { mode: true, note: true },
  });

  await prisma.restaurantFeatureOverride.upsert({
    where: {
      restaurantId_featureKey: {
        restaurantId: input.restaurantId,
        featureKey,
      },
    },
    create: {
      restaurantId: input.restaurantId,
      featureKey,
      mode: input.mode,
      note,
      updatedBy: input.actorId || null,
    },
    update: {
      mode: input.mode,
      note,
      updatedBy: input.actorId || null,
    },
  });

  await logPlatformAudit({
    actorId: input.actorId,
    action: "TENANT_FEATURE_OVERRIDE_UPDATED",
    entityType: "RestaurantFeatureOverride",
    entityId: `${input.restaurantId}:${featureKey}`,
    restaurantId: input.restaurantId,
    details: {
      featureKey,
      featureLabel: planFeatureLabel(featureKey),
      fromMode: previous?.mode ?? null,
      toMode: input.mode,
      fromNote: previous?.note ?? null,
      toNote: note,
    },
  });

  return getTenantFeatureState(input.restaurantId);
}
