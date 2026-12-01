"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useUserRole } from "@/hooks/use-user-role";

// ============================================================
// Reports sub-navigation — pills that keep all report types one
// click away. Mirrors the period-pill styling used across the
// existing reports UI.
// ============================================================

const REPORTS = [
  { href: "/admin/reports", label: "Penjualan" },
  { href: "/admin/reports/products", label: "Produk" },
  { href: "/admin/reports/purchases", label: "Pembelian" },
  { href: "/admin/reports/inventory", label: "Persediaan" },
  { href: "/admin/reports/shift-sales", label: "Penjualan per Shift" },
  { href: "/admin/reports/payments", label: "Pembayaran" },
  // PHASE 9B (C13) — customer & reservation reports are ADMIN-only.
  { href: "/admin/reports/customers", label: "Pelanggan", adminOnly: true },
  { href: "/admin/reports/reservations", label: "Reservasi", adminOnly: true },
  { href: "/admin/reports/multi-outlet", label: "Antarcabang", adminOnly: true },
  { href: "/admin/profitability", label: "Untung Produk", adminOnly: true },
  { href: "/admin/menu-engineering", label: "Analisis Performa Menu", adminOnly: true },
] as const;

export function ReportSubNav() {
  const pathname = usePathname();
  const { role } = useUserRole();
  return (
    <nav className="-mx-1 flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-sm">
      {REPORTS.map((r) => {
        // Hide admin-only links for non-admin users.
        if ("adminOnly" in r && r.adminOnly && role !== "ADMIN") return null;

        const isActive = pathname === r.href || (r.href !== "/admin/reports" && pathname.startsWith(r.href));
        return (
          <Link
            key={r.href}
            href={r.href}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors",
              isActive
                ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            )}
          >
            {r.label}
          </Link>
        );
      })}
    </nav>
  );
}
