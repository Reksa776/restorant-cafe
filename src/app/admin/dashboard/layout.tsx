import type { Metadata } from "next";
import { getPublicPlatformSettings } from "@/lib/platform-settings";

// The page is a client shell, so without this Next would prerender the title
// once at build time and keep the old brand after a rename in
// /super-admin/settings. The owner dashboard is session-scoped anyway.
export const dynamic = "force-dynamic";

// The dashboard page is a client component, so its <title> is produced here
// from PlatformSetting. Owners see the application brand, never a generic
// hardcoded title.
export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: `Ringkasan Hari Ini · ${settings.appName}`,
    description: `${settings.appName} — ${settings.tagline}`,
  };
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
