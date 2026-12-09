"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Banknote,
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  RefreshCw,
  Save,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  SummaryStatGrid,
} from "@/components/ui/saas-surface";
import {
  payrollService,
  type CompensationBoard,
  type PayrollBoard,
} from "@/services/payroll.service";
import type { PayrollSchemeCode } from "@/lib/payroll";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useUserRole } from "@/hooks/use-user-role";

// ============================================================
// PAYROLL v1 — halaman admin (minimal).
//
// Alur: pilih cabang + periode → pratinjau dihitung server dari rekap
// Attendance → "Simpan Draft" mengunci snapshot sementara → bonus/potongan/
// catatan per staf → "Finalisasi" mengunci angka permanen → export CSV.
//
// Yang TIDAK dilakukan halaman ini (dan tidak ada di server): PPh 21, BPJS,
// THR, cuti berbayar, kasbon, lembur bertingkat, auto-transfer, atau posting
// beban gaji ke jurnal accounting. PIN/pinHash tidak pernah dibaca/ditampilkan.
// ============================================================

const SCHEME_LABEL: Record<PayrollSchemeCode, string> = {
  MONTHLY: "Bulanan",
  DAILY: "Harian",
  HOURLY: "Per jam",
};

/** 0 = Minggu … 6 = Sabtu (sama dengan kolom `weeklyOffDay`). */
const WEEKDAY_LABEL: Record<number, string> = {
  0: "Minggu",
  1: "Senin",
  2: "Selasa",
  3: "Rabu",
  4: "Kamis",
  5: "Jumat",
  6: "Sabtu",
};

const WEEKLY_OFF_OPTIONS = [
  { value: "none", label: "Tidak ada" },
  { value: "1", label: "Senin" },
  { value: "2", label: "Selasa" },
  { value: "3", label: "Rabu" },
  { value: "4", label: "Kamis" },
  { value: "5", label: "Jumat" },
  { value: "6", label: "Sabtu" },
  { value: "0", label: "Minggu" },
];

function weeklyOffLabel(value: number | null): string {
  if (value === null || value === undefined) return "Tidak ada";
  return WEEKDAY_LABEL[value] ?? "Tidak ada";
}

function formatHolidayDate(value: string): string {
  return new Date(`${value}T00:00:00`).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Admin",
  CASHIER: "Kasir",
  KITCHEN: "Dapur",
};

function dateInputValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function monthStartValue(): string {
  const now = new Date();
  return dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
}

function monthEndValue(): string {
  const now = new Date();
  return dateInputValue(new Date(now.getFullYear(), now.getMonth() + 1, 0));
}

function rupiah(value: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes} menit`;
  return `${hours} jam ${minutes} menit`;
}

type AdjustmentForm = { bonus: string; deduction: string; note: string };

function initialAdjustments(board: PayrollBoard): Record<string, AdjustmentForm> {
  return Object.fromEntries(
    board.items.map((item) => [
      item.userId,
      {
        bonus: item.bonus > 0 ? String(item.bonus) : "",
        deduction: item.deduction > 0 ? String(item.deduction) : "",
        note: item.note ?? "",
      },
    ])
  );
}

export default function PayrollPage() {
  const { role } = useUserRole();
  const isAdmin = role === "ADMIN";
  const { branchId: currentBranchId, branches } = useBranchContext();

  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [periodStart, setPeriodStart] = useState(monthStartValue);
  const [periodEnd, setPeriodEnd] = useState(monthEndValue);

  const [board, setBoard] = useState<PayrollBoard | null>(null);
  const [autoSyncHolidays, setAutoSyncHolidays] = useState(true);
  // Only adopt the run's own toggle when the branch/period selection changes:
  // otherwise every reload would overwrite what the owner just chose.
  const loadedBoardKey = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<
    "draft" | "adjust" | "finalize" | "export" | null
  >(null);
  const [adjustments, setAdjustments] = useState<Record<string, AdjustmentForm>>(
    {}
  );

  const [comp, setComp] = useState<CompensationBoard | null>(null);
  const [compLoading, setCompLoading] = useState(false);
  const [compSaving, setCompSaving] = useState(false);
  const [compForm, setCompForm] = useState<{
    userId: string;
    scheme: PayrollSchemeCode;
    baseRate: string;
    weeklyOffDay: string;
    effectiveFrom: string;
  }>({
    userId: "",
    scheme: "MONTHLY",
    baseRate: "",
    weeklyOffDay: "none",
    effectiveFrom: dateInputValue(new Date()),
  });

  // Active branch = explicit selection, else the branch context, else first.
  const activeBranchId =
    (selectedBranchId && branches.some((branch) => branch.id === selectedBranchId)
      ? selectedBranchId
      : "") ||
    (currentBranchId && branches.some((branch) => branch.id === currentBranchId)
      ? currentBranchId
      : branches[0]?.id ?? "");

  const rangeValid = Boolean(
    periodStart && periodEnd && periodStart <= periodEnd
  );

  const loadBoard = useCallback(async () => {
    if (!isAdmin || !activeBranchId || !rangeValid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await payrollService.getBoard({
        branchId: activeBranchId,
        periodStart,
        periodEnd,
        autoSyncNationalHolidays: autoSyncHolidays,
      });
      setBoard(data);
      const boardKey = `${data.branch.id}|${data.periodStart}|${data.periodEnd}`;
      if (loadedBoardKey.current !== boardKey) {
        loadedBoardKey.current = boardKey;
        setAutoSyncHolidays(data.autoSyncNationalHolidays);
      }
      setAdjustments(initialAdjustments(data));
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      setBoard(null);
      setError(message || "Gagal memuat payroll");
    } finally {
      setLoading(false);
    }
  }, [isAdmin, activeBranchId, periodStart, periodEnd, rangeValid, autoSyncHolidays]);

  const loadCompensations = useCallback(async () => {
    if (!isAdmin || !activeBranchId) return;
    setCompLoading(true);
    try {
      const data = await payrollService.listCompensations(activeBranchId);
      setComp(data);
      setCompForm((prev) => ({
        ...prev,
        userId:
          prev.userId && data.staff.some((member) => member.id === prev.userId)
            ? prev.userId
            : data.staff[0]?.id ?? "",
      }));
    } catch {
      setComp(null);
    } finally {
      setCompLoading(false);
    }
  }, [isAdmin, activeBranchId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (active) await loadBoard();
    };
    void run();
    return () => {
      active = false;
    };
  }, [loadBoard]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (active) await loadCompensations();
    };
    void run();
    return () => {
      active = false;
    };
  }, [loadCompensations]);

  const setAdjustment = (userId: string, patch: Partial<AdjustmentForm>) => {
    setAdjustments((prev) => ({
      ...prev,
      [userId]: {
        bonus: prev[userId]?.bonus ?? "",
        deduction: prev[userId]?.deduction ?? "",
        note: prev[userId]?.note ?? "",
        ...patch,
      },
    }));
  };

  const payloadAdjustments = useMemo(() => {
    if (!board) return [];
    return board.items.map((item) => {
      const form = adjustments[item.userId];
      return {
        userId: item.userId,
        bonus: Number(form?.bonus || 0) || 0,
        deduction: Number(form?.deduction || 0) || 0,
        note: form?.note?.trim() || null,
      };
    });
  }, [board, adjustments]);

  const invalidAdjustment = payloadAdjustments.some(
    (row) => row.bonus < 0 || row.deduction < 0
  );

  const saveDraft = async () => {
    if (!activeBranchId || !rangeValid || action) return;
    setAction("draft");
    try {
      const data = await payrollService.saveDraft({
        branchId: activeBranchId,
        periodStart,
        periodEnd,
        autoSyncNationalHolidays: autoSyncHolidays,
      });
      setBoard(data);
      setAdjustments(initialAdjustments(data));
      toast.success("Draft payroll tersimpan");
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menyimpan draft payroll");
    } finally {
      setAction(null);
    }
  };

  const saveAdjustments = async () => {
    if (!board?.runId || !board.canEdit || action) return;
    if (invalidAdjustment) {
      toast.error("Bonus dan potongan tidak boleh negatif.");
      return;
    }
    setAction("adjust");
    try {
      const data = await payrollService.updateAdjustments(
        board.runId,
        payloadAdjustments
      );
      setBoard(data);
      setAdjustments(initialAdjustments(data));
      toast.success("Penyesuaian payroll tersimpan");
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menyimpan penyesuaian payroll");
    } finally {
      setAction(null);
    }
  };

  const finalize = async () => {
    if (!board?.runId || !board.canEdit || action) return;
    const confirmed = window.confirm(
      "Finalisasi payroll periode ini? Angka snapshot akan dikunci dan tidak berubah meskipun tarif dasar atau absensi diubah kemudian."
    );
    if (!confirmed) return;
    setAction("finalize");
    try {
      const data = await payrollService.finalize(board.runId);
      setBoard(data);
      setAdjustments(initialAdjustments(data));
      toast.success("Payroll difinalisasi");
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal finalisasi payroll");
    } finally {
      setAction(null);
    }
  };

  const exportCsv = async () => {
    if (!board?.runId || action) return;
    setAction("export");
    try {
      const response = await fetch(
        `/api/payroll/export?runId=${encodeURIComponent(board.runId)}`,
        { credentials: "same-origin" }
      );
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || "Gagal mengekspor payroll");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `payroll-${board.branch.code}-${board.periodStart}-${board.periodEnd}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengekspor payroll");
    } finally {
      setAction(null);
    }
  };

  const saveCompensation = async () => {
    if (!activeBranchId || compSaving) return;
    if (!compForm.userId) {
      toast.error("Pilih staf terlebih dahulu.");
      return;
    }
    const rate = Number(compForm.baseRate);
    if (!Number.isInteger(rate) || rate < 0) {
      toast.error("Tarif dasar harus bilangan bulat Rupiah (tanpa desimal).");
      return;
    }
    setCompSaving(true);
    try {
      await payrollService.upsertCompensation({
        branchId: activeBranchId,
        userId: compForm.userId,
        scheme: compForm.scheme,
        baseRate: rate,
        weeklyOffDay:
          compForm.weeklyOffDay === "none"
            ? null
            : Number(compForm.weeklyOffDay),
        effectiveFrom: compForm.effectiveFrom,
      });
      toast.success("Skema gaji tersimpan");
      await Promise.all([loadCompensations(), loadBoard()]);
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menyimpan skema gaji");
    } finally {
      setCompSaving(false);
    }
  };

  const selectCompStaff = (userId: string) => {
    const row = comp?.rows.find((item) => item.userId === userId);
    setCompForm((prev) => ({
      ...prev,
      userId,
      scheme: row?.scheme ?? prev.scheme,
      baseRate: row ? String(row.baseRate) : "",
      weeklyOffDay:
        row && row.weeklyOffDay !== null
          ? String(row.weeklyOffDay)
          : "none",
      effectiveFrom: row?.effectiveFrom ?? prev.effectiveFrom,
    }));
  };

  if (role && !isAdmin) {
    return (
      <SectionCard
        title="Payroll hanya untuk admin"
        description="Halaman gaji staf hanya dapat dibuka oleh pemilik/admin toko."
      >
        <p className="text-sm text-[#6E655D]">
          Hubungi pemilik toko bila Anda membutuhkan data penggajian.
        </p>
      </SectionCard>
    );
  }

  const activeBranch = branches.find((branch) => branch.id === activeBranchId);
  const statusLabel =
    board?.status === "FINALIZED"
      ? "Final"
      : board?.status === "DRAFT"
        ? "Draft"
        : "Pratinjau";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Keuangan"
        title="Payroll"
        description="Hitung gaji staf dari rekap absensi per cabang. Tanpa pajak, BPJS, THR, atau transfer otomatis — dan tidak diposting ke jurnal accounting."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                void loadBoard();
                void loadCompensations();
              }}
              disabled={loading || action !== null}
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
              Muat Ulang
            </Button>
            <Button
              variant="outline"
              onClick={() => void exportCsv()}
              disabled={!board?.runId || action !== null}
            >
              {action === "export" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              Export CSV
            </Button>
          </div>
        }
      />

      <SectionCard
        title="Cabang & Periode"
        description="Rekap jam kerja mengikuti aturan yang sama dengan menu Absensi: hanya sesi yang sudah absen pulang yang dihitung."
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label>Cabang</Label>
            <Select
              value={activeBranchId}
              onValueChange={(value) => setSelectedBranchId(value ?? "")}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Pilih cabang">
                  {activeBranch
                    ? `${activeBranch.name} (${activeBranch.code})`
                    : "Pilih cabang"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {branches.map((branch) => (
                  <SelectItem key={branch.id} value={branch.id}>
                    {branch.name} ({branch.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="payroll-start">Periode Mulai</Label>
            <Input
              id="payroll-start"
              type="date"
              value={periodStart}
              max={periodEnd}
              onChange={(event) => setPeriodStart(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="payroll-end">Periode Akhir</Label>
            <Input
              id="payroll-end"
              type="date"
              value={periodEnd}
              min={periodStart}
              onChange={(event) => setPeriodEnd(event.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button
              className="w-full"
              onClick={() => {
                void loadBoard();
                void loadCompensations();
              }}
              disabled={!activeBranchId || !rangeValid || loading}
            >
              {loading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Banknote className="mr-2 h-4 w-4" />
              )}
              Tampilkan Payroll
            </Button>
          </div>
        </div>

        <div className="mt-4 space-y-2 rounded-lg bg-[#F4EFE6]/60 px-3 py-3">
          <label className="flex items-center gap-2 text-sm font-medium text-[#1F1B18]">
            <input
              type="checkbox"
              checked={autoSyncHolidays}
              onChange={(event) => setAutoSyncHolidays(event.target.checked)}
              disabled={board?.status === "FINALIZED"}
              className="h-4 w-4 accent-[#1F1B18] disabled:opacity-50"
            />
            Sinkron Libur Nasional Otomatis
          </label>
          <p className="text-[11px] leading-relaxed text-[#8B8175]">
            Staf bulanan tetap dibayar pada libur nasional yang tidak dia
            masuki. Bila staf tetap masuk di hari libur, hari itu dihitung satu
            kali lewat kehadiran (tidak dobel). Daftar tanggal yang dipakai ikut
            dibekukan saat payroll difinalisasi.
          </p>
          {board ? (
            board.autoSyncNationalHolidays ? (
              board.holidayDates.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                    Libur nasional periode ini
                  </span>
                  {board.holidayDates.map((holiday) => (
                    <StatusBadge
                      key={holiday.date}
                      label={`${formatHolidayDate(holiday.date)} — ${holiday.name}`}
                      tone="info"
                    />
                  ))}
                  {board.holidaySource === "FALLBACK" ? (
                    <span className="text-[11px] text-[#7A5312]">
                      daftar cadangan (API libur sedang tidak tersedia)
                    </span>
                  ) : null}
                </div>
              ) : (
                <p className="text-[11px] text-[#8B8175]">
                  Tidak ada libur nasional pada periode ini.
                </p>
              )
            ) : (
              <p className="text-[11px] text-[#8B8175]">
                Sinkron libur nasional nonaktif untuk periode/run ini; hanya
                libur mingguan tetap staf yang dibayar.
              </p>
            )
          ) : null}
          {board && board.status !== "FINALIZED" ? (
            <p className="text-[11px] text-[#8B8175]">
              Perubahan toggle berlaku saat pratinjau dihitung ulang / draft
              disimpan; run final terkunci.
            </p>
          ) : null}
        </div>
      </SectionCard>

      {!rangeValid ? (
        <p className="rounded-lg bg-[#FBECEB] px-3 py-2 text-xs text-[#8E2E2B]">
          Tanggal mulai tidak boleh setelah tanggal akhir.
        </p>
      ) : error ? (
        <p className="rounded-lg bg-[#FBECEB] px-3 py-2 text-xs text-[#8E2E2B]">
          {error}
        </p>
      ) : null}

      {board ? (
        <>
          {board.warnings.length > 0 ? (
            <div className="space-y-2">
              {board.warnings.map((warning) => (
                <p
                  key={warning}
                  className="rounded-lg border border-[#F0D9B5] bg-[#FFF7E8] px-3 py-2 text-xs leading-relaxed text-[#7A5312]"
                >
                  {warning}
                </p>
              ))}
            </div>
          ) : null}

          <SummaryStatGrid columns={4}>
            <StatCard
              label="Staf Tercatat"
              value={String(board.totals.staffCount)}
              hint={`${board.branch.name} (${board.branch.code})`}
              tone="emerald"
            />
            <StatCard
              label="Hari Hadir"
              value={String(board.totals.presentDays)}
              hint="PRESENT + LATE"
              tone="indigo"
            />
            <StatCard
              label="Jam Kerja"
              value={formatMinutes(board.totals.totalWorkedMinutes)}
              hint="Sesi tertutup saja"
              tone="slate"
            />
            <StatCard
              label="Total Gaji Bersih"
              value={rupiah(board.totals.netAmount)}
              hint={
                board.totals.openSessions > 0
                  ? `${board.totals.openSessions} sesi belum pulang`
                  : "Snapshot periode ini"
              }
              tone={board.totals.openSessions > 0 ? "amber" : "emerald"}
            />
          </SummaryStatGrid>

          <SectionCard
            title="Rincian Payroll"
            description="Pratinjau belum tersimpan. Simpan draft untuk mengunci snapshot sementara, lalu isi bonus/potongan/catatan sebelum finalisasi."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={statusLabel}
                  tone={
                    board.status === "FINALIZED"
                      ? "success"
                      : board.status === "DRAFT"
                        ? "info"
                        : "neutral"
                  }
                />
                <Button
                  variant="outline"
                  onClick={() => void saveDraft()}
                  disabled={
                    !board.canEdit || action !== null || !activeBranchId || !rangeValid
                  }
                >
                  {action === "draft" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Simpan Draft
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void saveAdjustments()}
                  disabled={!board.runId || !board.canEdit || action !== null}
                >
                  {action === "adjust" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Simpan Penyesuaian
                </Button>
                <Button
                  onClick={() => void finalize()}
                  disabled={!board.runId || !board.canEdit || action !== null}
                >
                  {action === "finalize" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  Finalisasi
                </Button>
              </div>
            }
          >
            {loading ? (
              <div className="flex items-center justify-center py-10 text-[#8B8175]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : board.items.length === 0 ? (
              <p className="rounded-lg bg-[#F4EFE6]/70 px-3 py-4 text-center text-xs text-[#6E655D]">
                Belum ada absensi staf pada periode dan cabang ini.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[#EFE8DC]">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#EFE8DC] text-left text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                      <th className="px-3 py-3">Staf</th>
                      <th className="px-3 py-3">Skema</th>
                      <th className="px-3 py-3">Hadir</th>
                      <th className="px-3 py-3">Jam Kerja</th>
                      <th className="px-3 py-3">Sesi</th>
                      <th className="px-3 py-3 text-right">Gaji Kotor</th>
                      <th className="px-3 py-3">Bonus</th>
                      <th className="px-3 py-3">Potongan</th>
                      <th className="px-3 py-3">Catatan</th>
                      <th className="px-3 py-3 text-right">Gaji Bersih</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.items.map((item) => (
                      <tr
                        key={item.userId}
                        className="border-b border-[#F4EFE6] last:border-0"
                      >
                        <td className="px-3 py-3">
                          <p className="font-medium text-[#1F1B18]">
                            {item.userName}
                          </p>
                          <p className="text-[11px] text-[#8B8175]">
                            {ROLE_LABEL[item.userRole] ?? item.userRole}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-[#6E655D]">
                          {item.scheme ? (
                            <>
                              <p>{SCHEME_LABEL[item.scheme]}</p>
                              <p className="text-[11px] tabular-nums">
                                {rupiah(item.baseRate)}
                              </p>
                            </>
                          ) : (
                            <StatusBadge label="Belum diatur" tone="warning" />
                          )}
                        </td>
                        <td className="px-3 py-3 tabular-nums">
                          {item.scheme === "MONTHLY" ? (
                            <>
                              <p>
                                Hadir {item.presentDays} hari + Libur{" "}
                                {item.paidHolidayDays} hari = {item.paidDays}
                                {item.calendarDays > 0
                                  ? `/${item.calendarDays}`
                                  : ""}{" "}
                                hari
                              </p>
                              {item.paidHolidayDays > 0 ? (
                                <p className="text-[11px] text-[#8B8175]">
                                  {item.holidayDates
                                    .map(formatHolidayDate)
                                    .join(", ")}
                                </p>
                              ) : null}
                            </>
                          ) : (
                            <p>{item.presentDays} hari</p>
                          )}
                        </td>
                        <td className="px-3 py-3 tabular-nums text-[#6E655D]">
                          {formatMinutes(item.totalWorkedMinutes)}
                        </td>
                        <td className="px-3 py-3">
                          {item.openSessions > 0 ? (
                            <StatusBadge
                              label={`${item.openSessions} terbuka`}
                              tone="warning"
                            />
                          ) : (
                            <span className="text-[#8B8175]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {rupiah(item.grossAmount)}
                        </td>
                        <td className="px-3 py-3">
                          <Input
                            type="number"
                            min={0}
                            step={1000}
                            value={adjustments[item.userId]?.bonus ?? ""}
                            onChange={(event) =>
                              setAdjustment(item.userId, {
                                bonus: event.target.value,
                              })
                            }
                            disabled={!board.canEdit || action !== null}
                            className="h-9 w-28 tabular-nums"
                            aria-label={`Bonus ${item.userName}`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <Input
                            type="number"
                            min={0}
                            step={1000}
                            value={adjustments[item.userId]?.deduction ?? ""}
                            onChange={(event) =>
                              setAdjustment(item.userId, {
                                deduction: event.target.value,
                              })
                            }
                            disabled={!board.canEdit || action !== null}
                            className="h-9 w-28 tabular-nums"
                            aria-label={`Potongan ${item.userName}`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <Input
                            value={adjustments[item.userId]?.note ?? ""}
                            onChange={(event) =>
                              setAdjustment(item.userId, {
                                note: event.target.value,
                              })
                            }
                            maxLength={200}
                            disabled={!board.canEdit || action !== null}
                            className="h-9 w-44"
                            placeholder="Opsional"
                            aria-label={`Catatan ${item.userName}`}
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-[#1F1B18]">
                          {rupiah(item.netAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E655D]">
              <p>
                Gaji kotor: MONTHLY diprorata per hari dibayar (hadir +
                libur mingguan/nasional yang tidak dimasuki), DAILY per hari
                hadir, HOURLY per jam sesi tertutup.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <span>Kotor {rupiah(board.totals.grossAmount)}</span>
                <span>Bonus {rupiah(board.totals.bonus)}</span>
                <span>Potongan {rupiah(board.totals.deduction)}</span>
                <span className="font-semibold text-[#1F1B18]">
                  Bersih {rupiah(board.totals.netAmount)}
                </span>
              </div>
            </div>

            {board.status === "FINALIZED" ? (
              <p className="mt-3 flex items-center gap-2 rounded-lg bg-[#F1F7EE] px-3 py-2 text-xs text-[#3F5B39]">
                <Lock className="h-3.5 w-3.5" />
                Payroll ini sudah final
                {board.finalizedAt
                  ? ` pada ${new Date(board.finalizedAt).toLocaleString("id-ID")}`
                  : ""}
                . Perubahan tarif dasar atau absensi setelahnya tidak mengubah
                snapshot ini.
              </p>
            ) : null}
          </SectionCard>
        </>
      ) : loading ? (
        <div className="flex items-center justify-center py-16 text-[#8B8175]">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : null}

      <SectionCard
        title="Skema Gaji"
        description="Tarif integer Rupiah per staf di cabang terpilih. Tarif yang berlaku adalah baris terbaru dengan tanggal berlaku ≤ akhir periode. Hari libur mingguan opsional hanya membayar hari libur untuk skema bulanan."
        action={
          compLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Staf</Label>
            <Select
              value={compForm.userId}
              onValueChange={(value) => selectCompStaff(value ?? "")}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Pilih staf">
                  {comp?.staff.find((member) => member.id === compForm.userId)
                    ?.name ?? "Pilih staf"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(comp?.staff ?? []).map((member) => (
                  <SelectItem key={member.id} value={member.id}>
                    {member.name} — {ROLE_LABEL[member.role] ?? member.role}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Skema</Label>
            <Select
              value={compForm.scheme}
              onValueChange={(value) =>
                setCompForm((prev) => ({
                  ...prev,
                  scheme: (value as PayrollSchemeCode) ?? "MONTHLY",
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue>{SCHEME_LABEL[compForm.scheme]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SCHEME_LABEL) as PayrollSchemeCode[]).map(
                  (scheme) => (
                    <SelectItem key={scheme} value={scheme}>
                      {SCHEME_LABEL[scheme]}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Hari Libur Mingguan</Label>
            <Select
              value={compForm.weeklyOffDay}
              onValueChange={(value) =>
                setCompForm((prev) => ({
                  ...prev,
                  weeklyOffDay: value ?? "none",
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue>
                  {WEEKLY_OFF_OPTIONS.find(
                    (option) => option.value === compForm.weeklyOffDay
                  )?.label ?? "Tidak ada"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {WEEKLY_OFF_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-[#8B8175]">
              Opsional, hanya untuk skema bulanan.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="comp-rate">Tarif Dasar (Rp)</Label>
            <Input
              id="comp-rate"
              type="number"
              min={0}
              step={1000}
              value={compForm.baseRate}
              onChange={(event) =>
                setCompForm((prev) => ({
                  ...prev,
                  baseRate: event.target.value,
                }))
              }
              placeholder="Tanpa desimal"
              className="h-10"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="comp-from">Berlaku Sejak</Label>
            <Input
              id="comp-from"
              type="date"
              value={compForm.effectiveFrom}
              onChange={(event) =>
                setCompForm((prev) => ({
                  ...prev,
                  effectiveFrom: event.target.value,
                }))
              }
              className="h-10"
            />
          </div>
          <div className="flex items-end">
            <Button
              className="w-full"
              onClick={() => void saveCompensation()}
              disabled={compSaving || !activeBranchId}
            >
              {compSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              Simpan Skema
            </Button>
          </div>
        </div>

        <div className="mt-5">
          {!comp || comp.rows.length === 0 ? (
            <p className="rounded-lg bg-[#F4EFE6]/70 px-3 py-4 text-center text-xs text-[#6E655D]">
              Belum ada skema gaji di cabang ini. Tambahkan tarif agar gaji kotor
              dapat dihitung.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-[#EFE8DC]">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#EFE8DC] text-left text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                    <th className="px-4 py-3">Staf</th>
                    <th className="px-4 py-3">Skema</th>
                    <th className="px-4 py-3">Libur Mingguan</th>
                    <th className="px-4 py-3">Tarif Dasar</th>
                    <th className="px-4 py-3">Berlaku Sejak</th>
                  </tr>
                </thead>
                <tbody>
                  {comp.rows.map((row) => (
                    <tr
                      key={row.userId}
                      className="border-b border-[#F4EFE6] last:border-0"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#1F1B18]">
                          {row.userName}
                        </p>
                        <p className="text-[11px] text-[#8B8175]">
                          {ROLE_LABEL[row.userRole] ?? row.userRole}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[#6E655D]">
                        {SCHEME_LABEL[row.scheme]}
                      </td>
                      <td className="px-4 py-3 text-[#6E655D]">
                        {weeklyOffLabel(row.weeklyOffDay)}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {rupiah(row.baseRate)}
                      </td>
                      <td className="px-4 py-3 text-[#6E655D]">
                        {new Date(`${row.effectiveFrom}T00:00:00`).toLocaleDateString(
                          "id-ID",
                          { day: "2-digit", month: "long", year: "numeric" }
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </SectionCard>

      <p className="text-[11px] leading-relaxed text-[#8B8175]">
        Payroll v1 tidak menghitung PPh 21, BPJS, THR, cuti berbayar berkuota,
        kasbon, atau lembur bertingkat; tidak mentransfer dana; dan tidak
        memposting beban gaji ke jurnal accounting. Libur mingguan & libur
        nasional hanya menambah hari dibayar skema MONTHLY, tanpa upah lembur
        ganda di tanggal merah. Data PIN absensi tidak pernah dibaca atau
        diekspor.
      </p>
    </div>
  );
}
