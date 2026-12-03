"use client";

import { useEffect, useState } from "react";
import { extractSubdomainSlug } from "@/lib/tenant-url";

// ============================================================
// useHostScope — which host is this browser tab on?
//
//   "root"    → ROOT_DOMAIN (owner portal, /admin/**, /super-admin/**)
//   "store"   → <slug>.ROOT_DOMAIN (the owner's own storefront + staff portal)
//   "unknown" → before the browser host is readable (SSR / first paint)
//
// The admin shell uses this to decide WHICH brand belongs in the sidebar and
// <title>: the platform `appName` on the root domain, or the owner's
// `restaurant.name` on a store subdomain. Purely host-based — no DB access —
// so it is safe in any client component.
// ============================================================

export type HostScopeKind = "unknown" | "root" | "store";

export interface HostScope {
  kind: HostScopeKind;
  /** Tenant slug when on a store subdomain (`null` on the root domain). */
  slug: string | null;
}

export function useHostScope(): HostScope {
  const [scope, setScope] = useState<HostScope>({ kind: "unknown", slug: null });

  useEffect(() => {
    const slug = extractSubdomainSlug(
      window.location.host,
      process.env.NEXT_PUBLIC_ROOT_DOMAIN
    );
    setScope({ kind: slug ? "store" : "root", slug });
  }, []);

  return scope;
}
