import Link from "next/link";
import { Mail, MessageCircle, UtensilsCrossed } from "lucide-react";
import {
  buildSupportEmailUrl,
  buildWhatsappUrl,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";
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
 * footer always matches `/super-admin/settings`.
 */
export default function LandingFooter({
  settings,
}: {
  settings: PublicPlatformSettings;
}) {
  const trialDays = settings.defaultTrialDays;
  const whatsappUrl = buildWhatsappUrl(
    settings.supportWhatsapp,
    `Halo Admin ${settings.appName}, saya butuh bantuan.`
  );
  const emailUrl = buildSupportEmailUrl(settings.supportEmail);
  const hasContact = Boolean(whatsappUrl || emailUrl);

  return (
    <footer className="border-t border-slate-800 bg-slate-950 text-slate-400">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-white text-slate-900">
                <UtensilsCrossed className="h-5 w-5" />
              </span>
              <span className="text-base font-bold text-white">
                {settings.appName}
              </span>
            </div>
            <p className="mt-3 max-w-sm text-sm leading-relaxed">
              {settings.tagline}
              {trialDays > 0
                ? ` Gratis coba ${trialDays} hari untuk setiap akun baru.`
                : ""}
            </p>
            <p className="mt-3 text-xs text-slate-500">
              Toko online resto Anda:{" "}
              <span className="font-mono text-slate-400">
                {EXAMPLE_STOREFRONT}
              </span>
            </p>

            {hasContact ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {whatsappUrl ? (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    WhatsApp Bantuan
                  </a>
                ) : null}
                {emailUrl ? (
                  <a
                    href={emailUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    {settings.supportEmail}
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              Produk
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              {PRODUCT_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="transition-colors hover:text-white"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              Akun
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              {ACCOUNT_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="transition-colors hover:text-white"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-2 border-t border-slate-800 pt-6 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {settings.appName}. Semua hak
            dilindungi.
          </p>
          <p className="text-slate-500">
            Subdomain merchant:{" "}
            <span className="font-mono">&lt;namakafe&gt;.{ROOT_DOMAIN}</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
