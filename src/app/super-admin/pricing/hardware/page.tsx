"use client";

import { useCallback, useEffect, useState } from "react";
import { ImagePlus, Loader2, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  EmptyState,
  Field,
  PageHeader,
  StatusPill,
  formatRupiah,
} from "../../_components/ui";

interface HardwareAddon {
  id: string;
  name: string;
  slug: string;
  price: number;
  unitLabel: string;
  description: string | null;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
}

interface FormState {
  name: string;
  slug: string;
  price: string;
  unitLabel: string;
  description: string;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  slug: "",
  price: "",
  unitLabel: "unit",
  description: "",
  imageUrl: null,
  isActive: true,
  sortOrder: "0",
};

/** Batas gambar katalog (sama dengan validasi server). */
const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

// ============================================================
// /super-admin/pricing/hardware
//
// Katalog add-on hardware (sekali beli). Halaman ini hanya mengelola katalog;
// tidak ada transaksi langganan, invoice SaaS, atau payment gateway di sini.
// ============================================================

export default function SuperAdminHardwareAddonsPage() {
  const [items, setItems] = useState<HardwareAddon[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<HardwareAddon | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/super-admin/hardware-addons", {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { addons: HardwareAddon[] };
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat add-on hardware.");
        return;
      }
      setItems(payload.data.addons);
    } catch {
      setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  };

  const openEdit = (item: HardwareAddon) => {
    setEditing(item);
    setForm({
      name: item.name,
      slug: item.slug,
      price: String(item.price),
      unitLabel: item.unitLabel,
      description: item.description ?? "",
      imageUrl: item.imageUrl,
      isActive: item.isActive,
      sortOrder: String(item.sortOrder),
    });
    setOpen(true);
  };

  const submit = async () => {
    if (saving) return;
    if (form.name.trim().length < 2) {
      toast.error("Nama add-on minimal 2 karakter.");
      return;
    }
    const price = Number(form.price);
    if (!Number.isInteger(price) || price <= 0) {
      toast.error("Harga harus bilangan bulat lebih besar dari 0.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(
        editing
          ? `/api/super-admin/hardware-addons/${editing.id}`
          : "/api/super-admin/hardware-addons",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: form.name.trim(),
            slug: form.slug.trim() || undefined,
            price,
            unitLabel: form.unitLabel.trim() || "unit",
            description: form.description.trim() || null,
            imageUrl: form.imageUrl,
            isActive: form.isActive,
            sortOrder: Number(form.sortOrder) || 0,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menyimpan add-on hardware.");
      }
      toast.success(payload.message ?? "Add-on hardware disimpan.");
      setOpen(false);
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menyimpan add-on hardware."
      );
    } finally {
      setSaving(false);
    }
  };

  const uploadImage = async (file: File) => {
    if (uploading) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Gunakan gambar JPEG, PNG, atau WebP.");
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      toast.error("Gambar maksimal 2 MB.");
      return;
    }
    setUploading(true);
    try {
      const data = new FormData();
      data.append("file", file);
      const response = await fetch("/api/super-admin/hardware-addons/image", {
        method: "POST",
        credentials: "include",
        // Content-Type is set by the browser for multipart bodies.
        body: data,
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: { url: string };
      } | null;
      if (!response.ok || !payload?.success || !payload.data?.url) {
        throw new Error(payload?.message ?? "Gagal mengunggah gambar.");
      }
      // The URL is saved together with the add-on on submit; an abandoned
      // form therefore never changes the catalog.
      setForm((prev) => ({ ...prev, imageUrl: payload.data!.url }));
      toast.success("Gambar siap disimpan bersama add-on.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengunggah gambar.");
    } finally {
      setUploading(false);
    }
  };

  const remove = async (item: HardwareAddon) => {
    if (!window.confirm(`Hapus add-on "${item.name}" dari katalog?`)) return;
    try {
      const response = await fetch(
        `/api/super-admin/hardware-addons/${item.id}`,
        { method: "DELETE", credentials: "include" }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menghapus add-on hardware.");
      }
      toast.success("Add-on hardware dihapus.");
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menghapus add-on hardware."
      );
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        badge="Harga & Promo"
        icon={Package}
        title="Add-On Hardware"
        description="Katalog perangkat yang dibeli terpisah dari langganan (sekali beli, belum termasuk ongkir & instalasi). Hanya yang aktif yang tampil di landing page."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 h-4 w-4" />
            Tambah Add-On
          </Button>
        }
      />

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Add-On</th>
                <th className="px-4 py-3 font-semibold">Harga</th>
                <th className="px-4 py-3 font-semibold">Urutan</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memuat add-on…
                    </span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <EmptyState message="Belum ada add-on hardware." />
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        <div className="h-10 w-14 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                          {item.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center">
                              <ImagePlus
                                className="h-4 w-4 text-slate-300"
                                aria-hidden="true"
                              />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900">
                            {item.name}
                          </p>
                          <p className="font-mono text-[10px] text-slate-400">
                            {item.slug}
                          </p>
                          {item.description ? (
                            <p className="mt-0.5 max-w-md text-[11px] text-slate-500">
                              {item.description}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-bold text-slate-900">
                      {formatRupiah(item.price)}
                      <span className="ml-1 font-normal text-slate-500">
                        /{item.unitLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {item.sortOrder}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={item.isActive ? "Aktif" : "Nonaktif"}
                        tone={item.isActive ? "emerald" : "slate"}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEdit(item)}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void remove(item)}
                        >
                          <Trash2 className="mr-1 h-3.5 w-3.5" />
                          Hapus
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-3 text-[11px] leading-relaxed text-indigo-800">
        Add-on hardware tidak pernah masuk total langganan, invoice SaaS, atau
        payload Duitku/iPaymu. Perubahan harga di sini hanya memengaruhi
        pricelist add-on.
      </p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.name}` : "Tambah Add-On Hardware"}
            </DialogTitle>
            <DialogDescription>
              Satu add-on = satu perangkat/paket yang dibeli terpisah.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <Field
              label="Gambar Katalog"
              hint="Opsional · JPEG/PNG/WebP, maks 2 MB."
            >
              <div className="space-y-2">
                <div className="aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                  {form.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={form.imageUrl}
                      alt="Pratinjau gambar add-on"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-slate-400">
                      <ImagePlus className="h-6 w-6" aria-hidden="true" />
                      <span className="text-[11px]">Belum ada gambar</span>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    {form.imageUrl ? "Ganti Gambar" : "Unggah Gambar"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      disabled={uploading}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void uploadImage(file);
                      }}
                    />
                  </label>
                  {form.imageUrl ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setForm((prev) => ({ ...prev, imageUrl: null }))
                      }
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Hapus Gambar
                    </Button>
                  ) : null}
                </div>
                <p className="text-[10px] leading-relaxed text-slate-500">
                  Hapus gambar hanya mengosongkan katalog; file lama tidak
                  dihapus otomatis.
                </p>
              </div>
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nama Add-On">
                <Input
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  placeholder="Tablet Kasir 10 inci"
                  className="h-10"
                />
              </Field>
              <Field label="Slug" hint="Opsional; dibuat otomatis dari nama.">
                <Input
                  value={form.slug}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, slug: event.target.value }))
                  }
                  placeholder="tablet-kasir-10"
                  className="h-10"
                />
              </Field>
            </div>

            <Field label="Deskripsi">
              <Textarea
                value={form.description}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, description: event.target.value }))
                }
                rows={2}
                placeholder="Tablet Android untuk kasir dan QR order."
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Harga (Rp)">
                <Input
                  type="number"
                  min={1}
                  value={form.price}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, price: event.target.value }))
                  }
                  className="h-10"
                />
              </Field>
              <Field label="Satuan">
                <Input
                  value={form.unitLabel}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, unitLabel: event.target.value }))
                  }
                  placeholder="unit"
                  className="h-10"
                />
              </Field>
              <Field label="Urutan">
                <Input
                  type="number"
                  min={0}
                  value={form.sortOrder}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, sortOrder: event.target.value }))
                  }
                  className="h-10"
                />
              </Field>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, isActive: event.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span className="text-xs font-semibold text-slate-900">
                Aktif dan tampil di landing page
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Batal
              </Button>
              <Button onClick={() => void submit()} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : null}
                Simpan Add-On
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
