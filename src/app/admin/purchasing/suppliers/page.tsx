"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  supplierService,
  type Supplier,
} from "@/services/supplier.service";
import { ingredientService } from "@/services/ingredient.service";
import { useUserRole } from "@/hooks/use-user-role";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  PageHeader,
  StatCard,
  SummaryStatGrid,
} from "@/components/ui/saas-surface";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, Plus, Search, UserRound, RefreshCw } from "lucide-react";
import { toast } from "sonner";

function apiErrorMessage(error: unknown, fallback: string): string {
  const msg = (error as { response?: { data?: { message?: unknown } } })
    ?.response?.data?.message;
  return typeof msg === "string" && msg.trim() ? msg : fallback;
}

interface SupplierForm {
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
}

const EMPTY_FORM: SupplierForm = {
  name: "",
  phone: "",
  email: "",
  address: "",
  notes: "",
};

/** Semua bahan baku master, dipakai untuk menautkan pemasok. */
interface IngredientOption {
  id: string;
  name: string;
  baseUnit: string;
}

export default function SuppliersPage() {
  const { role, isLoading: roleLoading } = useUserRole();
  const isAdmin = role === "ADMIN";

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState<SupplierForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const saveInFlight = useRef(false);

  // ===== Bahan baku yang disuplai =====
  // Menu ini HANYA menautkan pemasok ke master bahan baku yang sudah dibuat
  // pemilik di Stok & Bahan Baku. Tidak ada master baru yang dibuat di sini.
  const [allIngredients, setAllIngredients] = useState<IngredientOption[]>([]);
  const [ingredientSearch, setIngredientSearch] = useState("");
  const [selectedIngredientIds, setSelectedIngredientIds] = useState<string[]>([]);

  const loadIngredients = useCallback(async () => {
    try {
      const first = await ingredientService.list({ isActive: "true", page: 1, limit: 100 });
      const byId = new Map<string, IngredientOption>();
      for (const item of first.items) {
        byId.set(item.id, { id: item.id, name: item.name, baseUnit: item.baseUnit });
      }
      for (let page = 2; page <= Math.min(first.totalPages, 10); page++) {
        const next = await ingredientService.list({ isActive: "true", page, limit: 100 });
        for (const item of next.items) {
          byId.set(item.id, { id: item.id, name: item.name, baseUnit: item.baseUnit });
        }
      }
      setAllIngredients([...byId.values()]);
    } catch (error) {
      console.error("Failed to load ingredients:", error);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await supplierService.list({ search: search.trim() || undefined });
      setSuppliers(result.items);
    } catch (error) {
      console.error("Failed to load suppliers:", error);
      toast.error(apiErrorMessage(error, "Gagal memuat supplier"));
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!roleLoading) load();
    }, 250);
    return () => clearTimeout(t);
  }, [load, roleLoading]);

  useEffect(() => {
    if (!roleLoading) void loadIngredients();
  }, [roleLoading, loadIngredients]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setSelectedIngredientIds([]);
    setIngredientSearch("");
    setDialogOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setForm({
      name: s.name,
      phone: s.phone ?? "",
      email: s.email ?? "",
      address: s.address ?? "",
      notes: s.notes ?? "",
    });
    setSelectedIngredientIds((s.ingredients ?? []).map((i) => i.id));
    setIngredientSearch("");
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (saveInFlight.current) return;
    if (!form.name.trim()) {
      toast.error("Nama supplier wajib diisi");
      return;
    }
    saveInFlight.current = true;
    setSaving(true);
    try {
      if (editing) {
        await supplierService.update(editing.id, {
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          address: form.address.trim() || null,
          notes: form.notes.trim() || null,
          ingredientIds: selectedIngredientIds,
        });
        toast.success("Supplier berhasil diperbarui");
      } else {
        await supplierService.create({
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          address: form.address.trim() || null,
          notes: form.notes.trim() || null,
          ingredientIds: selectedIngredientIds,
        });
        toast.success("Supplier berhasil ditambahkan");
      }
      setDialogOpen(false);
      setForm(EMPTY_FORM);
      setSelectedIngredientIds([]);
      setEditing(null);
      load();
    } catch (error) {
      console.error("Failed to save supplier:", error);
      toast.error(apiErrorMessage(error, "Gagal menyimpan supplier"));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  };

  const handleToggle = async (s: Supplier) => {
    if (!window.confirm(s.isActive ? "Nonaktifkan supplier ini?" : "Aktifkan supplier ini?")) return;
    setToggling(s.id);
    try {
      await supplierService.update(s.id, { isActive: !s.isActive });
      toast.success(s.isActive ? "Supplier dinonaktifkan" : "Supplier diaktifkan");
      load();
    } catch (error) {
      console.error("Failed to toggle supplier:", error);
      toast.error(apiErrorMessage(error, "Gagal mengubah status supplier"));
    } finally {
      setToggling(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Pembelian"
        title="Pemasok"
        description="Tempat Anda membeli bahan baku — lengkap dengan kontak dan statusnya."
        actions={
          isAdmin ? (
            <Button onClick={openCreate}>
              <Plus className="mr-1 h-4 w-4" />
              Tambah Pemasok
            </Button>
          ) : undefined
        }
      />

      <SummaryStatGrid columns={3}>
        <StatCard
          label="Total Pemasok"
          value={String(suppliers.length)}
          hint="Semua pemasok terdaftar"
          tone="indigo"
        />
        <StatCard
          label="Pemasok Aktif"
          value={String(suppliers.filter((s) => s.isActive).length)}
          hint="Masih bisa dipakai untuk pembelian"
          tone="emerald"
        />
        <StatCard
          label="Pemasok Nonaktif"
          value={String(suppliers.filter((s) => !s.isActive).length)}
          hint="Tidak muncul saat membeli bahan"
          tone="slate"
        />
      </SummaryStatGrid>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">Daftar Pemasok</CardTitle>
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama pemasok…"
                className="pl-9"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
            </div>
          ) : suppliers.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              Belum ada supplier. {isAdmin ? "Klik \"Tambah Supplier\" untuk memulai." : ""}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                                        <TableHead>Nama</TableHead>
                    <TableHead>Kontak</TableHead>
                    <TableHead>Bahan Baku</TableHead>
                    <TableHead>Alamat</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suppliers.map((s) => (
                    <TableRow key={s.id} className={!s.isActive ? "opacity-60" : ""}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <UserRound className="h-4 w-4 text-slate-400" />
                          <span className="font-medium">{s.name}</span>
                        </div>
                        {s.notes && (
                          <p className="mt-0.5 max-w-xs truncate text-xs text-slate-400">{s.notes}</p>
                        )}
                      </TableCell>
                      <TableCell>
                        {s.phone && <p className="text-sm">{s.phone}</p>}
                        {s.email && (
                          <p className="text-xs text-slate-400">{s.email}</p>
                        )}
                        {!s.phone && !s.email && (
                          <p className="text-xs text-slate-400">—</p>
                        )}
                      </TableCell>
                      <TableCell>
                        {(s.ingredients ?? []).length === 0 ? (
                          <span className="text-xs text-slate-400">Belum ditautkan</span>
                        ) : (
                          <div className="flex max-w-[220px] flex-wrap gap-1">
                            {(s.ingredients ?? []).slice(0, 2).map((ing) => (
                              <span
                                key={ing.id}
                                className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
                              >
                                {ing.name}
                              </span>
                            ))}
                            {(s.ingredients ?? []).length > 2 && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                                +{(s.ingredients ?? []).length - 2} lagi
                              </span>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate text-sm text-slate-500">
                        {s.address || "—"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={s.isActive ? "default" : "secondary"}
                          className={s.isActive ? "bg-green-100 text-green-700 border border-green-200" : ""}
                        >
                          {s.isActive ? "Aktif" : "Nonaktif"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {isAdmin ? (
                          <div className="flex items-center justify-end gap-2">
                            <Button variant="outline" size="sm" onClick={() => openEdit(s)}>
                              Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={toggling === s.id}
                              onClick={() => handleToggle(s)}
                            >
                              {toggling === s.id ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : s.isActive ? (
                                "Nonaktif"
                              ) : (
                                "Aktif"
                              )}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Read-only</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Ubah Pemasok" : "Tambah Pemasok"}</DialogTitle>
            <DialogDescription>
              {editing ? "Perbarui informasi pemasok" : "Tambahkan pemasok baru"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="supName">Nama *</Label>
              <Input
                id="supName"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Nama pemasok"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="supPhone">Telepon</Label>
                <Input
                  id="supPhone"
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="08xx"
                />
              </div>
              <div>
                <Label htmlFor="supEmail">Email</Label>
                <Input
                  id="supEmail"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="email@example.com"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="supAddress">Alamat</Label>
              <Textarea
                id="supAddress"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                placeholder="Alamat pemasok"
                rows={2}
              />
            </div>
            <div>
              <Label htmlFor="supNotes">Catatan</Label>
              <Textarea
                id="supNotes"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Catatan tambahan"
                rows={2}
              />
            </div>

            {/* Bahan baku yang disuplai — hanya menautkan master yang sudah ada. */}
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div>
                <Label className="text-sm">Bahan Baku yang Disuplai</Label>
                <p className="text-xs text-slate-500">
                  Pilih dari daftar bahan baku yang sudah ada. Ingin bahan baru?
                  Tambahkan dulu di menu Stok &amp; Bahan Baku.
                </p>
              </div>
              <Input
                value={ingredientSearch}
                onChange={(e) => setIngredientSearch(e.target.value)}
                placeholder="Cari bahan baku…"
                className="h-8 bg-white text-sm"
              />
              {allIngredients.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Belum ada bahan baku di master. Tambahkan lewat menu Stok &amp;
                  Bahan Baku.
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md bg-white p-2 ring-1 ring-gray-200">
                  {allIngredients
                    .filter((ing) =>
                      ing.name.toLowerCase().includes(ingredientSearch.trim().toLowerCase())
                    )
                    .map((ing) => {
                      const checked = selectedIngredientIds.includes(ing.id);
                      return (
                        <label
                          key={ing.id}
                          className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedIngredientIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== ing.id)
                                  : [...prev, ing.id]
                              )
                            }
                            className="h-4 w-4 rounded border-gray-300"
                          />
                          <span className="truncate">{ing.name}</span>
                          <span className="ml-auto text-[11px] text-slate-400">
                            {ing.baseUnit}
                          </span>
                        </label>
                      );
                    })}
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                {selectedIngredientIds.length} bahan baku dipilih
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setDialogOpen(false)}>
              Batal
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}