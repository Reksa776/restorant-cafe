import type { Metadata } from "next";
import { getPublicPlatformSettings } from "@/lib/platform-settings";
import SuperAdminShell from "./_components/super-admin-shell";

// The client shell reads the same PlatformSetting through
// `usePublicPlatformSettings`, so the brand and this <title> always match.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: `${settings.appName} · Pengelola Aplikasi`,
    description: `Pengelola aplikasi ${settings.appName} — pantau toko, langganan, dan pengaturan platform.`,
  };
}

export default async function SuperAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Hand the server-read values to the shell so the sidebar brand is correct
  // on the very first paint (no fallback flash). A settings save then pushes
  // the new value through `applyPublicPlatformSettings`.
  const settings = await getPublicPlatformSettings();

  return (
    <SuperAdminShell initialSettings={settings}>{children}</SuperAdminShell>
  );
}
