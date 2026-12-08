import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import FeatureSection from "@/components/landing/feature-section";
import FaqSection from "@/components/landing/faq-section";
import HeroSection from "@/components/landing/hero-section";
import HowItWorksSection from "@/components/landing/how-it-works-section";
import LandingFooter from "@/components/landing/landing-footer";
import LandingNavbar from "@/components/landing/landing-navbar";
import PricingSection from "@/components/landing/pricing-section";
import HardwareAddonsSection from "@/components/landing/hardware-addons-section";
import { extractSubdomainSlug } from "@/lib/tenant-url";
import { getPublicPlatformSettings } from "@/lib/platform-settings";
import { getPublicPlans } from "@/services/saas/plan-catalog.service";
import { getPublicHardwareAddons } from "@/services/saas/hardware-addon.service";

// ============================================================
// "/" — TWO different pages, chosen by the request HOST.
//
//   <ROOT_DOMAIN>/           → this SaaS marketing landing page.
//   <slug>.<ROOT_DOMAIN>/    → the tenant's PUBLIC catalogue.
//
// `src/middleware.ts` rewrites the tenant case to `/menu` internally, so the
// URL stays `/` and the `(customer)` storefront layout renders. The host check
// at the bottom of this component is a safety net for a request that reaches
// this page anyway (e.g. the middleware matcher was bypassed): the SaaS
// landing must NEVER be what a customer sees on a merchant subdomain.
//
// Only the host is read here — no cookies, no searchParams — so the landing
// still renders without any customer/session data.
//
// Brand, tagline, help contacts, registration switch and trial length all come
// from PlatformSetting (/super-admin/settings), never from hardcoded copy.
// ============================================================

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();
  const trial =
    settings.defaultTrialDays > 0
      ? ` Gratis coba ${settings.defaultTrialDays} hari untuk akun baru.`
      : "";

  // The slogan is optional (Super Admin may clear it), so never leave a
  // dangling space in the description.
  const description = [
    settings.tagline,
    "POS restoran multi-cabang dengan subdomain otomatis, pembayaran QRIS, QR self-order meja, resep & HPP, serta laporan laba rugi.",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    title: `${settings.appName} — Kasir, QR Order Meja & Stok Bahan Baku Resto`,
    description: `${description}${trial}`,
  };
}

export default async function HomePage() {
  const headerList = await headers();
  const host =
    headerList.get("x-forwarded-host") ?? headerList.get("host") ?? null;
  const tenantSlug = extractSubdomainSlug(
    host,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );

  if (tenantSlug) {
    // Merchant host → its storefront (same component the middleware rewrite
    // targets). Unknown/inactive slugs render the friendly not-found page
    // from `/menu`.
    redirect("/menu");
  }

  // Prices come from the DB catalog managed in /super-admin/pricing/plans;
  // `getPublicPlans` falls back to the static defaults if the DB is
  // unreachable, so this page never renders without a price list.
  const [plans, settings, hardwareAddons] = await Promise.all([
    getPublicPlans(),
    getPublicPlatformSettings(),
    // Catalog add-on hardware: active rows only, already ordered by
    // sortOrder ASC, createdAt ASC. Sold separately from the subscription.
    getPublicHardwareAddons(),
  ]);

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF7F2]">
      <LandingNavbar settings={settings} />
      <main className="flex-1">
        <HeroSection settings={settings} />
        <FeatureSection />
        <HowItWorksSection />
        <PricingSection
          plans={plans}
          registrationOpen={settings.registrationOpen}
          trialDays={settings.defaultTrialDays}
        />
        <HardwareAddonsSection addons={hardwareAddons} />
        <FaqSection />
      </main>
      <LandingFooter settings={settings} />
    </div>
  );
}
