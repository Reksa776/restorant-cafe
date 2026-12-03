"use client";

import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  BarChart3,
  QrCode,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  TrendingUp,
  UtensilsCrossed,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EXAMPLE_STOREFRONT, formatRupiah } from "@/components/landing/landing-data";
import { usePublicPlatformSettings } from "@/hooks/use-public-platform-settings";

// ============================================================
// SHARED AUTH SHELL — boutique hospitality, bukan template SaaS.
//
// Left  (lg+): panel espresso gelap dengan tipografi serif, garis emas
//              tipis, dan ilustrasi produk berbingkai. Tersembunyi di HP
//              supaya form langsung terlihat.
// Right      : kolom form bersih di atas permukaan krem hangat, dengan
//              tautan kembali dan penukar cepat /login ↔ /register.
//
// Purely presentational: no auth logic. The brand name comes from
// PlatformSetting through `usePublicPlatformSettings`, so the auth screens
// follow /super-admin/settings exactly like the landing page.
//
// The dashboard preview is an ILLUSTRATION (fixed sample numbers) and is
// marked aria-hidden; there is no live data on a signed-out page.
// ============================================================

const ADVANTAGES: ReadonlyArray<{
  icon: LucideIcon;
  title: string;
  description: string;
}> = [
  {
    icon: Store,
    title: "Setup 1 Menit dengan Subdomain Toko Sendiri",
    description:
      "Toko online langsung aktif di alamat resto Anda, tanpa install dan tanpa biaya hosting tambahan.",
  },
  {
    icon: ShieldCheck,
    title: "Pembayaran QRIS & VA Terverifikasi Otomatis",
    description:
      "Status bayar masuk sendiri lewat webhook — kasir tidak perlu konfirmasi manual satu per satu.",
  },
  {
    icon: BarChart3,
    title: "Pantau Stok Bahan Baku & Laba Rugi Real-Time",
    description:
      "Stok terpotong saat terjual, HPP terhitung otomatis, dan margin per menu terlihat harian.",
  },
];

const FIELD_CLASS =
  "h-11 rounded-[10px] border-[#DDD5C7] bg-[#FFFDF9] pl-10 text-sm text-[#1F1B18] placeholder:text-[#A69B8E] focus-visible:border-[#B08D57] focus-visible:ring-2 focus-visible:ring-[#B08D57]/20";

/**
 * Text input with a leading Lucide icon (and an optional trailing control,
 * e.g. the show/hide password button). Shared by both auth forms so the field
 * styling stays identical.
 */
export function AuthField({
  icon: Icon,
  trailing,
  className,
  ...props
}: {
  icon: LucideIcon;
  trailing?: ReactNode;
} & ComponentProps<"input">) {
  return (
    <div className="relative">
      <Icon
        aria-hidden
        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A69B8E]"
      />
      <Input
        className={cn(FIELD_CLASS, trailing && "pr-11", className)}
        {...props}
      />
      {trailing ? (
        <div className="absolute inset-y-0 right-1 flex items-center">
          {trailing}
        </div>
      ) : null}
    </div>
  );
}

interface AuthSplitLayoutProps {
  children: ReactNode;
  /** Quick switcher rendered at the top of the form column. */
  switchPrompt?: string;
  switchCta?: string;
  switchHref?: string;
}

export default function AuthSplitLayout({
  children,
  switchPrompt,
  switchCta,
  switchHref,
}: AuthSplitLayoutProps) {
  const { appName, tagline } = usePublicPlatformSettings();

  return (
    <div className="min-h-screen bg-[#FAF7F2] lg:grid lg:grid-cols-[1.05fr_1fr]">
      {/* ============ Left: brand showcase ============ */}
      <aside className="relative hidden overflow-hidden bg-[#1F1B18] lg:flex lg:min-h-screen lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -left-24 -top-24 h-80 w-80 rounded-full bg-[#C5A46D]/20 blur-3xl" />
          <div className="absolute right-[-6rem] top-1/3 h-72 w-72 rounded-full bg-[#B08D57]/10 blur-3xl" />
          <div className="absolute inset-y-0 left-10 w-px bg-gradient-to-b from-transparent via-[#C5A46D]/25 to-transparent" />
        </div>

        <div className="relative flex flex-1 flex-col">
          <Link href="/" className="flex w-fit max-w-full items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#C5A46D]/50 bg-[#231E1A] text-[#C5A46D]">
              <UtensilsCrossed className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block font-serif text-xl font-semibold tracking-[-0.01em] text-[#FAF7F2]">
                {appName}
              </span>
              {/* Slogan from /super-admin/settings — full text, no clamp. */}
              {tagline ? (
                <span className="mt-0.5 block whitespace-normal break-words text-[11px] leading-snug text-[#B3A79A]">
                  {tagline}
                </span>
              ) : null}
            </span>
          </Link>

          <div className="mt-12 max-w-md">
            <span className="eyebrow flex items-center gap-2 text-[#C5A46D]">
              <Sparkles className="h-3.5 w-3.5" />
              Platform operasional resto
            </span>
            <h2 className="mt-4 font-serif text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.02em] text-[#FAF7F2]">
              Kasir, QR meja, dan stok bahan baku dalam{" "}
              <em className="font-normal italic text-[#C5A46D]">
                satu dashboard
              </em>
              .
            </h2>
          </div>

          {/* Product illustration */}
          <div className="relative mt-9 max-w-md">
            <span className="absolute -top-3 right-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-[#C5A46D]/40 bg-[#2B2521] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#E0C9A4]">
              <QrCode className="h-3 w-3" />
              QRIS instan
            </span>

            <div
              aria-hidden
              className="rounded-[1.5rem] border border-[#C5A46D]/35 bg-[#2B2521]/40 p-2 shadow-[0_40px_70px_-40px_rgba(0,0,0,0.8)]"
            >
              <div className="overflow-hidden rounded-[1rem] border border-[#3D3630] bg-[#FFFDF9]">
                <div className="flex items-center gap-2 border-b border-[#EFE8DC] bg-[#F4EFE6]/80 px-3 py-2.5">
                  <span className="h-2 w-2 rounded-full bg-[#D9A6A1]" />
                  <span className="h-2 w-2 rounded-full bg-[#E0C088]" />
                  <span className="h-2 w-2 rounded-full bg-[#A9C0A3]" />
                  <div className="ml-2 flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-[#FFFDF9] px-2 py-1 text-[11px] text-[#6E655D] ring-1 ring-[#E6DFD3]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#4F6B49]" />
                    <span className="truncate font-mono">{EXAMPLE_STOREFRONT}</span>
                  </div>
                </div>

                <div className="space-y-3 p-4">
                  <div className="flex items-center justify-between">
                    <p className="eyebrow text-[9px] text-[#B08D57]">
                      Ringkasan kasir hari ini
                    </p>
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#C9D8C5] bg-[#EEF3EC] px-2 py-0.5 text-[10px] font-semibold text-[#2F4F34]">
                      <TrendingUp className="h-3 w-3" />
                      Live
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-2.5">
                      <p className="text-[10px] uppercase tracking-[0.1em] text-[#8B8175]">
                        Penjualan
                      </p>
                      <p className="display-number mt-0.5 text-lg text-[#1F1B18]">
                        {formatRupiah(4_850_000)}
                      </p>
                      <p className="text-[10px] text-[#2F4F34]">+18% vs kemarin</p>
                    </div>
                    <div className="rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-2.5">
                      <p className="text-[10px] uppercase tracking-[0.1em] text-[#8B8175]">
                        Transaksi
                      </p>
                      <p className="display-number mt-0.5 text-lg text-[#1F1B18]">
                        128
                      </p>
                      <p className="text-[10px] text-[#8B8175]">42 via QR meja</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 rounded-lg border border-[#E6DFD3] p-2.5">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#231E1A] text-[#F4EFE6]">
                      <QrCode className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold text-[#1F1B18]">
                        QR Meja 12 — terisi
                      </p>
                      <p className="text-[10px] text-[#6E655D]">
                        3 pesanan baru masuk dapur
                      </p>
                    </div>
                    <span className="rounded-full border border-[#C9D8C5] bg-[#EEF3EC] px-2 py-0.5 text-[10px] font-bold text-[#2F4F34]">
                      Aktif
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <ul className="mt-9 max-w-md space-y-4">
            {ADVANTAGES.map(({ icon: Icon, title, description }) => (
              <li key={title} className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#C5A46D]/25 bg-[#C5A46D]/10 text-[#C5A46D]">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-snug text-[#FAF7F2]">
                    {title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#B3A79A]">
                    {description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative mt-10 max-w-md border-t border-[#C5A46D]/20 pt-5">
          <div className="flex flex-wrap items-center gap-1.5 text-[#C5A46D]">
            <span className="flex items-center gap-0.5">
              {Array.from({ length: 5 }).map((_, index) => (
                <Star key={index} className="h-3 w-3 fill-current" />
              ))}
            </span>
            <span className="ml-1 text-xs font-semibold text-[#FAF7F2]">
              4.9/5
            </span>
            <span className="text-[11px] text-[#8B8175]">
              dari pengelola kafe &amp; resto modern
            </span>
          </div>
          <p className="mt-3 font-serif text-[15px] italic leading-relaxed text-[#E8E0D5]">
            &ldquo;Kasir, QR meja, dan laporan stok jadi satu alur. Buka cabang
            baru tinggal tambah add-on — tidak perlu ganti aplikasi.&rdquo;
          </p>
          <p className="mt-3 text-[11px] tracking-wide text-[#8B8175]">
            Ayu Prameswari — Owner Kopi Senja, 3 cabang
          </p>
        </div>
      </aside>

      {/* ============ Right: form column ============ */}
      <main className="flex min-h-screen flex-col bg-[#FAF7F2] px-5 py-6 sm:px-8 lg:min-h-0 lg:px-10 xl:px-14">
        {/* Brand lockup on small screens (the dark aside is hidden < lg). */}
        <div className="mb-5 flex items-center gap-2.5 lg:hidden">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#DDD5C7] bg-[#231E1A] text-[#C5A46D]">
            <UtensilsCrossed className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-serif text-lg font-semibold tracking-[-0.01em] text-[#1F1B18]">
              {appName}
            </p>
            {tagline ? (
              <p className="whitespace-normal break-words text-[11px] leading-snug text-[#6E655D]">
                {tagline}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wide text-[#6E655D] transition-colors hover:text-[#1F1B18]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali ke Beranda
          </Link>

          {switchHref && switchCta ? (
            <p className="text-xs text-[#6E655D]">
              {switchPrompt}{" "}
              <Link
                href={switchHref}
                className="font-semibold text-[#8A5A19] underline decoration-[#C5A46D]/50 underline-offset-2 hover:decoration-[#8A5A19]"
              >
                {switchCta}
              </Link>
            </p>
          ) : null}
        </div>

        <div className="flex flex-1 items-center justify-center py-8 sm:py-10">
          <div className="w-full max-w-md">{children}</div>
        </div>

        <p className="text-center text-[10px] font-medium uppercase tracking-[0.18em] text-[#A69B8E]">
          POS · QR Order · Stok · Laporan
        </p>
      </main>
    </div>
  );
}
