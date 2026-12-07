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
  // The uploaded logo is expected to be a transparent WORDMARK: the brand name
  // is already inside the image, so the text beside it must not be rendered a
  // second time. Without a logo the icon + appName lockup stays as fallback.

  return (
    <header className="sticky top-0 z-50 border-b border-[#E6DFD3]/80 bg-[#FAF7F2]/85 backdrop-blur-md">
      <div className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <Link
          href="/"
          aria-label={settings.appName}
          className="flex min-w-0 items-center gap-3"
        >
          {settings.logoUrl ? (
            // Platform wordmark uploaded in /super-admin/settings. Plain <img>:
            // the URL is a dynamic route whose bytes may come from S3. No
            // background/padding: a transparent PNG/WebP must blend into the
            // header exactly as exported.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={settings.logoUrl}
              alt={settings.appName}
              className="h-9 w-auto max-w-[10rem] shrink-0 object-contain sm:max-w-[13rem]"
            />
          ) : (
            <>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#231E1A] text-[#F4EFE6]">
                <UtensilsCrossed className="h-4 w-4" />
              </span>
              <span className="truncate font-serif text-xl font-semibold tracking-[-0.01em] text-[#1F1B18]">
                {settings.appName}
              </span>
            </>
          )}
        </Link>

        <nav className="hidden items-center gap-8 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-[13px] font-medium tracking-wide text-[#574F48] transition-colors hover:text-[#1F1B18]"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {/* Plain <a>, NOT <Link>: the App Router client cache can hold a
              `/login` RSC payload that was produced while the session cookie
              was still valid (i.e. a redirect to /admin/dashboard). A hard
              navigation always re-asks the server, which is the only place
              that may decide whether a session is valid. */}
          <a
            href="/login"
            data-no-prefetch
            className="rounded-full px-3 py-2 text-[13px] font-semibold text-[#574F48] transition-colors hover:bg-[#F4EFE6] hover:text-[#1F1B18]"
          >
            Masuk
          </a>
          {settings.registrationOpen ? (
            <Link
              href="/register"
              className="rounded-full bg-[#231E1A] px-4 py-2 text-[13px] font-semibold text-[#FAF7F2] transition-colors hover:bg-[#362F29]"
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
              className="cursor-not-allowed rounded-full bg-[#E6DFD3] px-4 py-2 text-[13px] font-semibold text-[#8B8175]"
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
