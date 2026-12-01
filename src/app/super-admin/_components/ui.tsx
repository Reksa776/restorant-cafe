"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusBadge, type StatusTone } from "@/components/ui/saas-surface";

// ============================================================
// Presentational primitives for /super-admin/**.
//
// Semua halaman pengelola aplikasi memakai bahasa visual yang sama dengan
// halaman pemilik usaha: kartu putih rounded-2xl, border halus, shadow tipis,
// pill status berwarna lembut, dan teks Indonesia sehari-hari.
// ============================================================

export function formatRupiah(value: number | null | undefined): string {
  return `Rp${Math.round(Number(value) || 0).toLocaleString("id-ID")}`;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "-";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "-";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function dateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function PageHeader({
  badge,
  icon: Icon,
  title,
  description,
  actions,
}: {
  badge: string;
  icon: LucideIcon;
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-100">
          <Icon className="h-3.5 w-3.5" />
          {badge}
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
          {title}
        </h1>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-500">
          {description}
        </p>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

export function SectionCard({
  title,
  description,
  action,
  children,
  className,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm",
        className
      )}
    >
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-slate-900">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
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
      {children}
    </section>
  );
}

const TONES = {
  indigo: "bg-indigo-50 text-indigo-600",
  emerald: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  violet: "bg-violet-50 text-violet-600",
  rose: "bg-rose-50 text-rose-600",
  sky: "bg-sky-50 text-sky-600",
  slate: "bg-slate-100 text-slate-600",
} as const;

export function StatCard({
  icon: Icon,
  tone = "indigo",
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  tone?: keyof typeof TONES;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-500">{label}</p>
        <span
          className={cn(
            "grid h-8 w-8 shrink-0 place-items-center rounded-lg",
            TONES[tone]
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
        {value}
      </p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{hint}</p>
    </div>
  );
}

const PILL_TO_STATUS: Record<string, StatusTone> = {
  emerald: "success",
  amber: "warning",
  red: "danger",
  indigo: "info",
  slate: "neutral",
  violet: "violet",
  sky: "info",
};

export function StatusPill({
  label,
  tone = "slate",
}: {
  label: string;
  tone?: keyof typeof PILL_TO_STATUS;
}) {
  return <StatusBadge label={label} tone={PILL_TO_STATUS[tone] ?? "neutral"} />;
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="text-xs font-medium text-slate-700">{label}</label>
      {children}
      {hint ? <p className="text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export const selectClass =
  "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-3 focus:ring-indigo-500/15 disabled:cursor-not-allowed disabled:bg-slate-50";

export function EmptyState({ message }: { message: string }) {
  return (
    <p className="px-4 py-10 text-center text-sm text-slate-500">{message}</p>
  );
}

export function LoadingRow({ message }: { message: string }) {
  return (
    <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />
      {message}
    </div>
  );
}

export const SUBSCRIPTION_TONE: Record<
  string,
  keyof typeof PILL_TO_STATUS
> = {
  ACTIVE: "emerald",
  TRIAL: "indigo",
  EXPIRING: "amber",
  EXPIRED: "red",
  SUSPENDED: "slate",
};

export const TX_TONE: Record<string, keyof typeof PILL_TO_STATUS> = {
  PAID: "emerald",
  PENDING: "amber",
  FAILED: "red",
  REFUNDED: "violet",
};
