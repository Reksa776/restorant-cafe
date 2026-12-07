import type { Metadata } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "sonner";
import { getHostBrand } from "@/lib/host-brand";
import { resolvePlatformFavicon } from "@/lib/platform-logo";

/**
 * Editorial typography pairing:
 *  - Cormorant Garamond : judul halaman, nama brand, angka sorotan.
 *  - Plus Jakarta Sans : teks UI, tabel, tombol, form (paling mudah dibaca).
 *  - Geist Mono        : struk, kode, alamat toko.
 */
const cormorant = Cormorant_Garamond({
  variable: "--font-cormorant",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  display: "swap",
});

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Every route in this app is tenant/host aware: the root metadata below reads
 * the `Host` header and queries `PlatformSetting` / `Restaurant` for the brand.
 * Declaring the whole tree dynamic here stops `next build` from attempting a
 * static prerender pass over the ~180 app pages (which, on a build machine with
 * no database, only produced `TableDoesNotExist` / `DriverAdapterError` noise
 * and a request-bound `headers()` fallback for every page).
 */
export const dynamic = "force-dynamic";

/**
 * Root <title>/description are HOST-AWARE:
 *   - root domain   → PlatformSetting.appName + tagline (Super Admin setting);
 *   - store subdomain → the owner's Restaurant.name, never the platform brand.
 * Child layouts (login, admin dashboard, /super-admin) refine the title with
 * the same host-aware helper.
 */
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getHostBrand();

  return {
    title: brand.name,
    description: brand.tagline
      ? `${brand.name} — ${brand.tagline}`
      : brand.name,
    // Favicon is HOST-AWARE:
    //   - platform root + platform logo → versioned /api/platform/favicon;
    //   - tenant with its own logo      → that tenant logo;
    //   - tenant without one            → platform favicon, then brand fallback;
    //   - root without a logo           → committed brand fallback (never the
    //                                     Next.js triangle from public/).
    // The `?v=` stamp changes on upload, so the browser picks up the new file
    // without a rebuild. `icons` is ALWAYS set explicitly: the default icon
    // lives in public/, not src/app/favicon.ico, because a file-convention
    // favicon is prepended by Next.js and overrides this metadata.
    icons: {
      icon: resolvePlatformFavicon({
        isRootDomain: brand.isRootDomain,
        logoVersion: brand.logoVersion,
        tenantLogoUrl: brand.logoUrl,
      }),
    },
  };
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="id"
      className={`${cormorant.variable} ${jakarta.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="paper-grain flex min-h-full flex-col">
        {children}
        <Toaster position="top-right" richColors />
      </body>
    </html>
  );
}
