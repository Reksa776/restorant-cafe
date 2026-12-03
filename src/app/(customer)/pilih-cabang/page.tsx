"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  Check,
  ChevronRight,
  Loader2,
  MapPin,
  Navigation,
  RotateCw,
} from "lucide-react";
import api from "@/lib/axios";
import { useCart } from "@/hooks/use-cart";
import { useBranding } from "@/hooks/use-branding";
import { toast } from "sonner";
import {
  useCustomerBranches,
  type PublicBranch,
} from "@/hooks/use-customer-branches";
import { BranchChangeDialog } from "@/components/customer/branch-picker";
import { reconcileCartWithBranch } from "@/lib/customer-branch";

// ============================================================
// /pilih-cabang — customer branch selector (mobile-first).
//
// Flow: "/" routes here when there is no valid customer branch
// context (or the saved one failed server validation). The user
// picks a branch → saved as customer_branch_context → /menu.
//
// Single-outlet tenants never see this list: the one active branch
// is selected automatically and the customer lands straight on the
// menu. The server re-validates the branch on every order; this
// page only stores the selection (never drives authorization).
// ============================================================

function mapUrl(branch: PublicBranch): string | null {
  if (branch.latitude === null || branch.longitude === null) return null;
  return `https://www.google.com/maps/search/?api=1&query=${branch.latitude},${branch.longitude}`;
}

export default function PilihCabangPage() {
  const router = useRouter();
  const {
    isHydrated,
    tableContext,
    customerBranch,
    setCustomerBranch,
    restaurantId,
    items,
    replaceCartItems,
  } = useCart();
  const { applyBranding } = useBranding();
  const { branches, restaurant, isLoading, errorMessage, reload } =
    useCustomerBranches(restaurantId);
  const [pendingBranch, setPendingBranch] = useState<PublicBranch | null>(null);
  const brandingAppliedRef = useRef(false);
  const autoSelectedRef = useRef(false);

  // Defensive: if the customer arrived here WITH a QR table context, the
  // table already resolves restaurant + branch — skip the selector entirely
  // (consistent with the "/" routing decision).
  useEffect(() => {
    if (!isHydrated) return;
    if (tableContext) {
      router.replace("/menu");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHydrated, tableContext]);

  // Apply the tenant's website branding as soon as the branch response
  // lands (the first screen of a visit, so the theme must already match).
  useEffect(() => {
    if (!restaurant?.branding || brandingAppliedRef.current) return;
    brandingAppliedRef.current = true;
    const branding = restaurant.branding;
    const timer = setTimeout(() => {
      applyBranding({
        siteName: branding.siteName,
        logoUrl: branding.logoUrl,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        accentColor: branding.accentColor,
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [restaurant, applyBranding]);

  // ONE active branch → select it automatically. No list, no extra tap.
  useEffect(() => {
    if (!isHydrated || tableContext || autoSelectedRef.current) return;
    if (branches.length !== 1) return;

    const only = branches[0];
    const rid = restaurant?.id ?? restaurantId ?? null;
    if (!rid) return;
    if (customerBranch?.branchId === only.id) {
      router.replace("/menu");
      return;
    }

    autoSelectedRef.current = true;
    const timer = setTimeout(() => {
      setCustomerBranch({
        restaurantId: rid,
        branchId: only.id,
        branchCode: only.code,
        branchName: only.name,
      });
      toast.success(`Cabang ${only.name} dipilih otomatis.`);
      router.replace("/menu");
    }, 0);
    return () => clearTimeout(timer);
  }, [
    isHydrated,
    tableContext,
    branches,
    restaurant?.id,
    restaurantId,
    customerBranch?.branchId,
    setCustomerBranch,
    router,
  ]);

  const commitBranch = async (branch: PublicBranch) => {
    const rid = restaurant?.id ?? restaurantId ?? "";
    if (!rid) {
      toast.error("Gagal menyimpan pilihan cabang. Silakan coba lagi.");
      return;
    }

    // A filled cart follows the new outlet: prices & stock are per branch,
    // so repricing here avoids showing the old outlet's prices at checkout.
    if (items.length > 0) {
      try {
        const res = await api.get("/public/menu", {
          params: { restaurantId: rid, branchCode: branch.code },
        });
        const result = reconcileCartWithBranch(
          items,
          res.data?.data?.products ?? []
        );
        replaceCartItems(result.items);
        if (result.removed.length > 0) {
          toast.warning(
            `Keranjang disesuaikan: ${result.removed.join(", ")} tidak tersedia di ${branch.name}.`
          );
        }
      } catch {
        // Advisory only — checkout re-validates stock and price server-side.
      }
    }

    setCustomerBranch({
      restaurantId: rid,
      branchId: branch.id,
      branchCode: branch.code,
      branchName: branch.name,
    });
    toast.success(`Memesan dari ${branch.name}.`);
    router.push("/menu");
  };

  const handleSelect = (branch: PublicBranch) => {
    if (customerBranch?.branchId === branch.id) {
      router.push("/menu");
      return;
    }
    if (items.length > 0) {
      setPendingBranch(branch);
      return;
    }
    void commitBranch(branch);
  };

  const showList = !isLoading && !errorMessage && branches.length > 1;

  return (
    <div className="flex min-h-[70vh] flex-col">
      <div className="pt-6 pb-2 text-center">
        <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full border border-[#E6DFD3] bg-[#F3EBDD]">
          <Building2 className="h-5 w-5 text-[#8A6A3B]" />
        </div>
        <h1 className="font-serif text-2xl font-semibold tracking-[-0.01em] text-[#1F1B18]">
          Pilih Cabang
        </h1>
        <p className="mx-auto mt-1 max-w-sm px-2 text-sm leading-relaxed text-[#7A7066]">
          Dari cabang mana Anda ingin memesan? Menu, stok, dan harga akan
          mengikuti cabang yang Anda pilih.
        </p>
      </div>

      <div className="mt-5 min-w-0 space-y-3">
        {isLoading && (
          <div className="flex flex-col items-center justify-center py-16 text-[#8B8175]">
            <Loader2 className="mb-2 h-6 w-6 animate-spin" />
            <p className="text-sm">Memuat daftar cabang…</p>
          </div>
        )}

        {!isLoading && errorMessage && (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
            <p className="text-sm text-[#5C5348]">{errorMessage}</p>
            <button
              type="button"
              onClick={reload}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D8C9AE] bg-white px-4 py-2 text-sm font-medium text-[#8A6A3B] transition-colors hover:bg-[#F7F0E4]"
            >
              <RotateCw className="h-4 w-4" />
              Coba Lagi
            </button>
          </div>
        )}

        {!isLoading && !errorMessage && branches.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <p className="text-sm font-medium text-[#5C5348]">
              Belum ada cabang yang aktif.
            </p>
            <p className="mt-1 max-w-xs text-xs text-[#8B8175]">
              Restoran ini belum membuka cabang yang bisa menerima pesanan.
            </p>
          </div>
        )}

        {branches.length === 1 && !isLoading && !errorMessage && (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <Loader2 className="h-5 w-5 animate-spin text-[#8B8175]" />
            <p className="text-sm text-[#7A7066]">
              Menyiapkan {branches[0].name}…
            </p>
          </div>
        )}

        {showList && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {branches.map((branch) => {
              const selected = customerBranch?.branchId === branch.id;
              const maps = mapUrl(branch);
              return (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => handleSelect(branch)}
                  aria-pressed={selected}
                  className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                    selected
                      ? "border-[#B08D57] bg-[#F7F0E4]"
                      : "border-[#E6DFD3] bg-white hover:border-[#C5A46D] hover:bg-[#FFFDF9]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-serif text-base font-semibold text-[#1F1B18]">
                          {branch.name}
                        </h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          Buka
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-[#A69B8E]">
                        Kode {branch.code}
                      </p>
                      <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-[#7A7066]">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0">
                          {branch.address || "Alamat cabang belum diisi"}
                        </span>
                      </p>
                      {maps && (
                        <a
                          href={maps}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(event) => event.stopPropagation()}
                          className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#8A6A3B] underline-offset-2 hover:underline"
                        >
                          <Navigation className="h-3 w-3" />
                          Lihat peta
                        </a>
                      )}
                    </div>

                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${
                        selected
                          ? "border-[#B08D57] bg-[#B08D57] text-white"
                          : "border-[#D8C9AE] bg-white text-[#8A6A3B]"
                      }`}
                    >
                      {selected ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <BranchChangeDialog
        open={pendingBranch !== null}
        onOpenChange={(open) => {
          if (!open) setPendingBranch(null);
        }}
        branchName={pendingBranch?.name ?? ""}
        itemCount={items.length}
        onConfirm={() => {
          const branch = pendingBranch;
          setPendingBranch(null);
          if (branch) void commitBranch(branch);
        }}
      />
    </div>
  );
}
