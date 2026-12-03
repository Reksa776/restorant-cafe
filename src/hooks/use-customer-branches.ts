"use client";

import { useCallback, useEffect, useState } from "react";
import api from "@/lib/axios";

// ============================================================
// useCustomerBranches — ACTIVE branches of ONE tenant for the
// customer storefront.
//
// The API (GET /public/branches) resolves the tenant from
// restaurantId, ?slug= or the tenant cookie — the client cannot
// list another merchant's outlets. Only public-safe fields are
// returned (no staff, no settings secrets).
//
// `restaurantId` may be omitted on the very first storefront visit
// (the tenant cookie set by /r/<slug> is enough).
// ============================================================

export interface PublicBranch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean;
}

export interface PublicBranchesRestaurant {
  id: string;
  slug: string;
  name: string;
  storeUrl: string;
  branding?: {
    siteName: string;
    logoUrl: string | null;
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
  };
}

export type CustomerBranchesState = "idle" | "loading" | "success" | "error";

export function useCustomerBranches(
  restaurantId: string | null | undefined,
  enabled = true
) {
  const [branches, setBranches] = useState<PublicBranch[]>([]);
  const [restaurant, setRestaurant] =
    useState<PublicBranchesRestaurant | null>(null);
  const [state, setState] = useState<CustomerBranchesState>("idle");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    (async () => {
      setState("loading");
      setErrorMessage("");
      try {
        const res = await api.get("/public/branches", {
          params: restaurantId ? { restaurantId } : undefined,
        });
        if (cancelled) return;
        setRestaurant(
          (res.data?.data?.restaurant as PublicBranchesRestaurant) ?? null
        );
        setBranches((res.data?.data?.branches as PublicBranch[]) ?? []);
        setState("success");
      } catch (error) {
        if (cancelled) return;
        const status = (error as { response?: { status?: number } })?.response
          ?.status;
        setErrorMessage(
          status === 404
            ? "Cabang tidak ditemukan atau sudah tidak tersedia."
            : status === 429
              ? "Terlalu banyak permintaan. Coba lagi sebentar lagi."
              : "Gagal memuat daftar cabang. Periksa koneksi Anda lalu coba lagi."
        );
        setState("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [restaurantId, enabled, retryCount]);

  const reload = useCallback(() => setRetryCount((c) => c + 1), []);

  return {
    branches,
    restaurant,
    state,
    isLoading: state === "loading",
    errorMessage,
    reload,
  };
}
