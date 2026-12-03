import { redirect } from "next/navigation";
import LandingFooter from "@/components/landing/landing-footer";
import LandingNavbar from "@/components/landing/landing-navbar";
import { getHostBrand } from "@/lib/host-brand";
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
  // Legal documents are PLATFORM pages (they name the operating company and
  // the platform brand). On a store subdomain they are out of place, so the
  // visitor is sent back to that store's own storefront instead of ever
  // seeing the Super Admin appName on the store's host.
  const brand = await getHostBrand();
  if (!brand.isRootDomain) redirect("/");

  const settings = await getPublicPlatformSettings();

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF7F2]">
      <LandingNavbar settings={settings} />
      <main className="flex-1">{children}</main>
      <LandingFooter settings={settings} />
    </div>
  );
}
