"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  LayoutDashboard,
  ShoppingCart,
  UtensilsCrossed,
  TableProperties,
  Users,
  CreditCard,
  MessageSquare,
  Settings,
  Wallet,
  Clock,
  BarChart3,
  Megaphone,
  Store,
  LogOut,
  Menu,
  X,
  Boxes,
  Package,
  Receipt,
  Truck,
  Container,
  ClipboardList,
  ChefHat,
  Calculator,
  TrendingUp,
  PieChart,
  ChevronDown,
  CalendarDays,
  LayoutGrid,
  BookOpen,
  RotateCcw,
  Landmark,
  Monitor,
  Loader2,
  LifeBuoy,
  Mail,
  MessageCircle,
  GitBranch,
  UserCircle,
  Lock,
  ScanFace,
} from "lucide-react";
import {
  buildSupportEmailUrl,
  buildWhatsappUrl,
} from "@/lib/platform-settings.shared";
import { usePublicPlatformSettings } from "@/hooks/use-public-platform-settings";
import { useHostScope } from "@/hooks/use-host-scope";
import { Button } from "@/components/ui/button";
import { performLogout } from "@/lib/logout-client";
import { useUserRole, type StaffRole } from "@/hooks/use-user-role";
import { useTenantFeatures } from "@/hooks/use-tenant-features";
import type { PlanFeatureKey } from "@/lib/subscription";
import { AdminBrandingProvider } from "@/hooks/use-admin-branding";
import { useBranding } from "@/hooks/use-branding";
import { BranchSelector } from "@/components/admin/branch-selector";
import { ProfileMiniCard } from "@/components/admin/profile-mini-card";
import {
  AdminRealtimeProvider,
  useAdminRealtime,
  type RealtimeStatus,
} from "@/components/admin/realtime-provider";

/**
 * Identity of the signed-in user, fetched ONCE per shell and handed to the
 * desktop sidebar, the mobile drawer and the topbar chip — three instances of
 * the same data must not each call /api/auth/session.
 */
type SessionState = ReturnType<typeof useUserRole>;

/** A single leaf navigation link. */
interface NavItem {
  name: string;
  href: string;
  icon: typeof LayoutDashboard;
  roles: StaffRole[];
  /** Entitlement that must be on for this screen (menu lock + page gate). */
  feature?: PlanFeatureKey;
  /**
   * Exact-match only. Required when one href is a prefix of another item's
   * href, so a sub-route does not activate two items at once:
   *   - `/admin/orders/new` (Kasir) vs `/admin/orders` (Daftar Pesanan)
   *   - `/admin/settings` must not light up on `/admin/settings/branches`
   */
  exact?: boolean;
}

/** A collapsible group of navigation links. */
interface NavGroup {
  name: string;
  icon: typeof LayoutDashboard;
  children: NavItem[];
}

type NavEntry = NavItem | NavGroup;

function isNavGroup(entry: NavEntry): entry is NavGroup {
  return "children" in entry;
}

/**
 * Single source of truth for the owner sidebar.
 *
 * Grouped by the owner's day-to-day mental model — not by module/technology:
 *   1. Operasional Harian  — what happens today
 *   2. Menu & Bahan Baku    — what we sell and what it is made of
 *   3. Keuangan & Laporan   — money in, money out
 *   4. Pengaturan Toko      — profile, staff, WhatsApp
 *   5. Pengaturan Lanjutan  — rarely used / technical settings
 *
 * `roles` controls UI visibility only. Server-side API guards remain the real
 * authorization boundary. Staff (CASHIER/KITCHEN) never see this list — they
 * get the small work-only navigation below.
 */
const navigation: NavEntry[] = [
  {
    name: "Operasional Harian",
    icon: ClipboardList,
    children: [
      { name: "Ringkasan Hari Ini", href: "/admin/dashboard", icon: LayoutDashboard, roles: ["ADMIN"] },
      { name: "Kasir", href: "/admin/orders/new", icon: ShoppingCart, roles: ["ADMIN", "CASHIER"], exact: true, feature: "pos" },
      { name: "Daftar Pesanan", href: "/admin/orders", icon: Receipt, roles: ["ADMIN", "CASHIER", "KITCHEN"], exact: true },
      { name: "Layar Dapur", href: "/admin/kitchen", icon: ChefHat, roles: ["ADMIN", "CASHIER", "KITCHEN"], exact: true, feature: "kitchenDisplay" },
      { name: "Meja & QR Meja", href: "/admin/tables", icon: TableProperties, roles: ["ADMIN", "CASHIER"], exact: true },
      { name: "Denah Meja", href: "/admin/tables/layout", icon: LayoutGrid, roles: ["ADMIN", "CASHIER"], feature: "floorLayout" },
      { name: "Reservasi Meja", href: "/admin/reservations", icon: CalendarDays, roles: ["ADMIN", "CASHIER"], feature: "reservations" },
      { name: "Pelanggan", href: "/admin/customers", icon: Users, roles: ["ADMIN"], feature: "customers" },
      { name: "Shift Kasir", href: "/admin/shifts", icon: Clock, roles: ["ADMIN", "CASHIER"] },
      { name: "Absensi Wajah", href: "/admin/attendance/face", icon: ScanFace, roles: ["ADMIN"], feature: "attendanceFace" },
    ],
  },
  {
    name: "Menu & Bahan Baku",
    icon: UtensilsCrossed,
    children: [
      { name: "Daftar Menu", href: "/admin/menu", icon: UtensilsCrossed, roles: ["ADMIN"] },
      { name: "Stok & Bahan Baku", href: "/admin/stock/ingredients", icon: Boxes, roles: ["ADMIN", "CASHIER"], feature: "stockManagement" },
      { name: "Stok Produk", href: "/admin/stock/products", icon: Package, roles: ["ADMIN", "CASHIER"], feature: "stockManagement" },
      { name: "Pembelian Bahan", href: "/admin/purchasing/purchases", icon: Container, roles: ["ADMIN"], feature: "purchasing" },
      { name: "Daftar Pemasok", href: "/admin/purchasing/suppliers", icon: Truck, roles: ["ADMIN"], feature: "purchasing" },
      { name: "Modal Bahan (HPP)", href: "/admin/costing", icon: Calculator, roles: ["ADMIN"], feature: "recipeHpp" },
      { name: "Promosi & Diskon", href: "/admin/marketing", icon: Megaphone, roles: ["ADMIN"] },
    ],
  },
  {
    name: "Keuangan & Laporan",
    icon: Wallet,
    children: [
      { name: "Laporan Penjualan", href: "/admin/reports", icon: BarChart3, roles: ["ADMIN", "CASHIER"], exact: true },
      { name: "Laporan Antar Cabang", href: "/admin/reports/multi-outlet", icon: GitBranch, roles: ["ADMIN"], feature: "multiOutletReport" },
      { name: "Produk Terlaris", href: "/admin/reports/products", icon: TrendingUp, roles: ["ADMIN", "CASHIER"] },
      { name: "Laba Rugi", href: "/admin/accounting/pnl", icon: PieChart, roles: ["ADMIN"], feature: "accountingPl" },
      { name: "Buku Kas", href: "/admin/accounting/cashbook", icon: BookOpen, roles: ["ADMIN"] },
      { name: "Pengeluaran", href: "/admin/accounting/expenses", icon: Wallet, roles: ["ADMIN"], feature: "accountingPl" },
      { name: "Pembayaran", href: "/admin/payments", icon: CreditCard, roles: ["ADMIN", "CASHIER"] },
      { name: "Riwayat Penjualan", href: "/admin/cashier/sales", icon: Receipt, roles: ["ADMIN", "CASHIER"] },
      { name: "Pengembalian Dana", href: "/admin/refunds", icon: RotateCcw, roles: ["ADMIN", "CASHIER"] },
      { name: "Rekening & Pencairan Dana", href: "/admin/payouts", icon: Landmark, roles: ["ADMIN"] },
    ],
  },
  {
    name: "Pengaturan Toko",
    icon: Store,
    children: [
      { name: "Profil Toko", href: "/admin/settings", icon: Store, roles: ["ADMIN"], exact: true },
      { name: "Karyawan & Akses", href: "/admin/users", icon: Users, roles: ["ADMIN"] },
      { name: "Profil Saya", href: "/admin/profile", icon: UserCircle, roles: ["ADMIN"] },
      { name: "Notifikasi WhatsApp", href: "/admin/whatsapp", icon: MessageSquare, roles: ["ADMIN"], feature: "whatsappNotif" },
    ],
  },
  {
    name: "Pengaturan Lanjutan",
    icon: Settings,
    children: [
      { name: "Cabang", href: "/admin/settings/branches", icon: Settings, roles: ["ADMIN"] },
      { name: "Riwayat Aktivitas Karyawan", href: "/admin/audit-logs", icon: ClipboardList, roles: ["ADMIN"] },
      { name: "Aplikasi Kasir Desktop", href: "/admin/desktop-app", icon: Monitor, roles: ["ADMIN"] },
      { name: "Paket & Tagihan", href: "/admin/billing", icon: CreditCard, roles: ["ADMIN"] },
    ],
  },
];

/**
 * Staff navigation — the CASHIER workspace, grouped the way a cashier thinks
 * about the day (what happens now vs. what affects stock & money).
 *
 * Every entry is an operational screen the CASHIER role is allowed to open by
 * the middleware AND by the API guards (branch-scoped to their own outlet).
 * Owner menus (profile, staff, payroll, P&L, payouts, billing) are deliberately
 * absent: they are neither shown here nor reachable server-side.
 */
const staffNavigation: Record<"CASHIER" | "KITCHEN", NavEntry[]> = {
  CASHIER: [
    {
      name: "Operasional Kasir",
      icon: ClipboardList,
      children: [
        { name: "Kasir", href: "/admin/orders/new", icon: ShoppingCart, roles: ["CASHIER"], exact: true, feature: "pos" },
        { name: "Daftar Pesanan", href: "/admin/orders", icon: Receipt, roles: ["CASHIER"], exact: true },
        { name: "Layar Dapur", href: "/admin/kitchen", icon: ChefHat, roles: ["CASHIER"], exact: true, feature: "kitchenDisplay" },
        { name: "Denah Meja", href: "/admin/tables", icon: TableProperties, roles: ["CASHIER"], exact: true },
        { name: "Kelola Reservasi", href: "/admin/reservations", icon: CalendarDays, roles: ["CASHIER"], exact: true, feature: "reservations" },
      ],
    },
    {
      name: "Stok & Keuangan Kasir",
      icon: Wallet,
      children: [
        { name: "Stok & Menu", href: "/admin/cashier/menu", icon: UtensilsCrossed, roles: ["CASHIER"], exact: true },
        { name: "Shift Kasir", href: "/admin/shifts", icon: Clock, roles: ["CASHIER"], exact: true },
        { name: "Absensi", href: "/admin/attendance", icon: Users, roles: ["CASHIER"], exact: true },
        { name: "Absensi Wajah", href: "/admin/attendance/face", icon: ScanFace, roles: ["CASHIER"], exact: true, feature: "attendanceFace" },
        { name: "Pengembalian Dana", href: "/admin/refunds", icon: RotateCcw, roles: ["CASHIER"], exact: true },
        { name: "Profil Saya", href: "/admin/profile", icon: UserCircle, roles: ["CASHIER"], exact: true },
      ],
    },
  ],
  KITCHEN: [
    { name: "Layar Dapur", href: "/admin/kitchen", icon: ChefHat, roles: ["KITCHEN"], feature: "kitchenDisplay" },
    { name: "Profil Saya", href: "/admin/profile", icon: UserCircle, roles: ["KITCHEN"] },
    { name: "Daftar Pesanan", href: "/admin/orders", icon: Receipt, roles: ["KITCHEN"] },
  ],
};

/**
 * Tracks a logo whose URL failed to load, scoped to that URL. When the brand
 * changes (upload, removal, or platform/tenant switch) the failure is dropped
 * automatically, so the fallback never sticks to a later image.
 */
function useBrokenLogo(url?: string | null) {
  const [brokenFor, setBrokenFor] = useState<string | null>(null);
  const broken = Boolean(url) && brokenFor === url;
  return [broken, () => setBrokenFor(url ?? null)] as const;
}

/** Brand logo with graceful fallback — same behavior as the customer header. */
function AdminBrandLogo({
  url,
  alt,
  className = "h-7 w-7 rounded object-contain",
  broken,
  onError,
}: {
  url?: string | null;
  alt: string;
  className?: string;
  broken: boolean;
  onError: () => void;
}) {
  if (!url || broken) {
    return <span className="text-xl">🍽️</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={alt} className={className} onError={onError} />
  );
}

/**
 * Route → page label, taken from the sidebar itself so a <title> can never
 * disagree with the menu. The longest matching prefix wins, which also covers
 * detail pages such as `/admin/orders/<nomor>`.
 */
const ADMIN_PAGE_TITLES: Record<string, string> = (() => {
  const titles: Record<string, string> = {};
  for (const entry of navigation) {
    if (isNavGroup(entry)) {
      for (const child of entry.children) titles[child.href] = child.name;
    } else {
      titles[entry.href] = entry.name;
    }
  }
  for (const entries of Object.values(staffNavigation)) {
    for (const entry of entries) {
      if (isNavGroup(entry)) {
        for (const child of entry.children) titles[child.href] = child.name;
      } else {
        titles[entry.href] = entry.name;
      }
    }
  }
  // `Profil Saya` kini item menu di setiap peran, jadi judulnya ikut terbentuk
  // dari sidebar di atas — tidak ada lagi entri manual yang bisa menyimpang.
  return titles;
})();

function adminPageLabel(pathname: string): string | null {
  let label: string | null = null;
  let matchedHref = "";
  for (const [href, name] of Object.entries(ADMIN_PAGE_TITLES)) {
    if (pathname !== href && !pathname.startsWith(`${href}/`)) continue;
    if (href.length < matchedHref.length) continue;
    label = name;
    matchedHref = href;
  }
  return label;
}

/**
 * WHICH brand belongs in the admin shell chrome?
 *
 *   ROOT_DOMAIN (`.../admin/**`)     → PlatformSetting.appName + tagline, set
 *                                      by the Super Admin in /super-admin/settings.
 *   `<slug>.ROOT_DOMAIN` (store)     → the OWNER's Restaurant name. The platform
 *                                      brand never appears on a store host.
 *
 * `unknown` (first paint / prerender) resolves to the store identity, so the
 * platform brand can never flash onto a tenant subdomain.
 */
function useAdminChromeBrand() {
  const { kind } = useHostScope();
  const { branding } = useBranding();
  const platform = usePublicPlatformSettings();

  const usePlatform = kind === "root";

  return {
    usePlatform,
    name: usePlatform ? platform.appName : branding.siteName,
    tagline: usePlatform
      ? platform.tagline || "Dashboard Pemilik Usaha"
      : "Ruang Kerja Toko",
    // Platform host -> platform logo; store host -> tenant logo. The two
    // identities never share a slot, so a tenant logo can never overwrite the
    // platform brand (and vice versa).
    logoUrl: usePlatform ? platform.logoUrl : branding.logoUrl,
    /** Active store, shown as workspace context on the platform host. */
    storeName: branding.siteName,
  };
}

/**
 * Keeps `document.title` in sync with the current page + the brand of THIS
 * host (`<Halaman> · <appName>` on the root domain, `<Halaman> · <toko>` on a
 * store subdomain). `<title>` metadata covers the first paint; this covers
 * client-side navigation and a live appName change with no reload.
 */
function AdminDocumentTitle() {
  const pathname = usePathname();
  const { name } = useAdminChromeBrand();

  useEffect(() => {
    if (!name) return;
    const label = adminPageLabel(pathname);
    document.title = label ? `${label} · ${name}` : name;
  }, [pathname, name]);

  return null;
}

/**
 * Sidebar body shared by the desktop sidebar and the mobile drawer.
 * In the mobile drawer, `onNavigate` closes the drawer after a nav item
 * is selected.
 */
function SidebarContent({
  user,
  onNavigate,
  isFeatureEnabled,
}: {
  user: SessionState;
  onNavigate?: () => void;
  isFeatureEnabled: (key: PlanFeatureKey) => boolean;
}) {
  const pathname = usePathname();
  const { role, session, isLoading: sessionLoading } = user;
  const chrome = useAdminChromeBrand();
  const platform = usePublicPlatformSettings();
  const [logoBroken, markLogoBroken] = useBrokenLogo(chrome.logoUrl);
  // Platform wordmark: the brand name is already inside the image, so the
  // appName/tagline text is hidden — but ONLY on the platform host and only
  // when the logo loaded. Tenant subdomains keep logo + store name unchanged.
  const platformWordmark =
    chrome.usePlatform && Boolean(chrome.logoUrl) && !logoBroken;

  const isStaff = role === "CASHIER" || role === "KITCHEN";
  // Central SaaS brand + help card are for the OWNER only. Kasir/Dapur keep
  // their store identity and work menu — no platform branding at all.
  const isOwner = role === "ADMIN";
  const whatsappUrl = isOwner
    ? buildWhatsappUrl(
        platform.supportWhatsapp,
        `Halo Admin ${platform.appName}, saya butuh bantuan.`
      )
    : null;
  const emailUrl = isOwner ? buildSupportEmailUrl(platform.supportEmail) : null;

  // Owners get the grouped menu, filtered by role. Staff get ONLY their work
  // screens. Server-side API guards are the real enforcement — hiding items
  // here is UX only.
  const visibleNavigation: NavEntry[] = isStaff
    ? staffNavigation[role as "CASHIER" | "KITCHEN"]
    : navigation
        .map((entry) =>
          isNavGroup(entry)
            ? {
                ...entry,
                children: entry.children.filter(
                  (child) => !role || child.roles.includes(role)
                ),
              }
            : entry
        )
        // A group with no role-visible children is hidden entirely.
        .filter((entry) =>
          isNavGroup(entry)
            ? entry.children.length > 0
            : !role || entry.roles.includes(role)
        );

  // Logout disables the button while the cookie purge + hard navigation run,
  // so a double click cannot fire two sign-outs.
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    await performLogout();
  };

  // Groups start collapsed, except the one containing the current route.
  // Manual toggles win for the rest of the session (no reload, no storage).
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const isActive = (item: NavItem) =>
    item.exact
      ? pathname === item.href
      : pathname === item.href || pathname.startsWith(item.href + "/");

  return (
    <div className="flex h-full flex-col">
      {/* Brand of THIS host: platform wordmark on the root domain, the
          owner's logo + store name on <slug>.ROOT_DOMAIN. Text is omitted
          when the platform wordmark already contains the brand name. */}
      <div className="flex min-h-16 items-center justify-start gap-2 border-b border-[#EFE8DC] px-4 py-3">
        <AdminBrandLogo
          url={chrome.logoUrl}
          alt={chrome.name}
          broken={logoBroken}
          onError={markLogoBroken}
          className={
            platformWordmark
              ? "h-8 w-auto max-w-[11rem] object-contain"
              : "h-7 w-7 rounded object-contain"
          }
        />
        {platformWordmark ? null : (
          <div className="min-w-0">
            <span className="block truncate font-serif text-2xl font-semibold tracking-[-0.01em] text-brand-primary">
              {chrome.name}
            </span>
            <span className="block truncate text-[10px] font-medium text-slate-400">
              {chrome.tagline}
            </span>
          </div>
        )}
      </div>

      {/* Navigation — only this area scrolls; brand header and the
          role chip / logout footer stay pinned. */}
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-4">
        {isStaff && (
          <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Menu Kerja
          </p>
        )}
        {visibleNavigation.map((entry) => {
          if (!isNavGroup(entry)) {
            const active = isActive(entry);
            const locked = entry.feature
              ? !isFeatureEnabled(entry.feature)
              : false;
            return (
              <Link
                key={entry.href}
                href={entry.href}
                onClick={onNavigate}
                title={locked ? `${entry.name} belum aktif di paket toko` : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-brand-secondary text-brand-primary shadow-[inset_2px_0_0_#B08D57]"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
                  locked && "opacity-60"
                )}
              >
                <entry.icon className="h-5 w-5 shrink-0" />
                <span className="truncate">{entry.name}</span>
                {locked ? (
                  <Lock className="ml-auto h-3.5 w-3.5 shrink-0 text-amber-600" />
                ) : null}
              </Link>
            );
          }

          const hasActiveChild = entry.children.some((c) => isActive(c));
          // Staff menus are short (2 groups) and daily-use: keep them open so
          // every operational screen stays one tap away. Owners keep the
          // collapsible behaviour.
          const isOpen = openGroups[entry.name] ?? (isStaff || hasActiveChild);

          return (
            <div key={entry.name} className="pt-2">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() =>
                  setOpenGroups((prev) => ({
                    ...prev,
                    [entry.name]: !isOpen,
                  }))
                }
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-semibold transition-colors",
                  hasActiveChild
                    ? "text-brand-primary"
                    : "text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                )}
              >
                <entry.icon className="h-5 w-5 shrink-0" />
                <span className="truncate">{entry.name}</span>
                <ChevronDown
                  className={cn(
                    "ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform",
                    !isOpen && "-rotate-90"
                  )}
                />
              </button>

              {isOpen && (
                <div className="mt-1 space-y-1">
                  {entry.children.map((child) => {
                    const active = isActive(child);
                    const locked = child.feature
                      ? !isFeatureEnabled(child.feature)
                      : false;
                    return (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={onNavigate}
                        title={
                          locked
                            ? `${child.name} belum aktif di paket toko`
                            : undefined
                        }
                        className={cn(
                          "flex items-center gap-3 rounded-xl py-2 pl-9 pr-3 text-[13px] font-medium transition-colors",
                          active
                            ? "bg-brand-secondary text-brand-primary shadow-[inset_2px_0_0_#B08D57]"
                            : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
                          locked && "opacity-60"
                        )}
                      >
                        <child.icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{child.name}</span>
                        {locked ? (
                          <Lock className="ml-auto h-3.5 w-3.5 shrink-0 text-amber-600" />
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Merchant payouts are fully self-service (/admin/payouts, Keuangan
            group): there is NO manual Super Admin approval entry in this
            sidebar. The cross-tenant settlement queue stays available only
            through its own /superadmin surface. */}
      </nav>

      {/* Owner help card — help channels from PlatformSetting.
          CASHIER/KITCHEN never see this (isOwner gate). */}
      {isOwner && (whatsappUrl || emailUrl) ? (
        <div className="mx-4 mb-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <LifeBuoy className="h-3.5 w-3.5" />
            Hubungi Bantuan
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            Tim bantuan kami siap membantu operasional toko Anda.
          </p>
          <div className="mt-2 space-y-1">
            {whatsappUrl ? (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 hover:underline"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp Bantuan
              </a>
            ) : null}
            {emailUrl ? (
              <a
                href={emailUrl}
                className="flex items-center gap-1.5 break-all text-[11px] font-semibold text-slate-700 hover:underline"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" />
                {platform.supportEmail}
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Footer sidebar `shrink-0`: kartu profil mini TIDAK ikut tergulung
          bersama daftar menu, jadi selalu terlihat tepat di atas tombol
          "Keluar" — apa pun panjang menu dan posisi scroll-nya. Klik kartu →
          /admin/profile (semua peran: ADMIN, CASHIER, KITCHEN). */}
      <div className="shrink-0 px-4 pb-2">
        <ProfileMiniCard
          role={role}
          name={session?.name ?? null}
          avatarUrl={session?.avatarUrl ?? null}
          branchName={session?.branchName ?? null}
          isLoading={sessionLoading}
          onNavigate={onNavigate}
        />
      </div>

      {/* Logout */}
      <div className="border-t border-slate-100 p-4">
        <Button
          variant="ghost"
          className="w-full justify-start"
          onClick={handleLogout}
          disabled={isLoggingOut}
          aria-busy={isLoggingOut}
        >
          {isLoggingOut ? (
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          ) : (
            <LogOut className="mr-2 h-5 w-5" />
          )}
          {isLoggingOut ? "Mengeluarkan…" : "Keluar"}
        </Button>
      </div>
    </div>
  );
}

const REALTIME_STATUS_CONFIG: Record<
  RealtimeStatus,
  { dot: string; label: string }
> = {
  connecting: { dot: "bg-yellow-400", label: "Menghubungkan…" },
  connected: { dot: "bg-green-500", label: "Terhubung langsung" },
  reconnecting: { dot: "bg-yellow-400", label: "Menghubungkan kembali" },
  offline: { dot: "bg-red-500", label: "Tidak terhubung" },
};

/**
 * Small, subtle connection indicator (bottom-right). Non-interactive, so it
 * never changes the layout or blocks clicks.
 */
function RealtimeStatusPill() {
  const { status } = useAdminRealtime();
  const cfg = REALTIME_STATUS_CONFIG[status];
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed right-2 bottom-2 z-40 flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium text-slate-600 shadow-sm ring-1 ring-gray-200"
    >
      <span className={`h-2 w-2 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </div>
  );
}

/** Mobile top bar brand: same host-aware identity as the sidebar. */
function MobileBrand() {
  const chrome = useAdminChromeBrand();
  const [logoBroken, markLogoBroken] = useBrokenLogo(chrome.logoUrl);
  const platformWordmark =
    chrome.usePlatform && Boolean(chrome.logoUrl) && !logoBroken;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <AdminBrandLogo
        url={chrome.logoUrl}
        alt={chrome.name}
        broken={logoBroken}
        onError={markLogoBroken}
        className={
          platformWordmark
            ? "h-8 w-auto max-w-[9rem] object-contain"
            : "h-7 w-7 rounded object-contain"
        }
      />
      {platformWordmark ? null : (
        <span className="min-w-0">
          <span className="block truncate font-serif text-xl font-semibold text-brand-primary">
            {chrome.name}
          </span>
          <span className="block truncate text-[10px] font-medium text-slate-400">
            {chrome.tagline}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * Workspace bar above the page content: "Ruang Kerja Toko · <toko>" on the
 * platform root domain (store = context), plain on a store subdomain where the
 * sidebar already carries the store name.
 */
function WorkspaceTopbar({ user }: { user: SessionState }) {
  const chrome = useAdminChromeBrand();
  const { role, session, isLoading } = user;
  return (
    <div className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-2">
      <p className="eyebrow text-[#B08D57]">
        Ruang Kerja Toko
        {chrome.usePlatform && chrome.storeName ? (
          <span className="text-[#8A7A5E]"> · {chrome.storeName}</span>
        ) : null}
      </p>
      <div className="flex items-center gap-2">
        <BranchSelector />
        {/* Chip profil desktop, di samping BranchSelector: /admin/profile
            terjangkau dari halaman mana pun tanpa menggulung sidebar.
            Di mobile chip yang sama tampil di header (kanan atas). */}
        <div className="hidden lg:block">
          <ProfileMiniCard
            variant="chip"
            role={role}
            name={session?.name ?? null}
            avatarUrl={session?.avatarUrl ?? null}
            branchName={session?.branchName ?? null}
            isLoading={isLoading}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Pages whose content is gated by an entitlement. Central route map instead of
 * editing every client page: a direct URL to a locked feature renders the
 * upgrade panel (not the feature, not a raw API 403). Server APIs remain the
 * real enforcement boundary.
 */
const ROUTE_FEATURES: ReadonlyArray<{
  prefix: string;
  feature: PlanFeatureKey;
}> = [
  { prefix: "/admin/orders/new", feature: "pos" },
  { prefix: "/admin/customers", feature: "customers" },
  { prefix: "/admin/kitchen", feature: "kitchenDisplay" },
  { prefix: "/admin/stock", feature: "stockManagement" },
  { prefix: "/admin/purchasing", feature: "purchasing" },
  { prefix: "/admin/costing", feature: "recipeHpp" },
  { prefix: "/admin/tables/layout", feature: "floorLayout" },
  { prefix: "/admin/reservations", feature: "reservations" },
  { prefix: "/admin/reports/multi-outlet", feature: "multiOutletReport" },
  { prefix: "/admin/accounting/pnl", feature: "accountingPl" },
  { prefix: "/admin/accounting/expenses", feature: "accountingPl" },
  { prefix: "/admin/whatsapp", feature: "whatsappNotif" },
  { prefix: "/admin/attendance", feature: "attendancePin" },
  // Longest prefix wins, so the face page uses its own entitlement.
  { prefix: "/admin/attendance/face", feature: "attendanceFace" },
];

function requiredFeatureForPath(pathname: string): PlanFeatureKey | null {
  let match: { prefix: string; feature: PlanFeatureKey } | null = null;
  for (const entry of ROUTE_FEATURES) {
    if (
      pathname === entry.prefix ||
      pathname.startsWith(`${entry.prefix}/`)
    ) {
      if (!match || entry.prefix.length > match.prefix.length) match = entry;
    }
  }
  return match?.feature ?? null;
}

function FeatureLockedPanel({
  label,
  reason,
  canUpgrade,
}: {
  label: string;
  reason: string | null;
  canUpgrade: boolean;
}) {
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-amber-200 bg-amber-50/70 p-6 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-100">
        <Lock className="h-5 w-5 text-amber-700" />
      </div>
      <h2 className="mt-3 text-base font-bold text-slate-900">
        {label} belum aktif
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-slate-600">
        {reason ??
          "Fitur ini tidak termasuk paket toko Anda saat ini. Data toko tetap aman."}
      </p>
      {canUpgrade ? (
        <Link
          href="/admin/billing"
          className="mt-4 inline-flex items-center justify-center rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
        >
          Lihat Paket &amp; Tagihan
        </Link>
      ) : (
        <p className="mt-4 text-xs text-slate-500">
          Hubungi pemilik toko untuk mengaktifkan fitur ini.
        </p>
      )}
    </div>
  );
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();
  const tenantFeatures = useTenantFeatures();
  const requiredFeature = requiredFeatureForPath(pathname);
  const lockedFeature =
    requiredFeature &&
    !tenantFeatures.isLoading &&
    !tenantFeatures.isFeatureEnabled(requiredFeature)
      ? requiredFeature
      : null;
  const lockedFeatureState = lockedFeature
    ? tenantFeatures.feature(lockedFeature)
    : null;
  // ONE session fetch for the whole shell — shared by the desktop sidebar, the
  // mobile drawer and the topbar chip, and refreshed on `profile:updated`.
  const user = useUserRole();

  // Close on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!sidebarOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sidebarOpen]);

  return (
    <AdminBrandingProvider>
    <AdminRealtimeProvider>
      <AdminDocumentTitle />
      <div className="flex min-h-screen bg-[#FAF7F2]">
      {/* Desktop sidebar — sama bahasanya dengan kartu di halaman isi. */}
      <aside className="fixed inset-y-0 left-0 z-50 hidden w-64 border-r border-[#E6DFD3] bg-[#FFFDF9] lg:block">
        <SidebarContent
          user={user}
          isFeatureEnabled={tenantFeatures.isFeatureEnabled}
        />
      </aside>

      {/* Mobile top bar (< lg) */}
      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 border-b border-[#E6DFD3] bg-[#FAF7F2]/95 px-4 backdrop-blur lg:hidden">
        <Button
          variant="ghost"
          className="h-10 w-10 shrink-0 px-0"
          onClick={() => setSidebarOpen(true)}
          aria-label="Buka menu navigasi"
        >
          <Menu className="h-5 w-5" />
        </Button>
        <MobileBrand />
        {/* Chip profil mobile (pojok kanan header) — akses langsung ke
            /admin/profile tanpa membuka drawer. */}
        <div className="ml-auto shrink-0">
          <ProfileMiniCard
            variant="chip"
            role={user.role}
            name={user.session?.name ?? null}
            avatarUrl={user.session?.avatarUrl ?? null}
            branchName={user.session?.branchName ?? null}
            isLoading={user.isLoading}
          />
        </div>
      </header>

      {/* Mobile drawer overlay (< lg) */}
      <div
        aria-hidden
        onClick={() => setSidebarOpen(false)}
        className={cn(
          "fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 lg:hidden",
          sidebarOpen ? "opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      {/* Mobile drawer (< lg) */}
      <aside
        aria-label="Menu navigasi admin"
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 border-r border-[#E6DFD3] bg-[#FFFDF9] shadow-xl transition-transform duration-200 lg:hidden",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <Button
          variant="ghost"
          className="absolute top-3 right-3 z-10 h-10 w-10 px-0"
          onClick={() => setSidebarOpen(false)}
          aria-label="Tutup menu navigasi"
        >
          <X className="h-5 w-5" />
        </Button>
        <SidebarContent
          user={user}
          onNavigate={() => setSidebarOpen(false)}
          isFeatureEnabled={tenantFeatures.isFeatureEnabled}
        />
      </aside>

      {/* Main content */}
      <main className="flex-1 lg:ml-64">
        <div className="mx-auto w-full max-w-[1440px] p-4 pt-20 sm:p-6 sm:pt-20 lg:p-8 lg:pt-6">
          <WorkspaceTopbar user={user} />
          {lockedFeature ? (
            <FeatureLockedPanel
              label={lockedFeatureState?.label ?? "Fitur ini"}
              reason={lockedFeatureState?.reason ?? null}
              canUpgrade={user.role === "ADMIN"}
            />
          ) : (
            children
          )}
        </div>
      </main>
      </div>
      <RealtimeStatusPill />
    </AdminRealtimeProvider>
    </AdminBrandingProvider>
  );
}
