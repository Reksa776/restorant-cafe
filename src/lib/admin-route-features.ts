import type { PlanFeatureKey } from "@/lib/subscription";

// ============================================================
// ADMIN ROUTE ENTITLEMENT GATE
//
// The `/admin/*` page gate needs exactly one input: the pathname. Tenant
// identity is resolved SERVER-SIDE from the session
// (`requireRestaurantContext` → `restaurantId`) by `/api/admin/features`, so
// the same gate must behave identically on the owner root domain
// (`tersaji.id/admin/...`) and on a store subdomain
// (`<slug>.tersaji.id/admin/...`). Never key this decision on the hostname.
//
// Longest matching prefix wins, so `/admin/attendance/face` uses its own
// `attendanceFace` entitlement instead of the PIN one.
// ============================================================

export interface AdminRouteFeature {
  prefix: string;
  feature: PlanFeatureKey;
}

/**
 * Sidebar gate for the attendance screen.
 *
 * Role and entitlement only. Both the owner portal (root domain) and the
 * cashier workspace (store subdomain) render the item from this one policy,
 * so an account sees the same menu on either host.
 */
export const ATTENDANCE_MENU_GATE = {
  feature: "attendancePin",
  roles: ["ADMIN", "CASHIER"],
} as const;

export const ADMIN_ROUTE_FEATURES: ReadonlyArray<AdminRouteFeature> = [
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
  { prefix: "/admin/attendance/face", feature: "attendanceFace" },
  { prefix: "/admin/payroll", feature: "payroll" },
];

/**
 * Entitlement required by the page at `pathname`, or null when the page is not
 * entitlement-gated. Pure and host-independent on purpose.
 */
export function requiredFeatureForPath(
  pathname: string
): PlanFeatureKey | null {
  let match: AdminRouteFeature | null = null;
  for (const entry of ADMIN_ROUTE_FEATURES) {
    if (pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`)) {
      if (!match || entry.prefix.length > match.prefix.length) match = entry;
    }
  }
  return match?.feature ?? null;
}
