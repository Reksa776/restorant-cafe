"use client";

import { useEffect, useState } from "react";
import type { ComponentType } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import AuthSplitLayout, { AuthField } from "@/components/auth/auth-split-layout";
import { toast } from "sonner";
import api from "@/lib/axios";
import { previewTenantSlug } from "@/lib/tenant-url";
import {
  PLAN_CATALOG,
  STARTER_TRIAL_DAYS,
  getPlan,
  isPlanCode,
  type PlanCode,
} from "@/lib/subscription";
import { formatRupiah } from "@/components/landing/landing-data";

// ============================================================
// /register — self-service merchant onboarding (SaaS signup).
//
// Two short sections → one atomic POST /api/public/merchants/register that
// creates the tenant (restaurant + "Cabang Pusat" + settings + the single
// OWNER/ADMIN user + STARTER trial subscription + wallet + expense
// categories). Staff accounts (Kasir/Dapur/Co-Admin) are added later from
// /admin/users, and QRIS/VA revenue is withdrawn from /admin/payouts.
//
// ?plan=BASIC|PRO|ENTERPRISE carries the plan the visitor picked on the
// landing page: it is shown as guidance only — the trial always starts on
// STARTER, and the paid plan is activated later in /admin/billing.
//
// On success the merchant sees their storefront URL + login email and gets a
// one-click hand-off to /login; they sign in with the password they just chose.
// ============================================================

interface RegisterResponse {
  restaurant: { slug: string; name: string };
  branch: { id: string; code: string; name: string };
  loginUrl: string;
  storeUrl: string;
  subdomainUrl?: string;
}

type OtpChannel = "EMAIL" | "WHATSAPP";

interface OtpRequestPayload {
  name: string;
  restaurantName: string;
  email: string;
  phone: string;
  password: string;
  channel: OtpChannel;
  address?: string;
  city?: string;
  businessType?: string;
  referralSource?: string;
}

interface OtpRequestData {
  identifier: string;
  resendAfterSeconds: number;
  expiresInSeconds: number;
  delivery: "sent" | "queued";
  channel: OtpChannel;
}

const OTP_CHANNELS = [
  {
    value: "EMAIL" as const,
    label: "Email",
    hint: "Kode 6 digit dikirim ke email login",
    icon: Mail,
  },
  {
    value: "WHATSAPP" as const,
    label: "WhatsApp",
    hint: "Kode 6 digit dikirim ke nomor WhatsApp",
    icon: MessageCircle,
  },
] as const;

function apiErrorMessage(error: unknown, fallback: string): string {
  return (
    (error as { response?: { data?: { message?: string } } })?.response?.data
      ?.message || fallback
  );
}

/** Root domain as configured at build time (empty → path fallback preview). */
const ROOT_DOMAIN = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "")
  .trim()
  .replace(/^[a-z]+:\/\//i, "")
  .replace(/\/+$/, "");

const STARTER = PLAN_CATALOG.STARTER;

const BUSINESS_TYPES = [
  "Kafe",
  "Restoran",
  "Kedai Kopi",
  "Warung Makan",
  "Lainnya",
] as const;

const PASSWORD_METER = [
  { label: "Lemah", bar: "bg-rose-400", text: "text-rose-600" },
  { label: "Sedang", bar: "bg-amber-400", text: "text-amber-600" },
  { label: "Kuat", bar: "bg-emerald-500", text: "text-emerald-600" },
] as const;

/** 0 = empty, 1 = weak, 2 = medium, 3 = strong (3 bars in the form). */
function passwordScore(password: string): 0 | 1 | 2 | 3 {
  if (!password) return 0;
  if (password.length < 8) return 1;
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) =>
    rule.test(password)
  ).length;
  if (password.length >= 12 && variety >= 3) return 3;
  if (variety >= 2) return 2;
  return 1;
}

function SectionHeading({
  step,
  icon: Icon,
  title,
  description,
}: {
  step: number;
  icon: ComponentType<{ className?: string }>;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-900 text-white">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
          Bagian {step}
        </p>
        <h2 className="font-serif text-base font-semibold text-[#1F1B18]">{title}</h2>
        <p className="text-[11px] leading-relaxed text-slate-500">
          {description}
        </p>
      </div>
    </div>
  );
}

/** Public legal document link — new tab so the form input is not lost. */
function LegalLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 transition-colors hover:text-slate-800 hover:decoration-slate-500"
    >
      {children}
    </a>
  );
}

export default function RegisterPage() {
  const [form, setForm] = useState({
    restaurantName: "",
    ownerName: "",
    email: "",
    password: "",
    phone: "",
    address: "",
    city: "",
    businessType: "",
    referralSource: "",
  });
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Plan picked on the landing page (?plan=…), if any. */
  const [requestedPlan, setRequestedPlan] = useState<PlanCode | null>(null);
  /** Set after a successful registration → renders the hand-off screen. */
  const [registered, setRegistered] = useState<
    (RegisterResponse & { email: string }) | null
  >(null);

  // ===== OTP verification (step 2) =====
  /** Channel the visitor picked for the verification code. */
  const [channel, setChannel] = useState<OtpChannel>("EMAIL");
  const [step, setStep] = useState<"form" | "verify">("form");
  /** Form snapshot the code was issued for (resend/channel switch reuse it). */
  const [pendingRequest, setPendingRequest] =
    useState<OtpRequestPayload | null>(null);
  /** Masked destination returned by the API, e.g. `bu***@mail.com`. */
  const [maskedDestination, setMaskedDestination] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);

  // Read the query string from the browser (same pattern as /login) instead of
  // useSearchParams, so this page stays statically prerenderable.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const plan = params.get("plan");
    if (isPlanCode(plan?.toUpperCase())) {
      setRequestedPlan(plan!.toUpperCase() as PlanCode);
    }
  }, []);

  // 60-second resend countdown on the verification step.
  useEffect(() => {
    if (step !== "verify" || resendIn <= 0) return;
    const timer = window.setTimeout(
      () => setResendIn((value) => Math.max(0, value - 1)),
      1000
    );
    return () => window.clearTimeout(timer);
  }, [step, resendIn]);

  const update = (key: keyof typeof form) => (value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  // Live storefront address preview. Computed from the same slug rules the
  // server uses (reserved words get a `-resto` suffix); real uniqueness is
  // resolved server-side, so this is a preview, not a guarantee.
  const slugPreview = previewTenantSlug(form.restaurantName || "namakafe");
  const storePreview = ROOT_DOMAIN
    ? `${slugPreview}.${ROOT_DOMAIN}`
    : `/r/${slugPreview}`;

  /**
   * Step 1 — ask the server for a 6-digit code on `payload.channel`. The code
   * itself is never returned to the browser; only the masked destination and
   * the resend window come back. The account does not exist until step 2.
   */
  const requestOtp = async (payload: OtpRequestPayload) => {
    const res = await api.post("/auth/register/request-otp", payload);
    const data = res.data?.data as OtpRequestData | undefined;
    setPendingRequest(payload);
    setChannel(payload.channel);
    setMaskedDestination(data?.identifier || "");
    setResendIn(data?.resendAfterSeconds ?? 60);
    setOtpCode("");
    setStep("verify");
    return data;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (form.password.length < 8) {
      toast.error("Password minimal 8 karakter");
      return;
    }

    const payload: OtpRequestPayload = {
      name: form.ownerName.trim(),
      restaurantName: form.restaurantName.trim(),
      email: form.email.trim().toLowerCase(),
      phone: form.phone.trim(),
      password: form.password,
      channel,
      address: form.address.trim() || undefined,
      city: form.city.trim() || undefined,
      businessType: form.businessType || undefined,
      referralSource: form.referralSource.trim() || undefined,
    };

    setIsLoading(true);
    try {
      const data = await requestOtp(payload);
      if (data?.delivery === "queued") {
        toast.warning(
          "Kode dibuat, tetapi email belum benar-benar terkirim (SMTP belum dikonfigurasi di server)."
        );
      } else {
        toast.success(
          `Kode verifikasi dikirim via ${
            channel === "EMAIL" ? "Email" : "WhatsApp"
          }`
        );
      }
    } catch (error) {
      toast.error(apiErrorMessage(error, "Gagal mengirim kode verifikasi"));
    } finally {
      setIsLoading(false);
    }
  };

  /** Step 2 — consume the code; success creates tenant + owner and signs in. */
  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingRequest) return;
    if (!/^\d{6}$/.test(otpCode)) {
      toast.error("Masukkan 6 digit kode verifikasi");
      return;
    }

    setIsVerifying(true);
    try {
      const res = await api.post("/auth/register/verify-otp", {
        identifier:
          pendingRequest.channel === "EMAIL"
            ? pendingRequest.email
            : pendingRequest.phone,
        channel: pendingRequest.channel,
        code: otpCode,
      });
      const data = res.data?.data as RegisterResponse | undefined;
      if (!data?.restaurant?.slug) {
        toast.error(
          "Verifikasi berhasil, tetapi data toko tidak lengkap. Silakan masuk."
        );
        return;
      }
      // Same onboarding hand-off screen as before (storefront URL + login).
      setRegistered({ ...data, email: pendingRequest.email });
      toast.success("Akun toko berhasil diverifikasi dan dibuat");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Kode verifikasi tidak valid"));
    } finally {
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!pendingRequest || resendIn > 0 || isResending) return;
    setIsResending(true);
    try {
      const data = await requestOtp(pendingRequest);
      toast.success(
        data?.delivery === "queued"
          ? "Kode baru dibuat (email belum terkirim)."
          : "Kode verifikasi baru sudah dikirim."
      );
    } catch (error) {
      toast.error(apiErrorMessage(error, "Gagal mengirim ulang kode"));
    } finally {
      setIsResending(false);
    }
  };

  /** Switch channel without re-typing the form (e.g. WA code never arrived). */
  const handleChangeChannel = async (next: OtpChannel) => {
    if (!pendingRequest || next === pendingRequest.channel || isResending) {
      return;
    }
    setIsResending(true);
    try {
      const data = await requestOtp({ ...pendingRequest, channel: next });
      toast.success(
        data?.delivery === "queued"
          ? "Kode baru dibuat (email belum terkirim)."
          : `Kode dikirim via ${next === "EMAIL" ? "Email" : "WhatsApp"}.`
      );
    } catch (error) {
      toast.error(apiErrorMessage(error, "Gagal mengirim kode via channel itu"));
    } finally {
      setIsResending(false);
    }
  };

  const copyStoreUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Alamat toko disalin");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Gagal menyalin. Salin manual dari teks di atas.");
    }
  };

  // ===== Success hand-off =====
  if (registered) {
    const storefrontUrl = registered.subdomainUrl || registered.storeUrl;
    // `store` lets the owner login page pre-fill the "Salin Link Masuk
    // Karyawan" card with this brand-new store, so the owner can hand the
    // staff link out immediately after registering.
    const loginHref = `/login?registered=1&email=${encodeURIComponent(
      registered.email
    )}${registered.restaurant?.slug ? `&store=${encodeURIComponent(registered.restaurant.slug)}` : ""}`;

    return (
      <AuthSplitLayout>
        <div className="text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#2F4F34] text-[#FAF7F2] shadow-lg shadow-[#2F4F34]/25">
            <CheckCircle2 className="h-7 w-7" />
          </span>
          <h1 className="mt-5 font-serif text-3xl font-semibold tracking-[-0.02em] text-[#1F1B18]">
            {registered.restaurant.name} siap dipakai!
          </h1>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-500">
            Akun Owner dan toko online Anda sudah dibuat. Simpan informasi
            berikut sebelum masuk ke dashboard.
          </p>
        </div>

        <div className="mt-6 space-y-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              Alamat Toko Online
            </p>
            <div className="mt-1.5 flex items-start justify-between gap-2">
              <p className="min-w-0 flex-1 break-all font-mono text-sm font-semibold text-emerald-700">
                {storefrontUrl.replace(/^https?:\/\//i, "")}
              </p>
              <button
                type="button"
                onClick={() => copyStoreUrl(storefrontUrl)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:border-emerald-400 hover:text-emerald-700"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    Tersalin!
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Salin Link
                  </>
                )}
              </button>
            </div>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              Email Login
            </p>
            <p className="mt-1 break-all text-sm font-semibold text-slate-900">
              {registered.email}
            </p>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              Paket Aktif
            </p>
            <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
              <Sparkles className="h-3 w-3" />
              {STARTER.name} — Free Trial {STARTER_TRIAL_DAYS} hari
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-slate-200 p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
            Langkah pertama Anda
          </p>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            Anda masuk sebagai{" "}
            <span className="font-semibold">Pemilik Usaha</span>. Dari
            dashboard, buat akun{" "}
            <span className="font-semibold">Kasir</span> dan{" "}
            <span className="font-semibold">Dapur</span> di menu Karyawan &amp;
            Akses, lalu cairkan pendapatan QRIS/VA kapan saja di menu{" "}
            <span className="font-semibold">Saldo &amp; Pencairan</span> tanpa
            menunggu persetujuan manual.
          </p>
          <ul className="mt-3 space-y-2.5">
            {[
              "Simpan alamat toko online untuk dibagikan ke pelanggan.",
              `Masuk memakai email ${registered.email} dan password yang baru Anda buat.`,
              "Tambahkan akun Kasir & Dapur (lengkap dengan cabangnya) di menu Pengguna.",
              "Cairkan pendapatan QRIS & Virtual Account ke rekening bank di menu Saldo & Pencairan.",
            ].map((item, index) => (
              <li
                key={item}
                className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-600"
              >
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-700">
                  {index + 1}
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          <Button
            type="button"
            onClick={() => {
              window.location.href = loginHref;
            }}
            className="h-11 w-full rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/10 hover:bg-slate-800"
          >
            Masuk ke Dashboard Sekarang
            <ArrowRight className="h-4 w-4" />
          </Button>
          <a
            href={storefrontUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <Globe className="h-4 w-4" />
            Buka Toko Online Anda
          </a>
        </div>

                  <p className="mt-4 text-center text-[11px] leading-relaxed text-slate-400">
            Free trial aktif otomatis. Anda bisa upgrade ke paket berbayar kapan
            saja tanpa kehilangan data — atau menambah akun karyawan bila kuota
            paket masih tersedia.
          </p>
      </AuthSplitLayout>
    );
  }

  // ===== Step 2: 6-digit OTP =====
  //
  // The account does NOT exist yet: it is created only when this code is
  // accepted. The countdown above mirrors the server's 60-second resend
  // cooldown, and either channel can be used without re-typing the form.
  if (step === "verify" && pendingRequest) {
    const activeChannel = pendingRequest.channel;
    const channelLabel = activeChannel === "EMAIL" ? "Email" : "WhatsApp";

    return (
      <AuthSplitLayout>
        <div className="text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#2F4F34] text-[#FAF7F2] shadow-lg shadow-[#2F4F34]/25">
            <ShieldCheck className="h-7 w-7" />
          </span>
          <h1 className="mt-5 font-serif text-3xl font-semibold tracking-[-0.02em] text-[#1F1B18]">
            Verifikasi Pendaftaran
          </h1>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-500">
            Kami mengirim kode 6 digit via{" "}
            <span className="font-semibold text-slate-700">{channelLabel}</span>{" "}
            ke{" "}
            <span className="font-semibold text-slate-700">
              {maskedDestination ||
                (activeChannel === "EMAIL" ? form.email : form.phone)}
            </span>
            . Kode berlaku 10 menit dan hanya bisa dipakai sekali.
          </p>
        </div>

        <form onSubmit={handleVerify} className="mt-7 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="otpCode">Kode Verifikasi 6 Digit</Label>
            <input
              id="otpCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={otpCode}
              onChange={(e) =>
                setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="123456"
              aria-describedby="otp-hint"
              className="h-14 w-full rounded-xl border border-slate-200 bg-white text-center font-mono text-2xl font-bold tracking-[0.45em] text-slate-900 outline-none transition-colors placeholder:text-slate-300 focus-visible:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-500/20"
            />
            <p id="otp-hint" className="text-[11px] text-slate-400">
              Belum menerima kode? Periksa folder spam, atau kirim ulang setelah
              hitungan selesai.
            </p>
          </div>

          <Button
            type="submit"
            disabled={otpCode.length !== 6 || isVerifying}
            className="h-11 w-full rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/10 hover:bg-slate-800"
          >
            {isVerifying ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Memverifikasi kode…
              </>
            ) : (
              <>
                Verifikasi &amp; Buat Akun
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </form>

        <div className="mt-4 flex items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={handleResend}
            disabled={resendIn > 0 || isResending || isVerifying}
            className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 transition-colors hover:text-emerald-800 disabled:cursor-not-allowed disabled:text-slate-400"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isResending ? "animate-spin" : ""}`}
            />
            {resendIn > 0
              ? `Kirim ulang dalam ${resendIn} dtk`
              : isResending
                ? "Mengirim…"
                : "Kirim Ulang Kode"}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep("form");
              setOtpCode("");
            }}
            className="font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 transition-colors hover:text-slate-800"
          >
            Ubah data pendaftaran
          </button>
        </div>

        <div className="mt-5 rounded-2xl border border-slate-200 p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
            Kode belum masuk?
          </p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
            Kirim kode lewat channel lain — formulir tidak perlu diisi ulang.
            Kode lama otomatis tidak berlaku.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleChangeChannel("EMAIL")}
              disabled={activeChannel === "EMAIL" || isResending || isVerifying}
              className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed ${
                activeChannel === "EMAIL"
                  ? "border-emerald-500 bg-emerald-50 text-emerald-800 disabled:opacity-100"
                  : "border-slate-300 bg-white text-slate-700 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50"
              }`}
            >
              <Mail className="h-4 w-4" />
              {activeChannel === "EMAIL" ? "Email (aktif)" : "Kirim via Email"}
            </button>
            <button
              type="button"
              onClick={() => handleChangeChannel("WHATSAPP")}
              disabled={
                activeChannel === "WHATSAPP" || isResending || isVerifying
              }
              className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed ${
                activeChannel === "WHATSAPP"
                  ? "border-emerald-500 bg-emerald-50 text-emerald-800 disabled:opacity-100"
                  : "border-slate-300 bg-white text-slate-700 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50"
              }`}
            >
              <MessageCircle className="h-4 w-4" />
              {activeChannel === "WHATSAPP"
                ? "WhatsApp (aktif)"
                : "Kirim via WhatsApp"}
            </button>
          </div>
        </div>
      </AuthSplitLayout>
    );
  }

  const selectedPlan = requestedPlan ? getPlan(requestedPlan) : null;
  const score = passwordScore(form.password);
  const meter = PASSWORD_METER[Math.max(0, score - 1)];

  return (
    <AuthSplitLayout
      switchPrompt="Sudah punya akun?"
      switchCta="Masuk"
      switchHref="/login"
    >
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
          <Sparkles className="h-3.5 w-3.5" />
          Free Trial {STARTER_TRIAL_DAYS} Hari · Tanpa Kartu Kredit
        </span>

        <h1 className="mt-4 font-serif text-[2rem] font-semibold tracking-[-0.02em] text-[#1F1B18] sm:text-4xl">
          Buat Akun Toko Gratis
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          Toko online, kasir, QR meja, dan stok bahan baku langsung aktif dalam
          satu dashboard.
        </p>

        {selectedPlan && (
          <div className="mt-6 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-br from-[#FAF7F2] to-[#FFFDF9] p-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-700">
                Paket pilihan Anda
              </p>
              <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-sm font-bold text-slate-900">
                {selectedPlan.name}
                <span className="text-xs font-semibold text-slate-500">
                  {selectedPlan.monthlyPrice === 0
                    ? "· Gratis"
                    : `· ${formatRupiah(selectedPlan.monthlyPrice)}/bulan`}
                </span>
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                Pendaftaran dimulai dengan Free Trial {STARTER_TRIAL_DAYS} hari
                (paket {STARTER.name}). Setelah itu aktifkan paket{" "}
                {selectedPlan.name} dari menu{" "}
                <span className="font-semibold">Paket &amp; Billing</span>.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-7 space-y-7">
          {/* ---------- Bagian 1: profil bisnis ---------- */}
          <section aria-labelledby="profil-bisnis" className="space-y-4">
            <div id="profil-bisnis">
              <SectionHeading
                step={1}
                icon={Store}
                title="Profil Bisnis"
                description="Nama kafe, alamat toko online, dan kontak yang tampil ke pelanggan."
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="restaurantName">Nama Kafe / Resto</Label>
              <AuthField
                id="restaurantName"
                icon={Store}
                placeholder="Warung Bu Sri"
                value={form.restaurantName}
                onChange={(e) => update("restaurantName")(e.target.value)}
                minLength={2}
                maxLength={120}
                required
              />

              {/* Live subdomain preview — slug rules are the same as the server. */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div className="flex items-center gap-2">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                    Alamat toko Anda
                  </span>
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-600" />
                    </span>
                    Tersedia
                  </span>
                </div>
                <p className="mt-1.5 break-all font-mono text-xs font-semibold text-slate-900">
                  {ROOT_DOMAIN ? `https://${storePreview}` : storePreview}
                </p>
                <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                  Dibuat otomatis dari nama kafe. Ketersediaan akhir dicek saat
                  pendaftaran.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">No. WhatsApp</Label>
              <AuthField
                id="phone"
                icon={Phone}
                type="tel"
                placeholder="081234567890"
                value={form.phone}
                onChange={(e) => update("phone")(e.target.value)}
                minLength={8}
                maxLength={30}
                autoComplete="tel"
                required
              />
              <p className="text-[11px] text-slate-400">
                Dipakai untuk konfirmasi pesanan dan info tagihan.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="address">
                Alamat Singkat{" "}
                <span className="font-normal text-slate-400">(opsional)</span>
              </Label>
              <AuthField
                id="address"
                icon={MapPin}
                placeholder="Jl. Contoh No. 123, Jakarta"
                value={form.address}
                onChange={(e) => update("address")(e.target.value)}
                maxLength={300}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="city">Kota / Lokasi Usaha</Label>
                <AuthField
                  id="city"
                  icon={MapPin}
                  placeholder="Bandung"
                  value={form.city}
                  onChange={(e) => update("city")(e.target.value)}
                  minLength={2}
                  maxLength={120}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="businessType">Jenis Usaha</Label>
                <select
                  id="businessType"
                  value={form.businessType}
                  onChange={(e) => update("businessType")(e.target.value)}
                  required
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition-colors focus-visible:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-500/20"
                >
                  <option value="" disabled>
                    Pilih jenis usaha
                  </option>
                  {BUSINESS_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="referralSource">
                Kode Promo / Sumber Tahu Aplikasi{" "}
                <span className="font-normal text-slate-400">(opsional)</span>
              </Label>
              <AuthField
                id="referralSource"
                icon={Sparkles}
                placeholder="Instagram, teman, atau kode promo"
                value={form.referralSource}
                onChange={(e) => update("referralSource")(e.target.value)}
                maxLength={120}
              />
              <p className="text-[11px] text-slate-400">
                Membantu kami mengetahui dari mana Anda mengenal aplikasi ini.
              </p>
            </div>
          </section>

          <div className="h-px bg-slate-100" />

          {/* ---------- Bagian 2: akun owner ---------- */}
          <section aria-labelledby="akun-owner" className="space-y-4">
            <div id="akun-owner">
              <SectionHeading
                step={2}
                icon={User}
                title="Akun Pemilik Usaha"
                description="Satu akun utama pemilik, diverifikasi lewat kode 6 digit. Akun Kasir & Dapur dibuat setelah masuk dashboard."
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ownerName">Nama Lengkap Pemilik</Label>
              <AuthField
                id="ownerName"
                icon={User}
                placeholder="Sri Wahyuni"
                value={form.ownerName}
                onChange={(e) => update("ownerName")(e.target.value)}
                minLength={2}
                maxLength={120}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">Email Login</Label>
              <AuthField
                id="email"
                icon={Mail}
                type="email"
                placeholder="owner@warungbusri.id"
                value={form.email}
                onChange={(e) => update("email")(e.target.value)}
                maxLength={190}
                autoComplete="email"
                required
              />
            </div>

            {/* Verification channel — exactly ONE is required. The account is
                only created after the 6-digit code sent here is accepted. */}
            <div className="space-y-2">
              <Label>Kirim Kode Verifikasi Via</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {OTP_CHANNELS.map((option) => {
                  const Icon = option.icon;
                  const selected = channel === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setChannel(option.value)}
                      aria-pressed={selected}
                      className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        selected
                          ? "border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <span
                        className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                          selected
                            ? "bg-emerald-600 text-white"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-900">
                          {option.label}
                        </span>
                        <span className="block text-[10px] leading-relaxed text-slate-500">
                          {option.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Pilih salah satu. Kode 6 digit wajib dimasukkan sebelum akun
                dan toko Anda aktif.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <AuthField
                id="password"
                icon={Lock}
                type={showPassword ? "text" : "password"}
                placeholder="Minimal 8 karakter"
                value={form.password}
                onChange={(e) => update("password")(e.target.value)}
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                required
                trailing={
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={
                      showPassword
                        ? "Sembunyikan password"
                        : "Tampilkan password"
                    }
                    aria-pressed={showPassword}
                    className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                }
              />

              <div className="flex items-center gap-2">
                <div className="flex flex-1 gap-1" aria-hidden>
                  {[0, 1, 2].map((index) => (
                    <span
                      key={index}
                      className={`h-1 flex-1 rounded-full transition-colors ${
                        index < score ? meter.bar : "bg-slate-200"
                      }`}
                    />
                  ))}
                </div>
                <span
                  aria-live="polite"
                  className={`text-[10px] font-semibold ${
                    score > 0 ? meter.text : "text-slate-400"
                  }`}
                >
                  {score > 0 ? meter.label : "Min. 8 karakter"}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Gunakan campuran huruf dan angka agar akun kasir Anda lebih aman.
              </p>
            </div>
          </section>

          <div className="space-y-3">
            <Button
              type="submit"
              disabled={isLoading}
              className="h-11 w-full rounded-xl bg-slate-900 text-sm font-semibold text-white shadow-lg shadow-slate-900/10 hover:bg-slate-800"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Mengirim kode verifikasi…
                </>
              ) : (
                <>
                  Kirim Kode &amp; Daftar — Gratis {STARTER_TRIAL_DAYS} Hari
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
            <p className="text-center text-[11px] leading-relaxed text-slate-400">
              Tanpa kartu kredit. Data hanya dipakai untuk menyiapkan toko dan
              mengirim informasi akun.{" "}
              <Link
                href="/"
                className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
              >
                Kembali ke beranda
              </Link>
            </p>

            {/* Consent + legal links — required for payment-gateway KYC and
                UU PDP transparency. Opens the public documents in a new tab so
                the half-filled registration form is not lost. */}
            <p className="text-center text-[11px] leading-[1.8] text-slate-400">
              Dengan mendaftar, Anda menyetujui{" "}
              <LegalLink href="/terms">Syarat &amp; Ketentuan</LegalLink>,{" "}
              <LegalLink href="/privacy">Kebijakan Privasi</LegalLink>, dan{" "}
              <LegalLink href="/refund-policy">
                Kebijakan Pengembalian Dana
              </LegalLink>{" "}
              kami.
            </p>
          </div>
        </form>
      </div>
    </AuthSplitLayout>
  );
}
