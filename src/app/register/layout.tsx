import { redirect } from "next/navigation";
import { getHostBrand } from "@/lib/host-brand";

// Merchant registration belongs to the PLATFORM root domain (it creates a new
// store). On an existing store's subdomain it would render the platform brand,
// so that host is sent to its own storefront instead.
export const dynamic = "force-dynamic";

export default async function RegisterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const brand = await getHostBrand();
  if (!brand.isRootDomain) redirect("/");

  return children;
}
