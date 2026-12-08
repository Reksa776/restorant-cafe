"use client";

import { useEffect, useState } from "react";
import { Loader2, ScanFace, ShieldAlert } from "lucide-react";
import {
  PageHeader,
  SectionCard,
  StatusBadge,
} from "@/components/ui/saas-surface";
import { attendanceService } from "@/services/attendance.service";

// ============================================================
// ABSENSI WAJAH — slot fitur `attendanceFace`.
//
// The layout already renders the standard locked/upgrade panel when the
// entitlement is off. When it is ON this page must be HONEST: biometric
// verification and PDP consent are not implemented, so no photo is accepted
// and nothing pretends to match. The server is the source of that status.
// ============================================================

export default function AttendanceFacePage() {
  const [status, setStatus] = useState<{
    status: "NOT_AVAILABLE";
    message: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await attendanceService.getFaceStatus();
        if (!cancelled) setStatus(data);
      } catch (err) {
        if (!cancelled) {
          setError(
            (err as { response?: { data?: { message?: string } } })?.response
              ?.data?.message ||
              "Status absensi wajah tidak dapat dimuat."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Kehadiran"
        title="Absensi Wajah"
        description="Slot absensi biometrik. Fitur ini belum memverifikasi wajah siapa pun."
      />

      <SectionCard title="Status Fitur">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-100">
            <ScanFace className="h-5 w-5 text-amber-700" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-base font-bold text-slate-900">
                Belum tersedia
              </p>
              <StatusBadge label="NOT_AVAILABLE" tone="warning" />
            </div>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {error ??
                status?.message ??
                "Absensi wajah belum tersedia. Verifikasi biometrik dan persetujuan UU PDP belum aktif, jadi tidak ada foto yang dinilai cocok secara otomatis."}
            </p>
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Sampai verifikasi biometrik dan consent UU PDP siap, gunakan
                Absensi PIN di menu Absensi. Tidak ada foto yang disimpan atau
                dicocokkan oleh halaman ini.
              </p>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
