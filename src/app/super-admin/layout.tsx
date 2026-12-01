"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3,
  Boxes,
  Contact,
  CreditCard,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Receipt,
  Settings,
  ShieldCheck,
  Store,
  Tags,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { performLogout } from "@/lib/logout-client";
import { APP_NAME } from "@/components/landing/landing-data";

// ============================================================
// /super-admin — platform owner layout
//
// Deliberately separate from /admin: this is the SaaS operator's cockpit, not
// a store back-office. Access is enforced twice:
//   1. middleware.ts — a session whose JWT role is not SUPER_ADMIN is sent
//      back to its own portal before the page renders.
//   2. /api/super-admin/* — requireSuperAdmin() re-reads the DB role.
// ============================================================

const NAVIGATION = [
  {
    section: "Pantau & Kelola",
    items: [
      {
        name: "Ringkasan & Analitik",
        href: "/super-admin",
        icon: LayoutDashboard,
        exact: true,
      },
      {
        name: "Langganan Pemilik",
        href: "/super-admin/subscriptions",
        icon: CreditCard,
        exact: false,
      },
      {
        name: "Transaksi Langganan",
        href: "/super-admin/transactions",
        icon: Receipt,
        exact: false,
      },
      {
        name: "Pemilik Usaha & Toko",
        href: "/super-admin/tenants",
        icon: Users,
        exact: false,
      },
      {
        name: "Database Marketing",
        href: "/super-admin/marketing-database",
        icon: Contact,
        exact: false,
      },
    ],
  },
  {
    section: "Harga & Promo",
    items: [
      {
        name: "Daftar Harga Paket",
        href: "/super-admin/pricing/plans",
        icon: Tags,
        exact: false,
      },
      {
        name: "Harga Layanan Tambahan",
        href: "/super-admin/pricing/services",
        icon: Boxes,
        exact: false,
      },
      {
        name: "Promo & Harga Marketing",
        href: "/super-admin/marketing",
        icon: BarChart3,
        exact: false,
      },
    ],
  },
  {
    section: "Aplikasi",
    items: [
      {
        name: "Pengaturan Aplikasi",
        href: "/super-admin/settings",
        icon: Settings,
        exact: false,
      },
    ],
  },
] as const;

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    await performLogout();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-2.5 border-b border-slate-100 px-4">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#231E1A] text-[#C5A46D] ring-1 ring-[#C5A46D]/40">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate font-serif text-lg font-semibold tracking-[-0.01em] text-slate-900">{APP_NAME}</p>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#B08D57]">
            Pengelola Aplikasi
          </p>
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {NAVIGATION.map((group) => (
          <div key={group.section} className="space-y-1">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              {group.section}
            </p>
            {group.items.map((item) => {
              const active = item.exact
                ? pathname === item.href
                : pathname === item.href ||
                  pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={`${group.section}-${item.href}`}
                  href={item.href}
                  onClick={onNavigate}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors",
                    active
                      ? "bg-[#EFE8DC] text-[#1F1B18] shadow-[inset_2px_0_0_#B08D57] ring-1 ring-[#E6DFD3]"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  )}
                >
                  <item.icon className="h-4.5 w-4.5 shrink-0" />
                  {item.name}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-100 p-3">
        <p className="px-2 pb-2 text-[10px] leading-relaxed text-slate-400">
          Akun ini mengelola seluruh toko di aplikasi. Tidak terikat pada satu
          usaha.
        </p>
        <Button
          variant="ghost"
          className="w-full justify-start text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          onClick={handleLogout}
          disabled={isLoggingOut}
          aria-busy={isLoggingOut}
        >
          {isLoggingOut ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <LogOut className="mr-2 h-4 w-4" />
          )}
          {isLoggingOut ? "Mengeluarkan…" : "Keluar"}
        </Button>
      </div>
    </div>
  );
}

export default function SuperAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-screen bg-[#FAF7F2]">
      <aside className="fixed inset-y-0 left-0 z-50 hidden w-64 border-r border-[#E6DFD3] bg-[#FFFDF9] lg:block">
        <SidebarContent />
      </aside>

      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 border-b border-[#E6DFD3] bg-[#FAF7F2] px-4 lg:hidden">
        <Button
          variant="ghost"
          className="h-10 w-10 shrink-0 px-0"
          onClick={() => setOpen(true)}
          aria-label="Buka menu navigasi"
        >
          <Menu className="h-5 w-5" />
        </Button>
        <span className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <ShieldCheck className="h-4 w-4 text-[#B08D57]" />
          Pengelola Aplikasi
        </span>
      </header>

      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={cn(
          "fixed inset-0 z-50 bg-black/40 transition-opacity lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      <aside
        aria-label="Menu navigasi pengelola aplikasi"
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 border-r border-[#E6DFD3] bg-[#FFFDF9] shadow-xl transition-transform duration-200 lg:hidden",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <Button
          variant="ghost"
          className="absolute top-3 right-3 z-10 h-10 w-10 px-0 text-slate-600 hover:bg-slate-100"
          onClick={() => setOpen(false)}
          aria-label="Tutup menu navigasi"
        >
          <X className="h-5 w-5" />
        </Button>
        <SidebarContent onNavigate={() => setOpen(false)} />
      </aside>

      <main className="lg:ml-64">
        <div className="mx-auto w-full max-w-[1440px] p-4 pt-20 sm:p-6 sm:pt-20 lg:p-8 lg:pt-8">
          {children}
        </div>
      </main>
    </div>
  );
}
