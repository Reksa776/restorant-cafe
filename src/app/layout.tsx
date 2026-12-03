import type { Metadata } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "sonner";
import { getHostBrand } from "@/lib/host-brand";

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
