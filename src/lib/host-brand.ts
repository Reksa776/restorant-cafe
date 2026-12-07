import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getPublicPlatformSettings } from "@/lib/platform-settings";
import { extractSubdomainSlug, normalizeRequestHost } from "@/lib/tenant-url";

// ============================================================
// HOST BRAND — which name belongs to the current host?
//
//   ROOT_DOMAIN                  → PlatformSetting.appName + tagline
//                                  (/super-admin/settings).
//   <slug>.<ROOT_DOMAIN>         → the OWNER's Restaurant.name. The platform
//                                  brand must never leak onto a store host,
//                                  so this branch never falls back to appName.
//
// Used by server layouts to build <title>/description for the storefront,
// store login, cashier/kitchen and the owner dashboard.
// ============================================================

export interface HostBrand {
  /** true only on the platform root domain (e.g. resto.demosolusisejalan.my.id). */
  isRootDomain: boolean;
  /** Tenant slug when the request is on a store subdomain. */
  slug: string | null;
  /** Brand to render: appName on the root domain, restaurant.name on a store. */
  name: string;
  /** Supporting sentence for metadata. */
  tagline: string;
  /** Logo to render: platform logo on the root domain, store logo on a tenant. */
  logoUrl: string | null;
  /**
   * Platform logo upload timestamp (ms) — favicon cache-buster on the root,
   * and the platform-favicon fallback stamp on a tenant without its own logo.
   */
  logoVersion: number | null;
}

export async function getHostBrand(): Promise<HostBrand> {
  const settings = await getPublicPlatformSettings();
  const headerList = await headers();
  // Behind Nginx the original host (including `<slug>.tersaji.id`) only lives
  // in `x-forwarded-host`; `host` is often the upstream 127.0.0.1:3000. Prefer
  // the forwarded header, ignore an empty one, and normalize case/port before
  // resolving the tenant slug (the app's HostBrand brand check depends on it).
  const host =
    normalizeRequestHost(headerList.get("x-forwarded-host")) ||
    normalizeRequestHost(headerList.get("host")) ||
    null;
  const slug = extractSubdomainSlug(host, process.env.NEXT_PUBLIC_ROOT_DOMAIN);

  if (!slug) {
    return {
      isRootDomain: true,
      slug: null,
      name: settings.appName,
      tagline: settings.tagline,
      logoUrl: settings.logoUrl,
      logoVersion: settings.logoVersion,
    };
  }

  try {
    const tenant = await prisma.restaurant.findFirst({
      where: { slug, isActive: true },
      select: {
        name: true,
        settings: { select: { logoUrl: true } },
      },
    });

    if (!tenant) {
      // Unknown/inactive store host: a neutral message, never the platform brand.
      return {
        isRootDomain: false,
        slug,
        name: "Toko Tidak Ditemukan",
        tagline: "Alamat toko belum terdaftar atau sudah tidak aktif.",
        logoUrl: null,
        // Still expose the platform stamp: the browser tab must show the
        // platform brand, not the Next.js fallback triangle.
        logoVersion: settings.logoVersion,
      };
    }

    return {
      isRootDomain: false,
      slug,
      name: tenant.name,
      tagline: `Menu, pesanan, dan reservasi online ${tenant.name}.`,
      logoUrl: tenant.settings?.logoUrl ?? null,
      // Tenant has no logo of its own → resolvePlatformFavicon uses this stamp
      // to serve the platform logo through /api/platform/favicon.
      logoVersion: settings.logoVersion,
    };
  } catch (error) {
    console.error("getHostBrand fallback:", error);
    return {
      isRootDomain: false,
      slug,
      name: slug,
      tagline: "Menu, pesanan, dan reservasi online.",
      logoUrl: null,
      logoVersion: settings.logoVersion,
    };
  }
}
