import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  INCLUDED_BRANCHES,
  PLAN_CATALOG,
  PLAN_CODES,
  PLAN_FEATURES,
  PLAN_ORDER,
  isPlanFeatureKey,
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

/**
 * Every plan bundles exactly one branch. The legacy `maxOutlets` column is
 * kept only for display compatibility and is seeded to the same value; branch
 * quota ALWAYS comes from `1 + paid add-ons`, never from a plan "outlet" cap.
 */
function defaultMaxOutlets(): number {
  return INCLUDED_BRANCHES;
}

export interface SaasPlanFeature {
  key: string;
  label: string;
  included: boolean;
}

export interface ResolvedPlan extends PlanDefinition {
  id: string;
  description: string | null;
  /** Harga coret display-only; NULL = tidak ditampilkan. */
  monthlyStrikePrice: number | null;
  yearlyStrikePrice: number | null;
  /** Bundled branches — always 1. */
  includedBranches: number;
  /** LEGACY outlet cap; mirrors `includedBranches`. Never used for quota. */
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

/**
 * Merge a stored feature list with the central catalog.
 *
 * A key the row predates (deploy adds new keys over time) inherits the
 * built-in default for that plan code, so an existing tenant is never silently
 * locked out of a newly-catalogued core feature. Keys the Super Admin has
 * explicitly flipped are preserved. Non-catalog labels stay as display-only
 * extras and never grant entitlements.
 */
function mergeFeatureList(
  code: string,
  parsed: SaasPlanFeature[]
): SaasPlanFeature[] {
  const defaults = defaultFeatureList(code);
  if (parsed.length === 0) return defaults;
  const stored = new Map(parsed.map((feature) => [feature.key, feature]));
  const merged = defaults.map((feature) => stored.get(feature.key) ?? feature);
  const extras = parsed.filter((feature) => !isPlanFeatureKey(feature.key));
  return [...merged, ...extras];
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
      maxOutlets: defaultMaxOutlets(),
      includedBranches: INCLUDED_BRANCHES,
      addonBranchMonthly: plan.addonBranchMonthly,
      addonBranchYearly: plan.addonBranchYearly,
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
  includedBranches?: number | null;
  addonBranchMonthly?: number | null;
  addonBranchYearly?: number | null;
  maxStaff: number | null;
  features: Prisma.JsonValue;
  isActive: boolean;
  sortOrder: number;
  monthlyStrikePrice?: number | null;
  yearlyStrikePrice?: number | null;
}): ResolvedPlan {
  const fallback = PLAN_CATALOG[row.code as PlanCode];
  // An unreadable/empty feature list must never silently revoke every
  // entitlement: fall back to the static defaults for that code instead.
  const featureList = mergeFeatureList(
    row.code,
    parseFeatureList(row.features)
  );
  const features = featureRecord(featureList);
  const highlights = highlightsFromFeatures(featureList);
  return {
    code: row.code as PlanCode,
    name: row.name,
    tagline: row.description ?? fallback?.tagline ?? "",
    monthlyPrice: row.monthlyPrice,
    yearlyPrice: row.yearlyPrice,
    // DB values win; NULL falls back to the built-in default. The amount is
    // still ALWAYS resolved server-side, never taken from the client.
    addonBranchMonthly:
      row.addonBranchMonthly ?? fallback?.addonBranchMonthly ?? 0,
    addonBranchYearly:
      row.addonBranchYearly ?? fallback?.addonBranchYearly ?? 0,
    canBuyBranchAddon: fallback?.canBuyBranchAddon ?? false,
    maxTransactionsPerMonth: fallback?.maxTransactionsPerMonth ?? null,
    maxStaff: row.maxStaff,
    features,
    highlights:
      highlights.length > 0 ? highlights : (fallback?.highlights ?? []),
    id: row.id,
    description: row.description,
    monthlyStrikePrice: row.monthlyStrikePrice ?? null,
    yearlyStrikePrice: row.yearlyStrikePrice ?? null,
    includedBranches: INCLUDED_BRANCHES,
    maxOutlets: INCLUDED_BRANCHES,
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
      monthlyStrikePrice: null,
      yearlyStrikePrice: null,
      includedBranches: INCLUDED_BRANCHES,
      maxOutlets: defaultMaxOutlets(),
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
  /** Harga coret display-only (NULL / <= harga aktif = tidak dirender). */
  monthlyStrikePrice: number | null;
  yearlyStrikePrice: number | null;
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
      monthlyStrikePrice: plan.monthlyStrikePrice,
      yearlyStrikePrice: plan.yearlyStrikePrice,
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
        monthlyStrikePrice: null,
        yearlyStrikePrice: null,
        maxOutlets: defaultMaxOutlets(),
        maxStaff: plan.maxStaff,
        maxTransactionsPerMonth: plan.maxTransactionsPerMonth,
        highlights: plan.highlights,
        isActive: true,
        sortOrder: index * 10,
      };
    });
  }
}
