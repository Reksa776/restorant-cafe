import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  PLAN_CATALOG,
  PLAN_CODES,
  PLAN_FEATURES,
  PLAN_ORDER,
  type BillingCycleCode,
  type PlanCode,
  type PlanDefinition,
  type PlanFeatureKey,
} from "@/lib/subscription";

// ============================================================
// SAAS PLAN CATALOG — DB-backed commercial catalog.
//
// `src/lib/subscription.ts` stays the pure, client-safe DEFAULT catalog. This
// service merges the rows managed from /super-admin/pricing/plans over those
// defaults, so the landing page, /admin/billing and the Super Admin screens all
// read ONE source of truth (the database) while the app keeps working on a
// database that has not been seeded yet.
//
// `ensureDefaultPlans()` only CREATES missing default codes — it never
// overwrites a price/limit the platform owner has edited.
// ============================================================

/** Branch limit of each default plan (null = unlimited). */
const DEFAULT_MAX_OUTLETS: Record<string, number | null> = {
  STARTER: 1,
  BASIC: 3,
  PRO: 10,
  ENTERPRISE: null,
};

export interface SaasPlanFeature {
  key: string;
  label: string;
  included: boolean;
}

export interface ResolvedPlan extends PlanDefinition {
  id: string;
  description: string | null;
  maxOutlets: number | null;
  isActive: boolean;
  sortOrder: number;
  featureList: SaasPlanFeature[];
}

function isAssignableCode(code: string): boolean {
  return (PLAN_ORDER as readonly string[]).includes(code);
}

function defaultFeatureList(code: string): SaasPlanFeature[] {
  const plan = PLAN_CATALOG[code as PlanCode];
  return PLAN_FEATURES.map(({ key, label }) => ({
    key,
    label,
    included: plan ? plan.features[key] === true : false,
  }));
}

function parseFeatureList(value: Prisma.JsonValue | null): SaasPlanFeature[] {
  if (!Array.isArray(value)) return [];
  const out: SaasPlanFeature[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.label !== "string") continue;
    out.push({
      key: typeof row.key === "string" ? row.key : row.label,
      label: row.label,
      included: row.included !== false,
    });
  }
  return out;
}

/** Human labels of the included features — used as pricing highlights. */
export function highlightsFromFeatures(featureList: SaasPlanFeature[]): string[] {
  return featureList.filter((feature) => feature.included).map((feature) => feature.label);
}

function featureRecord(
  featureList: SaasPlanFeature[]
): Record<PlanFeatureKey, boolean> {
  const included = new Set(
    featureList.filter((feature) => feature.included).map((feature) => feature.key)
  );
  return Object.fromEntries(
    PLAN_FEATURES.map(({ key }) => [key, included.has(key)])
  ) as Record<PlanFeatureKey, boolean>;
}

/**
 * Make sure the four built-in plan codes exist. Failures are swallowed: the
 * caller can still fall back to the static catalog (e.g. before `migrate
 * deploy` has created the table).
 */
let defaultsEnsured = false;

export async function ensureDefaultPlans(): Promise<void> {
  // The seed is a one-shot per process: guards call the catalog on every
  // order/staff check and must not issue a write each time.
  if (defaultsEnsured) return;
  const data: Prisma.SaaSPlanCreateManyInput[] = PLAN_ORDER.map((code, index) => {
    const plan = PLAN_CATALOG[code];
    const featureList = defaultFeatureList(code);
    return {
      code,
      name: plan.name,
      description: plan.tagline,
      monthlyPrice: plan.monthlyPrice,
      yearlyPrice: plan.yearlyPrice,
      maxOutlets: DEFAULT_MAX_OUTLETS[code] ?? 1,
      maxStaff: plan.maxStaff,
      features: featureList as unknown as Prisma.InputJsonValue,
      isActive: true,
      sortOrder: index * 10,
    };
  });
  try {
    await prisma.saaSPlan.createMany({ data, skipDuplicates: true });
    defaultsEnsured = true;
  } catch (error) {
    console.error("ensureDefaultPlans failed (falling back to defaults):", error);
  }
}

/** All plan rows, ordered for the pricing section. */
export async function listPlanRows() {
  await ensureDefaultPlans();
  try {
    return await prisma.saaSPlan.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
  } catch (error) {
    console.error("listPlanRows failed:", error);
    return [];
  }
}

/** Map a DB row onto the PlanDefinition shape the UI/consumers already use. */
export function toResolvedPlan(row: {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: number;
  yearlyPrice: number;
  maxOutlets: number | null;
  maxStaff: number | null;
  features: Prisma.JsonValue;
  isActive: boolean;
  sortOrder: number;
}): ResolvedPlan {
  const fallback = PLAN_CATALOG[row.code as PlanCode];
  const parsedFeatures = parseFeatureList(row.features);
  // An unreadable/empty feature list must never silently revoke every
  // entitlement: fall back to the static defaults for that code instead.
  const featureList =
    parsedFeatures.length > 0
      ? parsedFeatures
      : defaultFeatureList(row.code);
  const features = featureRecord(featureList);
  const highlights = highlightsFromFeatures(featureList);
  return {
    code: row.code as PlanCode,
    name: row.name,
    tagline: row.description ?? fallback?.tagline ?? "",
    monthlyPrice: row.monthlyPrice,
    yearlyPrice: row.yearlyPrice,
    addonBranchMonthly: fallback?.addonBranchMonthly ?? 0,
    addonBranchYearly: fallback?.addonBranchYearly ?? 0,
    canBuyBranchAddon: fallback?.canBuyBranchAddon ?? false,
    maxTransactionsPerMonth: fallback?.maxTransactionsPerMonth ?? null,
    maxStaff: row.maxStaff,
    features,
    highlights:
      highlights.length > 0 ? highlights : (fallback?.highlights ?? []),
    id: row.id,
    description: row.description,
    maxOutlets: row.maxOutlets,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    featureList,
  };
}

/**
 * Full catalog keyed by plan code. Codes present in the DB win; any static code
 * missing from the DB (should not happen) is added so billing never loses an
 * entry. Never throws — a failed read degrades to the static catalog.
 */
export async function resolvePlanCatalog(): Promise<Record<string, ResolvedPlan>> {
  const rows = await listPlanRows();
  const catalog: Record<string, ResolvedPlan> = {};

  for (const code of PLAN_ORDER) {
    const plan = PLAN_CATALOG[code];
    catalog[code] = {
      ...plan,
      id: `default-${code}`,
      description: plan.tagline,
      maxOutlets: DEFAULT_MAX_OUTLETS[code] ?? 1,
      isActive: true,
      sortOrder: PLAN_ORDER.indexOf(code) * 10,
      featureList: defaultFeatureList(code),
    };
  }

  for (const row of rows) {
    catalog[row.code] = toResolvedPlan(row);
  }

  return catalog;
}

/** Server-authoritative price for a plan + cycle from the DB catalog. */
export function priceFromCatalog(
  catalog: Record<string, ResolvedPlan>,
  code: string,
  cycle: BillingCycleCode
): number {
  const plan = catalog[code];
  if (!plan) return 0;
  return cycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;
}

export interface PublicPlan {
  code: string;
  name: string;
  tagline: string;
  monthlyPrice: number;
  yearlyPrice: number;
  maxOutlets: number | null;
  maxStaff: number | null;
  maxTransactionsPerMonth: number | null;
  highlights: string[];
  isActive: boolean;
  sortOrder: number;
}

/**
 * Active plans for the public landing page. Falls back to the static catalog
 * when the database is unreachable, so marketing never renders empty.
 */
export async function getPublicPlans(): Promise<PublicPlan[]> {
  try {
    const catalog = await resolvePlanCatalog();
    const rows = Object.values(catalog)
      // Only codes the billing schema can actually assign are publicly
      // offered; a custom reference plan must never produce a dead CTA.
      .filter((plan) => plan.isActive && isAssignableCode(plan.code))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (rows.length === 0) throw new Error("empty catalog");
    return rows.map((plan) => ({
      code: plan.code,
      name: plan.name,
      tagline: plan.tagline,
      monthlyPrice: plan.monthlyPrice,
      yearlyPrice: plan.yearlyPrice,
      maxOutlets: plan.maxOutlets,
      maxStaff: plan.maxStaff,
      maxTransactionsPerMonth: plan.maxTransactionsPerMonth,
      highlights: plan.highlights,
      isActive: plan.isActive,
      sortOrder: plan.sortOrder,
    }));
  } catch {
    return PLAN_CODES.map((code, index) => {
      const plan = PLAN_CATALOG[code];
      return {
        code,
        name: plan.name,
        tagline: plan.tagline,
        monthlyPrice: plan.monthlyPrice,
        yearlyPrice: plan.yearlyPrice,
        maxOutlets: DEFAULT_MAX_OUTLETS[code] ?? 1,
        maxStaff: plan.maxStaff,
        maxTransactionsPerMonth: plan.maxTransactionsPerMonth,
        highlights: plan.highlights,
        isActive: true,
        sortOrder: index * 10,
      };
    });
  }
}
