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
import { APP_NAME, TRIAL_LABEL } from "@/components/landing/landing-data";
import { extractSubdomainSlug } from "@/lib/tenant-url";
import { getPublicPlans } from "@/services/saas/plan-catalog.service";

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
// ============================================================

export const metadata: Metadata = {
  title: `${APP_NAME} — Kasir, QR Order Meja & Stok Bahan Baku Resto`,
  description: `POS restoran multi-cabang dengan subdomain otomatis, pembayaran QRIS, QR self-order meja, resep & HPP, serta laporan laba rugi. ${TRIAL_LABEL} untuk akun baru.`,
};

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
  const plans = await getPublicPlans();

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <LandingNavbar />
      <main className="flex-1">
        <HeroSection />
        <FeatureSection />
        <HowItWorksSection />
        <PricingSection plans={plans} />
        <FaqSection />
      </main>
      <LandingFooter />
    </div>
  );
}
