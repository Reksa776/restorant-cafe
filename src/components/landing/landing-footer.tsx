import Link from "next/link";
import { Mail, MapPin, MessageCircle, UtensilsCrossed } from "lucide-react";
import {
  buildSupportEmailUrl,
  buildWhatsappUrl,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";
import {
  BUSINESS_ADDRESS,
  BUSINESS_LEGAL_NAME,
  BUSINESS_SUPPORT_EMAIL,
  BUSINESS_SUPPORT_WHATSAPP,
  LEGAL_LINKS,
} from "@/lib/legal";
import { DEMO_STORE_PATH, EXAMPLE_STOREFRONT, ROOT_DOMAIN } from "./landing-data";

const PRODUCT_LINKS = [
  { href: "#fitur", label: "Fitur Unggulan" },
  { href: "#cara-kerja", label: "Cara Kerja" },
  { href: "#harga", label: "Harga Paket" },
  { href: "#faq", label: "FAQ" },
];

const ACCOUNT_LINKS = [
  { href: "/register", label: "Daftar Gratis" },
  { href: "/login", label: "Masuk" },
  { href: DEMO_STORE_PATH, label: "Lihat Demo Toko" },
];

/**
 * Marketing footer with the required quick links.
 *
 * Brand, tagline and the help channels are read from PlatformSetting, so the
 * footer always matches `/super-admin/settings`. The legal links and business
 * identity come from `src/lib/legal.ts` and are shown prominently — payment
 * gateway KYC reviews look for them at the bottom of the landing page.
 */
export default function LandingFooter({
  settings,
}: {
  settings: PublicPlatformSettings;
}) {
  const trialDays = settings.defaultTrialDays;
  // Transparent wordmark: the brand name lives inside the image, so no text
  // is rendered next to it. Keep icon + appName as the no-logo fallback.
  const hasLogo = Boolean(settings.logoUrl);
  const whatsappUrl = buildWhatsappUrl(
    settings.supportWhatsapp,
    `Halo Admin ${settings.appName}, saya butuh bantuan.`
  );
  const emailUrl = buildSupportEmailUrl(settings.supportEmail);
  // Never invent a contact. A saved PlatformSetting wins; otherwise show the
  // centralized KYC placeholder so the operator can see what must be filled.
  const displayEmail = settings.supportEmail ?? BUSINESS_SUPPORT_EMAIL;
  const displayWhatsapp =
    settings.supportWhatsapp ?? BUSINESS_SUPPORT_WHATSAPP;

  return (
    <footer className="relative overflow-hidden bg-[#1F1B18] text-[#B3A79A]">
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#C5A46D]/60 to-transparent"
      />
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <div className="flex items-center gap-3">
              {hasLogo ? (
                // Transparent wordmark on the footer's own background — no
                // card, border or padding that would break the transparency.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={settings.logoUrl ?? undefined}
                  alt={settings.appName}
                  className="h-9 w-auto max-w-[11rem] shrink-0 object-contain sm:max-w-[13rem]"
                />
              ) : (
                <>
                  <span className="grid h-10 w-10 place-items-center rounded-full border border-[#C5A46D]/40 bg-[#231E1A] text-[#C5A46D]">
                    <UtensilsCrossed className="h-4 w-4" />
                  </span>
                  <span className="font-serif text-xl font-semibold text-[#FAF7F2]">
                    {settings.appName}
                  </span>
                </>
              )}
            </div>
            {settings.tagline || trialDays > 0 ? (
              <p className="mt-4 max-w-sm whitespace-normal break-words text-sm leading-[1.85]">
                {settings.tagline}
                {trialDays > 0
                  ? `${settings.tagline ? " " : ""}Gratis coba ${trialDays} hari untuk setiap akun baru.`
                  : ""}
              </p>
            ) : null}
            <p className="mt-4 text-xs">
              Toko online resto Anda:{" "}
              <span className="font-mono text-[#C5A46D]">
                {EXAMPLE_STOREFRONT}
              </span>
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C5A46D]/30 bg-[#C5A46D]/10 px-3.5 py-1.5 text-xs font-medium text-[#E0C9A4] transition-colors hover:bg-[#C5A46D]/20"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp Bantuan
                </a>
              ) : null}
              {emailUrl ? (
                <a
                  href={emailUrl}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#FAF7F2]/15 bg-[#FAF7F2]/5 px-3.5 py-1.5 text-xs font-medium text-[#E8E0D5] transition-colors hover:bg-[#FAF7F2]/10"
                >
                  <Mail className="h-3.5 w-3.5" />
                  {settings.supportEmail}
                </a>
              ) : null}
            </div>
          </div>

          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C5A46D]">
              Produk
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {PRODUCT_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="transition-colors hover:text-[#FAF7F2]"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C5A46D]">
              Akun
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {ACCOUNT_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="transition-colors hover:text-[#FAF7F2]"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C5A46D]">
              Legal
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {LEGAL_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="transition-colors hover:text-[#FAF7F2]"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* ============ Kantor & kontak resmi (KYC) ============ */}
        <div className="mt-12 grid gap-6 border-t border-[#FAF7F2]/10 pt-7 sm:grid-cols-3">
          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C5A46D]">
              Alamat Usaha
            </h3>
            <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
              <span>
                <span className="text-[#E8E0D5]">{BUSINESS_LEGAL_NAME}</span>
                <br />
                {BUSINESS_ADDRESS}
              </span>
            </p>
          </div>

          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C5A46D]">
              Email Bantuan
            </h3>
            <p className="mt-2 text-xs leading-relaxed">
              {emailUrl ? (
                <a
                  href={emailUrl}
                  className="inline-flex items-center gap-2 text-[#E8E0D5] transition-colors hover:text-[#C5A46D]"
                >
                  <Mail className="h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
                  {settings.supportEmail}
                </a>
              ) : (
                <span className="font-mono text-[11px] text-[#E8E0D5]">
                  {displayEmail}
                </span>
              )}
              <span className="mt-1 block text-[#8B8175]">
                Dibalas pada hari kerja 09.00–17.00 WIB.
              </span>
            </p>
          </div>

          <div>
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C5A46D]">
              WhatsApp Resmi
            </h3>
            <p className="mt-2 text-xs leading-relaxed">
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-[#E8E0D5] transition-colors hover:text-[#C5A46D]"
                >
                  <MessageCircle className="h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
                  {settings.supportWhatsapp}
                </a>
              ) : (
                <span className="font-mono text-[11px] text-[#E8E0D5]">
                  {displayWhatsapp}
                </span>
              )}
              <span className="mt-1 block text-[#8B8175]">
                Layanan pelanggan &amp; verifikasi pembayaran.
              </span>
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-4 border-t border-[#FAF7F2]/10 pt-6 text-[11px] sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {BUSINESS_LEGAL_NAME}. Seluruh hak
            dilindungi.
          </p>
          <nav aria-label="Dokumen legal" className="flex flex-wrap gap-x-4 gap-y-2">
            {LEGAL_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="transition-colors hover:text-[#FAF7F2]"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <p className="hidden lg:block">
            Subdomain merchant:{" "}
            <span className="font-mono text-[#8B8175]">
              &lt;namakafe&gt;.{ROOT_DOMAIN}
            </span>
          </p>
        </div>
      </div>
    </footer>
  );
}
