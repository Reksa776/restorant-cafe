"use client";

import { useCallback, useEffect, useState } from "react";
import { Boxes, Loader2, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  selectClass,
} from "../../_components/ui";

interface ServicePrice {
  id: string;
  code: string;
  name: string;
  description: string | null;
  price: number;
  billingUnit: "PER_MONTH" | "ONE_TIME" | "PER_UNIT";
  isActive: boolean;
}

const BILLING_UNITS = [
  { value: "PER_MONTH", label: "Per Bulan", short: "/bulan" },
  { value: "ONE_TIME", label: "Sekali Bayar", short: "sekali" },
  { value: "PER_UNIT", label: "Per Unit", short: "/unit" },
] as const;

function unitLabel(unit: string): string {
  return BILLING_UNITS.find((item) => item.value === unit)?.label ?? unit;
}

interface FormState {
  code: string;
  name: string;
  description: string;
  price: string;
  billingUnit: "PER_MONTH" | "ONE_TIME" | "PER_UNIT";
  isActive: boolean;
}

const EMPTY_FORM: FormState = {
  code: "",
  name: "",
  description: "",
  price: "0",
  billingUnit: "ONE_TIME",
  isActive: true,
};

export default function SuperAdminServicePricesPage() {
  const [items, setItems] = useState<ServicePrice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ServicePrice | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/super-admin/service-prices", {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { services: ServicePrice[] };
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat harga layanan tambahan.");
        return;
      }
      setItems(payload.data.services);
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

  const openEdit = (item: ServicePrice) => {
    setEditing(item);
    setForm({
      code: item.code,
      name: item.name,
      description: item.description ?? "",
      price: String(item.price),
      billingUnit: item.billingUnit,
      isActive: item.isActive,
    });
    setOpen(true);
  };

  const submit = async () => {
    if (saving) return;
    if (!form.name.trim()) {
      toast.error("Nama layanan wajib diisi.");
      return;
    }
    if (!editing && !form.code.trim()) {
      toast.error("Kode layanan wajib diisi.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(
        editing
          ? `/api/super-admin/service-prices/${editing.id}`
          : "/api/super-admin/service-prices",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            ...(editing ? {} : { code: form.code.trim().toUpperCase() }),
            name: form.name.trim(),
            description: form.description.trim() || null,
            price: Number(form.price) || 0,
            billingUnit: form.billingUnit,
            isActive: form.isActive,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menyimpan layanan.");
      }
      toast.success(payload.message ?? "Layanan berhasil disimpan.");
      setOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan layanan.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (item: ServicePrice) => {
    try {
      const response = await fetch(
        `/api/super-admin/service-prices/${item.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ isActive: !item.isActive }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal mengubah status layanan.");
      }
      toast.success(item.isActive ? "Layanan dinonaktifkan." : "Layanan diaktifkan.");
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mengubah status layanan."
      );
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        badge="Harga & Promo"
        icon={Boxes}
        title="Harga Layanan Tambahan"
        description="Atur harga layanan di luar paket utama, seperti tambah cabang ekstra, kuota notifikasi WhatsApp, atau jasa input menu awal."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 h-4 w-4" />
            Tambah Layanan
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
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Layanan</th>
                <th className="px-4 py-3 font-semibold">Satuan Tagihan</th>
                <th className="px-4 py-3 font-semibold">Harga</th>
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
                      Memuat layanan…
                    </span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <EmptyState message="Belum ada layanan tambahan." />
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold text-slate-900">
                        {item.name}
                      </p>
                      <p className="font-mono text-[10px] text-slate-400">
                        {item.code}
                      </p>
                      {item.description ? (
                        <p className="mt-0.5 max-w-md text-[11px] text-slate-500">
                          {item.description}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {unitLabel(item.billingUnit)}
                    </td>
                    <td className="px-4 py-3 text-xs font-bold text-slate-900">
                      {formatRupiah(item.price)}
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
                          onClick={() => void toggleActive(item)}
                        >
                          {item.isActive ? "Nonaktifkan" : "Aktifkan"}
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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.name}` : "Tambah Layanan Tambahan"}
            </DialogTitle>
            <DialogDescription>
              Layanan ini bisa ditawarkan ke pemilik usaha di luar paket
              langganan utama.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Kode Layanan" hint={editing ? "Tidak bisa diubah." : "Misal EXTRA_OUTLET."}>
                <Input
                  value={form.code}
                  disabled={Boolean(editing)}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      code: event.target.value.toUpperCase(),
                    }))
                  }
                  className="h-10"
                />
              </Field>
              <Field label="Nama Layanan">
                <Input
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  placeholder="Tambah Cabang Ekstra"
                  className="h-10"
                />
              </Field>
            </div>

            <Field label="Deskripsi">
              <Input
                value={form.description}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    description: event.target.value,
                  }))
                }
                placeholder="Satu kuota cabang tambahan di luar paket."
                className="h-10"
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Harga (Rp)">
                <Input
                  type="number"
                  min={0}
                  value={form.price}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, price: event.target.value }))
                  }
                  className="h-10"
                />
              </Field>
              <Field label="Satuan Tagihan">
                <select
                  value={form.billingUnit}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      billingUnit: event.target.value as FormState["billingUnit"],
                    }))
                  }
                  className={selectClass}
                >
                  {BILLING_UNITS.map((unit) => (
                    <option key={unit.value} value={unit.value}>
                      {unit.label}
                    </option>
                  ))}
                </select>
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
                Layanan aktif dan bisa ditawarkan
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
                Simpan Layanan
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
