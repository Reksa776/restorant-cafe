"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Save,
  Settings,
  ShieldCheck,
  Store,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { performLogout } from "@/lib/logout-client";

interface SettingsPayload {
  settings: {
    appName: string;
    supportContact: string | null;
    registrationOpen: boolean;
  };
  profile: { id: string; name: string; email: string } | null;
}

export default function SuperAdminSettingsPage() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [appName, setAppName] = useState("");
  const [supportContact, setSupportContact] = useState("");
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/super-admin/settings", {
        cache: "no-store",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: SettingsPayload;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat pengaturan aplikasi.");
        return;
      }
      setData(payload.data);
      setAppName(payload.data.settings.appName);
      setSupportContact(payload.data.settings.supportContact ?? "");
      setRegistrationOpen(payload.data.settings.registrationOpen);
    } catch {
      setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const saveSettings = async () => {
    if (savingSettings) return;
    setSavingSettings(true);
    try {
      const response = await fetch("/api/super-admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          appName,
          supportContact,
          registrationOpen,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: SettingsPayload;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menyimpan pengaturan.");
      }
      if (payload.data) {
        setData(payload.data);
        setAppName(payload.data.settings.appName);
        setSupportContact(payload.data.settings.supportContact ?? "");
        setRegistrationOpen(payload.data.settings.registrationOpen);
      }
      toast.success("Pengaturan aplikasi berhasil disimpan");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menyimpan pengaturan."
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const changePassword = async () => {
    if (savingPassword) return;
    if (!currentPassword || !newPassword) {
      toast.error("Isi kata sandi saat ini dan kata sandi baru.");
      return;
    }
    if (newPassword.length < 8) {
      toast.error("Kata sandi baru minimal 8 karakter.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Konfirmasi kata sandi tidak sama.");
      return;
    }
    setSavingPassword(true);
    try {
      const response = await fetch("/api/super-admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal mengubah kata sandi.");
      }
      toast.success("Kata sandi diubah. Silakan masuk kembali.");
      await performLogout();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal mengubah kata sandi."
      );
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <p className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
          <Settings className="h-3.5 w-3.5" />
          Konfigurasi Platform
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
          Pengaturan Aplikasi
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Atur identitas aplikasi, kontak bantuan, dan status pendaftaran toko
          baru.
        </p>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Memuat pengaturan…
        </div>
      ) : (
        <>
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Identitas Aplikasi
                </h2>
                <p className="text-[11px] text-slate-500">
                  Nama ini tampil sebagai merek aplikasi Anda.
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="app-name" className="text-xs">
                  Nama Aplikasi
                </Label>
                <Input
                  id="app-name"
                  value={appName}
                  onChange={(event) => setAppName(event.target.value)}
                  placeholder="RestoPOS Cloud"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="support-contact" className="text-xs">
                  Kontak Bantuan / WhatsApp Admin Pusat
                </Label>
                <Input
                  id="support-contact"
                  value={supportContact}
                  onChange={(event) => setSupportContact(event.target.value)}
                  placeholder="0812-3456-7890 atau halo@domain.com"
                  className="h-10"
                />
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={registrationOpen}
                  onChange={(event) =>
                    setRegistrationOpen(event.target.checked)
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Store className="h-3.5 w-3.5" />
                    Pendaftaran toko baru dibuka
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">
                    Saat dimatikan, formulir pendaftaran toko baru akan
                    ditolak dengan pesan yang sopan. Toko yang sudah ada tetap
                    berjalan normal.
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-4 flex justify-end">
              <Button onClick={() => void saveSettings()} disabled={savingSettings}>
                {savingSettings ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-4 w-4" />
                )}
                Simpan Pengaturan
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-100 text-slate-600">
                <KeyRound className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Akun Pengelola Aplikasi
                </h2>
                <p className="text-[11px] text-slate-500">
                  Akun yang sedang Anda gunakan sekarang.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <p className="text-sm font-semibold text-slate-900">
                {data?.profile?.name ?? "Pengelola Aplikasi"}
              </p>
              <p className="text-[11px] text-slate-500">
                {data?.profile?.email ?? "-"}
              </p>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="current-password" className="text-xs">
                  Kata Sandi Saat Ini
                </Label>
                <Input
                  id="current-password"
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-password" className="text-xs">
                  Kata Sandi Baru
                </Label>
                <Input
                  id="new-password"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm-password" className="text-xs">
                  Ulangi Kata Sandi Baru
                </Label>
                <Input
                  id="confirm-password"
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  className="h-10"
                />
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-[11px] leading-relaxed text-slate-500">
                Setelah kata sandi diubah, Anda akan keluar otomatis dan harus
                masuk kembali.
              </p>
              <Button
                variant="outline"
                onClick={() => void changePassword()}
                disabled={savingPassword}
              >
                {savingPassword ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 h-4 w-4" />
                )}
                Ubah Kata Sandi
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-5">
            <h2 className="text-sm font-bold text-slate-900">
              Menjalankan Seed Super Admin di VPS
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Jika akun Pengelola Aplikasi belum ada, jalankan perintah berikut
              di folder aplikasi pada VPS:
            </p>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
              {`npm run seed:superadmin`}
            </pre>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              Atur email dan kata sandi lewat variabel{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
                SUPERADMIN_EMAIL
              </code>{" "}
              dan{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
                SUPERADMIN_PASSWORD
              </code>{" "}
              sebelum menjalankannya. Bila kata sandi tidak diisi, script
              membuat kata sandi acak dan mencetaknya satu kali.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
