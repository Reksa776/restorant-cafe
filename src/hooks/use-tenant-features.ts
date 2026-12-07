"use client";

import { useEffect, useState } from "react";
import type { PlanFeatureKey } from "@/lib/subscription";

// ============================================================
// READ-ONLY tenant entitlement for the admin shell.
//
// The server (/api/admin/features) is the only decision maker; this hook just
// renders that decision in the sidebar/page gate. On a transient error it
// FAILS OPEN (menu visible) because the API guards still enforce the rule —
// hiding the whole app during a network blip would be worse than a 403 link.
// ============================================================

export interface TenantFeatureRow {
  key: PlanFeatureKey;
  label: string;
  group: string;
  description: string;
  enabled: boolean;
  planIncluded: boolean;
  overrideMode: "INHERIT" | "FORCE_ON" | "FORCE_OFF";
  source: "PLAN" | "OVERRIDE" | "SUBSCRIPTION";
  reason: string | null;
}

export interface TenantBranchQuotaView {
  includedBranches: number;
  activeAddons: number;
  limit: number;
  addonBranchMonthly: number;
  addonBranchYearly: number;
  canBuyAddon: boolean;
}

interface TenantFeaturePayload {
  role: string;
  subscription: {
    planCode: string;
    planName: string;
    status: string;
    usable: boolean;
    branchLimit: number;
  };
  features: TenantFeatureRow[];
  branchQuota: TenantBranchQuotaView;
}

export function useTenantFeatures() {
  const [data, setData] = useState<TenantFeaturePayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/admin/features", {
          cache: "no-store",
          credentials: "include",
        });
        const payload = (await response.json().catch(() => null)) as {
          success?: boolean;
          data?: TenantFeaturePayload;
        } | null;
        if (cancelled) return;
        if (!response.ok || !payload?.success || !payload.data) {
          setError("Status fitur tidak dapat dimuat.");
          return;
        }
        setData(payload.data);
      } catch {
        if (!cancelled) setError("Status fitur tidak dapat dimuat.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const enabledByKey = new Map(
    (data?.features ?? []).map(
      (feature) => [feature.key, feature.enabled] as const
    )
  );

  return {
    data,
    isLoading,
    error,
    /** Fail-open while loading/after an error; the API guard is authoritative. */
    isFeatureEnabled: (key: PlanFeatureKey): boolean =>
      enabledByKey.get(key) ?? true,
    feature: (key: PlanFeatureKey): TenantFeatureRow | undefined =>
      data?.features.find((item) => item.key === key),
    branchQuota: data?.branchQuota ?? null,
  };
}
