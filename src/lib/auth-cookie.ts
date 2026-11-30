// ============================================================
// AUTH SESSION COOKIE SCOPE (pure — safe for the Edge middleware)
//
// The Auth.js session cookie is ALWAYS HOST-ONLY: `domain` is never set, so
// the browser stores it against the EXACT host that issued it.
//
// Why this is the isolation boundary: a cookie written with
// `Domain=.ROOT_DOMAIN` is sent by the browser to EVERY subdomain. An Owner
// (ADMIN) session created on the root domain then arrives at
// `<slug>.ROOT_DOMAIN`, and any page that trusts the session alone — `/login`
// in particular — treats the visitor as signed in and bounces them to
// `/admin/dashboard`. Host-only cookies make that impossible:
//
//   resto.example.com        → cookie for the Owner portal on the root host
//   caffe.example.com        → a DIFFERENT cookie, for that store's staff
//   toko2.example.com        → its own cookie, never sent to caffe
//
// So: signing in as CASHIER/KITCHEN on a store host can neither disturb nor
// depend on the Owner session in another tab, and one store's session is
// never even presented to another store.
//
// `legacyCookieDomain()` exists for PURGING only. Browsers that signed in
// before this change still hold a `Domain=.ROOT_DOMAIN` cookie, so logout and
// the middleware's cross-tenant cleanup must expire that older scope too.
// It must NEVER be passed to `cookies.set()`.
// ============================================================

import { normalizeRootDomain } from "./tenant-url";

/** Auth.js session cookie names (JWT strategy) — dev/prod variants. */
export const AUTH_SESSION_COOKIE = "authjs.session-token";
export const AUTH_SESSION_COOKIE_SECURE = "__Secure-authjs.session-token";

/** Strip protocol / path / port / leading dot from a cookie-domain value. */
function normalizeCookieDomain(raw: string | null | undefined): string | null {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\.+/, "")
    .replace(/\.$/, "");
  return value || null;
}

/** A real registrable domain — never localhost, an IP or a single label. */
function isRegistrableDomain(hostname: string): boolean {
  if (!hostname.includes(".") || !/[a-z]/.test(hostname)) return false;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  return true;
}

function appOriginHostname(): string | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL || process.env.AUTH_URL || "";
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The wildcard `Domain=` scope this cookie MAY have been written with by an
 * OLDER release (`AUTH_COOKIE_DOMAIN`, or derived from `NEXT_PUBLIC_ROOT_DOMAIN`
 * when the app was served from that domain).
 *
 * PURGE-ONLY. Current releases never write a `Domain=` attribute — see the
 * module comment above. Returns null when no such scope exists.
 */
export function legacyCookieDomain(): string | null {
  const explicit = normalizeCookieDomain(process.env.AUTH_COOKIE_DOMAIN);
  if (explicit) return explicit;

  const root = normalizeRootDomain(process.env.NEXT_PUBLIC_ROOT_DOMAIN);
  if (!root) return null;

  const rootHostname = normalizeCookieDomain(root);
  if (!rootHostname || !isRegistrableDomain(rootHostname)) return null;

  // Only a deployment actually served from that domain can have written it —
  // never when APP_URL still points at localhost (dev/tests).
  const appHostname = appOriginHostname();
  if (!appHostname) return null;
  if (appHostname !== rootHostname && !appHostname.endsWith(`.${rootHostname}`)) {
    return null;
  }

  return rootHostname;
}

/**
 * True when the deployment is served over HTTPS (Auth.js `__Secure-` cookie).
 * Mirrors Auth.js' own rule: the configured public auth URL wins, otherwise
 * production is assumed to be HTTPS.
 */
export function authCookieSecure(): boolean {
  const raw =
    process.env.AUTH_URL || process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "";
  if (raw) {
    try {
      return new URL(raw).protocol === "https:";
    } catch {
      /* fall through to NODE_ENV */
    }
  }
  return process.env.NODE_ENV === "production";
}

/** Session cookie name matching the current deployment's security scope. */
export function authSessionCookieName(): string {
  return authCookieSecure() ? AUTH_SESSION_COOKIE_SECURE : AUTH_SESSION_COOKIE;
}

/**
 * Auth.js `cookies.sessionToken` entry — the SINGLE source of truth for the
 * name and the security flags of the session cookie.
 *
 * Used by BOTH `src/auth.config.ts` (edge middleware, which READS the cookie)
 * and `src/lib/auth.ts` (Node runtime, which WRITES it on `signIn`).
 *
 * `domain` is deliberately absent. A `Domain=` attribute would hand the
 * cookie to every subdomain — an Owner session would then be visible on
 * `<slug>.ROOT_DOMAIN` and could hijack that store's `/login`. Host-only is
 * what keeps the Owner portal and each store portal in separate cookie jars.
 */
export function authSessionTokenCookie() {
  return {
    name: authSessionCookieName(),
    options: {
      httpOnly: true as const,
      sameSite: "lax" as const,
      path: "/",
      secure: authCookieSecure(),
      maxAge: 30 * 24 * 60 * 60,
    },
  };
}
