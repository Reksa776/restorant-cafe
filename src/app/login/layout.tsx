import type { Metadata } from "next";
import { getHostBrand } from "@/lib/host-brand";

// `/login` itself is a client page (host + role are only known in the browser),
// so its <title> is produced here. Root domain → platform appName; store
// subdomain → the owner's Restaurant.name (never the Super Admin brand).
// Force-dynamic keeps the title in sync with /super-admin/settings instead of
// baking it at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getHostBrand();

  return {
    title: brand.isRootDomain
      ? `Masuk · ${brand.name}`
      : `Masuk Staf · ${brand.name}`,
    description: brand.tagline
      ? `${brand.name} — ${brand.tagline}`
      : brand.name,
  };
}

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
