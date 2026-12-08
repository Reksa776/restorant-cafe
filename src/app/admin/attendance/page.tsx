"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CalendarCheck,
  Clock,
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
  type AttendanceRecord,
  type AttendanceStatus,
} from "@/services/attendance.service";

// ============================================================
// ABSENSI — papan jam kehadiran karyawan.
//
// Dua tombol saja: "Absen Masuk" dan "Absen Pulang". Riwayat di bawahnya
// adalah kehadiran MILIK SENDIRI (server memfilter per sesi), jadi halaman ini
// aman dibuka kasir maupun staf dapur.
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

  const summary = useMemo(() => {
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

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Kehadiran"
        title="Absensi"
        description="Catat jam masuk dan jam pulang Anda hari ini. Riwayat 30 hari terakhir tersimpan otomatis."
        actions={
          <Button
            variant="outline"
            onClick={() => void load(true)}
            disabled={refreshing || submitting}
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            />
            Muat Ulang
          </Button>
        }
      />

      <SummaryStatGrid columns={3}>
        <StatCard
          label="Hari Tercatat"
          value={String(summary.hadir)}
          hint="Dari 30 hari terakhir"
          tone="emerald"
        />
        <StatCard
          label="Izin / Cuti"
          value={String(summary.izin)}
          hint="Absensi yang disetujui pemilik"
          tone="indigo"
        />
        <StatCard
          label="Belum Absen Pulang"
          value={String(summary.tanpaPulang)}
          hint="Hari sebelumnya tanpa jam pulang"
          tone={summary.tanpaPulang > 0 ? "amber" : "slate"}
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
    </div>
  );
}
