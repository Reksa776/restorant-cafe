import type { Metadata } from "next";
import { getHostBrand } from "@/lib/host-brand";

// The page is a client shell, so without this Next would prerender the title
// once at build time and keep the old brand after a rename in
// /super-admin/settings. The owner dashboard is session-scoped anyway.
export const dynamic = "force-dynamic";

// The dashboard page is a client component, so its <title> is produced here.
// Root domain → platform appName; store subdomain → Restaurant.name.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getHostBrand();

  return {
    title: `Ringkasan Hari Ini · ${brand.name}`,
    description: brand.tagline
      ? `${brand.name} — ${brand.tagline}`
      : brand.name,
  };
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
