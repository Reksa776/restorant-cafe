import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  Building2,
  Calculator,
  CalendarDays,
  CreditCard,
  QrCode,
  Receipt,
  Store,
} from "lucide-react";
import { STARTER_TRIAL_DAYS } from "@/lib/subscription";

// ============================================================
// SAAS LANDING — shared copy/derived data.
//
// Commercial numbers are NEVER duplicated here: prices, limits and add-on
// prices are read from PLAN_CATALOG (src/lib/subscription.ts), the same module
// /admin/billing uses. The feature showcase itself is plan-agnostic: it sells
// the product's operational value, not plan tiers.
// ============================================================

// Brand name is NEVER read from a constant here: it comes from
// PlatformSetting (`appName`) in every server page and from
// `usePublicPlatformSettings()` in client components.
const rawRootDomain = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "")
  .trim()
  .replace(/^[a-z]+:\/\//i, "")
  .replace(/\/+$/, "");
/** Root domain used in the hero's example storefront address. */
export const ROOT_DOMAIN = rawRootDomain || "domainlo.com";

/** Example tenant address shown above the fold. */
export const EXAMPLE_STOREFRONT = `kopisenja.${ROOT_DOMAIN}`;

/** Seeded demo tenant (prisma/seed.ts) — lets prospects browse a real menu. */
export const DEMO_STORE_PATH = "/r/demo-resto";

/** Trial length comes from the billing catalog. */
export const TRIAL_LABEL = `Free Trial ${STARTER_TRIAL_DAYS} hari`;
export const TRIAL_CTA = `Coba Gratis ${STARTER_TRIAL_DAYS} Hari`;

/** `99000` → `Rp99.000` (same format as /admin/billing). */
export function formatRupiah(value: number): string {
  return `Rp${Number(value || 0).toLocaleString("id-ID")}`;
}

/** Compact form for the add-on summary (`59000` → `Rp59rb`). */
export function formatRupiahShort(value: number): string {
  if (value >= 1_000_000) {
    return `Rp${(value / 1_000_000).toLocaleString("id-ID", {
      maximumFractionDigits: 2,
    })}jt`;
  }
  if (value >= 1_000) return `Rp${Math.round(value / 1_000)}rb`;
  return formatRupiah(value);
}

export interface LandingFeature {
  title: string;
  description: string;
  icon: LucideIcon;
}

export const LANDING_FEATURES: LandingFeature[] = [
  {
    title: "Kasir Cepat & Manajemen Shift",
    description:
      "Layani makan di tempat, bawa pulang, dan pesanan antar dari satu layar sentuh. Buka-tutup shift, catat kas awal dan akhir, lalu cetak struk langsung dari browser.",
    icon: Receipt,
  },
  {
    title: "Pembayaran QRIS & Transfer Bank Otomatis",
    description:
      "Pelanggan membayar dengan QRIS atau nomor virtual account. Status pembayaran terkonfirmasi sendiri, jadi kasir tidak perlu mengecek mutasi satu per satu.",
    icon: CreditCard,
  },
  {
    title: "Pesan Sendiri dari Meja lewat QR",
    description:
      "Tempel QR di tiap meja, pelanggan memesan langsung dari ponselnya. Pesanan masuk ke dapur seketika, dan denah meja bisa Anda atur sesuai layout resto.",
    icon: QrCode,
  },
  {
    title: "Website Pemesanan Toko",
    description:
      "Resto Anda punya alamat online sendiri, misalnya kopisenja.domainlo.com, siap dibagikan ke pelanggan tanpa biaya hosting tambahan.",
    icon: Store,
  },
  {
    title: "Resep & Modal Bahan Otomatis",
    description:
      "Hubungkan tiap menu dengan resepnya. Stok bahan baku berkurang sendiri setiap ada penjualan, dan modal per porsi dihitung otomatis dari harga rata-rata.",
    icon: Calculator,
  },
  {
    title: "Laporan Laba Rugi & Analisis Menu",
    description:
      "Ketahui menu mana yang paling menguntungkan, berapa biaya bahan dan operasional, serta laba bersih tiap periode—bukan sekadar angka penjualan.",
    icon: BarChart3,
  },
  {
    title: "Reservasi Meja & Konfirmasi WhatsApp",
    description:
      "Terima reservasi meja dan kirim konfirmasi serta pengingat ke pelanggan lewat WhatsApp secara otomatis, tanpa membalas chat satu per satu.",
    icon: CalendarDays,
  },
  {
    title: "Kelola Banyak Cabang",
    description:
      "Tambahkan cabang kapan saja, bandingkan performa antar-outlet, dan pantau laporan gabungan semua cabang dalam satu layar.",
    icon: Building2,
  },
];

