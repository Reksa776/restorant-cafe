import LandingFooter from "@/components/landing/landing-footer";
import LandingNavbar from "@/components/landing/landing-navbar";
import { getPublicPlatformSettings } from "@/lib/platform-settings";

// Public legal pages (no login). `force-dynamic` keeps the brand name, support
// email and WhatsApp in the navbar/footer in sync with /super-admin/settings
// instead of baking the build-time values into static HTML.
export const dynamic = "force-dynamic";

export default async function LegalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const settings = await getPublicPlatformSettings();

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF7F2]">
      <LandingNavbar settings={settings} />
      <main className="flex-1">{children}</main>
      <LandingFooter settings={settings} />
    </div>
  );
}
