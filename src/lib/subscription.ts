// ============================================================
// SAAS PLAN CATALOG — single source of truth for commercial rules.
//
// PURE module (no Prisma / no Node APIs) so it can be imported by the billing
// UI, the API routes and the server-side guards. Amounts are ALWAYS computed
// from here on the server — a client-supplied price is never trusted.
//
// Branch model: every plan includes ONE main branch. Paid plans can buy
// branch add-ons; the effective limit is `1 + extraBranchesCount`.
// ============================================================

export const PLAN_CODES = ["STARTER", "BASIC", "PRO", "ENTERPRISE"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const BILLING_CYCLES = ["MONTHLY", "YEARLY"] as const;
export type BillingCycleCode = (typeof BILLING_CYCLES)[number];

export const INVOICE_TYPES = ["PLAN_UPGRADE", "BRANCH_ADDON", "RENEWAL"] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];

/**
 * CENTRAL FEATURE CATALOG.
 *
 * One ordered list of every entitlement key the product understands. It is
 * the ONLY place a key/label/group is defined: the Super Admin plan editor,
 * the tenant override screen, the admin sidebar and the server guards all read
 * this list. The database stores which keys are active per plan and any tenant
 * override — code is only the seed/fallback for a key missing from an older
 * DB row.
 *
 * `core: true` marks the operational modules every plan includes by default
 * (POS, kitchen, stock, customers, delivery). They are still real keys so the
 * Super Admin can turn them off per plan/tenant; the default matrix below only
 * guarantees an existing tenant is not surprised by a lock on deploy.
 */
export const FEATURE_CATALOG = [
  {
    key: "pos",
    label: "POS Kasir & Pesanan",
    group: "Operasional",
    core: true,
    description: "Kasir, daftar pesanan, pembayaran, dan shift.",
  },
  {
    key: "kitchenDisplay",
    label: "Layar Dapur (KDS)",
    group: "Operasional",
    core: true,
    description: "Layar dapur dan alur pesanan masuk.",
  },
  {
    key: "stockManagement",
    label: "Stok & Bahan Baku",
    group: "Operasional",
    core: true,
    description: "Stok produk, bahan baku, dan pergerakan stok.",
  },
  {
    key: "delivery",
    label: "Delivery & Integrasi Kurir",
    group: "Operasional",
    core: true,
    description: "Pengaturan kurir, dispatch, dan pelacakan pengiriman.",
  },
  {
    key: "customers",
    label: "Data Pelanggan",
    group: "Operasional",
    core: true,
    description: "Buku pelanggan, riwayat, dan pencarian pelanggan.",
  },
  {
    key: "qrOrder",
    label: "QR Self-Order Meja",
    group: "Operasional",
    core: false,
    description: "QR meja untuk pemesanan mandiri pelanggan.",
  },
  {
    key: "floorLayout",
    label: "Floor Layout",
    group: "Operasional",
    core: false,
    description: "Denah meja per cabang.",
  },
  {
    key: "reservations",
    label: "Reservasi Meja",
    group: "Operasional",
    core: false,
    description: "Reservasi meja dan ketersediaan.",
  },
  {
    key: "attendancePin",
    label: "Absensi PIN Staf",
    group: "Operasional",
    // Core so every existing tenant keeps clocking in after deploy; the
    // platform can still FORCE_OFF per plan/tenant.
    core: true,
    description: "Absen masuk/pulang staf dengan PIN per cabang.",
  },
  {
    key: "attendanceFace",
    label: "Absensi Wajah (segera hadir)",
    group: "Operasional",
    // Deliberately in NO plan by default: the slot exists so a Super Admin
    // can open it later (FORCE_ON), but biometrics are not live yet.
    core: false,
    description:
      "Slot absensi biometrik wajah; terkunci sampai verifikasi dan consent siap.",
  },
  {
    key: "recipeHpp",
    label: "Resep (BOM) & HPP Otomatis (WAC)",
    group: "Menu & Bahan",
    core: false,
    description: "Resep, bill of materials, dan HPP otomatis.",
  },
  {
    key: "purchasing",
    label: "Purchasing & Supplier",
    group: "Menu & Bahan",
    core: false,
    description: "Pembelian bahan, pemasok, dan penerimaan barang.",
  },
  {
    key: "accountingPl",
    label: "Akuntansi & Laporan Laba Rugi",
    group: "Keuangan",
    core: false,
    description: "Laba rugi, buku kas, dan pengeluaran.",
  },
  {
    key: "payroll",
    label: "Payroll & Gaji Staf",
    group: "Keuangan",
    core: false,
    description:
      "Hitung gaji staf dari rekap absensi. Tanpa pajak, BPJS, atau transfer otomatis.",
  },
  {
    key: "whatsappNotif",
    label: "Notifikasi WhatsApp",
    group: "Pemasaran",
    core: false,
    description: "Notifikasi pesanan dan reservasi via WhatsApp.",
  },
  {
    key: "multiOutletReport",
    label: "Laporan Konsolidasi Multi-Cabang",
    group: "Laporan",
    core: false,
    description: "Laporan gabungan seluruh cabang.",
  },
  {
    key: "customBranding",
    label: "Custom Branding (Warna/Logo)",
    group: "Pengaturan",
    core: false,
    description: "Warna dan logo toko sendiri.",
  },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  group: string;
  core: boolean;
  description: string;
}>;

export type PlanFeatureKey = (typeof FEATURE_CATALOG)[number]["key"];

export const PLAN_FEATURE_KEYS: readonly PlanFeatureKey[] = FEATURE_CATALOG.map(
  ({ key }) => key
);

export const CORE_FEATURE_KEYS: readonly PlanFeatureKey[] = FEATURE_CATALOG.filter(
  ({ core }) => core
).map(({ key }) => key);

/** Feature keys with human labels (used by guards' errors + every UI). */
export const PLAN_FEATURES: ReadonlyArray<{
  key: PlanFeatureKey;
  label: string;
  group: string;
  description: string;
}> = FEATURE_CATALOG.map(({ key, label, group, description }) => ({
  key,
  label,
  group,
  description,
}));

export function isPlanFeatureKey(value: unknown): value is PlanFeatureKey {
  return (
    typeof value === "string" &&
    (PLAN_FEATURE_KEYS as readonly string[]).includes(value)
  );
}

export function planFeatureLabel(key: string): string {
  const feature = FEATURE_CATALOG.find((item) => item.key === key);
  return feature?.label ?? key;
}

/**
 * Harga coret (compare-at price) — DISPLAY ONLY.
 *
 * Returns `null` unless the value is a usable integer strictly greater than
 * the active price for the SAME cycle. Every surface (public pricelist, Super
 * Admin list) goes through this helper, so a malformed or lower-than-active
 * value can never render a misleading strikethrough. It is never an input to
 * checkout/invoice/proration: those always read `monthlyPrice`/`yearlyPrice`.
 */
export function usableStrikePrice(
  strike: number | null | undefined,
  activePrice: number
): number | null {
  if (strike === null || strike === undefined) return null;
  if (!Number.isFinite(strike) || !Number.isFinite(activePrice)) return null;
  if (strike <= 0 || strike <= activePrice) return null;
  return Math.round(strike);
}

/** Every plan bundles exactly ONE branch; extra outlets are paid add-ons. */
export const INCLUDED_BRANCHES = 1;

export const STARTER_TRIAL_DAYS = 14;
export const STARTER_MONTHLY_ORDER_LIMIT = 150;
export const MAX_ADDON_BRANCHES_PER_INVOICE = 10;

type FeatureSet = Record<PlanFeatureKey, boolean>;

function features(enabled: readonly PlanFeatureKey[]): FeatureSet {
  const set = new Set<PlanFeatureKey>(enabled);
  return Object.fromEntries(
    PLAN_FEATURES.map(({ key }) => [key, set.has(key)])
  ) as FeatureSet;
}

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  tagline: string;
  /** Rupiah, integer. 0 for the free trial plan. */
  monthlyPrice: number;
  yearlyPrice: number;
  /** Rupiah per extra branch, per cycle. 0 when add-ons are not sold. */
  addonBranchMonthly: number;
  addonBranchYearly: number;
  canBuyBranchAddon: boolean;
  /** null = unlimited */
  maxTransactionsPerMonth: number | null;
  /** null = unlimited */
  maxStaff: number | null;
  features: FeatureSet;
  highlights: string[];
}

export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  STARTER: {
    code: "STARTER",
    name: "Starter",
    tagline: "Free trial 14 hari untuk mencoba seluruh alur operasional dasar.",
    monthlyPrice: 0,
    yearlyPrice: 0,
    addonBranchMonthly: 0,
    addonBranchYearly: 0,
    canBuyBranchAddon: false,
    maxTransactionsPerMonth: STARTER_MONTHLY_ORDER_LIMIT,
    maxStaff: 2,
    features: features(CORE_FEATURE_KEYS),
    highlights: [
      "1 cabang utama",
      "150 transaksi/bulan",
      "Maks. 2 akun staf",
      "POS Kasir & QRIS/VA iPaymu",
      "Shift & Buku Kas",
      "Stok produk dasar",
    ],
  },
  BASIC: {
    code: "BASIC",
    name: "Basic",
    tagline: "Operasional harian tanpa batas transaksi.",
    monthlyPrice: 99_000,
    yearlyPrice: 990_000,
    addonBranchMonthly: 59_000,
    addonBranchYearly: 590_000,
    canBuyBranchAddon: true,
    maxTransactionsPerMonth: null,
    maxStaff: 5,
    features: features(CORE_FEATURE_KEYS),
    highlights: [
      "1 cabang utama (+ Add-On cabang)",
      "Transaksi unlimited",
      "Maks. 5 akun staf",
      "Semua fitur Starter",
      "Laporan penjualan lengkap & export CSV",
    ],
  },
  PRO: {
    code: "PRO",
    name: "Pro",
    tagline: "Paket terlaris untuk kafe dengan dapur & meja sendiri.",
    monthlyPrice: 169_000,
    yearlyPrice: 1_690_000,
    addonBranchMonthly: 89_000,
    addonBranchYearly: 890_000,
    canBuyBranchAddon: true,
    maxTransactionsPerMonth: null,
    maxStaff: null,
    features: features([
      ...CORE_FEATURE_KEYS,
      "qrOrder",
      "floorLayout",
      "recipeHpp",
      "purchasing",
      "accountingPl",
      "payroll",
      "reservations",
      "whatsappNotif",
    ]),
    highlights: [
      "1 cabang utama (+ Add-On cabang)",
      "Transaksi & staf unlimited",
      "Semua fitur Basic",
      "QR self-order meja & floor layout",
      "Resep (BOM) & HPP otomatis (WAC)",
      "Purchasing & supplier",
      "Laporan P&L & menu engineering",
      "Reservasi meja & notifikasi WhatsApp",
    ],
  },
  ENTERPRISE: {
    code: "ENTERPRISE",
    name: "Enterprise",
    tagline: "Kontrol penuh multi-cabang dengan branding sendiri.",
    monthlyPrice: 249_000,
    yearlyPrice: 2_490_000,
    addonBranchMonthly: 119_000,
    addonBranchYearly: 1_190_000,
    canBuyBranchAddon: true,
    maxTransactionsPerMonth: null,
    maxStaff: null,
    // Every key EXCEPT the face slot: biometrics stay locked until a Super
    // Admin explicitly opens them (FORCE_ON), even on the top plan.
    features: features(
      PLAN_FEATURE_KEYS.filter((key) => key !== "attendanceFace")
    ),
    highlights: [
      "1 cabang utama (+ Add-On cabang)",
      "Transaksi & staf unlimited",
      "Semua fitur Pro",
      "Laporan konsolidasi multi-cabang",
      "Custom branding warna & logo penuh",
    ],
  },
};

export const PLAN_ORDER: readonly PlanCode[] = PLAN_CODES;

export function isPlanCode(value: unknown): value is PlanCode {
  return (
    typeof value === "string" &&
    (PLAN_CODES as readonly string[]).includes(value)
  );
}

export function isBillingCycle(value: unknown): value is BillingCycleCode {
  return (
    typeof value === "string" &&
    (BILLING_CYCLES as readonly string[]).includes(value)
  );
}

export function getPlan(code: PlanCode): PlanDefinition {
  return PLAN_CATALOG[code];
}

export function planHasFeature(
  code: PlanCode,
  feature: PlanFeatureKey
): boolean {
  return PLAN_CATALOG[code].features[feature] === true;
}

/** Cheapest plan that includes `feature` (null = no plan sells it). */
export function minimumPlanForFeature(
  feature: PlanFeatureKey
): PlanCode | null {
  for (const code of PLAN_ORDER) {
    if (PLAN_CATALOG[code].features[feature]) return code;
  }
  return null;
}

export function planPrice(code: PlanCode, cycle: BillingCycleCode): number {
  const plan = PLAN_CATALOG[code];
  return cycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;
}

export function addonBranchPrice(
  code: PlanCode,
  cycle: BillingCycleCode
): number {
  const plan = PLAN_CATALOG[code];
  return cycle === "YEARLY"
    ? plan.addonBranchYearly
    : plan.addonBranchMonthly;
}

/**
 * Server-authoritative invoice amount.
 *
 * PLAN_UPGRADE / RENEWAL → price of `planCode` for the cycle.
 * BRANCH_ADDON           → add-on price of the CURRENT plan × quantity
 *                          (`planCode` is the current plan in that case).
 */
export function computeCheckoutAmount(input: {
  type: InvoiceType;
  planCode: PlanCode;
  billingCycle: BillingCycleCode;
  addonBranchesQty?: number;
}): number {
  if (input.type === "BRANCH_ADDON") {
    const qty = Math.max(1, Math.trunc(input.addonBranchesQty ?? 1));
    return addonBranchPrice(input.planCode, input.billingCycle) * qty;
  }
  return planPrice(input.planCode, input.billingCycle);
}

/**
 * Effective branch quota for a subscription row.
 * Always `1 bundled branch + PAID add-ons`; no plan tier changes this.
 */
export function branchQuota(extraBranchesCount: number): number {
  return INCLUDED_BRANCHES + Math.max(0, extraBranchesCount);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/** Whole days left until `end` (0 when already past). */
export function daysRemaining(end: Date, now: Date = new Date()): number {
  const diff = end.getTime() - now.getTime();
  return diff <= 0 ? 0 : Math.ceil(diff / (24 * 60 * 60 * 1000));
}
