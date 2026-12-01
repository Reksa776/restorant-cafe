import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "sonner";
import { getPublicPlatformSettings } from "@/lib/platform-settings";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Toaster position="top-right" richColors />
      </body>
    </html>
  );
}
