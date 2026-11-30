import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import authConfig from "@/auth.config";
import {
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_COOKIE_SECURE,
  authCookieDomain,
} from "@/lib/auth-cookie";
import {
  buildTenantPublicUrl,
  extractSubdomainSlug,
  isPathTenantUrl,
  normalizeRootDomain,
} from "@/lib/tenant-url";

const { auth } = NextAuth(authConfig);

const TENANT_COOKIE = "tenant_slug";
const TENANT_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/** Session claims read from the JWT (see `auth.config.ts`). */
interface SessionClaims {
  user?: { restaurantSlug?: string | null };
}

const CLEARED_EXPIRES = "Thu, 01 Jan 1970 00:00:00 GMT";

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
  const root =
    authCookieDomain() ??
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
 * Where an authenticated user continues when they open `/login` again.
 *
 * An owner session (or any tenant session) seen on the ROOT domain is sent to
 * its own store subdomain — the root is the owner portal, not an admin
 * surface. A tenant session already on its own subdomain goes to /admin.
 */
function loggedInDestination(req: NextRequest & { auth?: unknown }): URL {
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? null;
  const currentSlug = extractSubdomainSlug(
    host,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );
  const sessionSlug =
    (req.auth as SessionClaims | null | undefined)?.user?.restaurantSlug
      ?.trim()
      .toLowerCase() || null;

  if (sessionSlug && !currentSlug) {
    const base = buildTenantPublicUrl(sessionSlug, req.headers);
    if (!isPathTenantUrl(base, sessionSlug)) {
      return new URL(`${base.replace(/\/+$/, "")}/admin/dashboard`);
    }
  }
  return new URL("/admin/dashboard", req.url);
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
 *      cookie shared with the root domain can never mix tenants.
 *   5. Sync the `tenant_slug` cookie when it differs from the subdomain.
 *   6. Rewrite the storefront root `/` to `/menu` (URL stays clean).
 */
export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isLoggedIn = !!req.auth;
  const isAuthPage = pathname === "/login";
  const isApiAuth = pathname.startsWith("/api/auth");
  const isPublicApi = pathname.startsWith("/api/webhooks");
  const isAdminRoute = pathname.startsWith("/admin");

  // The user arrived on /login because a cookie was JUST removed:
  //   • `signedOut=1` — explicit logout (POST /api/auth/logout)
  //   • `switch=1`    — a cross-tenant session was rejected and purged above
  // Never bounce back to /admin/dashboard in that case, even if a stale token
  // survived the purge (e.g. a cookie written with a different Domain).
  const isPostLogoutLanding =
    isAuthPage &&
    (req.nextUrl.searchParams.get("signedOut") === "1" ||
      req.nextUrl.searchParams.get("switch") === "1");

  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? null;
  const subdomainSlug = extractSubdomainSlug(
    host,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );
  const sessionSlug =
    (req.auth as unknown as SessionClaims | null)?.user?.restaurantSlug
      ?.trim()
      .toLowerCase() || null;

  // A logged-in session belongs to exactly ONE tenant. When the browser is on
  // a different store subdomain, the shared cookie is unusable there.
  const isCrossTenantSession = Boolean(
    subdomainSlug && isLoggedIn && sessionSlug !== subdomainSlug
  );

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
  } else if (isCrossTenantSession) {
    // Force a clean re-login on THIS host: clear the foreign session cookie.
    const url = new URL("/login", req.url);
    url.search = "";
    url.searchParams.set("switch", "1");
    response = NextResponse.redirect(url);
    clearSessionCookies(response, req);
  } else if (isPostLogoutLanding) {
    // Explicit logout (`signedOut=1`) or a rejected foreign session
    // (`switch=1`): purge the session cookies IN THIS RESPONSE, before the
    // `/login` document is even rendered. `isLoggedIn` is only skipped for the
    // redirect decision here — a cookie in another scope (host-only on the
    // root host, `Domain=.<ROOT_DOMAIN>`, a chunked leftover, a legacy
    // `next-auth.*` name) can still be presented to the NEXT request, which is
    // what used to bounce the visitor from `/login` straight back to
    // `/admin/dashboard`. Deleting every scope now means the following
    // request — e.g. landing page → "Masuk" → `/login` — is genuinely
    // anonymous.
    response = NextResponse.next({ request: { headers: requestHeaders } });
    clearSessionCookies(response, req);
  } else if (isAuthPage && isLoggedIn) {
    // Already signed in (and on the right host) → straight to the dashboard.
    response = NextResponse.redirect(loggedInDestination(req));
  } else if (isAdminRoute && !isLoggedIn) {
    // If trying to access admin without login.
    response = NextResponse.redirect(new URL("/login", req.url));
  } else if (subdomainSlug && pathname === "/") {
    // Storefront root on a tenant subdomain → the tenant's menu.
    const url = req.nextUrl.clone();
    url.pathname = "/menu";
    url.search = "";
    response = NextResponse.rewrite(url, {
      request: { headers: requestHeaders },
    });
  } else {
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }

  // `/login` and every `/admin/*` response must never be cached — not by the
  // browser, not by the Next.js client router cache, not by a CDN/proxy in
  // front of the app. A cached `/login` RSC payload produced while a session
  // was still valid carries the 307 to `/admin/dashboard`, which is what made
  // "Masuk" bounce back into the dashboard after a logout. Applies to the
  // redirects above too.
  if (isAuthPage || isAdminRoute) {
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
    "/((?!_next/static|_next/image|favicon.ico|uploads/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|woff|woff2|ttf|otf)$).*)",
  ],
};
