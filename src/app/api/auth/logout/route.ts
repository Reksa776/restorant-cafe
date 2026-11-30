import { NextResponse } from "next/server";
import { legacyCookieDomain } from "@/lib/auth-cookie";
import { normalizeRootDomain } from "@/lib/tenant-url";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * POST /api/auth/logout
 *
 * Host-agnostic sign-out with SERVER-SIDE session revocation.
 *
 * `signOut()` alone is not enough on a multi-tenant subdomain deployment: a
 * session cookie issued for `Domain=<ROOT_DOMAIN>` is invisible to a host-only
 * delete, and a cookie issued host-only on the root domain is invisible to a
 * delete from a tenant subdomain. Either way Auth.js' own purge can leave the
 * browser authenticated and `/login` bounces straight back to `/admin` (the
 * "ghost session" bug).
 *
 * This route therefore does TWO independent things:
 *
 *   A. REVOKES the session in the database. `User.sessionVersion` is
 *      incremented, so every JWT issued before this call is dead: the server
 *      guards (`requireRestaurantContext`) compare the token's version with the
 *      row and reject a mismatch. This is the deterministic part — even a
 *      cookie in a scope this route cannot see, a chunk this route cannot
 *      enumerate, or a cookie restored from a browser backup can never be
 *      treated as a live session again.
 *
 *   B. EXPIRES the session cookies in this response, so the common case is an
 *      anonymous browser before the next navigation. It emits one deletion
 *      (`Value=""`, `Path=/`, `Max-Age=0`, epoch `Expires`, `HttpOnly`,
 *      `SameSite=Lax`, `Secure` for `__Secure-`/`__Host-` names or HTTPS) per
 *      name for every scope the cookie could have been written to:
 *        • host-only (no `Domain=`)
 *        • `Domain=<currentHost>`
 *        • `Domain=.<currentHost>`
 *        • `Domain=<ROOT_DOMAIN>`
 *        • `Domain=.<ROOT_DOMAIN>`
 *      `__Host-` cookies are host-only by spec, so they never get `Domain=`.
 *
 * Both parts are needed: (B) makes logout instant in the browser, (A) makes it
 * irreversible for any cookie that survives (B).
 *
 * HEADER BUDGET — why the purge is capped: each deletion is its own
 * `Set-Cookie` header, and Nginx (like most proxies) rejects an upstream
 * response whose headers exceed its buffer (`upstream sent too big header`).
 * A rejected purge leaves the session cookie in the browser, which is exactly
 * the bug this route exists to prevent. The list is therefore bounded to the
 * four Auth.js/NextAuth session names that matter, five scopes each, i.e.
 * at most 20 `Set-Cookie` headers. Chunked session tokens the browser actually
 * sent (`…session-token.0`) are purged FIRST, because those are the live ones.
 * CSRF/callback/PKCE cookies are NOT purged: they never authenticate anyone
 * (Auth.js re-issues them on the next sign-in attempt), and spending the
 * budget on them is what used to push the response over the proxy limit.
 *
 * It deliberately does NOT call Auth.js' server-side `signOut()`: that mutates
 * the request cookie jar, and Next.js then re-serialises `Set-Cookie` by cookie
 * NAME — collapsing these same-name headers into one scope and re-issuing the
 * CSRF/callback cookies. Auth.js' own sign-out still runs client-side
 * (`performLogout()` → `signOut({ redirect: false })`), and `performLogout()`
 * calls THIS route FIRST, while the HttpOnly session cookie is still present
 * (Auth.js' sign-out removes it, and then there would be no session left to
 * revoke).
 *
 * The route is same-site CORS-enabled (root domain and its subdomains only) so
 * a logout started on `*.ROOT_DOMAIN` can also purge the ROOT host's host-only
 * cookies — the request that writes a root cookie's deletion must be answered
 * by the root host itself.
 *
 * Returns `{ ok: true, redirectTo: "/login" }` with `Cache-Control: no-store`
 * so the caller can hard-navigate to a clean `/login`.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CLEARED_EXPIRES = "Thu, 01 Jan 1970 00:00:00 GMT";

/** Auth.js / NextAuth session cookie names (current + legacy, dev + prod). */
const SESSION_COOKIE_NAMES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
] as const;

/**
 * Hard cap on deletion headers — see HEADER BUDGET above. Four session names
 * in five scopes fill it exactly; nothing else is ever appended.
 */
const MAX_SET_COOKIE_HEADERS = 20;

/** `host[:port]` (or a comma separated proxy chain) → hostname or null. */
function hostnameOf(value: string | null): string | null {
  if (!value) return null;
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end === -1 ? value : value.slice(0, end + 1); // IPv6
  }
  value = value.replace(/:\d+$/, ""); // port
  return value || null;
}

/** The host this request was served on (`x-forwarded-host` wins behind a proxy). */
function requestHostname(request: Request): string | null {
  return (
    hostnameOf(request.headers.get("x-forwarded-host")) ??
    hostnameOf(request.headers.get("host"))
  );
}

/** True when the response is served over HTTPS (explicit `Secure` deletions). */
function requestIsSecure(request: Request): boolean {
  const forwarded = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwarded === "https") return true;
  if (forwarded === "http") return false;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Every root domain the session cookie may have been scoped to:
 * `NEXT_PUBLIC_ROOT_DOMAIN` and the legacy wildcard scope older releases
 * wrote to (`legacyCookieDomain()`). Current sessions are host-only, but a
 * browser may still hold a pre-change `Domain=.ROOT_DOMAIN` cookie.
 */
function rootDomains(): string[] {
  const domains = new Set<string>();
  for (const candidate of [
    normalizeRootDomain(process.env.NEXT_PUBLIC_ROOT_DOMAIN),
    legacyCookieDomain(),
  ]) {
    const domain = String(candidate ?? "")
      .trim()
      .toLowerCase()
      .replace(/^\.+/, "")
      .replace(/\.$/, "");
    if (domain) domains.add(domain);
  }
  return [...domains];
}

/** Cookie scopes to clear for one name: host-only, current host, root domain. */
function cookieScopes(name: string, hostname: string | null): (string | null)[] {
  // Browsers reject any `Domain=` attribute on a `__Host-` cookie.
  if (name.startsWith("__Host-")) return [null];

  const domains = new Set<string>();
  if (hostname) domains.add(hostname);
  for (const root of rootDomains()) domains.add(root);

  const scopes: (string | null)[] = [null];
  for (const domain of domains) {
    scopes.push(domain, `.${domain}`);
  }
  return scopes;
}

/** A single deletion `Set-Cookie` value for one name/scope pair. */
function clearedCookieHeader(
  name: string,
  domain: string | null,
  secureRequest: boolean
): string {
  const parts = [
    `${name}=`,
    "Path=/",
    "Max-Age=0",
    `Expires=${CLEARED_EXPIRES}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  // `__Secure-` / `__Host-` cookies are only written over HTTPS, and a
  // deletion without `Secure` is ignored by the browser for them.
  if (
    secureRequest ||
    name.startsWith("__Secure-") ||
    name.startsWith("__Host-")
  ) {
    parts.push("Secure");
  }
  if (domain) parts.push(`Domain=${domain}`);
  return parts.join("; ");
}

/** True for a session-token name, base name or chunked part (`.0`, `.1`, …). */
function isSessionCookieName(name: string): boolean {
  const base = name.replace(/\.\d+$/, "");
  return (SESSION_COOKIE_NAMES as readonly string[]).includes(base);
}

/**
 * Session cookie names to delete, most specific first:
 *   1. the session cookies this browser ACTUALLY sent, including chunked
 *      `…session-token.0` parts — those are the live ones,
 *   2. the four standard names (a cookie in another scope is not sent to this
 *      host but must still be expired).
 *
 * Capped at four names so the response stays within
 * `MAX_SET_COOKIE_HEADERS` (4 names × 5 scopes).
 */
function sessionPurgeNames(cookieHeader: string | null): string[] {
  const observed: string[] = [];
  for (const pair of (cookieHeader ?? "").split(";")) {
    const name = pair.split("=")[0]?.trim();
    if (!name || !isSessionCookieName(name) || observed.includes(name)) continue;
    observed.push(name);
  }
  return [...new Set([...observed, ...SESSION_COOKIE_NAMES])].slice(0, 4);
}

/**
 * Echo the request origin when it belongs to this deployment (root domain or
 * any of its subdomains), so `fetch(..., { credentials: "include" })` from a
 * store subdomain may purge the root host's cookies too.
 */
function trustedOrigin(
  origin: string | null,
  hostname: string | null
): string | null {
  if (!origin) return null;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const originHost = parsed.hostname.toLowerCase();

  const domains = new Set<string>(rootDomains());
  if (hostname) domains.add(hostname);
  // Local development (`localhost`, `*.localhost`, `127.0.0.1`).
  domains.add("localhost");
  domains.add("127.0.0.1");
  domains.add("[::1]");

  for (const domain of domains) {
    if (originHost === domain || originHost.endsWith(`.${domain}`)) {
      return origin;
    }
  }
  return null;
}

function applyCors(
  response: NextResponse,
  request: Request,
  hostname: string | null
): NextResponse {
  const origin = trustedOrigin(request.headers.get("origin"), hostname);
  if (!origin) return response;
  response.headers.set("Access-Control-Allow-Origin", origin);
  response.headers.set("Access-Control-Allow-Credentials", "true");
  response.headers.append("Vary", "Origin");
  return response;
}

/**
 * Server-side session revocation: bump `User.sessionVersion` so EVERY JWT
 * issued before this call becomes invalid (all browsers, all cookie scopes,
 * all chunks). Runs BEFORE `signOut()` on the client, because Auth.js' own
 * sign-out deletes the cookie this lookup depends on.
 *
 * Failures are swallowed: a signed-out browser must still be signed out even
 * if the revocation write fails (the cookie purge below still runs).
 */
async function revokeSessions(): Promise<void> {
  try {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return;

    await prisma.user.update({
      where: { id: userId },
      data: { sessionVersion: { increment: 1 } },
    });
  } catch (error) {
    console.error("[logout] session revocation failed:", error);
  }
}

export async function POST(request: Request) {
  // 1. Revoke server-side first — while the session cookie is still readable.
  await revokeSessions();

  // 2. Purge-only for the cookie jar — see the doc comment above: touching it
  //    here would collapse the multi-scope deletions below.
  const hostname = requestHostname(request);
  const secureRequest = requestIsSecure(request);
  const response = NextResponse.json(
    { ok: true, redirectTo: "/login" },
    { status: 200 }
  );
  response.headers.set(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, max-age=0"
  );

  let emitted = 0;
  for (const name of sessionPurgeNames(request.headers.get("cookie"))) {
    for (const domain of cookieScopes(name, hostname)) {
      if (emitted >= MAX_SET_COOKIE_HEADERS) break;
      response.headers.append(
        "Set-Cookie",
        clearedCookieHeader(name, domain, secureRequest)
      );
      emitted += 1;
    }
    if (emitted >= MAX_SET_COOKIE_HEADERS) break;
  }

  return applyCors(response, request, hostname);
}

/** Preflight for the cross-subdomain credentialed purge. */
export async function OPTIONS(request: Request) {
  const hostname = requestHostname(request);
  const response = new NextResponse(null, { status: 204 });
  response.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type");
  response.headers.set("Access-Control-Max-Age", "600");
  response.headers.set("Cache-Control", "no-store");
  return applyCors(response, request, hostname);
}
