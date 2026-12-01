"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// ============================================================
// SAAS SURFACE — bahasa visual bersama untuk SELURUH aplikasi.
//
// Arah rasa: EDITORIAL LUXURY / WARM HOSPITALITY.
//   - kanvas ivory hangat, permukaan krem lembut
//   - garis pasir tipis + aksen emas champagne
//   - judul serif (Cormorant Garamond), teks UI sans (Jakarta)
//   - angka besar editorial, label kecil berjarak lebar
//
// Komponen ini tetap 100% fungsional: nama, prop, dan perilaku
// sama seperti sebelumnya supaya seluruh halaman lama ikut
// berubah tampilan tanpa menyentuh logika bisnisnya.
// ============================================================

const CREAM = "#FFFDF9";
const SAND = "#E6DFD3";
const INK = "#1F1B18";
const TAUPE = "#6E655D";
const GOLD = "#B08D57";

/** Kelas permukaan halaman — dipakai PageStack/layout agar konsisten. */
export const surface = {
  page: "min-h-full bg-[#FAF7F2]",
  stack: "space-y-6 sm:space-y-7",
  card: "rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] shadow-[0_4px_24px_-10px_rgba(35,30,26,0.08)]",
  mutedCard: "rounded-xl border border-[#E6DFD3] bg-[#F4EFE6]/60",
  money: "tabular-nums tracking-tight",
} as const;

export function formatRupiah(value: number | string | null | undefined): string {
  return `Rp${Math.round(Number(value) || 0).toLocaleString("id-ID")}`;
}

export function formatTanggal(
  value: string | Date | null | undefined,
  withTime = false
): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

// ------------------------------------------------------------
// PageHeader
// ------------------------------------------------------------

export function PageHeader({
  title,
  description,
  eyebrow,
  icon: Icon,
  actions,
  filters,
  className,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  icon?: LucideIcon;
  /** Tombol aksi utama di kanan (mis. "Buat Pesanan"). */
  actions?: React.ReactNode;
  /** Slot filter cabang/periode di bawah judul. */
  filters?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow || Icon ? (
            <p className="eyebrow mb-2 flex items-center gap-2 text-[#B08D57]">
              {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
              {eyebrow}
            </p>
          ) : null}

          <h1 className="font-serif text-[1.85rem] font-semibold leading-[1.08] tracking-[-0.02em] text-[#1F1B18] sm:text-4xl">
            {title}
          </h1>

          {/* Aksen emas tipis di bawah judul — tanda tangan editorial. */}
          <span
            aria-hidden
            className="mt-3 block h-px w-16 bg-gradient-to-r from-[#C5A46D]/80 to-transparent"
          />

          {description ? (
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#6E655D]">
              {description}
            </p>
          ) : null}
        </div>

        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </div>

      {filters ? (
        <div className="rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-3.5 shadow-[0_4px_24px_-12px_rgba(35,30,26,0.1)]">
          {filters}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------
// HeroMetricCard — kartu undangan editorial (sorotan utama)
// ------------------------------------------------------------

type HeroTone = "emerald" | "indigo" | "slate" | "amber" | "rose";

/** Nada hanya mengubah rona sorot & garis dalam; dasarnya tetap espresso. */
const HERO_TONES: Record<
  HeroTone,
  { accent: string; glow: string; chip: string }
> = {
  emerald: {
    accent: "text-[#C5A46D]",
    glow: "rgba(197,164,109,0.20)",
    chip: "border-[#C5A46D]/30 bg-[#C5A46D]/10 text-[#E6D3B3]",
  },
  indigo: {
    accent: "text-[#C9B9D2]",
    glow: "rgba(191,175,200,0.22)",
    chip: "border-[#BFAFC8]/30 bg-[#BFAFC8]/10 text-[#DED3E4]",
  },
  slate: {
    accent: "text-[#C5A46D]",
    glow: "rgba(197,164,109,0.16)",
    chip: "border-[#C5A46D]/25 bg-[#C5A46D]/10 text-[#E6D3B3]",
  },
  amber: {
    accent: "text-[#DFBF8C]",
    glow: "rgba(223,191,140,0.24)",
    chip: "border-[#E0C088]/30 bg-[#E0C088]/10 text-[#F0DCB9]",
  },
  rose: {
    accent: "text-[#DCA9A4]",
    glow: "rgba(217,166,161,0.22)",
    chip: "border-[#D9A6A1]/30 bg-[#D9A6A1]/10 text-[#EDCFCC]",
  },
};

export function HeroMetricCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "emerald",
  stats,
  action,
  footer,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: LucideIcon;
  tone?: HeroTone;
  /** Sub-angka di bawah nilai utama (mis. "Sudah dicairkan"). */
  stats?: Array<{ label: string; value: string }>;
  /** Slot kanan: form/CTA utama (gaya kartu putih di /admin/payouts). */
  action?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const t = HERO_TONES[tone];

  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-2xl bg-[#231E1A] p-2 shadow-[0_24px_50px_-30px_rgba(35,30,26,0.7)] ring-1 ring-[#C5A46D]/25",
        className
      )}
    >
      {/* Sorot emas lembut di sudut kanan atas. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full blur-3xl"
        style={{ background: t.glow }}
      />

      {/* Bingkai dalam (double hairline) — kartu undangan. */}
      <div className="relative rounded-[14px] border border-[#C5A46D]/20 p-5 sm:p-7">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className={cn("eyebrow flex items-center gap-2", t.accent)}>
              {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
              {label}
            </p>

            <p className="display-number mt-3 text-4xl leading-none text-[#FAF7F2] sm:text-5xl">
              {value}
            </p>

            {hint ? (
              <p className="mt-3 max-w-md text-sm leading-relaxed text-[#C9BFB4]">
                {hint}
              </p>
            ) : null}

            {stats && stats.length > 0 ? (
              <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#B3A79A]">
                {stats.map((s) => (
                  <span key={s.label} className="flex flex-col gap-0.5">
                    <span className="text-[10px] uppercase tracking-[0.14em] text-[#8B8175]">
                      {s.label}
                    </span>
                    <span className="font-semibold text-[#F4EFE6]">
                      {s.value}
                    </span>
                  </span>
                ))}
              </div>
            ) : null}

            {footer ? (
              <div className="mt-5 rounded-lg border border-[#C5A46D]/20 bg-white/[0.04] p-3.5 text-sm text-[#E8E0D5]">
                {footer}
              </div>
            ) : null}
          </div>

          {action ? (
            <div className="w-full shrink-0 lg:max-w-sm">{action}</div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// SummaryStatGrid + StatCard
// ------------------------------------------------------------

const STAT_TONES = {
  emerald: "bg-[#EEF3EC] text-[#2F4F34]",
  indigo: "bg-[#F3F0F4] text-[#57445F]",
  amber: "bg-[#FDF6E7] text-[#8A5A19]",
  rose: "bg-[#FBECEB] text-[#8E2E2B]",
  sky: "bg-[#F0F3F5] text-[#3A5062]",
  violet: "bg-[#F3F0F4] text-[#57445F]",
  slate: "bg-[#F4EFE6] text-[#574F48]",
} as const;

export type StatTone = keyof typeof STAT_TONES;

export function SummaryStatGrid({
  children,
  columns = 4,
  className,
}: {
  children: React.ReactNode;
  columns?: 3 | 4;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-4 sm:grid-cols-2",
        columns === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4",
        className
      )}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "emerald",
  trend,
  href,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: LucideIcon;
  tone?: StatTone;
  /** Keterangan kecil di kanan atas, mis. "Naik 12%". */
  trend?: React.ReactNode;
  href?: string;
  className?: string;
}) {
  const body = (
    <div
      className={cn(
        "group h-full rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-5 shadow-[0_4px_24px_-14px_rgba(35,30,26,0.18)] transition-colors",
        href &&
          "hover:border-[#C5A46D]/50 hover:bg-[#FBF9F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B08D57]/30",
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-[10px] font-semibold uppercase leading-relaxed tracking-[0.14em] text-[#8B8175]">
          {label}
        </p>
        {Icon ? (
          <span
            className={cn(
              "grid h-9 w-9 shrink-0 place-items-center rounded-full",
              STAT_TONES[tone]
            )}
          >
            <Icon className="h-4 w-4" />
          </span>
        ) : null}
      </div>

      <p className="display-number mt-3 text-3xl leading-none text-[#1F1B18]">
        {value}
      </p>

      <div className="mt-3 flex items-end justify-between gap-2 border-t border-[#F0EAE0] pt-2.5">
        {hint ? (
          <p className="text-[11px] leading-relaxed text-[#6E655D]">{hint}</p>
        ) : (
          <span />
        )}
        {trend ? <span className="shrink-0">{trend}</span> : null}
      </div>
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="rounded-xl focus-visible:outline-none">
        {body}
      </Link>
    );
  }
  return body;
}

// ------------------------------------------------------------
// SectionCard
// ------------------------------------------------------------

export function SectionCard({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
  padded = true,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** false → isi menempel ke tepi (tabel dengan scroll horizontal). */
  padded?: boolean;
}) {
  return (
    <section className={cn(surface.card, "overflow-hidden", className)}>
      {title || action ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFE8DC] px-5 py-4">
          <div className="min-w-0">
            {title ? (
              <h2 className="font-serif text-xl font-semibold leading-snug tracking-[-0.01em] text-[#1F1B18]">
                {title}
              </h2>
            ) : null}
            {description ? (
              <p className="mt-1 text-xs leading-relaxed text-[#6E655D]">
                {description}
              </p>
            ) : null}
          </div>
          {action ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {action}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className={cn(padded && "p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

// ------------------------------------------------------------
// StatusBadge — pill lembut, satu bahasa di seluruh aplikasi
// ------------------------------------------------------------

export type StatusTone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "violet"
  | "neutral";

const STATUS_TONES: Record<StatusTone, { pill: string; dot: string }> = {
  success: {
    pill: "bg-[#EEF3EC] text-[#2F4F34] ring-1 ring-[#C9D8C5]",
    dot: "bg-[#4F6B49]",
  },
  warning: {
    pill: "bg-[#FDF6E7] text-[#8A5A19] ring-1 ring-[#EED9B0]",
    dot: "bg-[#A7761F]",
  },
  danger: {
    pill: "bg-[#FBECEB] text-[#8E2E2B] ring-1 ring-[#E8C3C0]",
    dot: "bg-[#A8443E]",
  },
  info: {
    pill: "bg-[#F0F3F5] text-[#3A5062] ring-1 ring-[#CBD6E0]",
    dot: "bg-[#4A6579]",
  },
  violet: {
    pill: "bg-[#F3F0F4] text-[#57445F] ring-1 ring-[#D6CCDD]",
    dot: "bg-[#6A5578]",
  },
  neutral: {
    pill: "bg-[#F4EFE6] text-[#574F48] ring-1 ring-[#E6DFD3]",
    dot: "bg-[#8B8175]",
  },
};

/** Peta status umum → nada. Halaman cukup menambah kasus khususnya sendiri. */
export const COMMON_STATUS_TONE: Record<string, StatusTone> = {
  // Pesanan
  PENDING: "warning",
  CONFIRMED: "info",
  PROCESSING: "violet",
  READY: "info",
  COMPLETED: "success",
  CANCELLED: "danger",
  // Pembayaran
  PAID: "success",
  UNPAID: "neutral",
  FAILED: "danger",
  EXPIRED: "danger",
  REFUNDED: "violet",
  // Langganan
  ACTIVE: "success",
  TRIAL: "info",
  EXPIRING: "warning",
  SUSPENDED: "neutral",
  // Stok / umum
  ACTIVE_STOCK: "success",
  LOW: "warning",
  OUT: "danger",
  ARCHIVED: "neutral",
};

export function StatusBadge({
  label,
  tone = "neutral",
  dot = true,
  className,
}: {
  label: string;
  tone?: StatusTone;
  dot?: boolean;
  className?: string;
}) {
  const t = STATUS_TONES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        t.pill,
        className
      )}
    >
      {dot ? <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} /> : null}
      {label}
    </span>
  );
}

// ------------------------------------------------------------
// EmptyStateCard
// ------------------------------------------------------------

export function EmptyStateCard({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D8CFC2] bg-[#FFFDF9] px-5 py-14 text-center",
        className
      )}
    >
      {Icon ? (
        <span className="grid h-14 w-14 place-items-center rounded-full bg-[#F4EFE6] text-[#B08D57] ring-1 ring-[#E6DFD3]">
          <Icon className="h-6 w-6" />
        </span>
      ) : null}
      <p className="mt-2 font-serif text-lg font-semibold text-[#1F1B18]">
        {title}
      </p>
      {description ? (
        <p className="max-w-sm text-xs leading-relaxed text-[#6E655D]">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

// ------------------------------------------------------------
// FilterToolbar
// ------------------------------------------------------------

export function FilterToolbar({
  children,
  className,
  trailing,
}: {
  children: React.ReactNode;
  className?: string;
  trailing?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-3.5 shadow-[0_4px_24px_-16px_rgba(35,30,26,0.2)] sm:flex-row sm:flex-wrap sm:items-center",
        className
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
        {children}
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-2">{trailing}</div>
      ) : null}
    </div>
  );
}

/** Pembungkus konten halaman agar jarak antarbagian seragam. */
export function PageStack({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn(surface.stack, className)}>{children}</div>;
}
