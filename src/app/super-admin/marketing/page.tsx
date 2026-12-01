"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgePercent, Loader2, Pencil, Plus } from "lucide-react";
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
  dateInputValue,
  formatDate,
  formatRupiah,
  selectClass,
} from "../_components/ui";

interface Promo {
  id: string;
  code: string;
  title: string;
  discountType: "PERCENT" | "FIXED";
  discountValue: number;
  validFrom: string | null;
  validUntil: string | null;
  maxUsage: number;
  usedCount: number;
  targetPlanCode: string | null;
  isActive: boolean;
}

interface Plan {
  id: string;
  code: string;
  name: string;
}

interface FormState {
  code: string;
  title: string;
  discountType: "PERCENT" | "FIXED";
  discountValue: string;
  validFrom: string;
  validUntil: string;
  maxUsage: string;
  targetPlanCode: string;
  isActive: boolean;
}

const EMPTY_FORM: FormState = {
  code: "",
  title: "",
  discountType: "PERCENT",
  discountValue: "10",
  validFrom: "",
  validUntil: "",
  maxUsage: "0",
  targetPlanCode: "",
  isActive: true,
};

function discountLabel(promo: Promo): string {
  return promo.discountType === "PERCENT"
    ? `${promo.discountValue}%`
    : formatRupiah(promo.discountValue);
}

export default function SuperAdminMarketingPage() {
  const [items, setItems] = useState<Promo[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Promo | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [promoResponse, planResponse] = await Promise.all([
        fetch("/api/super-admin/promos", {
          cache: "no-store",
          credentials: "include",
        }),
        fetch("/api/super-admin/plans", {
          cache: "no-store",
          credentials: "include",
        }),
      ]);
      const promoPayload = (await promoResponse.json().catch(() => null)) as {
        success?: boolean;
        data?: { promos: Promo[] };
        message?: string;
      } | null;
      const planPayload = (await planResponse.json().catch(() => null)) as {
        success?: boolean;
        data?: { plans: Plan[] };
      } | null;
      if (!promoResponse.ok || !promoPayload?.success || !promoPayload.data) {
        setError(promoPayload?.message ?? "Gagal memuat daftar promo.");
        return;
      }
      setItems(promoPayload.data.promos);
      if (planPayload?.success && planPayload.data) {
        setPlans(planPayload.data.plans);
      }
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

  const openEdit = (promo: Promo) => {
    setEditing(promo);
    setForm({
      code: promo.code,
      title: promo.title,
      discountType: promo.discountType,
      discountValue: String(promo.discountValue),
      validFrom: dateInputValue(promo.validFrom),
      validUntil: dateInputValue(promo.validUntil),
      maxUsage: String(promo.maxUsage),
      targetPlanCode: promo.targetPlanCode ?? "",
      isActive: promo.isActive,
    });
    setOpen(true);
  };

  const submit = async () => {
    if (saving) return;
    if (!form.title.trim()) {
      toast.error("Nama promo wajib diisi.");
      return;
    }
    if (!editing && !form.code.trim()) {
      toast.error("Kode promo wajib diisi.");
      return;
    }
    const discountValue = Number(form.discountValue) || 0;
    if (discountValue <= 0) {
      toast.error("Nilai diskon harus lebih dari 0.");
      return;
    }
    if (form.discountType === "PERCENT" && discountValue > 100) {
      toast.error("Potongan persen maksimal 100%.");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch(
        editing
          ? `/api/super-admin/promos/${editing.id}`
          : "/api/super-admin/promos",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            ...(editing ? {} : { code: form.code.trim().toUpperCase() }),
            title: form.title.trim(),
            discountType: form.discountType,
            discountValue,
            validFrom: form.validFrom || null,
            validUntil: form.validUntil || null,
            maxUsage: Number(form.maxUsage) || 0,
            targetPlanCode: form.targetPlanCode || null,
            isActive: form.isActive,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menyimpan promo.");
      }
      toast.success(payload.message ?? "Promo berhasil disimpan.");
      setOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan promo.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (promo: Promo) => {
    try {
      const response = await fetch(`/api/super-admin/promos/${promo.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isActive: !promo.isActive }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal mengubah status promo.");
      }
      toast.success(promo.isActive ? "Promo dinonaktifkan." : "Promo diaktifkan.");
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mengubah status promo."
      );
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        badge="Harga & Promo"
        icon={BadgePercent}
        title="Promo & Harga Marketing"
        description="Buat kode diskon untuk menarik pendaftar baru maupun perpanjangan paket, lalu pantau jumlah pemakaiannya."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 h-4 w-4" />
            Buat Kode Promo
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
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Kode & Nama Promo</th>
                <th className="px-4 py-3 font-semibold">Potongan</th>
                <th className="px-4 py-3 font-semibold">Berlaku</th>
                <th className="px-4 py-3 font-semibold">Pemakaian</th>
                <th className="px-4 py-3 font-semibold">Paket</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memuat promo…
                    </span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <EmptyState message="Belum ada kode promo. Buat promo pertama Anda." />
                  </td>
                </tr>
              ) : (
                items.map((promo) => (
                  <tr key={promo.id} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-mono text-xs font-bold text-indigo-700">
                        {promo.code}
                      </p>
                      <p className="text-[11px] text-slate-600">{promo.title}</p>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-slate-900">
                      {discountLabel(promo)}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-600">
                      {formatDate(promo.validFrom)} – {formatDate(promo.validUntil)}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-600">
                      {promo.usedCount} dipakai
                      <br />
                      {promo.maxUsage > 0
                        ? `dari ${promo.maxUsage} kuota`
                        : "tanpa batas"}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-600">
                      {promo.targetPlanCode ?? "Semua paket"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        label={promo.isActive ? "Aktif" : "Nonaktif"}
                        tone={promo.isActive ? "emerald" : "slate"}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEdit(promo)}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void toggleActive(promo)}
                        >
                          {promo.isActive ? "Nonaktifkan" : "Aktifkan"}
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
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit Promo ${editing.code}` : "Buat Kode Promo"}
            </DialogTitle>
            <DialogDescription>
              Kode promo dipakai saat mencatat pembayaran manual atau
              perpanjangan langganan.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Kode Promo" hint={editing ? "Tidak bisa diubah." : "Misal HEMAT50."}>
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
              <Field label="Nama Promo">
                <Input
                  value={form.title}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, title: event.target.value }))
                  }
                  placeholder="Diskon 50% Perpanjangan"
                  className="h-10"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Jenis Potongan">
                <select
                  value={form.discountType}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      discountType: event.target.value as "PERCENT" | "FIXED",
                    }))
                  }
                  className={selectClass}
                >
                  <option value="PERCENT">Persen (%)</option>
                  <option value="FIXED">Rupiah (Rp)</option>
                </select>
              </Field>
              <Field
                label={
                  form.discountType === "PERCENT"
                    ? "Besar Potongan (%)"
                    : "Besar Potongan (Rp)"
                }
              >
                <Input
                  type="number"
                  min={1}
                  value={form.discountValue}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      discountValue: event.target.value,
                    }))
                  }
                  className="h-10"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mulai Berlaku">
                <Input
                  type="date"
                  value={form.validFrom}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, validFrom: event.target.value }))
                  }
                  className="h-10"
                />
              </Field>
              <Field label="Berakhir">
                <Input
                  type="date"
                  value={form.validUntil}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      validUntil: event.target.value,
                    }))
                  }
                  className="h-10"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Batas Kuota" hint="0 = tanpa batas pemakaian.">
                <Input
                  type="number"
                  min={0}
                  value={form.maxUsage}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, maxUsage: event.target.value }))
                  }
                  className="h-10"
                />
              </Field>
              <Field label="Berlaku untuk Paket">
                <select
                  value={form.targetPlanCode}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      targetPlanCode: event.target.value,
                    }))
                  }
                  className={selectClass}
                >
                  <option value="">Semua paket</option>
                  {plans.map((plan) => (
                    <option key={plan.id} value={plan.code}>
                      {plan.name}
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
                Promo aktif dan bisa dipakai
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
                Simpan Promo
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
