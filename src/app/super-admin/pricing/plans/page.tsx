"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  Tags,
} from "lucide-react";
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
  PLAN_FEATURES,
  isPlanFeatureKey,
  usableStrikePrice,
} from "@/lib/subscription";
import {
  EmptyState,
  Field,
  PageHeader,
  StatusPill,
  formatRupiah,
  selectClass,
} from "../../_components/ui";

interface PlanFeature {
  key: string;
  label: string;
  included: boolean;
}

/** Display-only strikethrough; renders nothing unless it beats the active price. */
function StrikePrice({
  strike,
  active,
}: {
  strike: number | null;
  active: number;
}) {
  const value = usableStrikePrice(strike, active);
  if (value === null) return null;
  return (
    <span className="ml-1 text-[11px] font-medium text-slate-400 line-through">
      {formatRupiah(value)}
    </span>
  );
}

interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: number;
  yearlyPrice: number;
  monthlyStrikePrice: number | null;
  yearlyStrikePrice: number | null;
  includedBranches: number;
  addonBranchMonthly: number;
  addonBranchYearly: number;
  maxOutlets: number | null;
  maxStaff: number | null;
  isActive: boolean;
  sortOrder: number;
  featureList: PlanFeature[];
}

interface FormState {
  code: string;
  name: string;
  description: string;
  monthlyPrice: string;
  yearlyPrice: string;
  monthlyStrikePrice: string;
  yearlyStrikePrice: string;
  addonBranchMonthly: string;
  addonBranchYearly: string;
  maxStaff: string;
  /** Entitlement keys from the central catalog, checked = included. */
  selectedFeatures: string[];
  /** Display-only facilities that are not entitlement keys. */
  featuresText: string;
  isActive: boolean;
  sortOrder: string;
}

const EMPTY_FORM: FormState = {
  code: "",
  name: "",
  description: "",
  monthlyPrice: "0",
  yearlyPrice: "0",
  monthlyStrikePrice: "",
  yearlyStrikePrice: "",
  addonBranchMonthly: "",
  addonBranchYearly: "",
  maxStaff: "",
  // Absensi wajah stays UNCHECKED by default: the slot is opt-in so a plan
  // never promises biometrics before verification/consent is ready.
  selectedFeatures: [
    ...PLAN_FEATURES.filter(
      (feature) =>
        feature.group === "Operasional" && feature.key !== "attendanceFace"
    ).map((feature) => feature.key),
  ],
  featuresText: "",
  isActive: true,
  sortOrder: "100",
};

export default function SuperAdminPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/super-admin/plans", {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { plans: Plan[] };
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat daftar harga paket.");
        return;
      }
      setPlans(payload.data.plans);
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

  const openEdit = (plan: Plan) => {
    setEditing(plan);
    setForm({
      code: plan.code,
      name: plan.name,
      description: plan.description ?? "",
      monthlyPrice: String(plan.monthlyPrice),
      yearlyPrice: String(plan.yearlyPrice),
      monthlyStrikePrice:
        plan.monthlyStrikePrice !== null ? String(plan.monthlyStrikePrice) : "",
      yearlyStrikePrice:
        plan.yearlyStrikePrice !== null ? String(plan.yearlyStrikePrice) : "",
      addonBranchMonthly:
        plan.addonBranchMonthly > 0 ? String(plan.addonBranchMonthly) : "",
      addonBranchYearly:
        plan.addonBranchYearly > 0 ? String(plan.addonBranchYearly) : "",
      maxStaff: plan.maxStaff === null ? "" : String(plan.maxStaff),
      selectedFeatures: plan.featureList
        .filter(
          (feature) => feature.included && isPlanFeatureKey(feature.key)
        )
        .map((feature) => feature.key),
      featuresText: plan.featureList
        .filter((feature) => !isPlanFeatureKey(feature.key))
        .map((feature) => feature.label)
        .join("\n"),
      isActive: plan.isActive,
      sortOrder: String(plan.sortOrder),
    });
    setOpen(true);
  };

  const buildFeatures = (text: string, existing: PlanFeature[]) => {
    const byLabel = new Map(existing.map((feature) => [feature.label, feature.key]));
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 30)
      .map((label) => ({ key: byLabel.get(label), label, included: true }));
  };

  const submit = async () => {
    if (saving) return;
    if (!form.name.trim()) {
      toast.error("Nama paket wajib diisi.");
      return;
    }
    if (!editing && !form.code.trim()) {
      toast.error("Kode paket wajib diisi.");
      return;
    }
    if (form.selectedFeatures.length === 0 && !form.featuresText.trim()) {
      toast.error("Pilih minimal satu fitur paket.");
      return;
    }

    const extras = buildFeatures(
      form.featuresText,
      (editing?.featureList ?? []).filter(
        (feature) => !isPlanFeatureKey(feature.key)
      )
    );
    const features = [
      ...PLAN_FEATURES.map((feature) => ({
        key: feature.key,
        label: feature.label,
        included: form.selectedFeatures.includes(feature.key),
      })),
      ...extras,
    ];

    const body = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      monthlyPrice: Number(form.monthlyPrice) || 0,
      yearlyPrice: Number(form.yearlyPrice) || 0,
      // Display-only compare-at prices. Empty clears them; validation of
      // "> harga aktif per siklus" happens server-side.
      monthlyStrikePrice: form.monthlyStrikePrice.trim()
        ? Number(form.monthlyStrikePrice)
        : null,
      yearlyStrikePrice: form.yearlyStrikePrice.trim()
        ? Number(form.yearlyStrikePrice)
        : null,
      // Every plan bundles exactly ONE branch. Add-ons are priced separately.
      addonBranchMonthly: form.addonBranchMonthly.trim()
        ? Number(form.addonBranchMonthly)
        : null,
      addonBranchYearly: form.addonBranchYearly.trim()
        ? Number(form.addonBranchYearly)
        : null,
      maxStaff: form.maxStaff.trim() ? Number(form.maxStaff) : null,
      features,
      isActive: form.isActive,
      sortOrder: Number(form.sortOrder) || 100,
      ...(editing ? {} : { code: form.code.trim().toUpperCase() }),
    };

    setSaving(true);
    try {
      const response = await fetch(
        editing ? `/api/super-admin/plans/${editing.id}` : "/api/super-admin/plans",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(body),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menyimpan paket.");
      }
      toast.success(payload.message ?? "Paket berhasil disimpan.");
      setOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan paket.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (plan: Plan) => {
    try {
      const response = await fetch(`/api/super-admin/plans/${plan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isActive: !plan.isActive }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal mengubah status paket.");
      }
      toast.success(
        plan.isActive
          ? `Paket ${plan.name} disembunyikan dari halaman publik.`
          : `Paket ${plan.name} ditampilkan kembali.`
      );
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mengubah status paket."
      );
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader
        badge="Harga & Promo"
        icon={Tags}
        title="Daftar Harga Paket"
        description="Harga yang Anda atur di sini langsung tampil di halaman pendaftaran publik dan halaman tagihan pemilik usaha."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 h-4 w-4" />
            Tambah Paket Baru
          </Button>
        }
      />

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {loading && plans.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Memuat daftar paket…
        </div>
      ) : plans.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white">
          <EmptyState message="Belum ada paket. Tambahkan paket pertama Anda." />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {plans.map((plan) => (
            <article
              key={plan.id}
              className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      {plan.name}
                    </h2>
                    <StatusPill
                      label={plan.isActive ? "Tampil" : "Disembunyikan"}
                      tone={plan.isActive ? "emerald" : "slate"}
                    />
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                      {plan.code}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    {plan.description ?? "Tanpa deskripsi."}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => openEdit(plan)}>
                  <Pencil className="mr-1 h-3.5 w-3.5" />
                  Edit
                </Button>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">
                    Bulanan
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    {plan.monthlyPrice === 0 ? (
                      "Gratis"
                    ) : (
                      <>
                        {formatRupiah(plan.monthlyPrice)}
                        <StrikePrice
                          strike={plan.monthlyStrikePrice}
                          active={plan.monthlyPrice}
                        />
                      </>
                    )}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">
                    Tahunan
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    {plan.yearlyPrice === 0 ? (
                      "Gratis"
                    ) : (
                      <>
                        {formatRupiah(plan.yearlyPrice)}
                        <StrikePrice
                          strike={plan.yearlyStrikePrice}
                          active={plan.yearlyPrice}
                        />
                      </>
                    )}
                  </p>
                </div>
              </div>

              <dl className="mt-3 space-y-1 text-[11px] text-slate-600">
                <div className="flex justify-between">
                  <dt>Termasuk cabang</dt>
                  <dd className="font-semibold text-slate-900">
                    {plan.includedBranches} cabang utama
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>Add-On cabang</dt>
                  <dd className="font-semibold text-slate-900">
                    {plan.addonBranchMonthly > 0
                      ? `${formatRupiah(plan.addonBranchMonthly)}/bulan`
                      : "Tidak dijual"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>Batas akun karyawan</dt>
                  <dd className="font-semibold text-slate-900">
                    {plan.maxStaff === null ? "Tanpa batas" : `${plan.maxStaff} akun`}
                  </dd>
                </div>
              </dl>

              <ul className="mt-3 flex-1 space-y-1.5 border-t border-slate-100 pt-3">
                {plan.featureList
                  .filter((feature) => feature.included)
                  .map((feature) => (
                    <li
                      key={feature.key}
                      className="flex items-start gap-1.5 text-[11px] text-slate-600"
                    >
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      {feature.label}
                    </li>
                  ))}
              </ul>

              <div className="mt-3 flex justify-end border-t border-slate-100 pt-3">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void toggleActive(plan)}
                >
                  {plan.isActive ? (
                    <EyeOff className="mr-1 h-3.5 w-3.5" />
                  ) : (
                    <Eye className="mr-1 h-3.5 w-3.5" />
                  )}
                  {plan.isActive ? "Sembunyikan" : "Tampilkan"}
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <p className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-3 text-[11px] leading-relaxed text-indigo-800">
        Perubahan harga langsung dipakai saat tagihan baru dibuat. Tagihan yang
        sudah terlanjur dibuat tidak berubah, sehingga riwayat pembayaran tetap
        akurat.
      </p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit Paket ${editing.name}` : "Tambah Paket Baru"}
            </DialogTitle>
            <DialogDescription>
              Atur harga, batas pemakaian, dan daftar fasilitas paket.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Kode Paket"
                hint={
                  editing
                    ? "Kode tidak bisa diubah."
                    : "Pakai STARTER, BASIC, PRO, atau ENTERPRISE agar paket bisa dipakai sebagai paket aktif toko."
                }
              >
                <Input
                  value={form.code}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      code: event.target.value.toUpperCase(),
                    }))
                  }
                  disabled={Boolean(editing)}
                  placeholder="PRO"
                  className="h-10"
                />
              </Field>
              <Field label="Nama Paket">
                <Input
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  placeholder="Pro"
                  className="h-10"
                />
              </Field>
            </div>

            <Field label="Deskripsi Singkat">
              <Input
                value={form.description}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, description: event.target.value }))
                }
                placeholder="Paket terlaris untuk kafe dengan dapur sendiri."
                className="h-10"
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Harga Bulanan (Rp)">
                <Input
                  type="number"
                  min={0}
                  value={form.monthlyPrice}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      monthlyPrice: event.target.value,
                    }))
                  }
                  className="h-10"
                />
              </Field>
              <Field label="Harga Tahunan (Rp)">
                <Input
                  type="number"
                  min={0}
                  value={form.yearlyPrice}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      yearlyPrice: event.target.value,
                    }))
                  }
                  className="h-10"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Harga Coret Bulanan (Rp)"
                hint="Opsional. Kosongkan bila tidak ada. Harus lebih besar dari harga bulanan aktif."
              >
                <Input
                  type="number"
                  min={0}
                  value={form.monthlyStrikePrice}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      monthlyStrikePrice: event.target.value,
                    }))
                  }
                  placeholder="Kosongkan bila tidak ada"
                  className="h-10"
                />
              </Field>
              <Field
                label="Harga Coret Tahunan (Rp)"
                hint="Opsional. Kosongkan bila tidak ada. Harus lebih besar dari harga tahunan aktif."
              >
                <Input
                  type="number"
                  min={0}
                  value={form.yearlyStrikePrice}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      yearlyStrikePrice: event.target.value,
                    }))
                  }
                  placeholder="Kosongkan bila tidak ada"
                  className="h-10"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Harga Add-On Cabang / Bulan (Rp)"
                hint="Kosongkan untuk memakai harga bawaan paket."
              >
                <Input
                  type="number"
                  min={0}
                  value={form.addonBranchMonthly}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      addonBranchMonthly: event.target.value,
                    }))
                  }
                  placeholder="Mengikuti harga bawaan"
                  className="h-10"
                />
              </Field>
              <Field
                label="Harga Add-On Cabang / Tahun (Rp)"
                hint="Kosongkan untuk memakai harga bawaan paket."
              >
                <Input
                  type="number"
                  min={0}
                  value={form.addonBranchYearly}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      addonBranchYearly: event.target.value,
                    }))
                  }
                  placeholder="Mengikuti harga bawaan"
                  className="h-10"
                />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Batas Akun Karyawan" hint="Kosongkan untuk tanpa batas.">
                <Input
                  type="number"
                  min={0}
                  value={form.maxStaff}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, maxStaff: event.target.value }))
                  }
                  placeholder="Tanpa batas"
                  className="h-10"
                />
              </Field>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-700">
                  Kuota cabang dasar
                </p>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                  <strong className="text-slate-900">1 cabang utama</strong>{" "}
                  untuk semua paket. Cabang berikutnya hanya lewat Add-On Cabang
                  yang sudah lunas.
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700">Fitur Paket</p>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Centang fitur yang terbuka untuk paket ini. Perubahan langsung
                berlaku tanpa rebuild setelah disimpan.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {PLAN_FEATURES.map((feature) => {
                  const checked = form.selectedFeatures.includes(feature.key);
                  return (
                    <label
                      key={feature.key}
                      className={
                        checked
                          ? "flex cursor-pointer items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50/50 p-2.5"
                          : "flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 p-2.5 hover:border-indigo-300"
                      }
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setForm((prev) => ({
                            ...prev,
                            selectedFeatures: checked
                              ? prev.selectedFeatures.filter(
                                  (key) => key !== feature.key
                                )
                              : [...prev.selectedFeatures, feature.key],
                          }))
                        }
                        className="mt-0.5 h-4 w-4 shrink-0"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-800">
                          {feature.label}
                        </span>
                        <span className="block text-[10px] text-slate-500">
                          {feature.group} · {feature.key}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <Field
              label="Fasilitas Tambahan (teks)"
              hint="Satu fasilitas per baris. Hanya tampilan — tidak membuka akses fitur."
            >
              <Textarea
                value={form.featuresText}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    featuresText: event.target.value,
                  }))
                }
                rows={3}
                placeholder={"Transaksi unlimited\nLaporan penjualan lengkap"}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Urutan Tampil">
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
              <Field label="Status Tampil">
                <select
                  value={form.isActive ? "ACTIVE" : "HIDDEN"}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      isActive: event.target.value === "ACTIVE",
                    }))
                  }
                  className={selectClass}
                >
                  <option value="ACTIVE">Tampil di halaman publik</option>
                  <option value="HIDDEN">Sembunyikan</option>
                </select>
              </Field>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Batal
              </Button>
              <Button onClick={() => void submit()} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : null}
                Simpan Paket
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
