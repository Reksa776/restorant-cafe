"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Store,
  UtensilsCrossed,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  EmptyStateCard,
  FilterToolbar,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  SummaryStatGrid,
  formatRupiah,
} from "@/components/ui/saas-surface";
import { branchService, type BranchProductRow } from "@/services/branch.service";
import { useBranchContext } from "@/hooks/use-branch-context";

// ============================================================
// STOK & MENU — layar cepat untuk KASIR.
//
// Satu baris = satu menu di cabang tempat kasir bertugas:
//   • tombol − / + / input angka  → stok harian (langsung tersimpan)
//   • tombol Tersedia / Habis     → ketersediaan untuk kasir & QR pelanggan
//
// Harga jual dan hapus menu TIDAK ada di sini: keduanya wewenang pemilik
// (/admin/menu). API juga menolak perubahan harga dari akun non-ADMIN.
//
// Cabang tidak pernah dipilih bebas: `useBranchContext` hanya berisi cabang
// yang boleh diakses akun ini, dan server memvalidasi ulang setiap tulisan.
// ============================================================

const STOCK_REASON = "Penyesuaian stok harian kasir";

type Filter = "all" | "available" | "soldout";

export default function CashierMenuPage() {
  const { branchId, branches, isLoading: ctxLoading } = useBranchContext();

  const [items, setItems] = useState<BranchProductRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  // Cabang kerja: pilihan aktif, atau satu-satunya cabang milik kasir.
  const workingBranchId =
    branchId ?? (branches.length === 1 ? branches[0].id : null);
  const workingBranch =
    branches.find((b) => b.id === workingBranchId) ?? null;

  const load = useCallback(async () => {
    if (!workingBranchId) return;
    setLoading(true);
    try {
      const rows = await branchService.getBranchProducts(workingBranchId);
      setItems(rows);
      setDrafts({});
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal memuat daftar menu cabang ini");
    } finally {
      setLoading(false);
    }
  }, [workingBranchId]);

  useEffect(() => {
    if (ctxLoading) return;
    if (!workingBranchId) {
      setLoading(false);
      return;
    }
    void load();
  }, [ctxLoading, workingBranchId, load]);

  const patchItem = (productId: string, patch: Partial<BranchProductRow>) => {
    setItems((prev) =>
      prev.map((row) =>
        row.productId === productId ? { ...row, ...patch } : row
      )
    );
  };

  /** Simpan stok absolut; UI diperbarui dulu, dikembalikan bila gagal. */
  const saveStock = async (row: BranchProductRow, nextRaw: number) => {
    if (!workingBranchId) return;
    const next = Math.max(0, Math.round(nextRaw));
    if (!Number.isFinite(next) || next === row.stock) {
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[row.productId];
        return copy;
      });
      return;
    }

    const previous = row.stock;
    setSavingId(row.productId);
    patchItem(row.productId, { stock: next });
    setDrafts((prev) => {
      const copy = { ...prev };
      delete copy[row.productId];
      return copy;
    });

    try {
      const saved = await branchService.updateBranchProduct(
        workingBranchId,
        row.productId,
        { stock: next, reason: STOCK_REASON }
      );
      patchItem(row.productId, { stock: saved.stock });
    } catch (error) {
      patchItem(row.productId, { stock: previous });
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || `Gagal mengubah stok ${row.name}`);
    } finally {
      setSavingId(null);
    }
  };

  /** Tutup / buka menu untuk kasir dan QR pelanggan. */
  const toggleAvailability = async (row: BranchProductRow) => {
    if (!workingBranchId) return;
    const next = !row.isAvailable;
    setSavingId(row.productId);
    patchItem(row.productId, { isAvailable: next });
    try {
      const saved = await branchService.updateBranchProduct(
        workingBranchId,
        row.productId,
        { isAvailable: next }
      );
      patchItem(row.productId, { isAvailable: saved.isAvailable });
      toast.success(
        saved.isAvailable
          ? `${row.name} kembali tersedia`
          : `${row.name} ditandai habis`
      );
    } catch (error) {
      patchItem(row.productId, { isAvailable: row.isAvailable });
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || `Gagal mengubah ketersediaan ${row.name}`);
    } finally {
      setSavingId(null);
    }
  };

  const stats = useMemo(() => {
    const tersedia = items.filter((row) => row.isAvailable && row.stock > 0).length;
    const habis = items.filter((row) => !row.isAvailable || row.stock <= 0).length;
    return { total: items.length, tersedia, habis };
  }, [items]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items.filter((row) => {
      if (term && !row.name.toLowerCase().includes(term)) return false;
      if (filter === "available") return row.isAvailable;
      if (filter === "soldout") return !row.isAvailable;
      return true;
    });
  }, [items, query, filter]);

  if (ctxLoading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Stok & Keuangan Kasir"
        title="Stok & Menu"
        description="Tutup menu yang bahannya habis dan sesuaikan stok harian dalam satu ketukan. Perubahan langsung berlaku di kasir dan QR pesan pelanggan."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {workingBranch ? (
              <StatusBadge
                label={`${workingBranch.name} (${workingBranch.code})`}
                tone="info"
                dot={false}
              />
            ) : null}
            <Button
              variant="outline"
              onClick={() => void load()}
              disabled={loading || !workingBranchId}
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
              Muat Ulang
            </Button>
          </div>
        }
      />

      {!workingBranchId ? (
        <EmptyStateCard
          icon={Store}
          title="Pilih cabang terlebih dahulu"
          description="Stok dan ketersediaan menu selalu milik satu cabang. Pilih cabang Anda di pojok kanan atas, lalu buka halaman ini lagi."
        />
      ) : (
        <>
          <SummaryStatGrid columns={3}>
            <StatCard
              label="Menu di Cabang Ini"
              value={String(stats.total)}
              hint={workingBranch?.name ?? "Cabang aktif"}
              tone="slate"
            />
            <StatCard
              label="Siap Dijual"
              value={String(stats.tersedia)}
              hint="Stok ada dan status tersedia"
              tone="emerald"
            />
            <StatCard
              label="Sedang Habis"
              value={String(stats.habis)}
              hint="Ditutup atau stok 0"
              tone={stats.habis > 0 ? "amber" : "slate"}
            />
          </SummaryStatGrid>

          <FilterToolbar>
            {(
              [
                { key: "all", label: "Semua" },
                { key: "available", label: "Tersedia" },
                { key: "soldout", label: "Habis" },
              ] as const
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilter(option.key)}
                className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                  filter === option.key
                    ? "border-[#1F1B18] bg-[#1F1B18] text-[#FFFDF9]"
                    : "border-[#E6DFD3] text-[#574F48] hover:bg-[#F4EFE6]"
                }`}
              >
                {option.label}
              </button>
            ))}
            <div className="relative w-full sm:ml-auto sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8B8175]" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari nama menu…"
                className="h-9 pl-9"
                aria-label="Cari nama menu"
              />
            </div>
          </FilterToolbar>

          <SectionCard
            title="Daftar Menu"
            description="Tombol − / + langsung menyimpan stok. Ketik angka lalu tekan Enter untuk jumlah tertentu."
            padded={false}
          >
            {loading ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
              </div>
            ) : visible.length === 0 ? (
              <div className="p-5">
                <EmptyStateCard
                  icon={UtensilsCrossed}
                  title="Tidak ada menu yang cocok"
                  description="Ubah kata pencarian atau pilih filter lain."
                />
              </div>
            ) : (
              <ul className="divide-y divide-[#F4EFE6]">
                {visible.map((row) => {
                  const saving = savingId === row.productId;
                  const soldOut = !row.isAvailable || row.stock <= 0;
                  const draft = drafts[row.productId] ?? String(row.stock);
                  // Nilai yang terlihat = yang akan dipakai tombol − / +:
                  // angka yang sedang diketik menang atas stok tersimpan, so a
                  // "ketik 12 lalu tekan +" yields 13 in ONE request.
                  const base = Number.isFinite(Number(draft))
                    ? Number(draft)
                    : row.stock;

                  return (
                    <li
                      key={row.productId}
                      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-medium text-[#1F1B18]">
                            {row.name}
                          </p>
                          <StatusBadge
                            label={
                              !row.isAvailable
                                ? "Habis"
                                : row.stock <= 0
                                  ? "Stok 0"
                                  : "Tersedia"
                            }
                            tone={soldOut ? "danger" : "success"}
                          />
                        </div>
                        <p className="mt-0.5 text-xs text-[#6E655D]">
                          {formatRupiah(row.effectivePrice)} · stok saat ini{" "}
                          <span className="font-semibold tabular-nums">
                            {row.stock}
                          </span>
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-9 w-9"
                            disabled={saving || base <= 0}
                            // Jangan rebut fokus input: blur akan menulis dulu
                            // lalu klik menulis lagi (dua permintaan untuk satu
                            // ketukan). Fokus dipertahankan → satu permintaan.
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => void saveStock(row, base - 1)}
                            aria-label={`Kurangi stok ${row.name}`}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <Input
                            inputMode="numeric"
                            type="number"
                            min={0}
                            value={draft}
                            disabled={saving}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.productId]: event.target.value,
                              }))
                            }
                            onBlur={() => {
                              const parsed = Number(draft);
                              if (Number.isFinite(parsed)) {
                                void saveStock(row, parsed);
                              } else {
                                setDrafts((prev) => {
                                  const copy = { ...prev };
                                  delete copy[row.productId];
                                  return copy;
                                });
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.currentTarget.blur();
                              }
                            }}
                            className="h-9 w-20 text-center tabular-nums"
                            aria-label={`Stok ${row.name}`}
                          />
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-9 w-9"
                            disabled={saving}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => void saveStock(row, base + 1)}
                            aria-label={`Tambah stok ${row.name}`}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>

                        <Button
                          variant={row.isAvailable ? "outline" : "default"}
                          size="sm"
                          className="h-9"
                          disabled={saving}
                          onClick={() => void toggleAvailability(row)}
                          aria-pressed={row.isAvailable}
                        >
                          {saving ? (
                            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                          ) : row.isAvailable ? (
                            <XCircle className="mr-1.5 h-4 w-4" />
                          ) : (
                            <CheckCircle2 className="mr-1.5 h-4 w-4" />
                          )}
                          {row.isAvailable ? "Tandai Habis" : "Buka Lagi"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
