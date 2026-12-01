import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// ============================================================
// SUPER ADMIN DATA LAYER
//
// Cross-tenant, platform-wide reads/writes for /super-admin. Every exported
// function MUST only be called from a route already protected by
// `requireSuperAdmin()` (see src/lib/superadmin.ts and the middleware edge
// gate). Queries are intentionally explicit about their selected fields so no
// password hash, API key or other secret can leak into a response.
//
// "Revenue" is the sum of grandTotal for orders that were actually paid
// (paymentStatus = PAID) and not cancelled — the same definition the owner
// dashboard uses for realised sales.
// ============================================================

export const PLAN_LABELS: Record<string, string> = {
  STARTER: "Starter",
  BASIC: "Basic",
  PRO: "Pro",
  ENTERPRISE: "Enterprise",
};

export const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = {
  TRIAL: "Masa Uji",
  ACTIVE: "Aktif",
  PAST_DUE: "Menunggu Pembayaran",
  CANCELLED: "Dibatalkan",
  EXPIRED: "Berakhir",
};

const REVENUE_WHERE = {
  paymentStatus: "PAID",
  status: { not: "CANCELLED" as const },
} satisfies Prisma.OrderWhereInput;

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function startOfMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function money(value: Prisma.Decimal | null | undefined): number {
  if (value === null || value === undefined) return 0;
  return Number(value);
}

/** Platform KPI cards + the most recent registrations/activity. */
export async function getPlatformOverview() {
  const today = startOfToday();
  const month = startOfMonth();

  const [
    totalTenants,
    activeTenants,
    todayAgg,
    monthAgg,
    recentRestaurants,
    recentOrders,
  ] = await Promise.all([
    prisma.restaurant.count(),
    prisma.restaurant.count({ where: { isActive: true } }),
    prisma.order.aggregate({
      where: { ...REVENUE_WHERE, createdAt: { gte: today } },
      _count: { _all: true },
      _sum: { grandTotal: true },
    }),
    prisma.order.aggregate({
      where: { ...REVENUE_WHERE, createdAt: { gte: month } },
      _count: { _all: true },
      _sum: { grandTotal: true },
    }),
    prisma.restaurant.findMany({
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        createdAt: true,
        subscription: { select: { planCode: true, status: true } },
        users: {
          where: { role: "ADMIN" },
          take: 1,
          select: { name: true, email: true },
        },
        _count: { select: { branches: true, users: true } },
      },
    }),
    prisma.order.findMany({
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        orderNumber: true,
        grandTotal: true,
        createdAt: true,
        restaurant: { select: { name: true, slug: true } },
      },
    }),
  ]);

  return {
    totalTenants,
    activeTenants,
    inactiveTenants: totalTenants - activeTenants,
    today: {
      orders: todayAgg._count._all,
      revenue: money(todayAgg._sum.grandTotal),
    },
    month: {
      orders: monthAgg._count._all,
      revenue: money(monthAgg._sum.grandTotal),
    },
    recentRestaurants: recentRestaurants.map((restaurant) => ({
      id: restaurant.id,
      name: restaurant.name,
      slug: restaurant.slug,
      isActive: restaurant.isActive,
      createdAt: restaurant.createdAt,
      planCode: restaurant.subscription?.planCode ?? null,
      subscriptionStatus: restaurant.subscription?.status ?? null,
      ownerName: restaurant.users[0]?.name ?? null,
      ownerEmail: restaurant.users[0]?.email ?? null,
      branchCount: restaurant._count.branches,
      staffCount: restaurant._count.users,
    })),
    recentOrders: recentOrders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      amount: money(order.grandTotal),
      createdAt: order.createdAt,
      restaurantName: order.restaurant.name,
      restaurantSlug: order.restaurant.slug,
    })),
  };
}

const tenantListSelect = {
  id: true,
  name: true,
  slug: true,
  email: true,
  phone: true,
  address: true,
  isActive: true,
  createdAt: true,
  subscription: {
    select: {
      planCode: true,
      status: true,
      billingCycle: true,
      currentPeriodEnd: true,
      extraBranchesCount: true,
    },
  },
  users: {
    where: { role: "ADMIN" },
    take: 1,
    select: { id: true, name: true, email: true, isActive: true },
  },
  _count: { select: { branches: true, users: true, orders: true } },
} satisfies Prisma.RestaurantSelect;

export type TenantListRow = Prisma.RestaurantGetPayload<{
  select: typeof tenantListSelect;
}>;

/** All tenants, newest first, optionally filtered by name/slug/owner email. */
export async function listTenants(query?: string): Promise<TenantListRow[]> {
  const q = (query ?? "").trim();
  const where: Prisma.RestaurantWhereInput | undefined = q
    ? {
        OR: [
          { name: { contains: q } },
          { slug: { contains: q } },
          { email: { contains: q } },
          { users: { some: { email: { contains: q } } } },
        ],
      }
    : undefined;

  return prisma.restaurant.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: tenantListSelect,
  });
}

/** One tenant with owner, staff, branches and revenue summary. */
export async function getTenantDetail(restaurantId: string) {
  const [restaurant, users, todayAgg, monthAgg, totalAgg] = await Promise.all([
    prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        name: true,
        slug: true,
        email: true,
        phone: true,
        address: true,
        isActive: true,
        createdAt: true,
        subscription: true,
        _count: { select: { branches: true, users: true, orders: true, products: true } },
      },
    }),
    prisma.user.findMany({
      where: { restaurantId },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    }),
    prisma.order.aggregate({
      where: { restaurantId, ...REVENUE_WHERE, createdAt: { gte: startOfToday() } },
      _sum: { grandTotal: true },
    }),
    prisma.order.aggregate({
      where: { restaurantId, ...REVENUE_WHERE, createdAt: { gte: startOfMonth() } },
      _sum: { grandTotal: true },
    }),
    prisma.order.aggregate({
      where: { restaurantId, ...REVENUE_WHERE },
      _sum: { grandTotal: true },
    }),
  ]);

  if (!restaurant) return null;

  const owner = users.find((user) => user.role === "ADMIN") ?? null;

  return {
    restaurant,
    owner,
    users,
    revenue: {
      today: money(todayAgg._sum.grandTotal),
      month: money(monthAgg._sum.grandTotal),
      total: money(totalAgg._sum.grandTotal),
    },
  };
}

export interface UpdateTenantInput {
  isActive?: boolean;
  planCode?: "STARTER" | "BASIC" | "PRO" | "ENTERPRISE";
  billingCycle?: "MONTHLY" | "YEARLY";
  subscriptionStatus?: "TRIAL" | "ACTIVE" | "PAST_DUE" | "CANCELLED" | "EXPIRED";
  currentPeriodEnd?: Date | null;
}

/** Toggle a tenant and/or update its subscription. */
export async function updateTenant(
  restaurantId: string,
  input: UpdateTenantInput
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { id: true, subscription: { select: { id: true } } },
  });
  if (!restaurant) return null;

  const hasSubscriptionChange =
    input.planCode !== undefined ||
    input.billingCycle !== undefined ||
    input.subscriptionStatus !== undefined ||
    input.currentPeriodEnd !== undefined;

  return prisma.$transaction(async (tx) => {
    if (input.isActive !== undefined) {
      await tx.restaurant.update({
        where: { id: restaurantId },
        data: { isActive: input.isActive },
      });
    }

    if (hasSubscriptionChange) {
      const periodEnd =
        input.currentPeriodEnd === undefined
          ? undefined
          : input.currentPeriodEnd ?? undefined;
      await tx.restaurantSubscription.upsert({
        where: { restaurantId },
        create: {
          restaurantId,
          planCode: input.planCode ?? "STARTER",
          billingCycle: input.billingCycle ?? "MONTHLY",
          status: input.subscriptionStatus ?? "TRIAL",
          currentPeriodEnd:
            periodEnd ?? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        },
        update: {
          ...(input.planCode !== undefined ? { planCode: input.planCode } : {}),
          ...(input.billingCycle !== undefined
            ? { billingCycle: input.billingCycle }
            : {}),
          ...(input.subscriptionStatus !== undefined
            ? { status: input.subscriptionStatus }
            : {}),
          ...(periodEnd !== undefined ? { currentPeriodEnd: periodEnd } : {}),
        },
      });
    }

    return tx.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        subscription: {
          select: {
            planCode: true,
            billingCycle: true,
            status: true,
            currentPeriodEnd: true,
          },
        },
      },
    });
  });
}

/** Platform settings row, created on first read with safe defaults. */
export async function getPlatformSettings() {
  return prisma.platformSetting.upsert({
    where: { id: "platform" },
    create: { id: "platform" },
    update: {},
  });
}

export interface UpdatePlatformSettingsInput {
  appName?: string;
  tagline?: string | null;
  supportContact?: string | null;
  supportWhatsapp?: string | null;
  supportEmail?: string | null;
  registrationOpen?: boolean;
  defaultTrialDays?: number;
  maintenanceMode?: boolean;
  bankName?: string | null;
  bankAccountNumber?: string | null;
  bankAccountHolder?: string | null;
  paymentInstructions?: string | null;
}

export async function updatePlatformSettings(
  input: UpdatePlatformSettingsInput
) {
  return prisma.platformSetting.upsert({
    where: { id: "platform" },
    create: {
      id: "platform",
      appName: input.appName ?? "RestoPOS Cloud",
      tagline: input.tagline ?? null,
      supportContact: input.supportContact ?? null,
      supportWhatsapp: input.supportWhatsapp ?? null,
      supportEmail: input.supportEmail ?? null,
      registrationOpen: input.registrationOpen ?? true,
      defaultTrialDays: input.defaultTrialDays ?? 14,
      maintenanceMode: input.maintenanceMode ?? false,
      bankName: input.bankName ?? null,
      bankAccountNumber: input.bankAccountNumber ?? null,
      bankAccountHolder: input.bankAccountHolder ?? null,
      paymentInstructions: input.paymentInstructions ?? null,
    },
    update: {
      ...(input.appName !== undefined ? { appName: input.appName } : {}),
      ...(input.tagline !== undefined ? { tagline: input.tagline } : {}),
      ...(input.supportContact !== undefined
        ? { supportContact: input.supportContact }
        : {}),
      ...(input.supportWhatsapp !== undefined
        ? { supportWhatsapp: input.supportWhatsapp }
        : {}),
      ...(input.supportEmail !== undefined
        ? { supportEmail: input.supportEmail }
        : {}),
      ...(input.registrationOpen !== undefined
        ? { registrationOpen: input.registrationOpen }
        : {}),
      ...(input.defaultTrialDays !== undefined
        ? { defaultTrialDays: input.defaultTrialDays }
        : {}),
      ...(input.maintenanceMode !== undefined
        ? { maintenanceMode: input.maintenanceMode }
        : {}),
      ...(input.bankName !== undefined ? { bankName: input.bankName } : {}),
      ...(input.bankAccountNumber !== undefined
        ? { bankAccountNumber: input.bankAccountNumber }
        : {}),
      ...(input.bankAccountHolder !== undefined
        ? { bankAccountHolder: input.bankAccountHolder }
        : {}),
      ...(input.paymentInstructions !== undefined
        ? { paymentInstructions: input.paymentInstructions }
        : {}),
    },
  });
}
