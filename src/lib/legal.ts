// ============================================================
// LEGAL & BUSINESS IDENTITY — single source for /terms, /privacy,
// /refund-policy, the landing footer and the register consent line.
//
// PURE module (no Prisma / no server-only imports) so both the server legal
// pages and client components (the register form) can import it.
//
// IMPORTANT (KYC): the fallback values below are deliberate PLACEHOLDERS, not
// invented legal data. Fill them from the company's NIB/OSS and Duitku
// merchant form before submitting the account:
//   BUSINESS_LEGAL_NAME
//   BUSINESS_ADDRESS
//   BUSINESS_PHONE
//   BUSINESS_SUPPORT_EMAIL
//   BUSINESS_SUPPORT_WHATSAPP
//
// These are SERVER-side runtime values because the landing/legal pages are
// dynamic; changing them on the VPS does not require a rebuild. The legacy
// NEXT_PUBLIC_BUSINESS_* names are still accepted as a fallback for older
// deployments. Support email/WhatsApp saved in /super-admin/settings
// (PlatformSetting) take precedence in the UI.
// ============================================================

function clean(value: string | undefined | null): string {
  return (value ?? "").trim();
}

function readIdentityEnv(runtimeName: string, publicName: string): string {
  return clean(process.env[runtimeName]) || clean(process.env[publicName]);
}

const PLACEHOLDERS = {
  legalName: "[ISI NAMA BADAN USAHA SESUAI NIB/OSS]",
  address: "[ISI ALAMAT USAHA TERDAFTAR SESUAI NIB/OSS]",
  phone: "[ISI NOMOR WHATSAPP USAHA]",
  supportEmail: "[ISI EMAIL SUPPORT RESMI]",
  supportWhatsapp: "[ISI NOMOR WHATSAPP SUPPORT]",
} as const;

/** Registered legal entity operating the platform. */
export const BUSINESS_LEGAL_NAME =
  readIdentityEnv("BUSINESS_LEGAL_NAME", "NEXT_PUBLIC_BUSINESS_LEGAL_NAME") ||
  PLACEHOLDERS.legalName;

/** Registered business address shown on every legal page and the footer. */
export const BUSINESS_ADDRESS =
  readIdentityEnv("BUSINESS_ADDRESS", "NEXT_PUBLIC_BUSINESS_ADDRESS") ||
  PLACEHOLDERS.address;

/** Official business phone (display form, not the wa.me link). */
export const BUSINESS_PHONE =
  readIdentityEnv("BUSINESS_PHONE", "NEXT_PUBLIC_BUSINESS_PHONE") ||
  PLACEHOLDERS.phone;

/** Official support email fallback when PlatformSetting has no value. */
export const BUSINESS_SUPPORT_EMAIL =
  readIdentityEnv(
    "BUSINESS_SUPPORT_EMAIL",
    "NEXT_PUBLIC_BUSINESS_SUPPORT_EMAIL"
  ) || PLACEHOLDERS.supportEmail;

/** Official support WhatsApp fallback when PlatformSetting has no value. */
export const BUSINESS_SUPPORT_WHATSAPP =
  readIdentityEnv(
    "BUSINESS_SUPPORT_WHATSAPP",
    "NEXT_PUBLIC_BUSINESS_SUPPORT_WHATSAPP"
  ) || PLACEHOLDERS.supportWhatsapp;

/** One object for KYC checklists / Duitku forms to compare against. */
export const BUSINESS_IDENTITY = {
  legalName: BUSINESS_LEGAL_NAME,
  address: BUSINESS_ADDRESS,
  phone: BUSINESS_PHONE,
  supportEmail: BUSINESS_SUPPORT_EMAIL,
  supportWhatsapp: BUSINESS_SUPPORT_WHATSAPP,
} as const;

/** Date the three legal documents were last revised (Bahasa Indonesia). */
export const LEGAL_LAST_UPDATED = "6 Desember 2026";

export interface LegalLink {
  href: string;
  label: string;
}

/** Public legal documents — linked from the footer, register and each page. */
export const LEGAL_LINKS: readonly LegalLink[] = [
  { href: "/terms", label: "Syarat & Ketentuan" },
  { href: "/privacy", label: "Kebijakan Privasi" },
  { href: "/refund-policy", label: "Kebijakan Refund & Pembatalan" },
];
