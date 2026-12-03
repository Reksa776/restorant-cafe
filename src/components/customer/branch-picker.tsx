"use client";

import {
  Check,
  ChevronRight,
  Loader2,
  MapPin,
  Navigation,
  RotateCw,
  Store,
  Table2,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { PublicBranch } from "@/hooks/use-customer-branches";

// ============================================================
// Customer branch UI — Warm Editorial Luxury.
//
// 1. CustomerBranchBar: a slim strip at the top of the storefront /
//    checkout showing WHERE the order comes from, with "Ganti".
//    A QR-table visit renders the locked variant instead.
// 2. BranchSheet: the bottom-sheet picker (name, full address,
//    open status, map link). Returns the picked branch to its owner;
//    it never writes the cart or the branch context itself.
// 3. BranchChangeDialog: friendly confirmation when a non-empty
//    cart moves to another outlet (stock/prices follow the new branch).
// ============================================================

const CARD =
  "rounded-2xl border border-[#E6DFD3] bg-[#FFFDF9] shadow-[0_1px_2px_rgba(31,27,24,0.04)]";

function mapUrl(branch: PublicBranch): string | null {
  if (branch.latitude === null || branch.longitude === null) return null;
  return `https://www.google.com/maps/search/?api=1&query=${branch.latitude},${branch.longitude}`;
}

export function CustomerBranchBar({
  branch,
  fallbackName,
  tableNumber,
  tableBranchName,
  onOpen,
  className = "",
}: {
  /** Currently selected outlet (null = nothing chosen yet). */
  branch?: PublicBranch | null;
  /** Name from the persisted branch context (shown until the list loads). */
  fallbackName?: string | null;
  /** QR-table visit: branch is locked, no picker. */
  tableNumber?: number | null;
  tableBranchName?: string | null;
  onOpen?: () => void;
  className?: string;
}) {
  const locked = Boolean(tableNumber);

  return (
    <div
      className={`${CARD} flex items-center gap-3 px-3.5 py-2.5 ${className}`}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3EBDD] text-[#8A6A3B]">
        {locked ? (
          <Table2 className="h-4 w-4" />
        ) : (
          <Store className="h-4 w-4" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#9A8C7A]">
          {locked ? `Meja ${tableNumber}` : "Pesan dari cabang"}
        </p>
        <p className="truncate font-serif text-[15px] font-semibold text-[#1F1B18]">
          {locked
            ? tableBranchName || "Cabang restoran"
            : branch?.name || fallbackName || "Cabang belum dipilih"}
        </p>
        {!locked && branch?.address && (
          <p className="mt-0.5 line-clamp-1 text-[11px] leading-relaxed text-[#7A7066]">
            {branch.address}
          </p>
        )}
      </div>

      {locked ? (
        <span className="shrink-0 rounded-full bg-[#F3EBDD] px-2.5 py-1 text-[10px] font-semibold text-[#8A6A3B]">
          Terkunci
        </span>
      ) : branch ? (
        <button
          type="button"
          onClick={onOpen}
          className="shrink-0 rounded-full border border-[#D8C9AE] px-3 py-1 text-[11px] font-semibold text-[#8A6A3B] transition-colors hover:bg-[#F7F0E4]"
        >
          Ganti
        </button>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          className="shrink-0 inline-flex items-center gap-1 rounded-full bg-[#1F1B18] px-3 py-1.5 text-[11px] font-semibold text-[#FAF7F2] transition-colors hover:bg-[#1F1B18]/90"
        >
          Pilih
          <ChevronRight className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function BranchSheet({
  open,
  onOpenChange,
  branches,
  isLoading,
  errorMessage,
  onRetry,
  selectedBranchCode,
  onSelect,
  required = false,
  title = "Pilih cabang",
  description = "Pilih cabang tempat Anda ingin memesan. Daftar menu, stok, dan harga akan mengikuti cabang ini.",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branches: PublicBranch[];
  isLoading?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  selectedBranchCode?: string | null;
  onSelect: (branch: PublicBranch) => void;
  /** true = the customer has no branch yet; the sheet cannot be dismissed. */
  required?: boolean;
  title?: string;
  description?: string;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        // First-time visitors must pick an outlet; never let a stray
        // backdrop tap leave them ordering from an unknown branch.
        if (!next && required) return;
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={!required}
        className="max-h-[88vh] overflow-y-auto rounded-t-3xl border-[#E6DFD3] bg-[#FAF7F2] p-0"
      >
        <SheetHeader className="border-b border-[#E6DFD3]/70 px-5 pb-3 pt-4 text-left">
          <SheetTitle className="font-serif text-xl font-semibold text-[#1F1B18]">
            {title}
          </SheetTitle>
          <SheetDescription className="text-xs leading-relaxed text-[#7A7066]">
            {description}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-2.5 px-4 pb-6 pt-4">
          {isLoading && (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-[#8B8175]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <p className="text-xs">Memuat daftar cabang…</p>
            </div>
          )}

          {!isLoading && errorMessage && (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-[#E6DFD3] bg-white px-4 py-8 text-center">
              <p className="text-sm text-[#5C5348]">{errorMessage}</p>
              {onRetry && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onRetry}
                  className="gap-1.5"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Coba lagi
                </Button>
              )}
            </div>
          )}

          {!isLoading && !errorMessage && branches.length === 0 && (
            <p className="py-8 text-center text-sm text-[#7A7066]">
              Belum ada cabang yang aktif saat ini.
            </p>
          )}

          {!isLoading &&
            !errorMessage &&
            branches.map((branch) => {
              const selected = branch.code === selectedBranchCode;
              const maps = mapUrl(branch);
              return (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => onSelect(branch)}
                  aria-pressed={selected}
                  className={`w-full rounded-2xl border p-3.5 text-left transition-colors ${
                    selected
                      ? "border-[#B08D57] bg-[#F7F0E4]"
                      : "border-[#E6DFD3] bg-white hover:border-[#C5A46D]"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-serif text-[15px] font-semibold text-[#1F1B18]">
                          {branch.name}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          Buka
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-[#A69B8E]">
                        Kode {branch.code}
                      </p>

                      <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-[#7A7066]">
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
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        selected
                          ? "border-[#B08D57] bg-[#B08D57] text-white"
                          : "border-[#D8C9AE] text-transparent"
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                  </div>
                </button>
              );
            })}

          {required && (
            <p className="pt-1 text-center text-[11px] text-[#9A8C7A]">
              Pilih salah satu cabang untuk mulai memesan.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function BranchChangeDialog({
  open,
  onOpenChange,
  branchName,
  itemCount,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchName: string;
  itemCount: number;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] rounded-2xl border-[#E6DFD3] bg-[#FAF7F2] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-serif text-lg text-[#1F1B18]">
            Pindah ke {branchName}?
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-[#7A7066]">
            Keranjang Anda berisi {itemCount} item. Setelah pindah cabang,
            daftar menu, stok, dan harga akan mengikuti {branchName}. Menu yang
            tidak tersedia di cabang tersebut akan dihapus dari keranjang, dan
            jumlah yang melebihi stok akan disesuaikan.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Tetap di cabang ini
          </Button>
          <Button type="button" onClick={onConfirm}>
            Ya, pindah cabang
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
