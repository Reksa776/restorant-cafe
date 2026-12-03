"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Download,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  EmptyState,
  PageHeader,
  StatusPill,
  formatDate,
} from "../_components/ui";
import { buildWhatsappUrl } from "@/lib/platform-settings.shared";
import { usePublicPlatformSettings } from "@/hooks/use-public-platform-settings";

// ============================================================
// /super-admin/marketing-database — Database Marketing (CRM)
//
// Satu tabel kontak pemilik usaha dengan filter segmen siap pakai, tombol
// Chat WhatsApp (template sapaan terisi otomatis) dan ekspor CSV yang siap
// di-import ke tools broadcast WhatsApp / email marketing.
// ============================================================

type SegmentKey = "all" | "new" | "trial" | "expired" | "busy" | "passive";

interface Segment {
  key: SegmentKey;
  label: string;
}

interface ContactRow {
  id: string;
  name: string;
  slug: string;
  ownerName: string | null;
  ownerEmail: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  businessType: string | null;
  referralSource: string | null;
  planCode: string | null;
  planLabel: string;
  subscriptionStatus: string | null;
  subscriptionStatusLabel: string;
  subscriptionEndsAt: string | null;
  daysLeft: number | null;
  createdAt: string;
  totalOrders: number;
  recentOrders: number;
  lastOrderAt: string | null;
  marketingNotes: string | null;
  marketingTags: string[];
  statusLabel: string;
  statusTone: "emerald" | "amber" | "red" | "indigo" | "slate" | "violet";
}

interface Payload {
  segment: SegmentKey;
  counts: Record<SegmentKey, number>;
  segments: Segment[];
  items: ContactRow[];
}

function whatsappUrl(row: ContactRow, appName: string): string | null {
  return buildWhatsappUrl(
    row.phone,
    `Halo ${row.ownerName ?? "Bapak/Ibu"}, kami dari tim ${appName}. Terima kasih sudah mendaftar di ${row.name}. Ada yang bisa kami bantu soal setup menu, stok, atau upgrade paket?`
  );
}

export default function MarketingDatabasePage() {
  const { appName } = usePublicPlatformSettings();
  const [rows, setRows] = useState<ContactRow[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [counts, setCounts] = useState<Record<SegmentKey, number>>({
    all: 0,
    new: 0,
    trial: 0,
    expired: 0,
    busy: 0,
    passive: 0,
  });
  const [segment, setSegment] = useState<SegmentKey>("all");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ segment });
      if (appliedQuery) params.set("q", appliedQuery);
      const response = await fetch(
        `/api/super-admin/marketing-database?${params.toString()}`,
        { cache: "no-store", credentials: "include" }
      );
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: Payload;
        message?: string;
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setError(payload?.message ?? "Gagal memuat database marketing.");
        return;
      }
      setRows(payload.data.items);
      setSegments(payload.data.segments);
      setCounts(payload.data.counts);
    } catch {
      setError("Terjadi gangguan sementara, silakan coba beberapa saat lagi.");
    } finally {
      setLoading(false);
    }
  }, [segment, appliedQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportParams = new URLSearchParams({ segment });
  if (appliedQuery) exportParams.set("q", appliedQuery);
  const exportUrl = `/api/super-admin/marketing-database/export?${exportParams.toString()}`;

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageHeader
        badge="Database Marketing"
        icon={Users}
        title="Database Kontak Pemilik Usaha"
        description="Kumpulan kontak pemilik toko untuk follow-up: chat WhatsApp langsung, saring per segmen, dan unduh CSV siap broadcast."
        actions={
          <a
            href={exportUrl}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            Unduh Data (CSV)
          </a>
        }
      />

      {/* Filter segmen 1 klik */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3">
        <p className="px-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
          Filter Segmen
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {segments.map((item) => {
            const active = segment === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => setSegment(item.key)}
                className={
                  active
                    ? "inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                    : "inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:border-indigo-400 hover:text-indigo-700"
                }
              >
                {item.label}
                <span
                  className={
                    active
                      ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]"
                      : "rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500"
                  }
                >
                  {counts[item.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setAppliedQuery(query.trim());
        }}
        className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nama pemilik, nama usaha, kota, WhatsApp, atau email…"
            className="h-10 pl-9"
            aria-label="Cari kontak pemilik usaha"
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={loading} className="h-10">
            {loading ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Search className="mr-1.5 h-4 w-4" />
            )}
            Cari
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-10"
            onClick={() => {
              setQuery("");
              setAppliedQuery("");
              setSegment("all");
            }}
          >
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Reset
          </Button>
        </div>
      </form>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1180px] text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Nama Pemilik</th>
                <th className="px-4 py-3 font-semibold">Nama Usaha</th>
                <th className="px-4 py-3 font-semibold">Kota / Jenis Usaha</th>
                <th className="px-4 py-3 font-semibold">WhatsApp</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Paket</th>
                <th className="px-4 py-3 font-semibold">Status Segmen</th>
                <th className="px-4 py-3 font-semibold">Catatan Terakhir</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center">
                    <span className="inline-flex items-center gap-2 text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memuat kontak pemilik usaha…
                    </span>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <EmptyState message="Tidak ada pemilik usaha pada segmen ini." />
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const wa = whatsappUrl(row, appName);
                  return (
                    <tr key={row.id} className="align-top hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <p className="text-xs font-semibold text-slate-900">
                          {row.ownerName ?? "Belum ada pemilik"}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Daftar {formatDate(row.createdAt)}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/super-admin/tenants?tenant=${row.id}`}
                          className="text-xs font-semibold text-indigo-600 hover:underline"
                        >
                          {row.name}
                        </Link>
                        <p className="text-[11px] text-slate-500">
                          {row.slug}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-600">
                        {row.city ?? "-"}
                        <br />
                        {row.businessType ?? "-"}
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs font-medium text-slate-800">
                          {row.phone ?? "-"}
                        </p>
                        {wa ? (
                          <a
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white transition-colors hover:bg-emerald-700"
                          >
                            <MessageCircle className="h-3 w-3" />
                            Chat WA
                          </a>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <p className="break-all text-[11px] text-slate-600">
                          {row.email ?? "-"}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[11px]">
                        <p className="font-semibold text-slate-800">
                          {row.planLabel}
                        </p>
                        <p className="text-slate-500">
                          {row.subscriptionStatusLabel}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill
                          label={row.statusLabel}
                          tone={row.statusTone}
                        />
                        <p className="mt-1 text-[10px] text-slate-500">
                          {row.totalOrders} transaksi
                          {row.recentOrders > 0
                            ? ` · ${row.recentOrders} / 30 hari`
                            : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p
                          className="max-w-[220px] truncate text-[11px] text-slate-600"
                          title={row.marketingNotes ?? undefined}
                        >
                          {row.marketingNotes || "Belum ada catatan"}
                        </p>
                        {row.marketingTags.length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {row.marketingTags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/super-admin/tenants?tenant=${row.id}`}
                          className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                        >
                          Lihat Detail
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          {rows.length} kontak ditampilkan
          {appliedQuery ? ` untuk pencarian “${appliedQuery}”` : ""}. Ekspor CSV
          mengikuti filter yang sedang aktif.
        </div>
      </div>
    </div>
  );
}
