"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// ============================================================
// SAAS SURFACE — bahasa visual bersama untuk SELURUH aplikasi.
//
// Satu sumber kebenaran untuk:
//   - latar halaman bersih (slate-50/50 → putih)
//   - kartu rounded-2xl, border halus, shadow tipis
//   - hero card gradien dengan CTA utama
//   - grid kartu ringkasan KPI
//   - pill status berwarna lembut
//   - keadaan kosong yang ramah
//
// Halaman /admin/payouts adalah acuan standar emas tampilan ini.
// Semua salinan teks di sini memakai bahasa Indonesia sehari-hari.
// ============================================================

/** Kelas permukaan halaman — dipakai PageStack/layout agar konsisten. */
export const surface = {
  page: "min-h-full bg-slate-50/60",
  stack: "space-y-5 sm:space-y-6",
  card: "rounded-2xl border border-slate-200/80 bg-white shadow-sm",
  mutedCard: "rounded-2xl border border-slate-200/80 bg-slate-50/60",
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
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {eyebrow ? (
            <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
              {eyebrow}
            </p>
          ) : null}
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
            {title}
          </h1>
          {description ? (
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">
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
        <div className="rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm">
          {filters}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------
// HeroMetricCard — kartu sorotan utama (gaya kartu saldo/rekening)
// ------------------------------------------------------------

type HeroTone = "emerald" | "indigo" | "slate" | "amber" | "rose";

const HERO_TONES: Record<
  HeroTone,
  { bg: string; soft: string; ring: string; accent: string }
> = {
  emerald: {
    bg: "from-emerald-600 via-emerald-700 to-teal-800",
    soft: "text-emerald-50/85",
    ring: "ring-emerald-300/30",
    accent: "text-emerald-100",
  },
  indigo: {
    bg: "from-indigo-600 via-indigo-700 to-violet-800",
    soft: "text-indigo-50/85",
    ring: "ring-indigo-300/30",
    accent: "text-indigo-100",
  },
  slate: {
    bg: "from-slate-800 via-slate-900 to-gray-950",
    soft: "text-slate-100/80",
    ring: "ring-white/15",
    accent: "text-slate-200",
  },
  amber: {
    bg: "from-amber-500 via-orange-600 to-rose-700",
    soft: "text-amber-50/90",
    ring: "ring-amber-200/30",
    accent: "text-amber-100",
  },
  rose: {
    bg: "from-rose-600 via-rose-700 to-red-900",
    soft: "text-rose-50/85",
    ring: "ring-rose-200/30",
    accent: "text-rose-100",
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
        "overflow-hidden rounded-2xl bg-gradient-to-br p-5 text-white shadow-lg sm:p-6",
        t.bg,
        className
      )}
    >
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <p className={cn("flex items-center gap-2 text-sm font-medium", t.soft)}>
            {Icon ? <Icon className="h-4 w-4" /> : null}
            {label}
          </p>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">
            {value}
          </p>
          {hint ? (
            <p className={cn("mt-1.5 max-w-md text-sm", t.soft)}>{hint}</p>
          ) : null}

          {stats && stats.length > 0 ? (
            <div
              className={cn(
                "mt-4 flex flex-wrap gap-x-6 gap-y-1.5 text-xs",
                t.soft
              )}
            >
              {stats.map((s) => (
                <span key={s.label}>
                  {s.label}:{" "}
                  <span className="font-semibold text-white">{s.value}</span>
                </span>
              ))}
            </div>
          ) : null}

          {footer ? (
            <div
              className={cn(
                "mt-4 rounded-xl bg-white/10 p-3 text-sm ring-1 backdrop-blur-sm",
                t.ring
              )}
            >
              {footer}
            </div>
          ) : null}
        </div>

        {action ? (
          <div className="w-full shrink-0 lg:max-w-sm">{action}</div>
        ) : null}
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// SummaryStatGrid + StatCard
// ------------------------------------------------------------

const STAT_TONES = {
  emerald: "bg-emerald-50 text-emerald-600",
  indigo: "bg-indigo-50 text-indigo-600",
  amber: "bg-amber-50 text-amber-600",
  rose: "bg-rose-50 text-rose-600",
  sky: "bg-sky-50 text-sky-600",
  violet: "bg-violet-50 text-violet-600",
  slate: "bg-slate-100 text-slate-600",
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
        "grid gap-3 sm:grid-cols-2",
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
        "group h-full rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition-colors",
        href && "hover:border-slate-300 hover:bg-slate-50/40",
        className
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-slate-500">{label}</p>
        {Icon ? (
          <span
            className={cn(
              "grid h-8 w-8 shrink-0 place-items-center rounded-lg",
              STAT_TONES[tone]
            )}
          >
            <Icon className="h-4 w-4" />
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
        {value}
      </p>
      <div className="mt-1 flex items-center justify-between gap-2">
        {hint ? (
          <p className="text-[11px] leading-relaxed text-slate-500">{hint}</p>
        ) : (
          <span />
        )}
        {trend ? <span className="shrink-0">{trend}</span> : null}
      </div>
    </div>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
      >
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
    <section className={cn(surface.card, className)}>
      {title || action ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-base font-semibold tracking-tight text-slate-900">
                {title}
              </h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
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
    pill: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
    dot: "bg-emerald-500",
  },
  warning: {
    pill: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
    dot: "bg-amber-500",
  },
  danger: {
    pill: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
    dot: "bg-rose-500",
  },
  info: {
    pill: "bg-sky-50 text-sky-700 ring-1 ring-sky-200",
    dot: "bg-sky-500",
  },
  violet: {
    pill: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
    dot: "bg-violet-500",
  },
  neutral: {
    pill: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
    dot: "bg-slate-400",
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
        "flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-200 bg-white px-5 py-12 text-center",
        className
      )}
    >
      {Icon ? (
        <span className="grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-400">
          <Icon className="h-6 w-6" />
        </span>
      ) : null}
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description ? (
        <p className="max-w-sm text-xs leading-relaxed text-slate-500">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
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
        "flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center",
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
