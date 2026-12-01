import Link from "next/link";
import { UtensilsCrossed } from "lucide-react";
import type { PublicPlatformSettings } from "@/lib/platform-settings.shared";

const NAV_LINKS = [
  { href: "#fitur", label: "Fitur Unggulan" },
  { href: "#cara-kerja", label: "Cara Kerja" },
  { href: "#harga", label: "Harga Paket" },
  { href: "#faq", label: "FAQ" },
];

/**
 * Sticky marketing navbar.
 *
 * Intentionally a SERVER component (no mobile drawer JS): the anchor links are
 * hidden on small screens and only the two action buttons remain.
 *
 * Brand and CTA copy come from PlatformSetting (`/super-admin/settings`), so
 * renaming the app or closing registration updates this bar immediately.
 */
export default function LandingNavbar({
  settings,
}: {
  settings: PublicPlatformSettings;
}) {
  const trialDays = settings.defaultTrialDays;
  const ctaLabel =
    trialDays > 0 ? `Coba Gratis ${trialDays} Hari` : "Daftar Gratis";

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-slate-900 text-white">
            <UtensilsCrossed className="h-5 w-5" />
          </span>
          <span className="truncate text-base font-bold tracking-tight text-slate-900 sm:text-lg">
            {settings.appName}
          </span>
        </Link>

        <nav className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {/* Plain <a>, NOT <Link>: the App Router client cache can hold a
              `/login` RSC payload that was produced while the session cookie
              was still valid (i.e. a redirect to /admin/dashboard). A hard
              navigation always re-asks the server, which is the only place
              that may decide whether a session is valid. */}
          <a
            href="/login"
            data-no-prefetch
            className="rounded-full px-3 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Masuk
          </a>
          {settings.registrationOpen ? (
            <Link
              href="/register"
              className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800"
            >
              <span className="hidden sm:inline">{ctaLabel}</span>
              <span className="sm:hidden">
                {trialDays > 0 ? "Coba Gratis" : "Daftar"}
              </span>
            </Link>
          ) : (
            <span
              aria-disabled="true"
              title="Pendaftaran toko baru sementara ditutup"
              className="cursor-not-allowed rounded-full bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-500"
            >
              <span className="hidden sm:inline">Pendaftaran Ditutup</span>
              <span className="sm:hidden">Tutup</span>
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
