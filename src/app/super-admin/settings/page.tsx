"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  CheckCircle2,
  Copy,
  ImageIcon,
  KeyRound,
  Loader2,
  Save,
  Settings,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { performLogout } from "@/lib/logout-client";
import {
  applyPublicPlatformSettings,
  refreshPublicPlatformSettings,
} from "@/hooks/use-public-platform-settings";

interface SettingsPayload {
  settings: {
    appName: string;
    /** Serving URL (cache-busted) atau null bila belum di-upload. */
    logoUrl: string | null;
    logoUpdatedAt: string | null;
    tagline: string | null;
    supportContact: string | null;
    supportWhatsapp: string | null;
    supportEmail: string | null;
    registrationOpen: boolean;
    defaultTrialDays: number;
    maintenanceMode: boolean;
    bankName: string | null;
    bankAccountNumber: string | null;
    bankAccountHolder: string | null;
    paymentInstructions: string | null;
    // Platform-owned instant delivery (Biteship).
    biteshipEnabled: boolean;
    biteshipApiKeyMasked: string | null;
    hasBiteshipApiKey: boolean;
    biteshipEnvKeyConfigured: boolean;
    biteshipWebhookSecretConfigured: boolean;
    biteshipWebhookUrl: string;
  };
  profile: { id: string; name: string; email: string } | null;
}

function SectionTitle({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Settings;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
        <Icon className="h-4 w-4" />
      </span>
      <div>
        <h2 className="text-sm font-bold text-slate-900">{title}</h2>
        <p className="text-[11px] text-slate-500">{description}</p>
      </div>
    </div>
  );
}

export default function SuperAdminSettingsPage() {
  const router = useRouter();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [appName, setAppName] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [removingLogo, setRemovingLogo] = useState(false);
  // Preview stage tone only — never stored; helps judge a transparent wordmark
  // against the light header/settings and the dark footer.
  const [logoPreviewTone, setLogoPreviewTone] = useState<"light" | "dark">(
    "light"
  );
  const [tagline, setTagline] = useState("");
  const [supportWhatsapp, setSupportWhatsapp] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [supportContact, setSupportContact] = useState("");
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [defaultTrialDays, setDefaultTrialDays] = useState("14");
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountHolder, setBankAccountHolder] = useState("");
  const [paymentInstructions, setPaymentInstructions] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  // ---- Integrasi pengiriman instan platform (Biteship) ----
  const [biteshipEnabled, setBiteshipEnabled] = useState(false);
  /** Write-only: an empty input keeps the stored (encrypted) key. */
  const [biteshipApiKey, setBiteshipApiKey] = useState("");
  const [clearBiteshipApiKey, setClearBiteshipApiKey] = useState(false);
  const [biteshipWebhookSecret, setBiteshipWebhookSecret] = useState("");
  const [clearBiteshipWebhookSecret, setClearBiteshipWebhookSecret] =
    useState(false);
  const [testingBiteship, setTestingBiteship] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const applyPayload = (payload: SettingsPayload) => {
    setData(payload);
    const settings = payload.settings;
    setAppName(settings.appName);
    setLogoUrl(settings.logoUrl);
    setTagline(settings.tagline ?? "");
    setSupportWhatsapp(settings.supportWhatsapp ?? "");
    setSupportEmail(settings.supportEmail ?? "");
    setSupportContact(settings.supportContact ?? "");
    setRegistrationOpen(settings.registrationOpen);
    setDefaultTrialDays(String(settings.defaultTrialDays));
    setMaintenanceMode(settings.maintenanceMode);
    setBankName(settings.bankName ?? "");
    setBankAccountNumber(settings.bankAccountNumber ?? "");
    setBankAccountHolder(settings.bankAccountHolder ?? "");
    setPaymentInstructions(settings.paymentInstructions ?? "");
    setBiteshipEnabled(settings.biteshipEnabled);
    setBiteshipApiKey("");
    setClearBiteshipApiKey(false);
    setBiteshipWebhookSecret("");
    setClearBiteshipWebhookSecret(false);
  };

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
      applyPayload(payload.data);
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
          tagline: tagline || null,
          supportWhatsapp: supportWhatsapp || null,
          supportEmail: supportEmail || null,
          supportContact: supportContact || null,
          registrationOpen,
          defaultTrialDays: Number(defaultTrialDays) || 0,
          maintenanceMode,
          bankName: bankName || null,
          bankAccountNumber: bankAccountNumber || null,
          bankAccountHolder: bankAccountHolder || null,
          paymentInstructions: paymentInstructions || null,
          biteshipEnabled,
          // Only send a key the admin typed; empty keeps the stored secret.
          ...(biteshipApiKey.trim()
            ? { biteshipApiKey: biteshipApiKey.trim() }
            : {}),
          ...(clearBiteshipApiKey ? { clearBiteshipApiKey: true } : {}),
          ...(biteshipWebhookSecret.trim()
            ? { biteshipWebhookSecret: biteshipWebhookSecret.trim() }
            : {}),
          ...(clearBiteshipWebhookSecret
            ? { clearBiteshipWebhookSecret: true }
            : {}),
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
        applyPayload(payload.data);
        // Push the saved identity into the client mirror so the Super Admin
        // sidebar (and any other mounted consumer) shows the new appName
        // immediately — no reload needed. The API already invalidated the
        // server-side cache in `invalidatePublicPlatformSettings()`.
        applyPublicPlatformSettings({
          appName: payload.data.settings.appName,
          logoUrl: payload.data.settings.logoUrl,
          logoVersion: payload.data.settings.logoUpdatedAt
            ? new Date(payload.data.settings.logoUpdatedAt).getTime()
            : null,
          // Keep an intentionally cleared slogan empty so consumers hide it.
          tagline: payload.data.settings.tagline?.trim() ?? "",
          supportWhatsapp: payload.data.settings.supportWhatsapp,
          supportEmail: payload.data.settings.supportEmail,
          registrationOpen: payload.data.settings.registrationOpen,
          defaultTrialDays: payload.data.settings.defaultTrialDays,
          maintenanceMode: payload.data.settings.maintenanceMode,
        });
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

  const uploadLogo = async (file: File) => {
    if (uploadingLogo) return;
    setUploadingLogo(true);
    try {
      const form = new FormData();
      form.append("logo", file);
      const response = await fetch("/api/super-admin/settings/logo", {
        method: "POST",
        credentials: "include",
        body: form,
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: { logoUrl: string | null; logoUpdatedAt: string | null };
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(payload?.message ?? "Gagal mengunggah logo.");
      }
      const next = payload.data;
      setLogoUrl(next.logoUrl);
      setData((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...prev.settings,
                logoUrl: next.logoUrl,
                logoUpdatedAt: next.logoUpdatedAt,
              },
            }
          : prev
      );
      // Refresh the client mirror so the sidebar/landing logo updates now.
      refreshPublicPlatformSettings();
      // Re-render the root layout so the <link rel="icon"> in <head> switches
      // to /api/platform/favicon?v=<new stamp> immediately.
      router.refresh();
      toast.success(payload.message ?? "Logo aplikasi diperbarui");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengunggah logo.");
    } finally {
      setUploadingLogo(false);
    }
  };

  const deleteLogo = async () => {
    if (removingLogo || !logoUrl) return;
    setRemovingLogo(true);
    try {
      const response = await fetch("/api/super-admin/settings/logo", {
        method: "DELETE",
        credentials: "include",
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Gagal menghapus logo.");
      }
      setLogoUrl(null);
      setData((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...prev.settings,
                logoUrl: null,
                logoUpdatedAt: null,
              },
            }
          : prev
      );
      refreshPublicPlatformSettings();
      // Drop the versioned favicon link so the default icon comes back.
      router.refresh();
      toast.success(payload.message ?? "Logo aplikasi dihapus");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus logo.");
    } finally {
      setRemovingLogo(false);
    }
  };

  const testBiteshipConnection = async () => {
    if (testingBiteship) return;
    setTestingBiteship(true);
    try {
      const response = await fetch(
        "/api/super-admin/settings/biteship-test",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(
            biteshipApiKey.trim() ? { apiKey: biteshipApiKey.trim() } : {}
          ),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: { courierCount?: number };
      } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message ?? "Uji koneksi Biteship gagal.");
      }
      toast.success(payload.message ?? "Koneksi Biteship berhasil.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menguji koneksi Biteship."
      );
    } finally {
      setTestingBiteship(false);
    }
  };

  const copyBiteshipWebhookUrl = async () => {
    const url = data?.settings.biteshipWebhookUrl;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("URL webhook Biteship disalin");
    } catch {
      toast.error("Gagal menyalin URL. Salin manual dari kolom di atas.");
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
          Atur identitas aplikasi, pendaftaran toko baru, mode perawatan, info
          pembayaran, dan keamanan akun Anda.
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
            <SectionTitle
              icon={ShieldCheck}
              title="Identitas Aplikasi"
              description="Nama dan kontak bantuan yang dilihat pemilik usaha."
            />

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="app-name" className="text-xs">
                  Nama Aplikasi
                </Label>
                <Input
                  id="app-name"
                  value={appName}
                  onChange={(event) => setAppName(event.target.value)}
                  placeholder="Nama aplikasi Anda"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tagline" className="text-xs">
                  Slogan Aplikasi
                </Label>
                <Input
                  id="tagline"
                  value={tagline}
                  onChange={(event) => setTagline(event.target.value)}
                  placeholder="Kasir & manajemen resto dalam satu aplikasi"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="support-wa" className="text-xs">
                  WhatsApp Bantuan
                </Label>
                <Input
                  id="support-wa"
                  value={supportWhatsapp}
                  onChange={(event) => setSupportWhatsapp(event.target.value)}
                  placeholder="0812-3456-7890"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="support-email" className="text-xs">
                  Email Bantuan
                </Label>
                <Input
                  id="support-email"
                  value={supportEmail}
                  onChange={(event) => setSupportEmail(event.target.value)}
                  placeholder="halo@domain.com"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="support-contact" className="text-xs">
                  Kontak Bantuan Tambahan
                </Label>
                <Input
                  id="support-contact"
                  value={supportContact}
                  onChange={(event) => setSupportContact(event.target.value)}
                  placeholder="Jam operasional 09.00–17.00 WIB"
                  className="h-10"
                />
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <SectionTitle
              icon={ImageIcon}
              title="Logo Aplikasi"
              description="Wordmark transparan untuk landing page & dashboard; favicon sebaiknya ikon ringkas. PNG/WebP, maksimal 2 MB."
            />

            <div className="mt-4 space-y-3">
              {/* Checkerboard stage: transparency is visible at a glance, so a
                  white/light wordmark does not disappear on a plain white box. */}
              <div
                className="flex h-28 w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-200 px-6"
                style={{
                  backgroundColor:
                    logoPreviewTone === "dark" ? "#231E1A" : "#FDFBF7",
                  backgroundImage:
                    logoPreviewTone === "dark"
                      ? "linear-gradient(45deg, rgba(250,247,242,0.10) 25%, transparent 25%), linear-gradient(-45deg, rgba(250,247,242,0.10) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(250,247,242,0.10) 75%), linear-gradient(-45deg, transparent 75%, rgba(250,247,242,0.10) 75%)"
                      : "linear-gradient(45deg, rgba(100,116,139,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(100,116,139,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(100,116,139,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(100,116,139,0.14) 75%)",
                  backgroundSize: "16px 16px",
                  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                }}
              >
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logoUrl}
                    alt={appName || "Pratinjau logo aplikasi"}
                    className="max-h-14 w-auto max-w-full object-contain"
                  />
                ) : (
                  <span className="flex items-center gap-2 text-xs font-medium text-slate-500">
                    <ImageIcon className="h-4 w-4" />
                    Belum ada logo — tampilan memakai ikon + nama aplikasi
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-slate-500">
                  Latar pratinjau:
                </span>
                <button
                  type="button"
                  aria-pressed={logoPreviewTone === "light"}
                  onClick={() => setLogoPreviewTone("light")}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    logoPreviewTone === "light"
                      ? "border-slate-300 bg-slate-100 text-slate-900"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Terang
                </button>
                <button
                  type="button"
                  aria-pressed={logoPreviewTone === "dark"}
                  onClick={() => setLogoPreviewTone("dark")}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    logoPreviewTone === "dark"
                      ? "border-slate-700 bg-[#231E1A] text-[#FAF7F2]"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Gelap
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 ${
                    uploadingLogo ? "pointer-events-none opacity-60" : ""
                  }`}
                >
                  {uploadingLogo ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImageIcon className="h-4 w-4" />
                  )}
                  {logoUrl ? "Ganti Logo" : "Unggah Logo"}
                  <input
                    type="file"
                    accept="image/png,image/webp"
                    className="sr-only"
                    disabled={uploadingLogo}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void uploadLogo(file);
                    }}
                  />
                </label>
                {logoUrl ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    onClick={() => void deleteLogo()}
                    disabled={removingLogo}
                  >
                    {removingLogo ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="mr-1.5 h-4 w-4" />
                    )}
                    Hapus Logo
                  </Button>
                ) : null}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Unggah PNG/WebP transparan berisi <strong>wordmark</strong>{" "}
                (nama brand sudah ada di dalam gambar). Saat logo terpasang,
                teks nama aplikasi di sampingnya tidak ditampilkan lagi agar
                brand tidak dobel. Bila logo dihapus, tampilan kembali memakai
                ikon + nama bawaan. Favicon idealnya memakai ikon ringkas yang
                tetap terbaca di ukuran kecil — bukan wordmark lebar. SVG
                ditolak demi keamanan; file disimpan lewat storage aplikasi
                (local atau S3), bukan base64 di database.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <SectionTitle
              icon={Store}
              title="Pendaftaran Toko & Operasional"
              description="Kendalikan siapa yang boleh mendaftar dan fasilitas masa coba."
            />

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="trial-days" className="text-xs">
                  Masa Coba Gratis (hari)
                </Label>
                <Input
                  id="trial-days"
                  type="number"
                  min={0}
                  max={365}
                  value={defaultTrialDays}
                  onChange={(event) => setDefaultTrialDays(event.target.value)}
                  className="h-10"
                />
                <p className="text-[11px] text-slate-500">
                  Dipakai untuk toko baru saat pertama kali membuat langganan.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <input
                  type="checkbox"
                  checked={registrationOpen}
                  onChange={(event) => setRegistrationOpen(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600"
                />
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Store className="h-3.5 w-3.5" />
                    Pendaftaran toko baru dibuka
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">
                    Saat dimatikan, formulir pendaftaran toko baru ditolak
                    dengan pesan yang sopan. Toko yang sudah ada tetap berjalan
                    normal.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <input
                  type="checkbox"
                  checked={maintenanceMode}
                  onChange={(event) => setMaintenanceMode(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600"
                />
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Wrench className="h-3.5 w-3.5" />
                    Mode perawatan
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">
                    Tandai aplikasi sedang dalam perawatan. Pengelola tetap bisa
                    masuk untuk menyelesaikan pekerjaan.
                  </span>
                </span>
              </label>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <SectionTitle
              icon={Building2}
              title="Info Pembayaran Langganan"
              description="Rekening tujuan transfer manual yang ditampilkan ke pemilik usaha."
            />

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bank-name" className="text-xs">
                  Nama Bank
                </Label>
                <Input
                  id="bank-name"
                  value={bankName}
                  onChange={(event) => setBankName(event.target.value)}
                  placeholder="BCA"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bank-account" className="text-xs">
                  Nomor Rekening
                </Label>
                <Input
                  id="bank-account"
                  value={bankAccountNumber}
                  onChange={(event) => setBankAccountNumber(event.target.value)}
                  placeholder="1234567890"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bank-holder" className="text-xs">
                  Nama Pemilik Rekening
                </Label>
                <Input
                  id="bank-holder"
                  value={bankAccountHolder}
                  onChange={(event) => setBankAccountHolder(event.target.value)}
                  placeholder="PT Nama Perusahaan"
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="payment-instructions" className="text-xs">
                  Instruksi Pembayaran
                </Label>
                <Textarea
                  id="payment-instructions"
                  value={paymentInstructions}
                  onChange={(event) => setPaymentInstructions(event.target.value)}
                  rows={3}
                  placeholder="Transfer sesuai nominal tagihan, lalu kirim bukti ke WhatsApp admin."
                />
              </div>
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
            <SectionTitle
              icon={Truck}
              title="Integrasi Pengiriman Instan (Biteship — GoSend & GrabExpress)"
              description="Satu akun Biteship untuk seluruh toko. Pemilik resto hanya menyalakan layanan."
            />

            <div className="mt-4 space-y-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <input
                  type="checkbox"
                  checked={biteshipEnabled}
                  onChange={(event) => setBiteshipEnabled(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600"
                />
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Truck className="h-3.5 w-3.5" />
                    Aktifkan Layanan Pengiriman Biteship Platform
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">
                    Saat aktif, pemilik toko dapat menyalakan pesan antar
                    instan. Saat nonaktif, opsi GoSend/GrabExpress disembunyikan
                    dari semua toko dan pemanggilan kurir ditolak.
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="biteship-api-key" className="text-xs">
                  Biteship API Key
                </Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="biteship-api-key"
                    type="password"
                    autoComplete="off"
                    value={biteshipApiKey}
                    onChange={(event) => {
                      setBiteshipApiKey(event.target.value);
                      setClearBiteshipApiKey(false);
                    }}
                    placeholder={
                      clearBiteshipApiKey
                        ? "Kunci akan dihapus saat disimpan"
                        : data?.settings.hasBiteshipApiKey
                          ? `Tersimpan (${data.settings.biteshipApiKeyMasked}) — isi untuk mengganti`
                          : data?.settings.biteshipEnvKeyConfigured
                            ? "Memakai BITESHIP_API_KEY dari server"
                            : "biteship_test_... / biteship_live_..."
                    }
                    className="h-10 font-mono"
                  />
                  <div className="flex shrink-0 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void testBiteshipConnection()}
                      disabled={testingBiteship}
                    >
                      {testingBiteship ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="mr-1.5 h-4 w-4" />
                      )}
                      Uji Koneksi Biteship
                    </Button>
                    {data?.settings.hasBiteshipApiKey &&
                    !clearBiteshipApiKey ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                        onClick={() => {
                          setBiteshipApiKey("");
                          setClearBiteshipApiKey(true);
                        }}
                      >
                        Hapus
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Kunci disimpan terenkripsi dan hanya ditampilkan tersamar.
                  Biarkan kosong untuk mempertahankan kunci yang tersimpan.
                  Uji Koneksi memanggil <code>GET /v1/couriers</code> — tidak
                  ada ongkir atau driver yang dipesan.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="biteship-webhook-secret" className="text-xs">
                  Webhook Secret (opsional)
                </Label>
                <Input
                  id="biteship-webhook-secret"
                  type="password"
                  autoComplete="off"
                  value={biteshipWebhookSecret}
                  onChange={(event) => {
                    setBiteshipWebhookSecret(event.target.value);
                    setClearBiteshipWebhookSecret(false);
                  }}
                  placeholder={
                    clearBiteshipWebhookSecret
                      ? "Secret akan dihapus saat disimpan"
                      : data?.settings.biteshipWebhookSecretConfigured
                        ? "Tersimpan — isi untuk mengganti"
                        : "Header X-Biteship-Signature"
                  }
                  className="h-10 font-mono"
                />
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Dipakai memverifikasi setiap callback status kurir. Bila
                  kosong, server memakai env{" "}
                  <code>BITESHIP_WEBHOOK_SECRET</code>.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="biteship-webhook-url" className="text-xs">
                  URL Webhook (daftarkan di Dashboard Biteship)
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="biteship-webhook-url"
                    readOnly
                    value={data?.settings.biteshipWebhookUrl ?? ""}
                    className="h-10 font-mono text-[11px]"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void copyBiteshipWebhookUrl()}
                  >
                    <Copy className="mr-1.5 h-4 w-4" />
                    Salin
                  </Button>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Event <code>order.status</code>, header{" "}
                  <code>X-Biteship-Signature</code>.
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-col items-start justify-between gap-3 border-t pt-3 sm:flex-row sm:items-center">
              <p className="text-[11px] leading-relaxed text-slate-500">
                Kredensial ini dipakai bersama oleh semua toko, sehingga pemilik
                resto tidak pernah mengisi API key sendiri.
              </p>
              <Button
                onClick={() => void saveSettings()}
                disabled={savingSettings}
              >
                {savingSettings ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-4 w-4" />
                )}
                Simpan Integrasi
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <SectionTitle
              icon={KeyRound}
              title="Akun Pengelola Aplikasi"
              description="Akun yang sedang Anda gunakan sekarang."
            />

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

            <div className="mt-4 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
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
