import type { Metadata } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "sonner";
import { getPublicPlatformSettings } from "@/lib/platform-settings";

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
 * Root <title>/description follow PlatformSetting (`appName`, `tagline`), so a
 * rename in /super-admin/settings applies application-wide without a redeploy.
 * `getPublicPlatformSettings` never throws — it falls back to the default
 * brand if the row is missing or the DB is unreachable.
 */
export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: settings.appName,
    description: `${settings.appName} — ${settings.tagline}`,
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
