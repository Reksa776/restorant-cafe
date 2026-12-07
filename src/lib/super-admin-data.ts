import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_PUBLIC_PLATFORM_SETTINGS } from "@/lib/platform-settings.shared";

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
  city: true,
  businessType: true,
  referralSource: true,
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
  const [
    restaurant,
    users,
    todayAgg,
    monthAgg,
    totalAgg,
    lastOrderAgg,
    lastPaidOrderAgg,
    saasInvoices,
    saasTransactions,
  ] = await Promise.all([
    prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        name: true,
        slug: true,
        email: true,
        phone: true,
        address: true,
        city: true,
        businessType: true,
        referralSource: true,
        marketingNotes: true,
        marketingTags: true,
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
    // Engagement: kapan toko terakhir menerima pesanan (aktif vs pasif) dan
    // kapan terakhir benar-benar ada transaksi lunas.
    prisma.order.aggregate({
      where: { restaurantId },
      _max: { createdAt: true },
    }),
    prisma.order.aggregate({
      where: { restaurantId, ...REVENUE_WHERE },
      _max: { createdAt: true },
    }),
    prisma.saasInvoice.findMany({
      where: { restaurantId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        invoiceNumber: true,
        type: true,
        targetPlanCode: true,
        billingCycle: true,
        amount: true,
        status: true,
        paidAt: true,
        createdAt: true,
      },
    }),
    prisma.saaSSubscriptionTransaction.findMany({
      where: { restaurantId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        invoiceNumber: true,
        planName: true,
        billingCycle: true,
        amount: true,
        discountAmount: true,
        promoCode: true,
        paymentMethod: true,
        status: true,
        paidAt: true,
        periodStart: true,
        periodEnd: true,
        createdAt: true,
      },
    }),
  ]);

  if (!restaurant) return null;

  const owner = users.find((user) => user.role === "ADMIN") ?? null;

  return {
    restaurant,
    owner,
    users,
    activity: {
      branchCount: restaurant._count.branches,
      ownerCount: users.filter((user) => user.role === "ADMIN").length,
      cashierCount: users.filter((user) => user.role === "CASHIER").length,
      kitchenCount: users.filter((user) => user.role === "KITCHEN").length,
      productCount: restaurant._count.products,
      orderCount: restaurant._count.orders,
      lastOrderAt: lastOrderAgg._max.createdAt,
      lastPaidOrderAt: lastPaidOrderAgg._max.createdAt,
    },
    invoices: saasInvoices,
    transactions: saasTransactions,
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
  /** Catatan follow-up marketing; null = hapus catatan. */
  marketingNotes?: string | null;
  /** Label segmen marketing, mis. ["VIP", "Potensial Upgrade"]. */
  marketingTags?: string[];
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
  const hasMarketingChange =
    input.marketingNotes !== undefined || input.marketingTags !== undefined;

  return prisma.$transaction(async (tx) => {
    if (input.isActive !== undefined || hasMarketingChange) {
      await tx.restaurant.update({
        where: { id: restaurantId },
        data: {
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.marketingNotes !== undefined
            ? { marketingNotes: input.marketingNotes }
            : {}),
          ...(input.marketingTags !== undefined
            ? { marketingTags: input.marketingTags }
            : {}),
        },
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
  /** Storage-adapter URL of the platform logo (managed by the logo service). */
  logoUrl?: string | null;
  /** Upload/removal timestamp, used as the favicon cache-buster. */
  logoUpdatedAt?: Date | null;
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
  /** Platform-wide instant delivery switch (Super Admin only). */
  biteshipEnabled?: boolean;
  /** ALREADY encrypted by the caller (`encryptSecret`) — never plaintext. */
  biteshipApiKey?: string | null;
  /** ALREADY encrypted by the caller (`encryptSecret`) — never plaintext. */
  biteshipWebhookSecret?: string | null;
}

// ============================================================
// DATABASE MARKETING (CRM)
//
// Satu baris = satu pemilik usaha, lengkap dengan kontak WhatsApp, paket,
// status segmen, dan catatan follow-up terakhir. Dipakai oleh
// /super-admin/marketing-database dan ekspor CSV-nya.
// ============================================================

export const MARKETING_SEGMENTS = [
  { key: "all", label: "Semua Pemilik Usaha" },
  { key: "new", label: "Pendaftar Baru (7 Hari Terakhir)" },
  { key: "trial", label: "Masa Percobaan / Hampir Habis" },
  { key: "expired", label: "Sudah Kedaluwarsa (Perlu Follow-up)" },
  { key: "busy", label: "Toko Ramai (Potensial Upgrade Paket)" },
  { key: "passive", label: "Toko Pasif (Belum Ada Transaksi)" },
] as const;

export type MarketingSegmentKey =
  (typeof MARKETING_SEGMENTS)[number]["key"];

export const MARKETING_TAG_OPTIONS = [
  "Baru Daftar",
  "Masa Percobaan",
  "Aktif Berbayar",
  "Hampir Habis",
  "Pasif / Belum Input Menu",
  "Potensial Upgrade",
  "VIP",
  "Perlu Follow-up",
] as const;

export type MarketingStatusTone =
  | "emerald"
  | "amber"
  | "red"
  | "indigo"
  | "slate"
  | "violet";

/** Toko dianggap "ramai" bila >= 20 transaksi lunas dalam 30 hari terakhir. */
const BUSY_ORDER_THRESHOLD = 20;
const RECENT_WINDOW_DAYS = 30;

function isMarketingSegmentKey(value: string): value is MarketingSegmentKey {
  return MARKETING_SEGMENTS.some((segment) => segment.key === value);
}

export function parseMarketingSegment(
  value: string | null | undefined
): MarketingSegmentKey {
  return value && isMarketingSegmentKey(value) ? value : "all";
}

function jsonTags(value: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((tag): tag is string => typeof tag === "string");
}

function daysLeftUntil(date: Date | null | undefined): number | null {
  if (!date) return null;
  return Math.ceil((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}

export interface MarketingContactRow {
  id: string;
  name: string;
  slug: string;
  ownerName: string | null;
  ownerEmail: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  businessType: string | null;
  referralSource: string | null;
  planCode: string | null;
  planLabel: string;
  subscriptionStatus: string | null;
  subscriptionStatusLabel: string;
  subscriptionEndsAt: Date | null;
  daysLeft: number | null;
  createdAt: Date;
  totalOrders: number;
  recentOrders: number;
  lastOrderAt: Date | null;
  marketingNotes: string | null;
  marketingTags: string[];
  statusLabel: string;
  statusTone: MarketingStatusTone;
  isNew: boolean;
  isTrialEnding: boolean;
  isExpired: boolean;
  isBusy: boolean;
  isPassive: boolean;
}

/**
 * Ambil database kontak pemilik usaha beserta segmen siap pakai.
 * `segment` menyaring hasil; `counts` tetap dihitung dari seluruh toko agar
 * badge jumlah di setiap filter konsisten.
 */
export async function getMarketingDatabase(options?: {
  segment?: string | null;
  query?: string | null;
}) {
  const segment = parseMarketingSegment(options?.segment);
  const q = (options?.query ?? "").trim();
  const sinceRecent = new Date(
    Date.now() - RECENT_WINDOW_DAYS * 24 * 60 * 60 * 1000
  );
  const sinceNew = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const where: Prisma.RestaurantWhereInput | undefined = q
    ? {
        OR: [
          { name: { contains: q } },
          { slug: { contains: q } },
          { city: { contains: q } },
          { businessType: { contains: q } },
          { phone: { contains: q } },
          { email: { contains: q } },
          { users: { some: { name: { contains: q } } } },
          { users: { some: { email: { contains: q } } } },
        ],
      }
    : undefined;

  const [restaurants, recentGroups, lastOrderGroups] = await Promise.all([
    prisma.restaurant.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        phone: true,
        email: true,
        city: true,
        businessType: true,
        referralSource: true,
        marketingNotes: true,
        marketingTags: true,
        isActive: true,
        createdAt: true,
        users: {
          where: { role: "ADMIN" },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { name: true, email: true },
        },
        subscription: {
          select: {
            planCode: true,
            status: true,
            currentPeriodEnd: true,
          },
        },
        _count: { select: { orders: true } },
      },
    }),
    prisma.order.groupBy({
      by: ["restaurantId"],
      where: { createdAt: { gte: sinceRecent } },
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ["restaurantId"],
      _max: { createdAt: true },
    }),
  ]);

  const recentByTenant = new Map(
    recentGroups.map((group) => [group.restaurantId, group._count._all])
  );
  const lastOrderByTenant = new Map(
    lastOrderGroups.map((group) => [
      group.restaurantId,
      group._max.createdAt ?? null,
    ])
  );

  const items: MarketingContactRow[] = restaurants.map((restaurant) => {
    const owner = restaurant.users[0] ?? null;
    const subscription = restaurant.subscription;
    const totalOrders = restaurant._count.orders;
    const recentOrders = recentByTenant.get(restaurant.id) ?? 0;
    const daysLeft = daysLeftUntil(subscription?.currentPeriodEnd);
    const isExpired = Boolean(
      subscription &&
        (subscription.status === "EXPIRED" ||
          subscription.status === "CANCELLED" ||
          (daysLeft !== null && daysLeft < 0))
    );
    const isTrialEnding = Boolean(
      subscription?.status === "TRIAL" &&
        daysLeft !== null &&
        daysLeft >= 0 &&
        daysLeft <= 7
    );
    const isBusy = recentOrders >= BUSY_ORDER_THRESHOLD;
    const isPassive = totalOrders === 0;
    const isNew = restaurant.createdAt >= sinceNew;

    let statusLabel = "Aktif";
    let statusTone: MarketingStatusTone = "indigo";
    if (!restaurant.isActive) {
      statusLabel = "Toko Nonaktif";
      statusTone = "slate";
    } else if (subscription?.status === "CANCELLED") {
      statusLabel = "Langganan Dibatalkan";
      statusTone = "red";
    } else if (isExpired) {
      statusLabel = "Langganan Kedaluwarsa";
      statusTone = "red";
    } else if (isPassive) {
      statusLabel = "Belum Pernah Transaksi";
      statusTone = "amber";
    } else if (isTrialEnding) {
      statusLabel = "Masa Coba Hampir Habis";
      statusTone = "amber";
    } else if (isBusy) {
      statusLabel = "Aktif & Ramai Transaksi";
      statusTone = "emerald";
    }

    return {
      id: restaurant.id,
      name: restaurant.name,
      slug: restaurant.slug,
      ownerName: owner?.name ?? null,
      ownerEmail: owner?.email ?? null,
      phone: restaurant.phone,
      email: restaurant.email ?? owner?.email ?? null,
      city: restaurant.city,
      businessType: restaurant.businessType,
      referralSource: restaurant.referralSource,
      planCode: subscription?.planCode ?? null,
      planLabel: subscription
        ? (PLAN_LABELS[subscription.planCode] ?? subscription.planCode)
        : "Tanpa paket",
      subscriptionStatus: subscription?.status ?? null,
      subscriptionStatusLabel: subscription
        ? (SUBSCRIPTION_STATUS_LABELS[subscription.status] ??
          subscription.status)
        : "Tanpa paket",
      subscriptionEndsAt: subscription?.currentPeriodEnd ?? null,
      daysLeft,
      createdAt: restaurant.createdAt,
      totalOrders,
      recentOrders,
      lastOrderAt: lastOrderByTenant.get(restaurant.id) ?? null,
      marketingNotes: restaurant.marketingNotes,
      marketingTags: jsonTags(restaurant.marketingTags),
      statusLabel,
      statusTone,
      isNew,
      isTrialEnding,
      isExpired,
      isBusy,
      isPassive,
    };
  });

  const counts: Record<MarketingSegmentKey, number> = {
    all: items.length,
    new: items.filter((item) => item.isNew).length,
    trial: items.filter((item) => item.isTrialEnding).length,
    expired: items.filter((item) => item.isExpired).length,
    busy: items.filter((item) => item.isBusy).length,
    passive: items.filter((item) => item.isPassive).length,
  };

  const matches: Record<MarketingSegmentKey, (row: MarketingContactRow) => boolean> = {
    all: () => true,
    new: (row) => row.isNew,
    trial: (row) => row.isTrialEnding,
    expired: (row) => row.isExpired,
    busy: (row) => row.isBusy,
    passive: (row) => row.isPassive,
  };

  return {
    segment,
    counts,
    items: items.filter(matches[segment]),
  };
}

export async function updatePlatformSettings(
  input: UpdatePlatformSettingsInput
) {
  return prisma.platformSetting.upsert({
    where: { id: "platform" },
    create: {
      id: "platform",
      appName: input.appName ?? DEFAULT_PUBLIC_PLATFORM_SETTINGS.appName,
      logoUrl: input.logoUrl ?? null,
      logoUpdatedAt: input.logoUpdatedAt ?? null,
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
      biteshipEnabled: input.biteshipEnabled ?? false,
      biteshipApiKey: input.biteshipApiKey ?? null,
      biteshipWebhookSecret: input.biteshipWebhookSecret ?? null,
    },
    update: {
      ...(input.appName !== undefined ? { appName: input.appName } : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
      ...(input.logoUpdatedAt !== undefined
        ? { logoUpdatedAt: input.logoUpdatedAt }
        : {}),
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
      ...(input.biteshipEnabled !== undefined
        ? { biteshipEnabled: input.biteshipEnabled }
        : {}),
      ...(input.biteshipApiKey !== undefined
        ? { biteshipApiKey: input.biteshipApiKey }
        : {}),
      ...(input.biteshipWebhookSecret !== undefined
        ? { biteshipWebhookSecret: input.biteshipWebhookSecret }
        : {}),
    },
  });
}
