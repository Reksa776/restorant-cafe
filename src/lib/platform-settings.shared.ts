// ============================================================
// PLATFORM SETTINGS — shared (client-safe) shape.
//
// This module MUST stay free of server-only imports so client components
// (`/login`, the admin shell, the landing pricing toggle) can import the type,
// the fallback values and the contact-link helpers without pulling Prisma into
// the browser bundle.
//
// The database read lives in `src/lib/platform-settings.ts`
// (`getPublicPlatformSettings`), which re-exports everything from here.
// ============================================================

export interface PublicPlatformSettings {
  /** Nama aplikasi (brand pusat). */
  appName: string;
  /**
   * Logo aplikasi platform yang siap dipakai (sudah memuat `?v=` cache-buster),
   * atau null bila belum di-upload. Hanya ADA di host platform; subdomain toko
   * tetap memakai logo tenant dari RestaurantSettings.
   */
  logoUrl: string | null;
  /** Timestamp upload logo (ms) untuk cache-busting metadata/favicon. */
  logoVersion: number | null;
  /** Slogan/subjudul pendukung. */
  tagline: string;
  /** Nomor WhatsApp bantuan apa adanya (null = belum diisi). */
  supportWhatsapp: string | null;
  /** Email bantuan (null = belum diisi). */
  supportEmail: string | null;
  /** false = pendaftaran toko baru ditutup sementara. */
  registrationOpen: boolean;
  /** Masa coba gratis (hari); 0 = tidak menampilkan info trial. */
  defaultTrialDays: number;
  /** Mode perawatan platform. */
  maintenanceMode: boolean;
}

const ENV_APP_NAME = (process.env.NEXT_PUBLIC_APP_NAME ?? "").trim();

export const DEFAULT_PLATFORM_TAGLINE =
  "Kasir, QR order meja, stok bahan baku, dan laporan resto dalam satu aplikasi.";

export const DEFAULT_TRIAL_DAYS = 14;

/**
 * Values used when the `platformsetting` row is empty or the database cannot be
 * reached — the UI must never render a blank brand or an empty contact area.
 */
export const DEFAULT_PUBLIC_PLATFORM_SETTINGS: PublicPlatformSettings = {
  appName: ENV_APP_NAME || "SAJI",
  logoUrl: null,
  logoVersion: null,
  tagline: DEFAULT_PLATFORM_TAGLINE,
  supportWhatsapp: null,
  supportEmail: null,
  registrationOpen: true,
  defaultTrialDays: DEFAULT_TRIAL_DAYS,
  maintenanceMode: false,
};

/**
 * Normalises a human-typed WhatsApp number to the digits `wa.me` expects.
 * `0812-3456-7890` → `6281234567890`, `+62 812 3456 7890` → `6281234567890`.
 */
export function normalizeWhatsappNumber(
  value: string | null | undefined
): string | null {
  if (!value) return null;
  const digits = value.replace(/[^\d]/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("620")) return `62${digits.slice(3)}`;
  return digits;
}

/** `https://wa.me/628…?text=…` or null when no usable number is configured. */
export function buildWhatsappUrl(
  value: string | null | undefined,
  message?: string
): string | null {
  const number = normalizeWhatsappNumber(value);
  if (!number) return null;
  const query = message ? `?text=${encodeURIComponent(message)}` : "";
  return `https://wa.me/${number}${query}`;
}

/** `mailto:` link for the help email, or null when it is not configured. */
export function buildSupportEmailUrl(
  value: string | null | undefined
): string | null {
  const email = (value ?? "").trim();
  if (!email) return null;
  return `mailto:${email}`;
}
