import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import authConfig from "@/auth.config";
import {
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_COOKIE_SECURE,
  legacyCookieDomain,
} from "@/lib/auth-cookie";
import {
  buildTenantPublicUrl,
  extractSubdomainSlug,
  normalizeRootDomain,
  resolveRootDomain,
} from "@/lib/tenant-url";

const { auth } = NextAuth(authConfig);

const TENANT_COOKIE = "tenant_slug";
const TENANT_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/** Session claims read from the JWT (see `auth.config.ts`). */
interface SessionClaims {
  user?: { role?: string | null; restaurantSlug?: string | null };
}

const CLEARED_EXPIRES = "Thu, 01 Jan 1970 00:00:00 GMT";

/**
 * Post-login landing pages — the routes that actually exist in this repo.
 * Keep in sync with `src/lib/login-scope.ts` (this file runs on the Edge
 * runtime and must not import the Prisma/bcrypt login module).
 */
const OWNER_HOME_PATH = "/admin/dashboard";
const CASHIER_HOME_PATH = "/admin/orders/new";
const KITCHEN_HOME_PATH = "/admin/kitchen";
const SUPER_ADMIN_HOME_PATH = "/super-admin";

function homeForRole(role: string | null | undefined): string {
  if (role === "SUPER_ADMIN") return SUPER_ADMIN_HOME_PATH;
  if (role === "ADMIN") return OWNER_HOME_PATH;
  if (role === "KITCHEN") return KITCHEN_HOME_PATH;
  return CASHIER_HOME_PATH;
}

/**
 * `/admin/*` pages that belong to the business OWNER only. A CASHIER or
 * KITCHEN session is bounced back to its operational page before the page
 * shell is even rendered. Operational routes (`/admin/dashboard`,
 * `/admin/orders*`, `/admin/kitchen`, `/admin/tables`, `/admin/shifts`,
 * `/admin/payments`, `/admin/cashier/*`, `/admin/refunds`, `/admin/reports`,
 * `/admin/stock/*`, `/admin/inventory`, `/admin/reservations`) stay open to
 * staff — they are what the staff portal is for.
 */
const ADMIN_ONLY_PATHS: readonly string[] = [
  "/admin/billing",
  "/admin/customers",
  "/admin/menu",
  "/admin/menu-engineering",
  "/admin/costing",
  "/admin/ingredients",
  "/admin/purchasing",
  "/admin/accounting",
  "/admin/payouts",
  "/admin/reports/purchases",
  "/admin/reports/multi-outlet",
  "/admin/profitability",
  "/admin/marketing",
  "/admin/settings",
  "/admin/desktop-app",
  "/admin/users",
  "/admin/audit-logs",
  "/admin/whatsapp",
];

function isAdminOnlyPath(pathname: string): boolean {
  if (pathname === "/admin") return true;
  return ADMIN_ONLY_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

/**
 * Every Auth.js / NextAuth session cookie BASE name this deployment may have
 * written — current + legacy, dev + `__Secure-` variants. Chunked parts
 * (`…token.0`) are added per request from the cookies the browser actually
 * sent, so the response stays inside the proxy header budget.
 */
const SESSION_COOKIE_BASES: readonly string[] = [
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_COOKIE_SECURE,
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];

/**
 * Hard cap on deletion headers. Nginx (like most proxies) rejects an upstream
 * response whose headers exceed its buffer — and a rejected response leaves
 * the session cookie in place, i.e. the ghost-login bug this code prevents.
 */
const MAX_CLEARED_COOKIES = 20;

/** True when the request reached us over HTTPS (mirrors Auth.js' `Secure`). */
function requestIsSecure(req: NextRequest): boolean {
  const forwarded = req.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwarded === "https") return true;
  if (forwarded === "http") return false;
  return req.nextUrl.protocol === "https:";
}

/**
 * Request host (`x-forwarded-host` wins behind a proxy). An EMPTY forwarded
 * header must not shadow `host`: some proxies emit `X-Forwarded-Host: ""`,
 * which would otherwise make every request look like the root domain.
 */
function requestHost(req: NextRequest): string | null {
  const forwarded = req.headers.get("x-forwarded-host");
  if (forwarded?.trim()) return forwarded;
  return req.headers.get("host");
}

/**
 * Origin of the host this request actually arrived on. `req.url` may carry the
 * platform origin instead of the tenant subdomain, so host-relative redirects
 * must be built from the forwarded host/proto headers.
 */
function currentOrigin(req: NextRequest): string {
  const forwarded = req.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const protocol =
    forwarded === "http" || forwarded === "https"
      ? forwarded
      : req.nextUrl.protocol === "http:"
        ? "http"
        : "https";
  const host = requestHost(req);
  return host ? `${protocol}://${host}` : req.nextUrl.origin;
}

/**
 * Origin of the platform ROOT domain (`https://<ROOT_DOMAIN>`), built from the
 * same request headers so localhost keeps `http` and a proxied deployment
 * keeps `https`. Null when no root domain is derivable (raw IP / path mode).
 */
function rootOrigin(req: NextRequest): string | null {
  const rootDomain = resolveRootDomain(
    requestHost(req),
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );
  const root = normalizeRootDomain(rootDomain);
  if (!root) return null;
  const forwarded = req.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const protocol =
    forwarded === "http" || forwarded === "https"
      ? forwarded
      : req.nextUrl.protocol === "http:"
        ? "http"
        : "https";
  return `${protocol}://${root}`;
}

/** Absolute URL of the Owner dashboard on the root domain. */
function ownerPortalDestination(req: NextRequest): URL | null {
  const origin = rootOrigin(req);
  if (!origin) return null;
  return new URL(`${origin}${OWNER_HOME_PATH}`);
}

/**
 * Absolute URL of a staff session's own store, at its operational home
 * (`/admin/orders/new` for CASHIER, `/admin/kitchen` for KITCHEN). Falls back
 * to the `/r/<slug>` path URL when no root domain is available.
 */
function staffStoreDestination(
  req: NextRequest,
  slug: string,
  role: string | null | undefined
): URL {
  const base = buildTenantPublicUrl(slug, req.headers);
  const home = homeForRole(role);
  if (base.startsWith("/")) return new URL(`${base}${home}`, req.url);
  return new URL(`${base.replace(/\/+$/, "")}${home}`);
}

/** `/login?signedOut=1` on the CURRENT host — the portal of that host. */
function signedOutLanding(req: NextRequest): URL {
  const url = new URL("/login", req.url);
  url.search = "";
  url.searchParams.set("signedOut", "1");
  return url;
}

/** Absolute `/super-admin` URL on the platform ROOT host. */
function superAdminDestination(req: NextRequest): URL {
  const origin = rootOrigin(req);
  return origin
    ? new URL(`${origin}${SUPER_ADMIN_HOME_PATH}`)
    : new URL(SUPER_ADMIN_HOME_PATH, req.url);
}

/**
 * Where a signed-in NON-super-admin goes when it touches a platform-owner
 * route: back to its own portal (owner dashboard / staff store) — never into
 * `/super-admin`, never to another store's host.
 */
function roleHomeDestination(
  req: NextRequest,
  role: string | null,
  sessionSlug: string | null
): URL {
  if (role === "ADMIN") return new URL(OWNER_HOME_PATH, req.url);
  if ((role === "CASHIER" || role === "KITCHEN") && sessionSlug) {
    return staffStoreDestination(req, sessionSlug, role);
  }
  return signedOutLanding(req);
}

/**
 * Delete EVERY Auth.js session cookie the browser could be holding, right in
 * the current response.
 *
 * A deletion only replaces the cookie it targets when name, `Path` AND
 * `Domain` are identical to the ones Auth.js used (`authSessionTokenCookie()`
 * in `auth-cookie.ts`). A host-only delete therefore cannot touch a cookie
 * written with `Domain=<ROOT_DOMAIN>` (and vice-versa) — it just creates a new
 * empty cookie in another scope while the real session survives. So each name
 * is expired in every scope it may have been written to:
 *   • host-only (no `Domain=`)
 *   • `Domain=<ROOT_DOMAIN>`
 *   • `Domain=.<ROOT_DOMAIN>`
 *
 * Headers are appended (never `response.cookies.set`, which can collapse
 * same-name cookies) to keep one `Set-Cookie` per scope.
 */
function clearSessionCookies(response: NextResponse, req: NextRequest) {
  const secureRequest = requestIsSecure(req);
  // `legacyCookieDomain()` is the pre-host-only scope: those cookies still
  // exist in browsers that signed in before the change, so they are purged
  // here even though nothing writes them anymore.
  const root =
    legacyCookieDomain() ??
    normalizeRootDomain(process.env.NEXT_PUBLIC_ROOT_DOMAIN);
  const scopes: (string | null)[] = [null];
  if (root) scopes.push(root, `.${root}`);

  // A chunked token the browser is holding (`…session-token.0`) is the LIVE
  // one, so its exact name is deleted before the base names — otherwise the
  // base-name deletion would only create an empty cookie alongside it.
  const observed: string[] = [];
  for (const { name } of req.cookies.getAll()) {
    const base = name.replace(/\.\d+$/, "");
    if (
      base !== name &&
      SESSION_COOKIE_BASES.includes(base) &&
      !observed.includes(name)
    ) {
      observed.push(name);
    }
  }
  const names = [...new Set([...observed, ...SESSION_COOKIE_BASES])].slice(0, 8);

  let emitted = 0;
  for (const name of names) {
    const secure =
      secureRequest ||
      name.startsWith("__Secure-") ||
      name.startsWith("__Host-");
    for (const domain of scopes) {
      if (emitted >= MAX_CLEARED_COOKIES) return;
      const parts = [
        `${name}=`,
        "Path=/",
        "Max-Age=0",
        `Expires=${CLEARED_EXPIRES}`,
        "HttpOnly",
        "SameSite=Lax",
      ];
      if (secure) parts.push("Secure");
      if (domain) parts.push(`Domain=${domain}`);
      response.headers.append("Set-Cookie", parts.join("; "));
      emitted += 1;
    }
  }
}

/**
 * Edge middleware — auth guard + multi-tenant subdomain resolution.
 *
 * For EVERY request:
 *   1. Read `x-forwarded-host` / `host`.
 *   2. Extract `<slug>` from `<slug>.<ROOT_DOMAIN>` (reserved hosts such as
 *      `www`, `admin`, `api` and raw IP hosts yield null).
 *   3. Forward `x-tenant-slug` to the app so Server Components / API routes
 *      recognize the tenant immediately, without waiting for the cookie.
 *      Any client-supplied `x-tenant-slug` is dropped first.
 *   4. STRICT SESSION ISOLATION: a session whose `restaurantSlug` claim does
 *      not match the subdomain is rejected (cookie cleared → /login), so a
 *      legacy `Domain=.ROOT_DOMAIN` cookie can never mix tenants.
 *   5. ROLE/PORTAL ISOLATION: ADMIN sessions are pinned to the root owner
 *      portal, CASHIER/KITCHEN sessions to their store portal; staff can
 *      never render an ADMIN-only `/admin/*` page. `/login` is the EXCEPTION:
 *      it is the entry point of a portal, so a session never redirects the
 *      visitor away from it (an Owner cookie on a store host just renders the
 *      Kasir/Dapur form).
 *   6. Serve the PUBLIC storefront at `/` on a tenant host (internal rewrite
 *      to `/menu`, so the URL stays `/`) BEFORE any session rule — the
 *      catalogue is public, so no session may hijack it.
 *   7. Sync the `tenant_slug` cookie when it differs from the subdomain.
 */
export default auth((req) => {
  // WebSocket upgrade requests (e.g. a proxy forwarding /socket.io or a
  // health probe) cannot carry a middleware response body: Next.js rejects
  // any write to the socket with "Invariant: did not expect response writer
  // to be written to for upgrade request". Let them pass untouched.
  if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
    return NextResponse.next();
  }

  const { pathname } = req.nextUrl;
  const isLoggedIn = !!req.auth;
  const isAuthPage = pathname === "/login";
  const isApiAuth = pathname.startsWith("/api/auth");
  const isPublicApi = pathname.startsWith("/api/webhooks");
  const isAdminRoute = pathname.startsWith("/admin");
  const isSuperAdminRoute =
    pathname === SUPER_ADMIN_HOME_PATH ||
    pathname.startsWith(`${SUPER_ADMIN_HOME_PATH}/`);
  // The Node route handlers re-check the DB role (requireSuperAdmin); this
  // edge check stops a non-platform session before any handler runs.
  const isSuperAdminApi = pathname.startsWith("/api/super-admin");

  // The user arrived on /login because a cookie was JUST removed:
  //   • `signedOut=1` — explicit logout (POST /api/auth/logout)
  //   • `switch=1`    — a cross-tenant session was rejected and purged above
  // Never bounce back to /admin/dashboard in that case, even if a stale token
  // survived the purge (e.g. a cookie written with a different Domain).
  const isPostLogoutLanding =
    isAuthPage &&
    (req.nextUrl.searchParams.get("signedOut") === "1" ||
      req.nextUrl.searchParams.get("switch") === "1");

  const claims = req.auth as unknown as SessionClaims | null;
  const subdomainSlug = extractSubdomainSlug(
    requestHost(req),
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );
  const sessionSlug = claims?.user?.restaurantSlug?.trim().toLowerCase() || null;
  const role = claims?.user?.role ?? null;

  // Session→host rules only apply to PORTAL pages (`/admin/*`). Everything
  // else on a store host is the customer-facing storefront (`/`, `/menu`,
  // `/cart`, `/t/…`, `/order/…`) and must stay public: an owner previewing
  // their own store gets the catalogue, and a staff session from another
  // store is treated as an ordinary customer.
  //
  // `/login` is handled by its own branch below — it is the entry point of a
  // portal, so an EXISTING session must never bounce the visitor away.
  const isStaffRole = role === "CASHIER" || role === "KITCHEN";
  const isOwnerSession = isLoggedIn && role === "ADMIN";
  const isSuperAdmin = isLoggedIn && role === "SUPER_ADMIN";

  // An ADMIN session on a store host belongs to the OWNER portal. Send it to
  // the root dashboard rather than letting it touch the store's /admin pages.
  // (`/login` is exempt: that form is how the store's staff sign in.)
  const isOwnerOnTenantHost = Boolean(
    isAdminRoute && subdomainSlug && isOwnerSession
  );

  // A logged-in STAFF session belongs to exactly ONE tenant. On a different
  // store's `/admin` pages the cookie is unusable there.
  const isCrossTenantSession = Boolean(
    isAdminRoute && subdomainSlug && isStaffRole && sessionSlug !== subdomainSlug
  );

  // `/` on `<slug>.<ROOT_DOMAIN>` is the tenant's PUBLIC storefront. It is
  // resolved before every session rule below, so a logged-in owner/staff
  // session can never turn the storefront root into a dashboard redirect.
  const isStorefrontRoot = Boolean(subdomainSlug) && pathname === "/";

  // Never trust an inbound x-tenant-slug (only this middleware may set it).
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete("x-tenant-slug");
  if (subdomainSlug) {
    requestHeaders.set("x-tenant-slug", subdomainSlug);
  }

  let response: NextResponse;

  if (isApiAuth || isPublicApi) {
    // Allow auth API and webhook routes.
    response = NextResponse.next({ request: { headers: requestHeaders } });
  } else if (isSuperAdminApi) {
    // Platform API: SUPER_ADMIN only. 401 for anonymous, 403 for every other
    // authenticated role (the Node guard re-checks the DB role).
    if (!isLoggedIn) {
      response = NextResponse.json(
        { success: false, message: "Silakan masuk sebagai Pengelola Aplikasi.", error: "UNAUTHORIZED" },
        { status: 401 }
      );
    } else if (!isSuperAdmin) {
      response = NextResponse.json(
        { success: false, message: "Akses ditolak. Halaman ini khusus Pengelola Aplikasi.", error: "FORBIDDEN" },
        { status: 403 }
      );
    } else {
      response = NextResponse.next({ request: { headers: requestHeaders } });
    }
  } else if (isSuperAdmin && subdomainSlug) {
    // The platform owner never operates a store's portal. Send it to the
    // root-domain dashboard, whichever store host it landed on.
    response = NextResponse.redirect(superAdminDestination(req));
  } else if (isSuperAdminRoute) {
    if (!isLoggedIn) {
      response = NextResponse.redirect(new URL("/login", req.url));
    } else if (!isSuperAdmin) {
      // ADMIN / CASHIER / KITCHEN can never open /super-admin.
      response = NextResponse.redirect(
        roleHomeDestination(req, role, sessionSlug)
      );
    } else {
      response = NextResponse.next({ request: { headers: requestHeaders } });
    }
  } else if (isStorefrontRoot) {
    // Tenant subdomain root → that tenant's public catalogue.
    //
    // REWRITE (not redirect): the browser keeps the clean `/` URL while the
    // `(customer)` layout renders `/menu` for the tenant in the host. Public
    // by design — no login required, and no session-based redirect may run
    // before this branch. An unknown/inactive slug resolves to the friendly
    // "Toko / Kafe tidak ditemukan" page inside `/menu`.
    const url = req.nextUrl.clone();
    url.pathname = "/menu";
    url.search = "";
    response = NextResponse.rewrite(url, {
      request: { headers: requestHeaders },
    });
  } else if (isOwnerOnTenantHost) {
    // Owner on `<slug>.<ROOT_DOMAIN>` → root owner dashboard. If no root
    // domain is derivable, force a clean sign-out on the store host.
    const destination = ownerPortalDestination(req) ?? signedOutLanding(req);
    response = NextResponse.redirect(destination);
    if (destination.pathname === "/login") clearSessionCookies(response, req);
  } else if (isCrossTenantSession) {
    // Force a clean re-login on THIS host: clear the foreign session cookie.
    const url = new URL("/login", req.url);
    url.search = "";
    url.searchParams.set("switch", "1");
    response = NextResponse.redirect(url);
    clearSessionCookies(response, req);
  } else if (isAuthPage) {
    // ── `/login` — the ENTRY POINT of this host's portal ────────────────
    //
    // A session must never redirect the visitor away from the login form.
    // The old `isAuthPage && isLoggedIn → /admin/dashboard` rule is exactly
    // what broke store login: an Owner cookie shared with `*.<ROOT_DOMAIN>`
    // (legacy deployments) made `<slug>.<ROOT_DOMAIN>/login` jump to the
    // owner dashboard, so nobody could sign in as CASHIER/KITCHEN.
    if (isPostLogoutLanding || !isLoggedIn) {
      // Explicit logout (`signedOut=1`) / rejected foreign session
      // (`switch=1`) / just anonymous: render the form. `isLoggedIn` is
      // ignored for the redirect decision here, because a stale token can
      // still be presented to the NEXT request and bounce the visitor back.
      response = NextResponse.next({ request: { headers: requestHeaders } });
      if (isPostLogoutLanding) clearSessionCookies(response, req);
    } else if (subdomainSlug) {
      // STORE host.
      if (isOwnerSession) {
        // Owner signed in on the root domain and opened this store's login
        // page. Render the Kasir/Dapur form: no dashboard redirect, and the
        // Owner session in the other tab (root host) is left untouched.
        response = NextResponse.next({ request: { headers: requestHeaders } });
      } else if (isStaffRole && sessionSlug === subdomainSlug) {
        // Staff of THIS store is already signed in → operational page on THIS
        // store host. `req.url` can carry the platform origin, so build the
        // absolute store URL from the request host instead.
        response = NextResponse.redirect(
          staffStoreDestination(req, subdomainSlug, role)
        );
      } else {
        // Staff session from ANOTHER store (or a token without a tenant):
        // unusable on this host. Render THIS store's login form — never
        // /admin/dashboard — and purge the stale session. `switch=1` is the
        // repo's purge channel: Auth.js re-issues the token it just decoded in
        // this same response (overriding header deletions), so the login page
        // additionally revokes it server-side via POST /api/auth/logout.
        const url = new URL("/login", currentOrigin(req));
        url.search = "";
        url.searchParams.set("switch", "1");
        response = NextResponse.redirect(url);
        clearSessionCookies(response, req);
      }
    } else if (isSuperAdmin) {
      // ROOT host + platform owner → the Super Admin dashboard.
      response = NextResponse.redirect(superAdminDestination(req));
    } else if (isOwnerSession) {
      // ROOT host + Owner session → the owner portal.
      response = NextResponse.redirect(new URL(OWNER_HOME_PATH, req.url));
    } else if (isStaffRole && sessionSlug) {
      // A staff session has no business on the root login page: send it back
      // to its own store portal (never /admin/dashboard).
      response = NextResponse.redirect(
        staffStoreDestination(req, sessionSlug, role)
      );
    } else {
      // Root host, session without a resolvable tenant: same purge channel as
      // above — the owner login form, with the stale session revoked.
      const url = new URL("/login", req.url);
      url.search = "";
      url.searchParams.set("switch", "1");
      response = NextResponse.redirect(url);
      clearSessionCookies(response, req);
    }
  } else if (isAdminRoute && !isLoggedIn) {
    // If trying to access admin without login.
    response = NextResponse.redirect(new URL("/login", req.url));
  } else if (isAdminRoute && isLoggedIn) {
    if (subdomainSlug) {
      // On a store host the only possible session here is staff (owners were
      // redirected above). Management pages are owner-only.
      if (isAdminOnlyPath(pathname)) {
        response = NextResponse.redirect(new URL(homeForRole(role), req.url));
      } else {
        response = NextResponse.next({ request: { headers: requestHeaders } });
      }
    } else if (role === "SUPER_ADMIN") {
      // The platform owner has its own dashboard; /admin/* is not for it.
      response = NextResponse.redirect(superAdminDestination(req));
    } else if (role === "ADMIN") {
      // Owner on the root domain → manage the business in place. Owners are
      // NEVER redirected to a store subdomain.
      response = NextResponse.next({ request: { headers: requestHeaders } });
    } else {
      // Root host: only the OWNER may see /admin/*. A staff session is sent
      // back to its own store portal (or signed out cleanly if the store is
      // unknown), so the owner portal can never be used by staff.
      const destination = sessionSlug
        ? staffStoreDestination(req, sessionSlug, role)
        : signedOutLanding(req);
      response = NextResponse.redirect(destination);
      if (destination.pathname === "/login") {
        clearSessionCookies(response, req);
      }
    }
  } else {
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }

  // `/login` and every `/admin/*` response must never be cached — not by the
  // browser, not by the Next.js client router cache, not by a CDN/proxy in
  // front of the app. A cached `/login` RSC payload produced while a session
  // was still valid carries the 307 to `/admin/dashboard`, which is what made
  // "Masuk" bounce back into the dashboard after a logout. Applies to the
  // redirects above too.
  if (isAuthPage || isAdminRoute || isSuperAdminRoute || isSuperAdminApi) {
    response.headers.set(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, max-age=0"
    );
    response.headers.set("Pragma", "no-cache");
    response.headers.set("Expires", "0");
    response.headers.append("Vary", "Cookie");
  }

  // Cookie is host-only (no `domain`), so it never leaks across subdomains;
  // it is simply re-pointed at whichever storefront the visitor is on now.
  if (subdomainSlug && req.cookies.get(TENANT_COOKIE)?.value !== subdomainSlug) {
    response.cookies.set(TENANT_COOKIE, subdomainSlug, {
      path: "/",
      sameSite: "lax",
      httpOnly: false, // readable by the customer UI for tenant-aware links
      secure: process.env.NODE_ENV === "production",
      maxAge: TENANT_COOKIE_MAX_AGE_SECONDS,
    });
  }

  return response;
});

export const config = {
  // Everything except Next internals, uploaded files and static assets.
  // Broad on purpose: tenant recognition must also cover API routes and the
  // customer storefront, not just /admin and /login.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|uploads/|socket.io/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|woff|woff2|ttf|otf)$).*)",
  ],
};
