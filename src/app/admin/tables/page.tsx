"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  tableService,
  type RestaurantTable,
} from "@/services/table.service";
import { cn } from "@/lib/utils";
import {
  EmptyStateCard,
  PageHeader,
  StatCard,
  SummaryStatGrid,
} from "@/components/ui/saas-surface";
import api from "@/lib/axios";
import { buildTenantTableUrl } from "@/lib/tenant-url";
import { useBranchContext } from "@/hooks/use-branch-context";
import { ReportBranchFilter } from "@/components/admin/reports/report-branch-filter";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import {
  Plus,
  Pencil,
  Trash2,
  QrCode,
  Link2,
  Copy,
  ExternalLink,
  Download,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";

const statusColors: Record<string, string> = {
  AVAILABLE: "bg-green-100 text-green-800",
  OCCUPIED: "bg-red-100 text-red-800",
  MAINTENANCE: "bg-yellow-100 text-yellow-800",
};

const statusLabels: Record<string, string> = {
  AVAILABLE: "Tersedia",
  OCCUPIED: "Terisi",
  MAINTENANCE: "Maintenance",
};

/**
 * Copy text to clipboard with a fallback for non-secure contexts.
 */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy path
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function TablesPage() {
  const { isLoading: branchCtxLoading, branchId, branches } = useBranchContext();
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<RestaurantTable | null>(
    null
  );
  const [form, setForm] = useState({
    number: "",
    name: "",
    capacity: "4",
    branchId: "",
  });
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [qrTable, setQrTable] = useState<RestaurantTable | null>(null);
  const [isQrDialogOpen, setIsQrDialogOpen] = useState(false);
  const [generatingQrId, setGeneratingQrId] = useState<string | null>(null);
  // Current origin (domain the admin is using). Customer links + QR payloads
  // are derived from it; empty on the server (cards only render after data
  // loads client-side, so no hydration mismatch).
  const [origin] = useState(() =>
    typeof window !== "undefined"
      ? window.location.origin.replace(/\/+$/, "")
      : ""
  );
  // Merchant slug — table links/QR use the tenant's own subdomain
  // (`<slug>.<ROOT_DOMAIN>`) instead of the admin host.
  const [storeSlug, setStoreSlug] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get("/admin/restaurant")
      .then((res) => {
        if (alive) setStoreSlug(res.data?.data?.slug ?? null);
      })
      .catch(() => {
        // Non-blocking: links fall back to the current origin.
      });
    return () => {
      alive = false;
    };
  }, []);

  const loadTables = useCallback(async (silent = false, isCurrent?: () => boolean) => {
    if (!silent) setIsLoading(true);
    try {
      // Pass the active branch so the top-right branch selector actually
      // filters this list (validated server-side). No active branch → the
      // caller's full authorized scope, unchanged.
      const result = await tableService.getTables(
        branchId ? { branchId } : undefined
      );
      if (isCurrent && !isCurrent()) return;
      setTables(result);
    } catch (error) {
      if (isCurrent && !isCurrent()) return;
      console.error("Failed to load tables:", error);
      toast.error("Gagal memuat data meja");
    } finally {
      if (!isCurrent || isCurrent()) setIsLoading(false);
    }
    // Memoized on the active branch: the effect below already re-runs on
    // `branchId`, so naming the callback does not add any extra fetch.
  }, [branchId]);

  useEffect(() => {
    // Wait for branch context so a stale admin_branch_id is cleared before
    // firing the scoped tables request (Main Outlet cashier 403 root cause).
    if (branchCtxLoading) return;
    // Re-fetch whenever the active branch changes so switching branches
    // refreshes the list; the `alive` guard stops a late response from the
    // previous branch overwriting the current one.
    let alive = true;
    loadTables(false, () => alive);
    return () => {
      alive = false;
    };
  }, [branchCtxLoading, branchId, loadTables]);

  // Realtime: table status/CRUD changes (e.g. an order occupying/freeing a
  // table, or another admin) → refresh cards without a page reload.
  useRealtimeListener(
    [
      REALTIME_EVENT_TYPES.TABLE_CREATED,
      REALTIME_EVENT_TYPES.TABLE_UPDATED,
      REALTIME_EVENT_TYPES.TABLE_DELETED,
      REALTIME_EVENT_TYPES.TABLE_STATUS_CHANGED,
      REALTIME_EVENT_TYPES.OFFLINE_POLL,
    ],
    () => {
      if (!isLoading) loadTables(true);
    }
  );

  const handleSave = async () => {
    try {
      const data = {
        number: parseInt(form.number),
        name: form.name,
        capacity: parseInt(form.capacity),
      };

      if (editingTable) {
        await tableService.updateTable(editingTable.id, data);
        toast.success("Meja berhasil diupdate");
      } else {
        await tableService.createTable({
          ...data,
          branchId: form.branchId || undefined,
        });
        toast.success("Meja berhasil dibuat");
      }
      setIsDialogOpen(false);
      setEditingTable(null);
      setForm({ number: "", name: "", capacity: "4", branchId: "" });
      loadTables();
    } catch (error) {
      console.error("Failed to save table:", error);
      toast.error("Gagal menyimpan meja");
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Hapus meja ini?")) return;
    try {
      await tableService.deleteTable(id);
      toast.success("Meja berhasil dihapus");
      loadTables();
    } catch (error) {
      console.error("Failed to delete table:", error);
      toast.error("Gagal menghapus meja");
    }
  };

  const handleStatusChange = async (
    id: string,
    status: "AVAILABLE" | "OCCUPIED" | "MAINTENANCE"
  ) => {
    try {
      await tableService.updateTableStatus(id, status);
      toast.success("Status meja berhasil diubah");
      loadTables();
    } catch (error) {
      console.error("Failed to update table status:", error);
      toast.error("Gagal mengubah status meja");
    }
  };

  /**
   * Customer (public) ordering URL for a table, e.g. /t/{branchCode}/{number}
   * for branch tables or /t/{number} for legacy ones — resolved against the
   * merchant's subdomain when one is available, exactly like the QR payload.
   */
  const customerUrl = (table: RestaurantTable): string => {
    if (!origin) return "";
    const tablePath = table.branch?.code
      ? `/t/${encodeURIComponent(table.branch.code)}/${table.number}`
      : `/t/${table.number}`;
    return storeSlug
      ? buildTenantTableUrl(storeSlug, tablePath)
      : `${origin}${tablePath}`;
  };

  /**
   * Generate (or refresh) the QR for a table and show the detail modal.
   * The QR payload is the exact same customer URL shown in the UI.
   */
  const handleViewQr = async (table: RestaurantTable) => {
    setGeneratingQrId(table.id);
    try {
      const result = await tableService.generateQrCode(
        table.id,
        window.location.origin
      );
      setQrCode(result.qrCode);
      setQrTable(table);
      setIsQrDialogOpen(true);
      loadTables();
    } catch (error) {
      console.error("Failed to generate QR code:", error);
      toast.error("Gagal generate QR code");
    } finally {
      setGeneratingQrId(null);
    }
  };

  const handleCopyLink = async (table: RestaurantTable) => {
    const url = customerUrl(table);
    if (!url) return;
    const ok = await copyToClipboard(url);
    toast.success(ok ? "Link meja disalin" : "Gagal menyalin link");
  };

  const handleDownloadQr = () => {
    if (!qrCode || !qrTable) return;
    const a = document.createElement("a");
    a.href = qrCode;
    a.download = `qr-meja-${qrTable.number}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operasional"
        title="Meja & QR Meja"
        description="Atur meja, kapasitas, dan link QR untuk pesanan pelanggan di setiap cabang."
        filters={<ReportBranchFilter />}
        actions={
          <Button
            onClick={() => {
              setEditingTable(null);
              setForm({
                number: "",
                name: "",
                capacity: "4",
                branchId: branchId ?? (branches.length === 1 ? branches[0].id : ""),
              });
              setIsDialogOpen(true);
            }}
            className="w-full sm:w-auto"
          >
            <Plus className="h-4 w-4 mr-2" />
            Tambah Meja
          </Button>
        }
      />

      <SummaryStatGrid columns={3}>
        <StatCard
          label="Total Meja"
          value={String(tables.length)}
          hint="Semua meja yang terdaftar"
          tone="indigo"
        />
        <StatCard
          label="Meja Terisi"
          value={String(tables.filter((t) => t.status === "OCCUPIED").length)}
          hint="Sedang dipakai pelanggan"
          tone="rose"
        />
        <StatCard
          label="Meja Kosong"
          value={String(tables.filter((t) => t.status === "AVAILABLE").length)}
          hint="Siap menerima tamu"
          tone="emerald"
        />
      </SummaryStatGrid>

      <Card>
        <CardContent className="pt-6">
          {isLoading ? (
            <p className="text-center text-slate-500 py-8">Sedang memuat…</p>
          ) : tables.length === 0 ? (
            <EmptyStateCard
              title="Belum ada meja"
              description="Tambahkan meja pertama, lalu bagikan QR-nya agar pelanggan bisa memesan langsung dari meja."
              action={
                <Button
                  onClick={() => {
                    setEditingTable(null);
                    setForm({
                      number: "",
                      name: "",
                      capacity: "4",
                      branchId:
                        branchId ??
                        (branches.length === 1 ? branches[0].id : ""),
                    });
                    setIsDialogOpen(true);
                  }}
                >
                  <Plus className="h-4 w-4 mr-1.5" />
                  Buat Meja Pertama
                </Button>
              }
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {tables.map((table) => {
                const url = customerUrl(table);
                return (
                  <Card key={table.id} className="overflow-hidden">
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-lg truncate">
                          {table.name}
                        </CardTitle>
                        <Badge className={statusColors[table.status]}>
                          {statusLabels[table.status]}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-400">
                        Meja Nomor {table.number} · Kapasitas {table.capacity}{" "}
                        orang
                      </p>
                      {table.branch && (
                        <p className="text-[11px] font-medium text-brand-primary">
                          Cabang {table.branch.name} ({table.branch.code})
                        </p>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {/* QR + customer link */}
                      <div className="flex items-center gap-3 rounded-lg border border-slate-100 bg-slate-50/60 p-2.5">
                        {table.qrCode ? (
                          <Image
                            src={table.qrCode}
                            alt={`QR Meja ${table.number}`}
                            width={56}
                            height={56}
                            unoptimized
                            className="w-14 h-14 rounded-md border border-slate-200 bg-white flex-shrink-0"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-md border border-dashed border-gray-300 bg-white flex items-center justify-center flex-shrink-0">
                            <QrCode className="h-5 w-5 text-gray-300" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p
                            title={url || "Load halaman untuk melihat link"}
                            className="text-xs text-slate-600 font-mono truncate"
                          >
                            {url || "Memuat link…"}
                          </p>
                          <button
                            onClick={() => handleCopyLink(table)}
                            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-black transition-colors"
                          >
                            <Copy className="h-3 w-3" />
                            Copy Link
                          </button>
                        </div>
                      </div>

                      {/* Status */}
                      <Select
                        value={table.status}
                        onValueChange={(value) =>
                          handleStatusChange(
                            table.id,
                            value as "AVAILABLE" | "OCCUPIED" | "MAINTENANCE"
                          )
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue>
                            {table.status === "AVAILABLE"
                              ? "Tersedia"
                              : table.status === "OCCUPIED"
                                ? "Terisi"
                                : "Maintenance"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="AVAILABLE">Tersedia</SelectItem>
                          <SelectItem value="OCCUPIED">Terisi</SelectItem>
                          <SelectItem value="MAINTENANCE">
                            Maintenance
                          </SelectItem>
                        </SelectContent>
                      </Select>

                      {/* Actions */}
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={generatingQrId === table.id}
                          onClick={() => handleViewQr(table)}
                        >
                          {generatingQrId === table.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <QrCode className="h-3.5 w-3.5" />
                          )}
                          {table.qrCode ? "Lihat QR" : "Buat QR"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleCopyLink(table)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy Link
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingTable(table);
                            setForm({
                              number: table.number.toString(),
                              name: table.name,
                              capacity: table.capacity.toString(),
                              branchId: table.branch?.id ?? "",
                            });
                            setIsDialogOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDelete(table.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Table Form Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingTable ? "Edit Meja" : "Tambah Meja"}
            </DialogTitle>
            <DialogDescription>
              {editingTable
                ? "Ubah informasi meja"
                : "Tambahkan meja baru"}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
            <div>
              <Label htmlFor="tableNumber">Nomor Meja</Label>
              <Input
                id="tableNumber"
                type="number"
                value={form.number}
                onChange={(e) =>
                  setForm({ ...form, number: e.target.value })
                }
                placeholder="Nomor meja"
              />
            </div>
            <div>
              <Label htmlFor="tableName">Nama Meja</Label>
              <Input
                id="tableName"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Contoh: Table 01"
              />
            </div>
            <div>
              <Label htmlFor="tableCapacity">Kapasitas</Label>
              <Input
                id="tableCapacity"
                type="number"
                value={form.capacity}
                onChange={(e) =>
                  setForm({ ...form, capacity: e.target.value })
                }
                placeholder="Kapasitas"
              />
            </div>
            {editingTable ? (
              <div>
                <Label>Cabang Meja</Label>
                <p className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  {editingTable.branch
                    ? `${editingTable.branch.name} (${editingTable.branch.code})`
                    : "Tanpa cabang"}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Cabang meja tidak diubah dari sini agar meja yang sudah punya
                  riwayat pesanan tidak berpindah outlet.
                </p>
              </div>
            ) : (
            <div>
              <Label>Cabang Meja</Label>
              <Select
                value={form.branchId || "__none__"}
                onValueChange={(value) => {
                  const v = value ?? "";
                  setForm({
                    ...form,
                    branchId: v === "__none__" ? "" : v,
                  });
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {branches.find((b) => b.id === form.branchId)
                      ? `${branches.find((b) => b.id === form.branchId)?.name} (${branches.find((b) => b.id === form.branchId)?.code})`
                      : "Pilih cabang (opsional)"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Tanpa cabang</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-xs text-slate-400">
                Meja otomatis terhubung ke cabang yang dipilih agar laporan dan
                QR meja sesuai outlet.
              </p>
            </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
              Batal
            </Button>
            <Button onClick={handleSave}>Simpan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* QR / Link Dialog */}
      <Dialog open={isQrDialogOpen} onOpenChange={setIsQrDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {qrTable
                ? `${qrTable.name} — Meja ${qrTable.number}`
                : "QR Code Meja"}
            </DialogTitle>
            <DialogDescription>
              Scan QR atau bagikan link ini agar customer bisa memesan langsung
              dari meja.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="flex flex-col items-center gap-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                {qrCode ? (
                  <Image
                    src={qrCode}
                    alt={`QR Code Meja ${qrTable?.number ?? ""}`}
                    width={208}
                    height={208}
                    unoptimized
                    className="w-52 h-52"
                  />
                ) : (
                  <div className="w-52 h-52 flex items-center justify-center">
                    <Loader2 className="h-8 w-8 animate-spin text-gray-300" />
                  </div>
                )}
              </div>

              {/* Customer link */}
              {qrTable && (
                <div className="w-full flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <Link2 className="h-4 w-4 text-slate-400 flex-shrink-0" />
                  <span
                    className="text-xs text-slate-600 font-mono truncate flex-1"
                    title={customerUrl(qrTable)}
                  >
                    {customerUrl(qrTable)}
                  </span>
                  <button
                    onClick={() => handleCopyLink(qrTable)}
                    className="text-xs font-medium text-slate-700 hover:text-black flex items-center gap-1 flex-shrink-0"
                  >
                    <Copy className="h-3 w-3" />
                    Copy
                  </button>
                </div>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              {qrTable && (
                <a
                  href={customerUrl(qrTable)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "outline" }), "w-full")}
                >
                  <ExternalLink className="h-4 w-4 mr-1.5" />
                  Buka Link
                </a>
              )}
              {qrTable && (
                <Button variant="outline" onClick={() => handleCopyLink(qrTable)}>
                  <Copy className="h-4 w-4 mr-1.5" />
                  Copy Link
                </Button>
              )}
              {qrCode && (
                <Button variant="default" onClick={handleDownloadQr}>
                  <Download className="h-4 w-4 mr-1.5" />
                  Download QR
                </Button>
              )}
              <Button variant="outline" onClick={() => setIsQrDialogOpen(false)}>
                Tutup
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
