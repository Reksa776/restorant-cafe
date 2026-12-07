"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Calculator,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  Mail,
  MapPin,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Store,
  Users,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ROOT_DOMAIN } from "@/components/landing/landing-data";
import {
  buildSupportEmailUrl,
  buildWhatsappUrl,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";
import { usePublicPlatformSettings } from "@/hooks/use-public-platform-settings";

// ============================================================
// /login — TWO hosts, TWO experiences.
//
//   Root domain      → OWNER PORTAL (dark slate/indigo executive split screen,
//                      SaaS branding, /register link, staff are told to use
//                      their store subdomain).
//   Tenant subdomain → STORE PORTAL (light emerald/warm storefront, prominent
//                      store identity, 2 staff-role cards — Kasir POS and
//                      Layar Dapur/KDS — live clock, no SaaS marketing and no
//                      self-service registration). It is deliberately NOT an
//                      "Admin Toko" login: owners use the main portal.
//
// The host is resolved server-side by GET /api/public/tenant-by-host, because
// the browser cannot reliably know whether it is on the root domain or a
// tenant subdomain (and the API must stay the single source of truth for
// tenant identity).
// ============================================================

// Seeded demo account (prisma/seed.ts). Disable with
// NEXT_PUBLIC_ENABLE_DEMO_HINT="false" in production.
const DEMO_HINT_ENABLED = process.env.NEXT_PUBLIC_ENABLE_DEMO_HINT !== "false";
const DEMO_EMAIL = "admin@restobahagia.com";
const DEMO_PASSWORD = "admin123";

interface TenantIdentity {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  address: string | null;
}

interface HostInfo {
  isRootDomain: boolean;
  tenant: TenantIdentity | null;
  notFound: boolean;
}

// ------------------------------------------------------------
// Shared login form (same API, different palette)
// ------------------------------------------------------------

const TONES = {
  owner: {
    field:
      "h-11 rounded-[10px] border-[#DDD5C7] bg-[#FFFDF9] pl-10 text-sm text-[#1F1B18] placeholder:text-[#A69B8E] focus-visible:border-[#B08D57] focus-visible:ring-2 focus-visible:ring-[#B08D57]/20",
    icon: "text-[#A69B8E]",
    eye:
      "grid h-9 w-9 place-items-center rounded-lg text-[#8B8175] transition-colors hover:bg-[#F4EFE6] hover:text-[#1F1B18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B08D57]/30",
    button:
      "h-11 w-full rounded-xl bg-[#231E1A] text-sm font-semibold text-[#FAF7F2] shadow-[0_12px_26px_-16px_rgba(35,30,26,0.8)] transition-colors hover:bg-[#362F29]",
    hint: "text-[#8B8175]",
  },
  store: {
    field:
      "h-11 rounded-[10px] border-[#DDD5C7] bg-[#FFFDF9] pl-10 text-sm text-[#1F1B18] placeholder:text-[#A69B8E] focus-visible:border-[#B08D57] focus-visible:ring-2 focus-visible:ring-[#B08D57]/20",
    icon: "text-[#4F6B49]",
    eye:
      "grid h-9 w-9 place-items-center rounded-lg text-[#4F6B49] transition-colors hover:bg-[#EEF3EC] hover:text-[#2F4F34] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6B49]/30",
    button:
      "h-11 w-full rounded-xl bg-[#2F4F34] text-sm font-semibold text-[#FAF7F2] shadow-[0_12px_26px_-16px_rgba(47,79,52,0.8)] transition-colors hover:bg-[#3B5E40]",
    hint: "text-[#8B8175]",
  },
} as const;

function LoginForm({
  tone,
  buttonLabel,
  initialEmail = "",
  notice,
  demo,
}: {
  tone: keyof typeof TONES;
  buttonLabel: string;
  initialEmail?: string;
  notice?: ReactNode;
  demo?: { email: string; password: string };
}) {
  const palette = TONES[tone];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (initialEmail) setEmail(initialEmail);
  }, [initialEmail]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const payload = (await response.json().catch(() => null)) as {
        message?: string;
        data?: { redirectUrl?: string };
      } | null;

      if (!response.ok) {
        toast.error(
          payload?.message || "Login gagal. Periksa email dan password Anda."
        );
        return;
      }

      toast.success("Login berhasil");
      const target = payload?.data?.redirectUrl || "/admin/dashboard";
      // Full navigation: the session cookie was just set by this response and
      // the owner destination may be another subdomain.
      window.location.assign(target);
    } catch {
      toast.error("Tidak dapat menghubungi server. Periksa koneksi Anda.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {notice}

      <div className="space-y-2">
        <Label htmlFor={`${tone}-email`} className="text-slate-700">
          Email
        </Label>
        <div className="relative">
          <Mail
            aria-hidden
            className={cn(
              "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2",
              palette.icon
            )}
          />
          <Input
            id={`${tone}-email`}
            type="email"
            placeholder="nama@bisnisanda.id"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
            className={palette.field}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${tone}-password`} className="text-slate-700">
          Password
        </Label>
        <div className="relative">
          <Lock
            aria-hidden
            className={cn(
              "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2",
              palette.icon
            )}
          />
          <Input
            id={`${tone}-password`}
            type={showPassword ? "text" : "password"}
            placeholder="••••••••"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
            className={cn(palette.field, "pr-11")}
          />
          <div className="absolute inset-y-0 right-1 flex items-center">
            <button
              type="button"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={
                showPassword ? "Sembunyikan password" : "Tampilkan password"
              }
              aria-pressed={showPassword}
              className={palette.eye}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>

      <Button type="submit" disabled={isLoading} className={palette.button}>
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Memproses…
          </>
        ) : (
          buttonLabel
        )}
      </Button>

      {demo && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-3.5">
          <p className="text-xs font-semibold text-slate-700">
            Ingin mencoba tanpa mengetik?
          </p>
          <p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">
            {demo.email} · {demo.password}
          </p>
          <button
            type="button"
            onClick={() => {
              setEmail(demo.email);
              setPassword(demo.password);
              setShowPassword(false);
              toast.success("Akun demo terisi. Klik Masuk.");
            }}
            className="mt-2.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-[#C5A46D] hover:text-[#8A5A19]"
          >
            Isi Akun Demo ({demo.email})
          </button>
        </div>
      )}
    </form>
  );
}

// ------------------------------------------------------------
// Shared pieces
// ------------------------------------------------------------

function RegisteredNotice() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start gap-3 rounded-2xl border border-[#C9D8C5] bg-[#EEF3EC] p-3.5"
    >
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
      <div>
        <p className="text-sm font-semibold text-emerald-900">
          Pendaftaran berhasil!
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-emerald-800">
          Silakan masuk menggunakan akun owner yang baru Anda buat.
        </p>
      </div>
    </div>
  );
}

function BootScreen() {
  return (
    <div className="grid min-h-screen place-items-center bg-slate-950 px-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-indigo-500/15 text-[#C5A46D]">
          <UtensilsCrossed className="h-5 w-5" />
        </span>
        <p className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Memeriksa alamat toko…
        </p>
      </div>
    </div>
  );
}

/** Root portal URL for the "back" action on an unknown store subdomain. */
function rootPortalUrl(): string {
  if (typeof window === "undefined") return "/";
  const configured = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "")
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/\/+$/, "");
  if (configured) return `${window.location.protocol}//${configured}`;

  const { hostname, port, protocol } = window.location;
  const labels = hostname.split(".");
  const rootHostname = labels.length > 2 ? labels.slice(1).join(".") : hostname;
  return `${protocol}//${rootHostname}${port ? `:${port}` : ""}`;
}

function TenantNotFoundScreen() {
  const [host, setHost] = useState("");

  useEffect(() => {
    setHost(window.location.host);
  }, []);

  return (
    <div className="grid min-h-screen place-items-center bg-slate-950 px-5 py-10">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/70 p-8 text-center shadow-2xl shadow-black/40">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-amber-400/15 text-amber-300">
          <Store className="h-6 w-6" />
        </span>
        <h1 className="mt-5 font-serif text-2xl font-semibold text-[#FAF7F2]">
          Toko Tidak Ditemukan
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          Alamat{" "}
          <span className="break-all font-semibold text-slate-300">
            {host || "toko ini"}
          </span>{" "}
          belum terdaftar, atau tokonya sudah tidak aktif.
        </p>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Periksa kembali link toko dari pemilik usaha Anda.
        </p>
        <a
          href={rootPortalUrl()}
          className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-200"
        >
          <ArrowLeft className="h-4 w-4" />
          Kembali ke Halaman Login Aplikasi
        </a>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Staff sign-in link (owner portal)
// ------------------------------------------------------------

const STAFF_SLUG_STORAGE_KEY = "resto:staff-store-slug";

/**
 * "Punya karyawan Kasir atau Dapur?" card.
 *
 * The owner portal cannot know the store address before the owner signs in, so
 * it is taken from (in order):
 *   1. `?store=` handed off by the registration success screen,
 *   2. the last address copied from this browser,
 *   3. what the owner types here (only the store name).
 */
function StaffLinkCard({ rootDomain }: { rootDomain: string }) {
  const [storeSlug, setStoreSlug] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = (params.get("store") ?? "").trim();
    let candidate = fromQuery;
    if (fromQuery) {
      // Accept a full storefront URL or a bare store name.
      candidate = fromQuery
        .replace(/^[a-z]+:\/\//i, "")
        .split(/[/?#]/)[0] ?? "";
    } else {
      try {
        candidate = window.localStorage.getItem(STAFF_SLUG_STORAGE_KEY) ?? "";
      } catch {
        candidate = "";
      }
    }
    // Keep only the store-name label (drop the domain suffix / invalid chars).
    const slug = candidate
      .toLowerCase()
      .replace(/\..*$/, "")
      .replace(/[^a-z0-9-]/g, "");
    setStoreSlug(slug);
  }, []);

  const slug = storeSlug.trim().toLowerCase();
  const staffLink = slug ? `https://${slug}.${rootDomain}/login` : "";

  const copyStaffLink = async () => {
    if (!staffLink) return;
    try {
      await navigator.clipboard.writeText(staffLink);
      try {
        window.localStorage.setItem(STAFF_SLUG_STORAGE_KEY, slug);
      } catch {
        // Storage unavailable — the copied link still works.
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast.success("Link masuk karyawan disalin");
    } catch {
      toast.error("Gagal menyalin. Salin manual dari alamat di atas.");
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#F4EFE6] text-[#8A5A19]">
          <Users className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">
            Punya karyawan Kasir atau Dapur?
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
            Bagikan link ini ke HP atau tablet kasir &amp; dapur Anda.
          </p>
        </div>
      </div>

      <div className="mt-3 flex h-10 items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs">
        <span className="shrink-0 text-slate-400">https://</span>
        <input
          value={storeSlug}
          onChange={(event) =>
            setStoreSlug(
              event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")
            )
          }
          placeholder="alamat-toko"
          aria-label="Alamat toko"
          className="min-w-0 flex-1 bg-transparent px-1 font-semibold text-slate-800 outline-none placeholder:font-normal placeholder:text-slate-400"
        />
        <span className="shrink-0 truncate text-slate-400">
          .{rootDomain}/login
        </span>
      </div>

      <button
        type="button"
        onClick={copyStaffLink}
        disabled={!staffLink}
        className="mt-2.5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#231E1A] px-3 text-xs font-semibold text-[#FAF7F2] transition-colors hover:bg-[#362F29] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied ? "Link Tersalin" : "Salin Link Masuk Karyawan"}
      </button>

      <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
        Alamat toko bisa dilihat di menu Profil Toko setelah Anda masuk.
      </p>
    </div>
  );
}

// ------------------------------------------------------------
// A — OWNER PORTAL (root domain)
// ------------------------------------------------------------

const OWNER_FEATURES = [
  {
    icon: Store,
    title: "Kontrol multi-cabang",
    description:
      "Satu login owner untuk semua outlet — menu, staf, meja, shift, dan laporan per cabang.",
  },
  {
    icon: Calculator,
    title: "Laporan keuangan & modal bahan",
    description:
      "Laba rugi, arus kas, dan modal bahan (HPP) per menu dihitung otomatis dari transaksi kasir.",
  },
  {
    icon: Wallet,
    title: "Pencairan dana mandiri",
    description:
      "Tarik saldo QRIS & VA kapan saja lewat portal owner, tanpa menunggu admin platform.",
  },
] as const;

function OwnerPortal({
  justRegistered,
  initialEmail,
  platform,
}: {
  justRegistered: boolean;
  initialEmail: string;
  platform: PublicPlatformSettings;
}) {
  // Help channels come from /super-admin/settings — only rendered when the
  // Super Admin actually filled a WhatsApp number / support email.
  const whatsappUrl = buildWhatsappUrl(
    platform.supportWhatsapp,
    `Halo Admin ${platform.appName}, saya butuh bantuan untuk masuk ke aplikasi.`
  );
  const emailUrl = buildSupportEmailUrl(platform.supportEmail);

  return (
    <div className="min-h-screen bg-[#FAF7F2] lg:grid lg:grid-cols-[1.06fr_1fr]">
      {/* Left — executive SaaS branding */}
      <aside className="relative hidden overflow-hidden bg-[#1F1B18] lg:flex lg:min-h-screen lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -left-28 -top-24 h-96 w-96 rounded-full bg-[#C5A46D]/20 blur-3xl" />
          <div className="absolute right-[-7rem] top-1/3 h-80 w-80 rounded-full bg-[#B08D57]/10 blur-3xl" />
          <div className="absolute -bottom-24 left-1/4 h-72 w-72 rounded-full bg-[#FAF7F2]/5 blur-3xl" />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.045)_1px,transparent_1px)] bg-[size:52px_52px] [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_75%)]" />
        </div>

        <div className="relative flex flex-1 flex-col">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-full border border-[#C5A46D]/50 bg-[#C5A46D] text-[#231E1A]">
              <UtensilsCrossed className="h-5 w-5" />
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-base font-bold tracking-tight text-white">
                {platform.appName}
              </p>
              {platform.tagline ? (
                <p className="max-w-[15rem] whitespace-normal break-words text-[10px] font-medium leading-snug text-[#C5A46D]">
                  {platform.tagline}
                </p>
              ) : null}
            </div>
          </div>

          <div className="mt-12 max-w-md">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C5A46D]/30 bg-[#C5A46D]/10 px-3 py-1 text-[11px] font-semibold text-[#E0C9A4]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Akses Masuk Aplikasi
            </span>
            <h1 className="mt-4 font-serif text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.02em] text-[#FAF7F2] xl:text-[2.9rem]">
              Satu portal untuk{" "}
              <span className="text-[#C5A46D]">seluruh bisnis resto</span>{" "}
              Anda.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Pantau performa semua cabang, kendalikan biaya, dan cairkan
              pendapatan — tanpa berpindah aplikasi.
            </p>
          </div>

          <ul className="mt-10 max-w-md space-y-5">
            {OWNER_FEATURES.map(({ icon: Icon, title, description }) => (
              <li key={title} className="flex items-start gap-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.06] text-[#C5A46D]">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">{title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                    {description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative mt-10 max-w-md rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-[#E0C9A4]">
            <BarChart3 className="h-3.5 w-3.5" />
            Semua data toko Anda di satu tempat
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            Menu, stok bahan, karyawan, dan laporan penjualan hanya bisa dibuka
            oleh akun pemilik usaha.
          </p>
        </div>
      </aside>

      {/* Right — owner sign-in */}
      <main className="flex min-h-screen flex-col bg-[#FAF7F2] px-5 py-6 sm:px-8 lg:min-h-0 lg:px-10 xl:px-14">
        {/* Brand lockup on small screens (the dark aside is hidden < lg). */}
        <div className="mb-5 flex items-center gap-2.5 lg:hidden">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-900 text-white">
            <UtensilsCrossed className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-slate-900">
              {platform.appName}
            </p>
            {platform.tagline ? (
              <p className="whitespace-normal break-words text-[11px] leading-snug text-slate-500">
                {platform.tagline}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition-colors hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali ke Beranda
          </Link>
          <span className="rounded-full border border-[#E6DFD3] bg-[#F4EFE6] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#8A5A19]">
            Login Aplikasi
          </span>
        </div>

        <div className="flex flex-1 items-center justify-center py-8 sm:py-10">
          <div className="w-full max-w-md">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4EFE6] px-2.5 py-1 text-[11px] font-semibold text-[#8A5A19]">
              <Sparkles className="h-3.5 w-3.5" />
              Akses Masuk Aplikasi
            </span>

            <h2 className="mt-4 font-serif text-3xl font-semibold tracking-[-0.02em] text-[#1F1B18] sm:text-[2rem]">
              Masuk ke Aplikasi
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Masukkan email dan kata sandi akun Anda untuk mulai mengelola
              usaha atau sistem.
            </p>

            <div className="mt-6">
              <LoginForm
                tone="owner"
                buttonLabel="Masuk"
                initialEmail={initialEmail}
                notice={justRegistered ? <RegisteredNotice /> : null}
                demo={
                  DEMO_HINT_ENABLED
                    ? { email: DEMO_EMAIL, password: DEMO_PASSWORD }
                    : undefined
                }
              />
            </div>

            <p className="mt-3 text-center text-xs text-slate-500">
              <Link
                href="/forgot-password"
                className="font-semibold text-[#8A5A19] hover:underline"
              >
                Lupa password? Kirim link reset ke email
              </Link>
            </p>

            <div className="mt-5">
              <StaffLinkCard rootDomain={ROOT_DOMAIN} />
            </div>

            {whatsappUrl || emailUrl ? (
              <p className="mt-5 text-center text-xs text-slate-500">
                Butuh bantuan? Hubungi Admin{" "}
                {whatsappUrl ? (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#8A5A19] hover:underline"
                  >
                    via WhatsApp
                  </a>
                ) : null}
                {whatsappUrl && emailUrl ? " atau " : null}
                {emailUrl ? (
                  <a
                    href={emailUrl}
                    className="font-semibold text-[#8A5A19] hover:underline"
                  >
                    via Email
                  </a>
                ) : null}
              </p>
            ) : null}

            <p className="mt-6 text-center text-xs text-slate-500">
              Belum punya akun bisnis?{" "}
              <Link
                href="/register"
                className="inline-flex items-center gap-0.5 font-semibold text-[#8A5A19] hover:underline"
              >
                Daftar sekarang
                <ArrowRight className="h-3 w-3" />
              </Link>
            </p>
          </div>
        </div>

        <p className="text-center text-[10px] font-medium uppercase tracking-[0.16em] text-slate-300">
          Multi-cabang · Akuntansi · Pencairan Dana
        </p>
      </main>
    </div>
  );
}

// ------------------------------------------------------------
// B — STORE PORTAL (tenant subdomain)
// ------------------------------------------------------------

const STORE_ROLES = [
  {
    icon: ShoppingCart,
    title: "Kasir",
    description: "Buat pesanan, terima pembayaran, cetak struk.",
  },
  {
    icon: ChefHat,
    title: "Layar Dapur",
    description: "Pantau dan proses antrean pesanan dapur.",
  },
] as const;

function storeInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? "")
      .join("") || "T"
  );
}

function LiveClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/10 px-4 py-3 ring-1 ring-white/15">
      <div className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/15 text-white">
          <Clock className="h-4 w-4" />
        </span>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-100/80">
            Waktu Operasional
          </p>
          <p className="text-sm font-semibold text-white">
            {now
              ? now.toLocaleDateString("id-ID", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })
              : "Memuat tanggal…"}
          </p>
        </div>
      </div>
      <p className="font-mono text-2xl font-bold tabular-nums text-white">
        {now ? now.toLocaleTimeString("id-ID", { hour12: false }) : "--:--:--"}
      </p>
    </div>
  );
}

function StorePortal({
  tenant,
  initialEmail,
  ownerSessionActive = false,
}: {
  tenant: TenantIdentity;
  initialEmail: string;
  /**
   * A session for this host is signed in as OWNER. With host-only cookies this
   * is rare (legacy `Domain=<ROOT_DOMAIN>` cookie), but the form must still be
   * usable for staff — so we explain instead of redirecting away.
   */
  ownerSessionActive?: boolean;
}) {
  return (
    <div className="min-h-screen bg-[#FAF7F2]">
      <div
        aria-hidden
        className="fixed inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#C5A46D] via-[#B08D57] to-[#8A5A19]"
      />

      <div className="mx-auto w-full max-w-6xl px-5 py-8 lg:px-8 lg:py-12">
        <header className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-2xl border border-[#E6DFD3] bg-[#FFFDF9] shadow-[0_6px_26px_-18px_rgba(35,30,26,0.35)]">
              {tenant.logoUrl ? (
                // Tenant-uploaded logo (local /uploads path) — not routed
                // through next/image because hosts are tenant-defined.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={tenant.logoUrl}
                  alt={`Logo ${tenant.name}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-lg font-black tracking-tight text-emerald-700">
                  {storeInitials(tenant.name)}
                </span>
              )}
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-700">
                Halaman Karyawan Toko
              </p>
              <h1 className="truncate font-serif text-2xl font-semibold tracking-[-0.01em] text-[#1F1B18]">
                {tenant.name}
              </h1>
              {tenant.address ? (
                <p className="mt-0.5 flex items-start gap-1 text-xs text-slate-500">
                  <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" />
                  <span className="line-clamp-1">{tenant.address}</span>
                </p>
              ) : null}
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-emerald-800">
            <Store className="h-3.5 w-3.5" />
            Khusus Kasir &amp; Dapur
          </span>
        </header>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
          {/* Store identity + roles + clock */}
          <section className="space-y-5">
            <div className="relative overflow-hidden rounded-3xl bg-[#231E1A] p-6 ring-1 ring-[#C5A46D]/30 shadow-[0_24px_50px_-30px_rgba(35,30,26,0.7)] sm:p-7">
              <div
                aria-hidden
                className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-amber-300/20 blur-2xl"
              />
              <div className="relative">
                <div className="flex items-center gap-3">
                  <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white/15 text-base font-black text-white ring-1 ring-white/20">
                    {tenant.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={tenant.logoUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      storeInitials(tenant.name)
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-100/80">
                      Toko Aktif
                    </p>
                    <p className="truncate font-serif text-xl font-semibold text-[#FAF7F2]">
                      {tenant.name}
                    </p>
                  </div>
                </div>

                {tenant.address ? (
                  <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-emerald-50/90">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {tenant.address}
                  </p>
                ) : null}

                <div className="mt-5">
                  <LiveClock />
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {STORE_ROLES.map(({ icon: Icon, title, description }) => (
                <div
                  key={title}
                  className="rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-4 shadow-[0_4px_24px_-16px_rgba(35,30,26,0.2)]"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                    <Icon className="h-4 w-4" />
                  </span>
                  <p className="mt-2.5 text-sm font-bold text-slate-900">
                    {title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                    {description}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-100 bg-white/70 p-3.5">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <p className="text-xs leading-relaxed text-slate-600">
                Halaman ini untuk akun Kasir dan Dapur{" "}
                <span className="font-semibold text-slate-800">
                  {tenant.name}
                </span>
                .
              </p>
            </div>
          </section>

          {/* Staff sign-in */}
          <section className="rounded-2xl border border-[#E6DFD3] bg-[#FFFDF9] p-6 shadow-[0_10px_40px_-30px_rgba(35,30,26,0.4)] sm:p-8">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5" />
              Akses Karyawan
            </span>

            <h2 className="mt-4 font-serif text-2xl font-semibold tracking-[-0.02em] text-[#1F1B18]">
              Masuk Karyawan Toko
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              Pilih akses Kasir untuk mencatat pesanan atau Layar Dapur untuk
              menyiapkan makanan.
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Gunakan email dan password dari pemilik {tenant.name}.
            </p>

            {ownerSessionActive ? (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5"
              >
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <p className="text-xs leading-relaxed text-amber-900">
                  Anda sedang masuk sebagai Pemilik di tab lain. Halaman ini
                  khusus untuk akun Kasir atau Dapur.
                </p>
              </div>
            ) : null}

            <div className="mt-6">
              <LoginForm
                tone="store"
                buttonLabel="Masuk"
                initialEmail={initialEmail}
              />
            </div>

            <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
              <p className="text-xs font-semibold text-amber-900">
                Pemilik usaha?
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-amber-800">
                Halaman ini khusus Kasir &amp; Dapur. Pemilik usaha dan
                pengelola aplikasi masuk lewat Halaman Login Aplikasi.
              </p>
              <a
                href={`${rootPortalUrl()}/login`}
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900 hover:underline"
              >
                Buka Halaman Login Aplikasi
                <ArrowRight className="h-3 w-3" />
              </a>
            </div>

            <p className="mt-5 text-[11px] leading-relaxed text-slate-400">
              Lupa password?{" "}
              <Link
                href="/forgot-password"
                className="font-semibold text-slate-600 hover:underline"
              >
                Kirim link reset ke email
              </Link>{" "}
              atau hubungi pemilik usaha Anda.
            </p>
          </section>
        </div>

        <footer className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-[#E6DFD3] pt-5 text-[11px] text-slate-400 sm:flex-row">
          <span>{tenant.name} · Halaman karyawan</span>
          <span>Butuh bantuan? Hubungi pemilik usaha Anda.</span>
        </footer>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Page
// ------------------------------------------------------------

export default function LoginPage() {
  const platform = usePublicPlatformSettings();
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  const [justRegistered, setJustRegistered] = useState(false);
  const [emailParam, setEmailParam] = useState("");
  const [ownerSessionActive, setOwnerSessionActive] = useState(false);

  // Merchant onboarding hands off here with ?registered=1&email=… — read the
  // query string from the browser so the page stays statically prerenderable.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const email = params.get("email");
    const timer = setTimeout(() => {
      if (params.get("registered") === "1") setJustRegistered(true);
      if (email) setEmailParam(email);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // `?signedOut=1` (explicit logout) / `?switch=1` (rejected foreign session):
  // the middleware already expires every session cookie in the response that
  // rendered this page. Repeat the purge from the browser so any cookie that
  // survived — a different `Domain=` scope the server could not see, a chunk
  // re-created by another tab, a legacy `next-auth.*` name — is gone before
  // the visitor clicks through to the landing page and back to `/login`.
  // There is deliberately NO `useSession()` redirect here: only the server
  // middleware decides whether a session cookie is valid, so nothing in React
  // memory can bounce a just-signed-out user back to the dashboard.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("signedOut") !== "1" && params.get("switch") !== "1") {
      return;
    }
    fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    }).catch(() => {
      // Best effort: the middleware's Set-Cookie already did the real purge.
    });
  }, []);

  // A session cookie written before host-only isolation
  // (`Domain=<ROOT_DOMAIN>`) can still be presented to this store host. Detect
  // an OWNER session so the store form can explain that it is meant for
  // Kasir/Dapur and that the Owner session in the other tab is untouched.
  // `/api/auth/session` validates the token server-side; 401/403 simply means
  // this host has no usable session.
  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store", credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json().catch(() => null)) as {
          data?: { role?: string };
        } | null;
      })
      .then((payload) => {
        if (active && payload?.data?.role === "ADMIN") {
          setOwnerSessionActive(true);
        }
      })
      .catch(() => {
        // No session / offline — the login form is still fully usable.
      });
    return () => {
      active = false;
    };
  }, []);

  // The host decides WHICH portal this page is.
  useEffect(() => {
    let active = true;

    fetch("/api/public/tenant-by-host", { cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as
          | {
              isRootDomain?: boolean;
              notFound?: boolean;
              tenant?: TenantIdentity | null;
            }
          | null;

        if (!active) return;

        if (response.status === 404 || payload?.notFound) {
          setHostInfo({ isRootDomain: false, tenant: null, notFound: true });
          return;
        }

        setHostInfo({
          isRootDomain: payload?.isRootDomain !== false,
          tenant: payload?.tenant ?? null,
          notFound: false,
        });
      })
      .catch(() => {
        if (active) {
          setHostInfo({ isRootDomain: true, tenant: null, notFound: false });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  if (!hostInfo) return <BootScreen />;
  if (hostInfo.notFound) return <TenantNotFoundScreen />;
  if (hostInfo.isRootDomain || !hostInfo.tenant) {
    return (
      <OwnerPortal
        justRegistered={justRegistered}
        initialEmail={emailParam}
        platform={platform}
      />
    );
  }
  return (
    <StorePortal
      tenant={hostInfo.tenant}
      initialEmail={emailParam}
      ownerSessionActive={ownerSessionActive}
    />
  );
}
