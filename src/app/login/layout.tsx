import type { Metadata } from "next";
import { getPublicPlatformSettings } from "@/lib/platform-settings";

// `/login` itself is a client page (host + role are only known in the browser),
// so its <title> is produced here from PlatformSetting. Force-dynamic keeps the
// title in sync with /super-admin/settings instead of baking it at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: `Masuk · ${settings.appName}`,
    description: `${settings.appName} — ${settings.tagline}`,
  };
}

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
