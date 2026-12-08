"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CalendarCheck,
  Clock,
  Download,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Timer,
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
  EmptyStateCard,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  SummaryStatGrid,
  formatTanggal,
  type StatusTone,
} from "@/components/ui/saas-surface";
import {
  attendanceService,
  type AttendanceLog,
  type AttendanceRecord,
  type AttendanceStatus,
  type AttendanceSummary,
} from "@/services/attendance.service";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useUserRole } from "@/hooks/use-user-role";
import { userService } from "@/services/shift.service";

// ============================================================
// ABSENSI — papan jam kehadiran karyawan.
//
// Dua peran, dua tampilan (server tetap penentu akhirnya):
//   - Staf operasional (CASHIER/KITCHEN): form "Absen Masuk" / "Absen Pulang"
//     dengan PIN + riwayat MILIK SENDIRI (server memfilter per sesi).
//   - ADMIN: HANYA memantau — log absensi cabang + rekap + export CSV. Form
//     PIN tidak ditampilkan, dan POST clock-in/out menolak ADMIN dengan 403
//     ADMIN_MONITORING_ONLY di server.
// ============================================================

const STATUS_META: Record<
  AttendanceStatus,
  { label: string; tone: StatusTone }
> = {
  PRESENT: { label: "Hadir", tone: "success" },
  LATE: { label: "Terlambat", tone: "warning" },
  ABSENT: { label: "Tidak Hadir", tone: "danger" },
  ON_LEAVE: { label: "Izin / Cuti", tone: "info" },
};

const jam = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

/** Durasi kerja dalam "Xj Ym" — berjalan terus selama shift belum ditutup. */
function durasi(masuk: string, pulang: string | null, now: number): string {
  const start = new Date(masuk).getTime();
  const end = pulang ? new Date(pulang).getTime() : now;
  const diff = Math.max(0, end - start);
  const hours = Math.floor(diff / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  if (hours === 0) return `${minutes} menit`;
  return `${hours} jam ${minutes} menit`;
}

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

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Admin",
  CASHIER: "Kasir",
  KITCHEN: "Dapur",
};

function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes} menit`;
  return `${hours} jam ${minutes} menit`;
}

export default function AttendancePage() {
  const [today, setToday] = useState<AttendanceRecord | null>(null);
  const [items, setItems] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notes, setNotes] = useState("");
  // PIN lives only in this component while typing; it is cleared after submit
  // and never stored in localStorage or any global state.
  const [pin, setPin] = useState("");
  const pinValid = /^\d{4,6}$/.test(pin);

  // Admin recap. The server independently enforces ADMIN + branch scope, so
  // hiding the section here is only a presentation choice.
  const { role } = useUserRole();
  const isAdmin = role === "ADMIN";
  const { branchId: currentBranchId, branches } = useBranchContext();
  const [staff, setStaff] = useState<
    Array<{ id: string; name: string; role: string }>
  >([]);
  const [selectedRecapBranchId, setSelectedRecapBranchId] = useState("");
  const [recapFrom, setRecapFrom] = useState(monthStartValue);
  const [recapTo, setRecapTo] = useState(() => dateInputValue(new Date()));
  const [recapUserId, setRecapUserId] = useState("ALL");
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Admin monitoring log (raw rows of the selected branch).
  const [log, setLog] = useState<AttendanceLog | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);

  // Jam berjalan untuk durasi shift & jam besar di kartu absen.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    try {
      const data = await attendanceService.getMine();
      setToday(data.today);
      setItems(data.items);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal memuat data absensi");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Default to the active branch (or the first assigned one) without a
  // setState-in-effect cascade; an explicit selection always wins.
  const recapBranchId =
    (selectedRecapBranchId &&
    branches.some((b) => b.id === selectedRecapBranchId)
      ? selectedRecapBranchId
      : "") ||
    (currentBranchId && branches.some((b) => b.id === currentBranchId)
      ? currentBranchId
      : branches[0]?.id ?? "");

  // Staff list for the optional per-employee filter (ADMIN endpoint).
  useEffect(() => {
    if (!isAdmin) return;
    userService
      .listUsers()
      .then(({ items }) =>
        setStaff(items.map(({ id, name, role: staffRole }) => ({
          id,
          name,
          role: staffRole,
        })))
      )
      .catch(() => {});
  }, [isAdmin]);

  const loadSummary = useCallback(async () => {
    if (!isAdmin || !recapBranchId) return;
    if (!recapFrom || !recapTo || recapFrom > recapTo) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const data = await attendanceService.getSummary({
        branchId: recapBranchId,
        from: recapFrom,
        to: recapTo,
        userId: recapUserId === "ALL" ? undefined : recapUserId,
      });
      setSummary(data);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      setSummary(null);
      setSummaryError(message || "Gagal memuat rekap absensi");
    } finally {
      setSummaryLoading(false);
    }
  }, [isAdmin, recapBranchId, recapFrom, recapTo, recapUserId]);

  const loadLog = useCallback(async () => {
    if (!isAdmin || !recapBranchId) return;
    if (!recapFrom || !recapTo || recapFrom > recapTo) return;
    setLogLoading(true);
    setLogError(null);
    try {
      const data = await attendanceService.getLog({
        branchId: recapBranchId,
        from: recapFrom,
        to: recapTo,
        userId: recapUserId === "ALL" ? undefined : recapUserId,
      });
      setLog(data);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      setLog(null);
      setLogError(message || "Gagal memuat log absensi");
    } finally {
      setLogLoading(false);
    }
  }, [isAdmin, recapBranchId, recapFrom, recapTo, recapUserId]);

  useEffect(() => {
    // Defer past the effect body so the fetch does not synchronously set state
    // (keeps the React compiler's cascading-render check clean).
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (active) {
        await Promise.all([loadLog(), loadSummary()]);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [loadLog, loadSummary]);

  const exportSummary = async () => {
    if (!recapBranchId || recapFrom > recapTo) return;
    setExporting(true);
    try {
      const params = new URLSearchParams({
        branchId: recapBranchId,
        from: recapFrom,
        to: recapTo,
      });
      if (recapUserId !== "ALL") params.set("userId", recapUserId);

      const response = await fetch(
        `/api/attendance/summary/export?${params.toString()}`,
        {
          credentials: "same-origin",
          headers: { "x-branch-id": recapBranchId },
        }
      );
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || "Gagal mengekspor rekap absensi");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `rekap-absensi-${summary?.branch.code ?? "cabang"}-${recapFrom}-${recapTo}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Gagal mengekspor rekap absensi"
      );
    } finally {
      setExporting(false);
    }
  };

  const personalSummary = useMemo(() => {
    const hadir = items.filter((row) => row.clockInAt).length;
    const izin = items.filter((row) => row.status === "ON_LEAVE").length;
    const tanpaPulang = items.filter(
      (row) => row.clockInAt && !row.clockOutAt && row.workDate !== today?.workDate
    ).length;
    return { hadir, izin, tanpaPulang };
  }, [items, today]);

  const submit = async (kind: "in" | "out") => {
    if (!pinValid) return;
    setSubmitting(true);
    try {
      const record =
        kind === "in"
          ? await attendanceService.clockIn(pin, notes.trim() || undefined)
          : await attendanceService.clockOut(pin, notes.trim() || undefined);
      setToday(record);
      setNotes("");
      setPin("");
      toast.success(
        kind === "in"
          ? `Absen masuk tercatat pukul ${jam(record.clockInAt)}`
          : `Absen pulang tercatat pukul ${jam(record.clockOutAt)}`
      );
      await load(true);
    } catch (error) {
      const message = (error as { response?: { data?: { message?: string } } })
        ?.response?.data?.message;
      toast.error(message || "Gagal menyimpan absensi");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  const sudahPulang = Boolean(today?.clockOutAt);
  const sedangBertugas = Boolean(today && !today.clockOutAt);
  const recapBranch = branches.find((b) => b.id === recapBranchId) ?? null;
  const recapStaff = staff.find((s) => s.id === recapUserId) ?? null;
  const recapRangeValid = Boolean(recapFrom && recapTo && recapFrom <= recapTo);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Kehadiran"
        title="Absensi"
        description={
          isAdmin
            ? "Monitor kehadiran staf: log absensi per cabang/tanggal/staf, rekap jam kerja, dan export CSV. Absen masuk/pulang dilakukan staf operasional."
            : "Catat jam masuk dan jam pulang Anda hari ini. Riwayat 30 hari terakhir tersimpan otomatis."
        }
        actions={
          <Button
            variant="outline"
            onClick={() => {
              if (isAdmin) {
                void loadLog();
                void loadSummary();
              } else {
                void load(true);
              }
            }}
            disabled={refreshing || submitting || logLoading || summaryLoading}
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${
                refreshing || logLoading || summaryLoading ? "animate-spin" : ""
              }`}
            />
            Muat Ulang
          </Button>
        }
      />

      {!isAdmin ? (
        <>
      <SummaryStatGrid columns={3}>
        <StatCard
          label="Hari Tercatat"
          value={String(personalSummary.hadir)}
          hint="Dari 30 hari terakhir"
          tone="emerald"
        />
        <StatCard
          label="Izin / Cuti"
          value={String(personalSummary.izin)}
          hint="Absensi yang disetujui pemilik"
          tone="indigo"
        />
        <StatCard
          label="Belum Absen Pulang"
          value={String(personalSummary.tanpaPulang)}
          hint="Hari sebelumnya tanpa jam pulang"
          tone={personalSummary.tanpaPulang > 0 ? "amber" : "slate"}
        />
      </SummaryStatGrid>

      <SectionCard
        title="Absensi Hari Ini"
        description={formatTanggal(new Date(), true)}
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8B8175]">
              Sekarang
            </p>
            <p className="display-number mt-1 text-5xl leading-none text-[#1F1B18] tabular-nums">
              {new Date(now).toLocaleTimeString("id-ID", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {sudahPulang ? (
                <StatusBadge label="Selesai bertugas" tone="neutral" />
              ) : sedangBertugas ? (
                <StatusBadge label="Sedang bertugas" tone="success" />
              ) : (
                <StatusBadge label="Belum absen masuk" tone="warning" />
              )}
              {today?.branch ? (
                <span className="text-xs text-[#6E655D]">
                  {today.branch.name} ({today.branch.code})
                </span>
              ) : null}
            </div>

            <dl className="mt-5 grid grid-cols-3 gap-4 border-t border-[#F0EAE0] pt-4">
              <div>
                <dt className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                  Masuk
                </dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                  {jam(today?.clockInAt ?? null)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                  Pulang
                </dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                  {jam(today?.clockOutAt ?? null)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                  Durasi
                </dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                  {today ? durasi(today.clockInAt, today.clockOutAt, now) : "—"}
                </dd>
              </div>
            </dl>

            {today?.notes ? (
              <p className="mt-3 rounded-lg bg-[#F4EFE6]/70 px-3 py-2 text-xs text-[#574F48]">
                Catatan: {today.notes}
              </p>
            ) : null}
          </div>

          <div className="w-full shrink-0 space-y-3 lg:max-w-sm">
            <div className="space-y-1.5">
              <Label htmlFor="attendance-pin">PIN Absensi (4–6 digit)</Label>
              <Input
                id="attendance-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoComplete="off"
                value={pin}
                onChange={(event) =>
                  setPin(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="••••"
                disabled={submitting || sudahPulang}
              />
              <p className="text-[11px] text-[#8B8175]">
                Minta PIN cabang ini ke pemilik/admin. PIN hanya dikirim ke
                server dan tidak disimpan di browser.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="attendance-note">
                Catatan (opsional)
              </Label>
              <Input
                id="attendance-note"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Misal: serah terima laci ke Rina"
                maxLength={500}
                disabled={submitting || sudahPulang}
              />
              <p className="text-[11px] text-[#8B8175]">
                Waktu dicatat oleh server — jam perangkat tidak dipakai.
              </p>
            </div>

            {sudahPulang ? (
              <Button className="w-full" disabled>
                <CalendarCheck className="mr-2 h-4 w-4" />
                Absensi hari ini selesai
              </Button>
            ) : today ? (
              <Button
                className="w-full"
                onClick={() => void submit("out")}
                disabled={submitting || !pinValid}
              >
                {submitting ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <LogOut className="mr-2 h-4 w-4" />
                )}
                Absen Pulang
              </Button>
            ) : (
              <Button
                className="w-full"
                onClick={() => void submit("in")}
                disabled={submitting || !pinValid}
              >
                {submitting ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <LogIn className="mr-2 h-4 w-4" />
                )}
                Absen Masuk
              </Button>
            )}
          </div>
        </div>
      </SectionCard>
        </>
      ) : null}

      {isAdmin ? (
        <SectionCard
          title="Log Absensi Cabang"
          description="Catatan masuk/pulang staf di cabang terpilih. Admin hanya memantau — absen dilakukan staf operasional dengan PIN."
          action={
            <Button
              variant="outline"
              onClick={() => void exportSummary()}
              disabled={exporting || !recapBranchId || !recapRangeValid}
            >
              {exporting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              Export CSV
            </Button>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="recap-from">Dari</Label>
              <Input
                id="recap-from"
                type="date"
                value={recapFrom}
                max={recapTo}
                onChange={(event) => setRecapFrom(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="recap-to">Sampai</Label>
              <Input
                id="recap-to"
                type="date"
                value={recapTo}
                min={recapFrom}
                onChange={(event) => setRecapTo(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Cabang</Label>
              <Select
                value={recapBranchId}
                onValueChange={(value) =>
                  setSelectedRecapBranchId(value ?? "")
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih cabang">
                    {recapBranch
                      ? `${recapBranch.name} (${recapBranch.code})`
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
              <Label>Staf (opsional)</Label>
              <Select
                value={recapUserId}
                onValueChange={(value) => setRecapUserId(value ?? "ALL")}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {recapUserId === "ALL"
                      ? "Semua staf"
                      : recapStaff?.name ?? "Semua staf"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Semua staf</SelectItem>
                  {staff.map((member) => (
                    <SelectItem key={member.id} value={member.id}>
                      {member.name} — {ROLE_LABEL[member.role] ?? member.role}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="mt-5">
            {!recapRangeValid ? (
              <p className="rounded-lg bg-[#FBECEB] px-3 py-2 text-xs text-[#8E2E2B]">
                Tanggal mulai tidak boleh setelah tanggal akhir.
              </p>
            ) : logLoading ? (
              <div className="flex items-center justify-center py-10 text-[#8B8175]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : logError ? (
              <p className="rounded-lg bg-[#FBECEB] px-3 py-2 text-xs text-[#8E2E2B]">
                {logError}
              </p>
            ) : !log || log.rows.length === 0 ? (
              <p className="rounded-lg bg-[#F4EFE6]/70 px-3 py-4 text-center text-xs text-[#6E655D]">
                Belum ada absensi staf pada rentang tanggal ini.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[#EFE8DC]">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#EFE8DC] text-left text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                      <th className="px-4 py-3">Tanggal</th>
                      <th className="px-4 py-3">Staf</th>
                      <th className="px-4 py-3">Masuk</th>
                      <th className="px-4 py-3">Pulang</th>
                      <th className="px-4 py-3">Durasi</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Catatan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {log.rows.map((row) => {
                      const meta = STATUS_META[row.status as AttendanceStatus];
                      return (
                        <tr
                          key={row.id}
                          className="border-b border-[#F4EFE6] last:border-0"
                        >
                          <td className="whitespace-nowrap px-4 py-3 font-medium text-[#1F1B18]">
                            {formatTanggal(row.workDate)}
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-[#1F1B18]">{row.userName}</p>
                            <p className="text-[11px] text-[#8B8175]">
                              {ROLE_LABEL[row.userRole] ?? row.userRole}
                            </p>
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            {jam(row.clockInAt)}
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            {jam(row.clockOutAt)}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-[#6E655D]">
                            {durasi(row.clockInAt, row.clockOutAt, now)}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              label={meta?.label ?? row.status}
                              tone={meta?.tone ?? "neutral"}
                            />
                          </td>
                          <td className="max-w-[18rem] truncate px-4 py-3 text-[#6E655D]">
                            {row.notes || "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </SectionCard>
      ) : null}

      {isAdmin ? (
        <SectionCard
          title="Rekap Absensi"
          description="Agregasi per staf dari catatan absensi cabang yang dipilih. Total jam hanya menghitung sesi yang sudah absen pulang; sesi terbuka dihitung terpisah."
        >
          <div>
            {!recapRangeValid ? (
              <p className="rounded-lg bg-[#FBECEB] px-3 py-2 text-xs text-[#8E2E2B]">
                Tanggal mulai tidak boleh setelah tanggal akhir.
              </p>
            ) : summaryLoading ? (
              <div className="flex items-center justify-center py-10 text-[#8B8175]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : summaryError ? (
              <p className="rounded-lg bg-[#FBECEB] px-3 py-2 text-xs text-[#8E2E2B]">
                {summaryError}
              </p>
            ) : !summary || summary.rows.length === 0 ? (
              <p className="rounded-lg bg-[#F4EFE6]/70 px-3 py-4 text-center text-xs text-[#6E655D]">
                Belum ada absensi pada rentang tanggal ini.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-[#EFE8DC]">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#EFE8DC] text-left text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                        <th className="px-4 py-3">Staf</th>
                        <th className="px-4 py-3">Hadir</th>
                        <th className="px-4 py-3">Total Jam Kerja</th>
                        <th className="px-4 py-3">Sesi Belum Pulang</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.rows.map((row) => (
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
                          <td className="px-4 py-3 tabular-nums text-[#1F1B18]">
                            {row.presentDays} hari
                          </td>
                          <td className="px-4 py-3 tabular-nums text-[#1F1B18]">
                            {formatMinutes(row.totalWorkedMinutes)}
                          </td>
                          <td className="px-4 py-3">
                            {row.openSessions > 0 ? (
                              <StatusBadge
                                label={`${row.openSessions} sesi`}
                                tone="warning"
                              />
                            ) : (
                              <span className="text-[#8B8175]">Tidak ada</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg border border-[#EFE8DC] bg-[#FBF9F5] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                      Staf tercatat
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                      {summary.totals.staffCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#EFE8DC] bg-[#FBF9F5] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                      Total hari hadir
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                      {summary.totals.presentDays}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#EFE8DC] bg-[#FBF9F5] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                      Total jam kerja
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                      {formatMinutes(summary.totals.totalWorkedMinutes)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#EFE8DC] bg-[#FBF9F5] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                      Sesi belum pulang
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#1F1B18]">
                      {summary.totals.openSessions}
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </SectionCard>
      ) : null}

      {!isAdmin ? (
      <SectionCard
        title="Riwayat Kehadiran Saya"
        description="30 hari terakhir"
        padded={false}
      >
        {items.length === 0 ? (
          <div className="p-5">
            <EmptyStateCard
              icon={CalendarCheck}
              title="Belum ada riwayat absensi"
              description="Tekan Absen Masuk saat mulai bertugas — riwayat akan muncul di sini."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#EFE8DC] text-left text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                  <th className="px-5 py-3">Tanggal</th>
                  <th className="px-3 py-3">Cabang</th>
                  <th className="px-3 py-3">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" /> Masuk
                    </span>
                  </th>
                  <th className="px-3 py-3">Pulang</th>
                  <th className="px-3 py-3">
                    <span className="inline-flex items-center gap-1">
                      <Timer className="h-3 w-3" /> Durasi
                    </span>
                  </th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-5 py-3">Catatan</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-[#F4EFE6] last:border-0"
                  >
                    <td className="whitespace-nowrap px-5 py-3 font-medium text-[#1F1B18]">
                      {formatTanggal(row.workDate)}
                    </td>
                    <td className="px-3 py-3 text-[#6E655D]">
                      {row.branch?.name ?? "—"}
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {jam(row.clockInAt)}
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {jam(row.clockOutAt)}
                    </td>
                    <td className="px-3 py-3 tabular-nums text-[#6E655D]">
                      {durasi(row.clockInAt, row.clockOutAt, now)}
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge
                        label={STATUS_META[row.status].label}
                        tone={STATUS_META[row.status].tone}
                      />
                    </td>
                    <td className="max-w-[18rem] truncate px-5 py-3 text-[#6E655D]">
                      {row.notes || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
      ) : null}
    </div>
  );
}
