import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { isSuperAdminRole } from "@/lib/superadmin";
import {
  addDays,
  daysRemaining,
  isPlanFeatureKey,
  planFeatureLabel,
  PLAN_CODES,
  type BillingCycleCode,
  type PlanCode,
} from "@/lib/subscription";
import {
  ensureDefaultPlans,
  listPlanRows,
  resolvePlanCatalog,
  toResolvedPlan,
  type ResolvedPlan,
  type SaasPlanFeature,
} from "@/services/saas/plan-catalog.service";
import { logPlatformAudit } from "@/services/saas/platform-audit.service";

// ============================================================
// SUPER ADMIN — SAAS MANAGEMENT DATA LAYER
//
// Cross-tenant reads/writes for subscriptions, manual payments and the
// price/promo catalog. Every function here MUST be called from a route that
// already ran `requireSuperAdmin()`.
//
// Money is Int Rupiah everywhere. Amounts charged for a plan are always
// derived from the DB catalog (never from the request body); the only manual
// amount allowed is the explicit "Catat Pembayaran Manual" transfer amount.
// ============================================================

export const TX_STATUS_LABELS: Record<string, string> = {
  PENDING: "Menunggu Pembayaran",
  PAID: "Lunas",
  FAILED: "Gagal",
  REFUNDED: "Dikembalikan",
};

export const BILLING_UNIT_LABELS: Record<string, string> = {
  PER_MONTH: "Per Bulan",
  ONE_TIME: "Sekali Bayar",
  PER_UNIT: "Per Unit",
};

export const DISCOUNT_TYPE_LABELS: Record<string, string> = {
  PERCENT: "Potongan Persen (%)",
  FIXED: "Potongan Rupiah (Rp)",
};

export const SUBSCRIPTION_STATE_LABELS: Record<string, string> = {
  ACTIVE: "Aktif",
  TRIAL: "Masa Percobaan",
  EXPIRING: "Hampir Habis",
  EXPIRED: "Kedaluwarsa",
  SUSPENDED: "Ditangguhkan",
};

export type SubscriptionState =
  | "ACTIVE"
  | "TRIAL"
  | "EXPIRING"
  | "EXPIRED"
  | "SUSPENDED";

const INVOICE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateInvoiceNumber(prefix = "INV-SUB"): string {
  const now = new Date();
  const pad = (value: number) => value.toString().padStart(2, "0");
  const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}`;
  const bytes = randomBytes(6);
  let suffix = "";
  for (const byte of bytes) {
    suffix += INVOICE_ALPHABET[byte % INVOICE_ALPHABET.length];
  }
  return `${prefix}-${datePart}-${suffix}`;
}

/** Calendar-month addition that never overflows (31 Jan + 1 month = 28/29 Feb). */
function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const lastDay = new Date(
    next.getFullYear(),
    next.getMonth() + 1,
    0
  ).getDate();
  next.setDate(Math.min(day, lastDay));
  return next;
}

function roundRupiah(value: number): number {
  return Math.max(0, Math.round(value));
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function isAssignablePlanCode(code: string): code is PlanCode {
  return (PLAN_CODES as readonly string[]).includes(code);
}

/** Derived commercial state of one tenant (the label the UI shows). */
export function deriveSubscriptionState(input: {
  restaurantActive: boolean;
  subscription:
    | {
        status: string;
        currentPeriodEnd: Date;
      }
    | null;
  now?: Date;
}): SubscriptionState {
  const now = input.now ?? new Date();
  if (!input.restaurantActive) return "SUSPENDED";
  const sub = input.subscription;
  if (!sub) return "EXPIRED";
  if (sub.status === "CANCELLED") return "SUSPENDED";
  const daysLeft = daysRemaining(sub.currentPeriodEnd, now);
  if (sub.status === "EXPIRED") return "EXPIRED";
  if (daysLeft === 0) return "EXPIRED";
  if (sub.status === "TRIAL") return daysLeft <= 7 ? "EXPIRING" : "TRIAL";
  if (sub.status === "PAST_DUE" && daysLeft <= 7) return "EXPIRING";
  return daysLeft <= 7 ? "EXPIRING" : "ACTIVE";
}

// ------------------------------------------------------------------
// DASHBOARD ANALYTICS
// ------------------------------------------------------------------

export interface DashboardMonthPoint {
  key: string;
  label: string;
  revenue: number;
  newStores: number;
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}`;
}

function monthLabel(date: Date): string {
  return date.toLocaleDateString("id-ID", { month: "short" });
}

export async function getSaasDashboard() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const weekAhead = addDays(now, 7);
  const windowStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);

  const [
    paidMonth,
    paidTotal,
    activeSubscribers,
    expiringSubscriptions,
    newStoresThisMonth,
    planGroups,
    cycleGroups,
    recentRestaurants,
    recentPayments,
  ] = await Promise.all([
    prisma.saaSSubscriptionTransaction.aggregate({
      where: { status: "PAID", paidAt: { gte: monthStart } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.saaSSubscriptionTransaction.aggregate({
      where: { status: "PAID" },
      _sum: { amount: true },
    }),
    prisma.restaurantSubscription.count({
      where: {
        status: { in: ["ACTIVE", "TRIAL"] },
        currentPeriodEnd: { gt: now },
        restaurant: { isActive: true },
      },
    }),
    prisma.restaurantSubscription.findMany({
      where: {
        status: { in: ["ACTIVE", "TRIAL"] },
        currentPeriodEnd: { gt: now, lte: weekAhead },
        restaurant: { isActive: true },
      },
      orderBy: { currentPeriodEnd: "asc" },
      take: 20,
      select: {
        restaurantId: true,
        planCode: true,
        billingCycle: true,
        status: true,
        currentPeriodEnd: true,
        restaurant: {
          select: {
            name: true,
            slug: true,
            users: {
              where: { role: "ADMIN" },
              take: 1,
              select: { name: true, email: true },
            },
          },
        },
      },
    }),
    prisma.restaurant.count({ where: { createdAt: { gte: monthStart } } }),
    prisma.restaurantSubscription.groupBy({
      by: ["planCode"],
      _count: { _all: true },
    }),
    prisma.restaurantSubscription.groupBy({
      by: ["status", "billingCycle"],
      _count: { _all: true },
    }),
    prisma.restaurant.findMany({
      where: { createdAt: { gte: windowStart } },
      select: { createdAt: true },
    }),
    prisma.saaSSubscriptionTransaction.findMany({
      where: { status: "PAID", paidAt: { gte: windowStart } },
      select: { paidAt: true, amount: true },
    }),
  ]);

  const catalog = await resolvePlanCatalog();

  const months: DashboardMonthPoint[] = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    months.push({
      key: monthKey(date),
      label: monthLabel(date),
      revenue: 0,
      newStores: 0,
    });
  }
  const byKey = new Map(months.map((month) => [month.key, month]));

  for (const payment of recentPayments) {
    if (!payment.paidAt) continue;
    const bucket = byKey.get(monthKey(payment.paidAt));
    if (bucket) bucket.revenue += payment.amount;
  }
  for (const restaurant of recentRestaurants) {
    const bucket = byKey.get(monthKey(restaurant.createdAt));
    if (bucket) bucket.newStores += 1;
  }

  const planDistribution = planGroups
    .map((group) => ({
      code: group.planCode,
      name: catalog[group.planCode]?.name ?? group.planCode,
      count: group._count._all,
    }))
    .sort((a, b) => b.count - a.count);

  const statusCount = (status: string) =>
    cycleGroups
      .filter((group) => group.status === status)
      .reduce((total, group) => total + group._count._all, 0);
  const activeByCycle = (cycle: "MONTHLY" | "YEARLY") =>
    cycleGroups
      .filter(
        (group) => group.status === "ACTIVE" && group.billingCycle === cycle
      )
      .reduce((total, group) => total + group._count._all, 0);

  return {
    generatedAt: now.toISOString(),
    cards: {
      revenueThisMonth: paidMonth._sum.amount ?? 0,
      revenueTotal: paidTotal._sum.amount ?? 0,
      paidInvoicesThisMonth: paidMonth._count._all,
      activeSubscribers,
      expiringSoon: expiringSubscriptions.length,
      newStoresThisMonth,
      trialStores: statusCount("TRIAL"),
      suspendedStores: statusCount("CANCELLED"),
    },
    revenueSeries: months,
    planDistribution,
    cycleDistribution: {
      monthly: activeByCycle("MONTHLY"),
      yearly: activeByCycle("YEARLY"),
      trial: statusCount("TRIAL"),
    },
    expiringSubscriptions: expiringSubscriptions.map((row) => ({
      restaurantId: row.restaurantId,
      name: row.restaurant.name,
      slug: row.restaurant.slug,
      ownerName: row.restaurant.users[0]?.name ?? null,
      ownerEmail: row.restaurant.users[0]?.email ?? null,
      planCode: row.planCode,
      planName: catalog[row.planCode]?.name ?? row.planCode,
      billingCycle: row.billingCycle,
      currentPeriodEnd: row.currentPeriodEnd,
      daysLeft: daysRemaining(row.currentPeriodEnd, now),
    })),
  };
}

// ------------------------------------------------------------------
// MANAGE OWNER SUBSCRIPTIONS
// ------------------------------------------------------------------

export async function listSubscriptionRows(query?: string) {
  const q = (query ?? "").trim();
  const now = new Date();

  const rows = await prisma.restaurant.findMany({
    where: q
      ? {
          OR: [
            { name: { contains: q } },
            { slug: { contains: q } },
            { users: { some: { email: { contains: q } } } },
            { users: { some: { name: { contains: q } } } },
          ],
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      slug: true,
      isActive: true,
      createdAt: true,
      subscription: {
        select: {
          planCode: true,
          billingCycle: true,
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          extraBranchesCount: true,
        },
      },
      users: {
        where: { role: "ADMIN" },
        take: 1,
        select: { id: true, name: true, email: true, isActive: true },
      },
      _count: { select: { branches: true, users: true } },
    },
  });

  const catalog = await resolvePlanCatalog();

  return rows.map((row) => {
    const state = deriveSubscriptionState({
      restaurantActive: row.isActive,
      subscription: row.subscription,
      now,
    });
    return {
      restaurantId: row.id,
      name: row.name,
      slug: row.slug,
      isActive: row.isActive,
      createdAt: row.createdAt,
      owner: row.users[0] ?? null,
      branchCount: row._count.branches,
      staffCount: row._count.users,
      subscription: row.subscription
        ? {
            planCode: row.subscription.planCode,
            planName:
              catalog[row.subscription.planCode]?.name ??
              row.subscription.planCode,
            billingCycle: row.subscription.billingCycle,
            status: row.subscription.status,
            currentPeriodStart: row.subscription.currentPeriodStart,
            currentPeriodEnd: row.subscription.currentPeriodEnd,
            extraBranchesCount: row.subscription.extraBranchesCount,
            daysLeft: daysRemaining(row.subscription.currentPeriodEnd, now),
          }
        : null,
      state,
      stateLabel: SUBSCRIPTION_STATE_LABELS[state],
    };
  });
}

export interface SubscriptionChangeInput {
  planCode: string;
  billingCycle: BillingCycleCode;
  /** 1 / 12 normally; ignored when `periodEnd` is supplied. */
  months?: number;
  periodEnd?: Date | null;
  recordPayment?: boolean;
  /** Explicit amount (manual transfer). Defaults to the catalog price. */
  amount?: number;
  discountAmount?: number;
  promoCode?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
}

async function resolveAssignablePlan(planCode: string) {
  const code = planCode.trim().toUpperCase();
  if (!isAssignablePlanCode(code)) {
    throw new ValidationError(
      `Paket "${planCode}" tidak dapat dipakai sebagai paket aktif toko. Pilih Starter, Basic, Pro, atau Enterprise.`
    );
  }
  const rows = await listPlanRows();
  const row = rows.find((plan) => plan.code === code);
  if (!row) {
    throw new ValidationError(`Paket ${code} tidak ditemukan di daftar harga.`);
  }
  return { code, row };
}

/** Extend/change a tenant's subscription and optionally record a PAID transaction. */
export async function changeSubscription(
  restaurantId: string,
  input: SubscriptionChangeInput
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: {
      id: true,
      name: true,
      subscription: {
        select: {
          planCode: true,
          billingCycle: true,
          currentPeriodEnd: true,
        },
      },
    },
  });
  if (!restaurant) throw new ValidationError("Toko tidak ditemukan.");

  const { code, row } = await resolveAssignablePlan(input.planCode);
  const now = new Date();
  const catalog = await resolvePlanCatalog();
  const months =
    input.months && input.months > 0
      ? input.months
      : input.billingCycle === "YEARLY"
        ? 12
        : 1;
  // Multi-month renewals scale the catalogue price; a YEARLY cycle is billed
  // per 12 months so a 6-month custom term pays half a year.
  const catalogPrice =
    input.billingCycle === "YEARLY"
      ? Math.round((row.yearlyPrice * months) / 12)
      : row.monthlyPrice * months;
  const gross = roundRupiah(
    input.amount !== undefined && input.amount >= 0
      ? input.amount
      : catalogPrice
  );

  let discount = roundRupiah(
    Math.min(gross, Math.max(0, input.discountAmount ?? 0))
  );
  let appliedPromoCode = input.promoCode?.trim().toUpperCase() || null;
  // A promo code sent directly from the renewal dialog is validated here, so
  // the discount and the usage counter always describe the same promotion.
  if (input.discountAmount === undefined && appliedPromoCode) {
    const applied = await validatePromo(appliedPromoCode, code, gross);
    discount = applied.discount;
    appliedPromoCode = applied.promo.code;
  }
  const net = Math.max(0, gross - discount);

  const base =
    restaurant.subscription &&
    restaurant.subscription.currentPeriodEnd.getTime() > now.getTime()
      ? restaurant.subscription.currentPeriodEnd
      : now;
  const periodEnd = input.periodEnd ?? addMonths(base, months);


  if (periodEnd.getTime() <= now.getTime()) {
    throw new ValidationError(
      "Tanggal berakhir langganan harus setelah hari ini."
    );
  }

  const recordPayment = input.recordPayment !== false;
  const planName = catalog[code]?.name ?? row.name;

  return prisma.$transaction(async (tx) => {
    await tx.restaurant.update({
      where: { id: restaurantId },
      data: { isActive: true },
    });

    await tx.restaurantSubscription.upsert({
      where: { restaurantId },
      create: {
        restaurantId,
        planCode: code,
        billingCycle: input.billingCycle,
        status: "ACTIVE",
        currentPeriodStart: base,
        currentPeriodEnd: periodEnd,
      },
      update: {
        planCode: code,
        billingCycle: input.billingCycle,
        status: "ACTIVE",
        currentPeriodStart: base,
        currentPeriodEnd: periodEnd,
      },
    });

    if (!recordPayment) {
      return { transaction: null, invoiceNumber: null };
    }

    const transaction = await tx.saaSSubscriptionTransaction.create({
      data: {
        invoiceNumber: generateInvoiceNumber(),
        restaurantId,
        planId: row.id.startsWith("default-") ? null : row.id,
        planName,
        billingCycle: input.billingCycle,
        amount: net,
        discountAmount: discount,
        promoCode: appliedPromoCode,
        paymentMethod: input.paymentMethod?.trim() || "TRANSFER_MANUAL",
        status: "PAID",
        paidAt: now,
        periodStart: base,
        periodEnd,
        notes: input.notes?.trim() || null,
      },
    });

    if (appliedPromoCode) {
      await tx.saaSMarketingPromo.updateMany({
        where: { code: appliedPromoCode },
        data: { usedCount: { increment: 1 } },
      });
    }

    return { transaction, invoiceNumber: transaction.invoiceNumber };
  });
}

/** Suspend or reactivate a tenant's access (never deletes anything). */
export async function setTenantSuspended(
  restaurantId: string,
  suspended: boolean
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { id: true, name: true },
  });
  if (!restaurant) throw new ValidationError("Toko tidak ditemukan.");

  // Access is revoked by the tenant-level flag only: the subscription row and
  // its paid period are never destroyed by a suspension.
  await prisma.restaurant.update({
    where: { id: restaurantId },
    data: { isActive: !suspended },
  });

  return { restaurantId, isActive: !suspended };
}

// ------------------------------------------------------------------
// SUBSCRIPTION TRANSACTIONS
// ------------------------------------------------------------------

export async function listTransactions(options?: {
  status?: string;
  q?: string;
}) {
  const status = (options?.status ?? "").trim().toUpperCase();
  const q = (options?.q ?? "").trim();

  const where: Prisma.SaaSSubscriptionTransactionWhereInput = {
    ...(status && status !== "ALL"
      ? { status: status as "PENDING" | "PAID" | "FAILED" | "REFUNDED" }
      : {}),
    ...(q
      ? {
          OR: [
            { invoiceNumber: { contains: q } },
            { planName: { contains: q } },
            { restaurant: { name: { contains: q } } },
            {
              restaurant: { users: { some: { email: { contains: q } } } },
            },
          ],
        }
      : {}),
  };

  const rows = await prisma.saaSSubscriptionTransaction.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
    include: {
      restaurant: {
        select: {
          name: true,
          slug: true,
          users: {
            where: { role: "ADMIN" },
            take: 1,
            select: { name: true, email: true },
          },
        },
      },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    restaurantId: row.restaurantId,
    restaurantName: row.restaurant.name,
    restaurantSlug: row.restaurant.slug,
    ownerName: row.restaurant.users[0]?.name ?? null,
    planName: row.planName,
    billingCycle: row.billingCycle,
    amount: row.amount,
    discountAmount: row.discountAmount,
    promoCode: row.promoCode,
    paymentMethod: row.paymentMethod,
    status: row.status,
    statusLabel: TX_STATUS_LABELS[row.status] ?? row.status,
    paidAt: row.paidAt,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    notes: row.notes,
    createdAt: row.createdAt,
  }));
}

export interface ManualPaymentInput {
  restaurantId: string;
  planCode: string;
  billingCycle: BillingCycleCode;
  months?: number;
  periodEnd?: Date | null;
  amount?: number;
  paymentMethod?: string | null;
  promoCode?: string | null;
  notes?: string | null;
  /** true = tagihan PENDING dulu; masa aktif baru jalan setelah dikonfirmasi. */
  pending?: boolean;
}

/**
 * "+ Catat Pembayaran Manual": records a PAID transfer and extends the store's
 * subscription in ONE transaction. A valid promo code reduces the amount and
 * increments its usage counter.
 */
export async function recordManualPayment(input: ManualPaymentInput) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: input.restaurantId },
    select: {
      id: true,
      name: true,
      subscription: { select: { currentPeriodEnd: true } },
    },
  });
  if (!restaurant) throw new ValidationError("Toko tidak ditemukan.");

  const { code, row } = await resolveAssignablePlan(input.planCode);
  const months =
    input.months && input.months > 0
      ? input.months
      : input.billingCycle === "YEARLY"
        ? 12
        : 1;
  const gross =
    input.amount !== undefined && input.amount >= 0
      ? roundRupiah(input.amount)
      : input.billingCycle === "YEARLY"
        ? Math.round((row.yearlyPrice * months) / 12)
        : row.monthlyPrice * months;

  let discount = 0;
  let promoCode: string | null = null;
  if (input.promoCode?.trim()) {
    const applied = await validatePromo(input.promoCode, code, gross);
    discount = applied.discount;
    promoCode = applied.promo.code;
  }

  if (input.pending) {
    // Issue the invoice WITHOUT touching the subscription: entitlement only
    // starts when an admin confirms the payment.
    const now = new Date();
    const base =
      restaurant.subscription &&
      restaurant.subscription.currentPeriodEnd.getTime() > now.getTime()
        ? restaurant.subscription.currentPeriodEnd
        : now;
    const periodEnd = input.periodEnd ?? addMonths(base, months);
    const transaction = await prisma.saaSSubscriptionTransaction.create({
      data: {
        invoiceNumber: generateInvoiceNumber(),
        restaurantId: input.restaurantId,
        planId: row.id.startsWith("default-") ? null : row.id,
        planName: row.name,
        billingCycle: input.billingCycle,
        amount: Math.max(0, gross - discount),
        discountAmount: discount,
        promoCode,
        paymentMethod: input.paymentMethod || "TRANSFER_MANUAL",
        status: "PENDING",
        periodStart: base,
        periodEnd,
        notes: input.notes?.trim() || null,
      },
    });
    return { transaction, invoiceNumber: transaction.invoiceNumber };
  }

  return changeSubscription(input.restaurantId, {
    planCode: code,
    billingCycle: input.billingCycle,
    months: input.months,
    periodEnd: input.periodEnd ?? null,
    recordPayment: true,
    amount: gross,
    discountAmount: discount,
    promoCode,
    paymentMethod: input.paymentMethod || "TRANSFER_MANUAL",
    notes: input.notes,
  });
}

async function validatePromo(
  rawCode: string,
  planCode: string,
  gross: number
) {
  const code = rawCode.trim().toUpperCase();
  const promo = await prisma.saaSMarketingPromo.findUnique({ where: { code } });
  if (!promo) throw new ValidationError(`Kode promo "${code}" tidak ditemukan.`);
  if (!promo.isActive) {
    throw new ValidationError(`Kode promo "${code}" sudah tidak aktif.`);
  }
  const now = new Date();
  if (promo.validFrom && promo.validFrom.getTime() > now.getTime()) {
    throw new ValidationError(`Kode promo "${code}" belum berlaku.`);
  }
  if (promo.validUntil && promo.validUntil.getTime() < now.getTime()) {
    throw new ValidationError(`Kode promo "${code}" sudah kedaluwarsa.`);
  }
  if (promo.maxUsage > 0 && promo.usedCount >= promo.maxUsage) {
    throw new ValidationError(`Kuota pemakaian kode promo "${code}" sudah habis.`);
  }
  if (promo.targetPlanCode && promo.targetPlanCode !== planCode) {
    throw new ValidationError(
      `Kode promo "${code}" hanya berlaku untuk paket ${promo.targetPlanCode}.`
    );
  }

  const rawDiscount =
    promo.discountType === "PERCENT"
      ? (gross * Math.min(100, Math.max(0, promo.discountValue))) / 100
      : promo.discountValue;
  const discount = Math.min(gross, roundRupiah(rawDiscount));
  return { promo, discount };
}

/** Confirm a PENDING transaction: mark PAID and activate/extend the store. */
export async function confirmTransactionPaid(transactionId: string) {
  return prisma.$transaction(async (tx) => {
    const transaction = await tx.saaSSubscriptionTransaction.findUnique({
      where: { id: transactionId },
      include: { plan: { select: { code: true } } },
    });
    if (!transaction) throw new ValidationError("Tagihan tidak ditemukan.");
    if (transaction.status === "PAID") return transaction;
    if (transaction.status !== "PENDING") {
      throw new ValidationError(
        `Tagihan berstatus ${TX_STATUS_LABELS[transaction.status] ?? transaction.status} tidak bisa dikonfirmasi.`
      );
    }

    const now = new Date();
    const planCode =
      transaction.plan?.code && isAssignablePlanCode(transaction.plan.code)
        ? transaction.plan.code
        : null;

    const updated = await tx.saaSSubscriptionTransaction.update({
      where: { id: transaction.id },
      data: { status: "PAID", paidAt: now },
    });

    await tx.restaurant.update({
      where: { id: transaction.restaurantId },
      data: { isActive: true },
    });

    if (planCode) {
      const existing = await tx.restaurantSubscription.findUnique({
        where: { restaurantId: transaction.restaurantId },
        select: { currentPeriodEnd: true },
      });
      // Never shorten a period that is still longer than the invoice's: a
      // pending invoice created earlier must not eat paid days.
      const effectiveEnd =
        existing && existing.currentPeriodEnd.getTime() > transaction.periodEnd.getTime()
          ? existing.currentPeriodEnd
          : transaction.periodEnd;

      await tx.restaurantSubscription.upsert({
        where: { restaurantId: transaction.restaurantId },
        create: {
          restaurantId: transaction.restaurantId,
          planCode,
          billingCycle: transaction.billingCycle,
          status: "ACTIVE",
          currentPeriodStart: transaction.periodStart,
          currentPeriodEnd: effectiveEnd,
        },
        update: {
          planCode,
          billingCycle: transaction.billingCycle,
          status: "ACTIVE",
          currentPeriodStart: transaction.periodStart,
          currentPeriodEnd: effectiveEnd,
        },
      });
    }

    if (transaction.promoCode) {
      await tx.saaSMarketingPromo.updateMany({
        where: { code: transaction.promoCode },
        data: { usedCount: { increment: 1 } },
      });
    }

    return updated;
  });
}

/** Mark a PENDING transaction FAILED, or a PAID one REFUNDED. */
export async function updateTransactionStatus(
  transactionId: string,
  action: "FAIL" | "REFUND"
) {
  const transaction = await prisma.saaSSubscriptionTransaction.findUnique({
    where: { id: transactionId },
    select: { id: true, status: true },
  });
  if (!transaction) throw new ValidationError("Tagihan tidak ditemukan.");

  if (action === "FAIL") {
    if (transaction.status !== "PENDING") {
      throw new ValidationError(
        "Hanya tagihan yang masih menunggu pembayaran yang bisa ditandai gagal."
      );
    }
    return prisma.saaSSubscriptionTransaction.update({
      where: { id: transactionId },
      data: { status: "FAILED" },
    });
  }

  if (transaction.status !== "PAID") {
    throw new ValidationError("Hanya tagihan lunas yang bisa ditandai dikembalikan.");
  }
  return prisma.saaSSubscriptionTransaction.update({
    where: { id: transactionId },
    data: { status: "REFUNDED" },
  });
}

// ------------------------------------------------------------------
// PRICE LIST — PLAN CATALOG
// ------------------------------------------------------------------

function slugifyFeature(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "fitur"
  );
}

function normalizeFeatures(input: unknown): SaasPlanFeature[] {
  if (!Array.isArray(input)) return [];
  const out: SaasPlanFeature[] = [];
  const usedKeys = new Set<string>();
  for (const item of input) {
    if (item === null || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const label =
      typeof row.label === "string" ? row.label.trim().slice(0, 120) : "";
    if (!label) continue;
    let key =
      typeof row.key === "string" && row.key.trim()
        ? row.key.trim().slice(0, 48)
        : slugifyFeature(label);
    while (usedKeys.has(key)) key = `${key}_2`;
    usedKeys.add(key);
    // Known entitlement keys always use the central label, so the plan row
    // can never disagree with the guard/UI catalog. Unknown keys remain as
    // display-only extras.
    out.push({
      key,
      label: isPlanFeatureKey(key) ? planFeatureLabel(key) : label,
      included: row.included !== false,
    });
  }
  return out.slice(0, 30);
}

/**
 * Defense in depth for the plan catalog writes: the route already ran
 * `requireSuperAdmin()`, but a future caller must not be able to edit prices
 * (or strike prices) from a tenant account. `actorId` is optional only for
 * internal calls that predate the guard (seed/migration).
 */
async function assertPlanEditor(actorId?: string): Promise<void> {
  if (!actorId) return;
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { role: true, isActive: true },
  });
  if (!actor || !actor.isActive) {
    throw new UnauthorizedError("Sesi sudah berakhir, silakan masuk kembali");
  }
  if (!isSuperAdminRole(actor.role)) {
    throw new ForbiddenError(
      "Hanya akun SUPER_ADMIN yang dapat mengubah daftar harga paket"
    );
  }
}

/**
 * Harga coret (compare-at) is DISPLAY ONLY.
 *
 * null/undefined = no strikethrough. A provided value must be a positive
 * integer strictly greater than the ACTIVE price of the same cycle: a lower or
 * equal value would mislead visitors, so it is rejected with a 400 by the API.
 * This value is never read by checkout, invoices, proration or gateway payloads.
 */
function strikePriceFor(
  strike: number | null | undefined,
  activePrice: number,
  cycleLabel: string
): number | null {
  if (strike === undefined || strike === null) return null;
  const value = roundRupiah(strike);
  if (!Number.isFinite(value) || value <= 0) {
    throw new ValidationError(
      `Harga coret ${cycleLabel} harus bilangan bulat lebih besar dari 0.`
    );
  }
  if (value <= activePrice) {
    throw new ValidationError(
      `Harga coret ${cycleLabel} harus lebih besar dari harga aktif (${activePrice}).`
    );
  }
  return value;
}

export interface PlanInput {
  code: string;
  name: string;
  description?: string | null;
  monthlyPrice: number;
  yearlyPrice: number;
  /** Optional display-only compare-at prices (integer Rupiah). */
  monthlyStrikePrice?: number | null;
  yearlyStrikePrice?: number | null;
  /** LEGACY. Ignored: every plan bundles exactly one branch. */
  maxOutlets?: number | null;
  /** Rupiah per extra branch per cycle. null = use the built-in default. */
  addonBranchMonthly?: number | null;
  addonBranchYearly?: number | null;
  maxStaff?: number | null;
  features?: unknown;
  isActive?: boolean;
  sortOrder?: number;
}

export async function listSaasPlans(): Promise<ResolvedPlan[]> {
  await ensureDefaultPlans();
  const rows = await prisma.saaSPlan.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((row) => toResolvedPlan(row));
}

export async function createSaasPlan(input: PlanInput, actorId?: string) {
  await assertPlanEditor(actorId);
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,24}$/.test(code)) {
    throw new ValidationError(
      "Kode paket hanya boleh huruf, angka, dan garis bawah (2–24 karakter)."
    );
  }
  const features = normalizeFeatures(input.features);
  if (features.length === 0) {
    throw new ValidationError("Isi minimal satu fasilitas paket.");
  }

  const monthlyPrice = roundRupiah(input.monthlyPrice);
  const yearlyPrice = roundRupiah(input.yearlyPrice);
  const monthlyStrikePrice = strikePriceFor(
    input.monthlyStrikePrice,
    monthlyPrice,
    "bulanan"
  );
  const yearlyStrikePrice = strikePriceFor(
    input.yearlyStrikePrice,
    yearlyPrice,
    "tahunan"
  );

  try {
    const row = await prisma.saaSPlan.create({
      data: {
        code,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        monthlyPrice,
        yearlyPrice,
        monthlyStrikePrice,
        yearlyStrikePrice,
        // 1 bundled branch per plan, always. Add-ons are the only extra.
        maxOutlets: 1,
        includedBranches: 1,
        addonBranchMonthly:
          input.addonBranchMonthly === undefined
            ? null
            : roundRupiah(input.addonBranchMonthly ?? 0),
        addonBranchYearly:
          input.addonBranchYearly === undefined
            ? null
            : roundRupiah(input.addonBranchYearly ?? 0),
        maxStaff: input.maxStaff ?? null,
        features: features as unknown as Prisma.InputJsonValue,
        isActive: input.isActive !== false,
        sortOrder: input.sortOrder ?? 100,
      },
    });
    await logPlatformAudit({
      actorId,
      action: "SAAS_PLAN_CREATED",
      entityType: "SaaSPlan",
      entityId: row.id,
      details: {
        code: row.code,
        name: row.name,
        monthlyPrice: row.monthlyPrice,
        yearlyPrice: row.yearlyPrice,
        monthlyStrikePrice: row.monthlyStrikePrice,
        yearlyStrikePrice: row.yearlyStrikePrice,
        includedBranches: 1,
        addonBranchMonthly: row.addonBranchMonthly,
        addonBranchYearly: row.addonBranchYearly,
        features,
      },
    });
    return toResolvedPlan(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ValidationError(`Kode paket "${code}" sudah dipakai.`);
    }
    throw error;
  }
}

export async function updateSaasPlan(
  id: string,
  input: Partial<PlanInput>,
  actorId?: string
) {
  await assertPlanEditor(actorId);
  const row = await prisma.saaSPlan.findUnique({ where: { id } });
  if (!row) throw new ValidationError("Paket tidak ditemukan.");

  const data: Prisma.SaaSPlanUpdateInput = {};
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.description !== undefined) {
    data.description = input.description?.trim() || null;
  }

  // Prices this update will leave in place, used to validate a strike price
  // against the ACTIVE price of the same cycle (never across cycles).
  const nextMonthlyPrice =
    input.monthlyPrice !== undefined
      ? roundRupiah(input.monthlyPrice)
      : row.monthlyPrice;
  const nextYearlyPrice =
    input.yearlyPrice !== undefined
      ? roundRupiah(input.yearlyPrice)
      : row.yearlyPrice;

  if (input.monthlyPrice !== undefined) data.monthlyPrice = nextMonthlyPrice;
  if (input.yearlyPrice !== undefined) data.yearlyPrice = nextYearlyPrice;

  if (input.monthlyStrikePrice !== undefined) {
    data.monthlyStrikePrice = strikePriceFor(
      input.monthlyStrikePrice,
      nextMonthlyPrice,
      "bulanan"
    );
  }
  if (input.yearlyStrikePrice !== undefined) {
    data.yearlyStrikePrice = strikePriceFor(
      input.yearlyStrikePrice,
      nextYearlyPrice,
      "tahunan"
    );
  }

  // Raising the active price above an existing strike price is refused rather
  // than silently leaving a misleading compare-at number on the public page.
  const effectiveMonthlyStrike =
    input.monthlyStrikePrice !== undefined
      ? (data.monthlyStrikePrice as number | null)
      : row.monthlyStrikePrice;
  if (
    effectiveMonthlyStrike !== null &&
    effectiveMonthlyStrike !== undefined &&
    effectiveMonthlyStrike <= nextMonthlyPrice
  ) {
    throw new ValidationError(
      "Harga coret bulanan harus lebih besar dari harga aktif. Kosongkan atau perbarui harga coret terlebih dahulu."
    );
  }
  const effectiveYearlyStrike =
    input.yearlyStrikePrice !== undefined
      ? (data.yearlyStrikePrice as number | null)
      : row.yearlyStrikePrice;
  if (
    effectiveYearlyStrike !== null &&
    effectiveYearlyStrike !== undefined &&
    effectiveYearlyStrike <= nextYearlyPrice
  ) {
    throw new ValidationError(
      "Harga coret tahunan harus lebih besar dari harga aktif. Kosongkan atau perbarui harga coret terlebih dahulu."
    );
  }
  // The request may still send maxOutlets (older clients); it is ignored and
  // the plan stays at one bundled branch.
  data.maxOutlets = 1;
  data.includedBranches = 1;
  if (input.addonBranchMonthly !== undefined) {
    data.addonBranchMonthly =
      input.addonBranchMonthly === null
        ? null
        : roundRupiah(input.addonBranchMonthly);
  }
  if (input.addonBranchYearly !== undefined) {
    data.addonBranchYearly =
      input.addonBranchYearly === null
        ? null
        : roundRupiah(input.addonBranchYearly);
  }
  if (input.maxStaff !== undefined) data.maxStaff = input.maxStaff;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
  if (input.features !== undefined) {
    const features = normalizeFeatures(input.features);
    if (features.length === 0) {
      throw new ValidationError("Isi minimal satu fasilitas paket.");
    }
    data.features = features as unknown as Prisma.InputJsonValue;
  }

  const updated = await prisma.saaSPlan.update({ where: { id }, data });
  await logPlatformAudit({
    actorId,
    action: "SAAS_PLAN_UPDATED",
    entityType: "SaaSPlan",
    entityId: updated.id,
    details: {
      code: updated.code,
      changed: Object.keys(data),
      before: {
        name: row.name,
        monthlyPrice: row.monthlyPrice,
        yearlyPrice: row.yearlyPrice,
        monthlyStrikePrice: row.monthlyStrikePrice,
        yearlyStrikePrice: row.yearlyStrikePrice,
        addonBranchMonthly: row.addonBranchMonthly,
        addonBranchYearly: row.addonBranchYearly,
        maxStaff: row.maxStaff,
        features: row.features,
      },
      after: {
        name: updated.name,
        monthlyPrice: updated.monthlyPrice,
        yearlyPrice: updated.yearlyPrice,
        monthlyStrikePrice: updated.monthlyStrikePrice,
        yearlyStrikePrice: updated.yearlyStrikePrice,
        addonBranchMonthly: updated.addonBranchMonthly,
        addonBranchYearly: updated.addonBranchYearly,
        maxStaff: updated.maxStaff,
        features: updated.features,
        includedBranches: updated.includedBranches,
      },
    },
  });
  return toResolvedPlan(updated);
}

// ------------------------------------------------------------------
// SERVICE PRICES (ADD-ONS)
// ------------------------------------------------------------------

export interface ServicePriceInput {
  code: string;
  name: string;
  description?: string | null;
  price: number;
  billingUnit: "PER_MONTH" | "ONE_TIME" | "PER_UNIT";
  isActive?: boolean;
}

export async function listServicePrices() {
  return prisma.saaSServicePrice.findMany({
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
}

export async function createServicePrice(input: ServicePriceInput) {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,32}$/.test(code)) {
    throw new ValidationError(
      "Kode layanan hanya boleh huruf, angka, dan garis bawah (2–32 karakter)."
    );
  }
  try {
    return await prisma.saaSServicePrice.create({
      data: {
        code,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        price: roundRupiah(input.price),
        billingUnit: input.billingUnit,
        isActive: input.isActive !== false,
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ValidationError(`Kode layanan "${code}" sudah dipakai.`);
    }
    throw error;
  }
}

export async function updateServicePrice(
  id: string,
  input: Partial<ServicePriceInput>
) {
  const existing = await prisma.saaSServicePrice.findUnique({ where: { id } });
  if (!existing) throw new ValidationError("Layanan tidak ditemukan.");

  return prisma.saaSServicePrice.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.description !== undefined
        ? { description: input.description?.trim() || null }
        : {}),
      ...(input.price !== undefined ? { price: roundRupiah(input.price) } : {}),
      ...(input.billingUnit !== undefined
        ? { billingUnit: input.billingUnit }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });
}

// ------------------------------------------------------------------
// MARKETING PROMOS
// ------------------------------------------------------------------

export interface PromoInput {
  code: string;
  title: string;
  discountType: "PERCENT" | "FIXED";
  discountValue: number;
  validFrom?: Date | null;
  validUntil?: Date | null;
  maxUsage?: number;
  targetPlanCode?: string | null;
  isActive?: boolean;
}

function validatePromoValue(type: "PERCENT" | "FIXED", value: number) {
  const amount = Math.trunc(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ValidationError("Nilai diskon harus lebih dari 0.");
  }
  if (type === "PERCENT" && amount > 100) {
    throw new ValidationError("Potongan persen maksimal 100%.");
  }
  return amount;
}

export async function listPromos() {
  return prisma.saaSMarketingPromo.findMany({
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
  });
}

export async function createPromo(input: PromoInput) {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
    throw new ValidationError(
      "Kode promo hanya boleh huruf, angka, garis bawah, dan strip (3–32 karakter)."
    );
  }
  if (
    input.validFrom &&
    input.validUntil &&
    input.validUntil.getTime() < input.validFrom.getTime()
  ) {
    throw new ValidationError("Tanggal berakhir promo harus setelah tanggal mulai.");
  }

  try {
    return await prisma.saaSMarketingPromo.create({
      data: {
        code,
        title: input.title.trim(),
        discountType: input.discountType,
        discountValue: validatePromoValue(
          input.discountType,
          input.discountValue
        ),
        validFrom: input.validFrom ?? null,
        validUntil: input.validUntil ?? null,
        maxUsage: Math.max(0, Math.trunc(input.maxUsage ?? 0)),
        targetPlanCode: input.targetPlanCode?.trim().toUpperCase() || null,
        isActive: input.isActive !== false,
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ValidationError(`Kode promo "${code}" sudah dipakai.`);
    }
    throw error;
  }
}

export async function updatePromo(id: string, input: Partial<PromoInput>) {
  const existing = await prisma.saaSMarketingPromo.findUnique({ where: { id } });
  if (!existing) throw new ValidationError("Promo tidak ditemukan.");

  const discountType = input.discountType ?? existing.discountType;
  const discountValue =
    input.discountValue !== undefined
      ? validatePromoValue(discountType, input.discountValue)
      : undefined;

  const validFrom =
    input.validFrom !== undefined ? input.validFrom : existing.validFrom;
  const validUntil =
    input.validUntil !== undefined ? input.validUntil : existing.validUntil;
  if (validFrom && validUntil && validUntil.getTime() < validFrom.getTime()) {
    throw new ValidationError("Tanggal berakhir promo harus setelah tanggal mulai.");
  }

  return prisma.saaSMarketingPromo.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.discountType !== undefined
        ? { discountType: input.discountType }
        : {}),
      ...(discountValue !== undefined ? { discountValue } : {}),
      ...(input.validFrom !== undefined ? { validFrom: input.validFrom } : {}),
      ...(input.validUntil !== undefined
        ? { validUntil: input.validUntil }
        : {}),
      ...(input.maxUsage !== undefined
        ? { maxUsage: Math.max(0, Math.trunc(input.maxUsage)) }
        : {}),
      ...(input.targetPlanCode !== undefined
        ? { targetPlanCode: input.targetPlanCode?.trim().toUpperCase() || null }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });
}
