// ============================================================
// LEGAL & BUSINESS IDENTITY — single source for /terms, /privacy,
// /refund-policy, the landing footer and the register consent line.
//
// PURE module (no Prisma / no server-only imports) so both the server legal
// pages and client components (the register form) can import it.
//
// IMPORTANT (KYC): the values below are the operator identity that payment
// gateways (Duitku / Midtrans / Xendit) verify against the company's legal
// documents. Override them in the deployment environment with the REAL
// registered entity name, business address and official phone number:
//   NEXT_PUBLIC_BUSINESS_LEGAL_NAME
//   NEXT_PUBLIC_BUSINESS_ADDRESS
//   NEXT_PUBLIC_BUSINESS_PHONE
// Brand name, support email and support WhatsApp always come from
// PlatformSetting (`/super-admin/settings`), never from this file.
// ============================================================

function clean(value: string | undefined | null): string {
  return (value ?? "").trim();
}

/** Registered legal entity operating the platform. */
export const BUSINESS_LEGAL_NAME =
  clean(process.env.NEXT_PUBLIC_BUSINESS_LEGAL_NAME) ||
  "PT Rasa Nusantara Digital";

/** Registered business address shown on every legal page and the footer. */
export const BUSINESS_ADDRESS =
  clean(process.env.NEXT_PUBLIC_BUSINESS_ADDRESS) ||
  "Jl. Letjen S. Parman No. 28, Kel. Tanjung Duren Utara, Kec. Grogol Petamburan, Jakarta Barat 11470";

/** Official business phone (display form, not the wa.me link). */
export const BUSINESS_PHONE =
  clean(process.env.NEXT_PUBLIC_BUSINESS_PHONE) || "+62 812-9000-1234";

/** Date the three legal documents were last revised (Bahasa Indonesia). */
export const LEGAL_LAST_UPDATED = "2 Desember 2026";

export interface LegalLink {
  href: string;
  label: string;
}

/** Public legal documents — linked from the footer, register and each page. */
export const LEGAL_LINKS: readonly LegalLink[] = [
  { href: "/terms", label: "Syarat & Ketentuan" },
  { href: "/privacy", label: "Kebijakan Privasi" },
  { href: "/refund-policy", label: "Kebijakan Pengembalian Dana" },
];
