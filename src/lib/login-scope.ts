// ============================================================
// STRICT SUBDOMAIN-SCOPED LOGIN
//
// ONE place decides whether a set of credentials may sign in on the host the
// request arrived on:
//
//   tenant.<root>  → the STORE OPERATIONS portal. The tenant must exist and be
//                    active, the account must be CASHIER or KITCHEN, and it
//                    must belong to that tenant. Owners (ADMIN) are rejected
//                    here and told to use the main portal.
//   <root>         → the OWNER portal. Only ADMIN may sign in, and the owner
//                    STAYS on the root host (`/admin/dashboard`); an owner is
//                    never redirected to a store subdomain. Staff are rejected
//                    and told to use their store subdomain.
//   unscoped       → localhost / raw IP / no derivable root domain (single
//                    host or path fallback). No subdomain isolation is
//                    possible, so the legacy behaviour is kept (any role).
//
// Both `POST /api/auth/login` and the Auth.js `authorize()` callback call
// `authenticateLogin`, so a direct POST to the Auth.js callback cannot skip
// the host rules.
// ============================================================

import bcrypt from "bcryptjs";
import { prisma } from "./prisma";
import {
  extractSubdomainSlug,
  normalizeRootDomain,
  resolveRootDomain,
} from "./tenant-url";
import {
  beginLoginAttempt,
  clearLoginFailures,
  loginThrottleKeys,
  recordLoginFailure,
} from "./login-rate-limit";
import { isEmailVerificationRequired } from "./email-verification-policy";

/**
 * Post-login landing pages. These are the routes that actually exist in this
 * repo: the cashier POS is `/admin/orders/new` and the kitchen display (KDS)
 * is `/admin/kitchen`. Keep in sync with `src/middleware.ts`.
 */
export const OWNER_HOME_PATH = "/admin/dashboard";
export const CASHIER_HOME_PATH = "/admin/orders/new";
export const KITCHEN_HOME_PATH = "/admin/kitchen";
export const SUPER_ADMIN_HOME_PATH = "/super-admin";

/** Operational home of a staff role (CASHIER → POS, KITCHEN → KDS). */
export function operationalHomePath(role: string | null | undefined): string {
  return role === "KITCHEN" ? KITCHEN_HOME_PATH : CASHIER_HOME_PATH;
}

/** Portal home after sign-in: owner dashboard, or the staff operational page. */
export function portalHomePath(role: string | null | undefined): string {
  if (role === "SUPER_ADMIN") return SUPER_ADMIN_HOME_PATH;
  return role === "ADMIN" ? OWNER_HOME_PATH : operationalHomePath(role);
}

/** True for the store-operational roles (the only roles a store portal serves). */
export function isStaffRole(role: string | null | undefined): boolean {
  return role === "CASHIER" || role === "KITCHEN";
}

/** Messages surfaced verbatim by the login API / login page. */
export const LOGIN_MESSAGES = {
  tenantNotFound:
    "Toko tidak ditemukan. Periksa kembali link toko dari pemilik usaha Anda.",
  tenantInactive: "Toko ini sedang tidak aktif. Hubungi pemilik usaha.",
  wrongTenant: "Akun Anda tidak terdaftar di toko ini.",
  staffOnRoot:
    "Akun Kasir & Dapur masuk melalui link toko yang diberikan pemilik usaha.",
  superAdminOnStore:
    "Akun Pengelola Aplikasi masuk melalui Halaman Login Aplikasi di domain utama.",
  invalidCredentials: "Email atau password salah.",
  missingFields: "Email dan password wajib diisi.",
  emailNotVerified:
    "Email pemilik usaha belum diverifikasi. Buka link verifikasi yang kami kirim, atau hubungi dukungan.",
  tooManyAttempts:
    "Terlalu banyak percobaan login. Coba lagi beberapa saat lagi.",
} as const;

function throttledMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Terlalu banyak percobaan login. Coba lagi dalam ${minutes} menit.`;
}

/**
 * Rejection shown when an owner tries to sign in on a store subdomain. The
 * main portal address is spelled out so the owner can act on it directly.
 */
export function ownerOnTenantMessage(rootDomain: string | null): string {
  const root = normalizeRootDomain(rootDomain);
  const portal = root ? `${root}/login` : "Halaman Pemilik Usaha";
  return `Akun Pemilik Usaha masuk melalui Halaman Pemilik Usaha (${portal}). Halaman ini khusus untuk Kasir & Dapur.`;
}

export type LoginScopeKind = "tenant" | "root" | "unscoped";

export interface LoginScope {
  kind: LoginScopeKind;
  /** Raw host of the request (`x-forwarded-host` / `host`), maybe null. */
  host: string | null;
  /** Root domain of the deployment, when derivable/configured. */
  rootDomain: string | null;
  /** `<slug>` when the request arrived on a merchant subdomain. */
  tenantSlug: string | null;
}

function hostnameOf(value: string | null | undefined): string {
  if (!value) return "";
  let out = value
    .split(",")[0]
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.$/, "");
  if (out.startsWith("[")) {
    const end = out.indexOf("]");
    return end === -1 ? out : out.slice(0, end + 1);
  }
  out = out.replace(/:\d+$/, "");
  return out;
}

function isRegistrableDomain(hostname: string): boolean {
  if (!hostname.includes(".") || !/[a-z]/.test(hostname)) return false;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  return true;
}

/** True when the host IS the platform root (`root` or `www.root`). */
function isRootHost(host: string | null, rootDomain: string | null): boolean {
  if (!host || !rootDomain) return false;
  const hostname = hostnameOf(host);
  const rootHostname = hostnameOf(normalizeRootDomain(rootDomain));
  if (!hostname || !rootHostname) return false;
  // Localhost / raw IP roots stay "unscoped": a single-host dev deployment
  // must keep letting cashiers sign in (no subdomain is available there).
  if (!isRegistrableDomain(rootHostname)) return false;
  // Anything under the root that is NOT a tenant subdomain (apex, `www`, a
  // reserved label like `admin`, or a multi-label host) belongs to the
  // platform itself → owner portal rules apply there too.
  return hostname === rootHostname || hostname.endsWith(`.${rootHostname}`);
}

/** Classify the request host into a login scope (pure, no DB access). */
export function resolveLoginScope(headers: Headers): LoginScope {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? null;
  const rootDomain = resolveRootDomain(
    host,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );
  const tenantSlug = extractSubdomainSlug(
    host,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN
  );

  if (tenantSlug) {
    return { kind: "tenant", host, rootDomain, tenantSlug };
  }
  if (isRootHost(host, rootDomain)) {
    return { kind: "root", host, rootDomain, tenantSlug: null };
  }
  return { kind: "unscoped", host, rootDomain, tenantSlug: null };
}

export interface ScopedLoginUser {
  id: string;
  name: string;
  email: string;
  role: string;
  sessionVersion: number;
  /** null for SUPER_ADMIN — the platform owner belongs to no tenant. */
  restaurantId: string | null;
  restaurantSlug: string | null;
}

export type LoginOutcome =
  | { ok: true; user: ScopedLoginUser; redirectUrl: string }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 429;
      code: string;
      message: string;
      retryAfterSeconds?: number;
    };

interface AuthenticateInput {
  email: string;
  password: string;
  scope: LoginScope;
  /**
   * Request headers of the original call (kept for callers that need to build
   * host-relative URLs). Owner sign-in deliberately stays on the root host,
   * so no cross-subdomain redirect is derived from them anymore.
   */
  headers: Headers;
}

/**
 * Validate credentials AGAINST THE HOST. Password verification happens
 * before tenant/role rules so an attacker cannot enumerate accounts by
 * probing the tenant error messages.
 *
 * Portal matrix (the actual isolation boundary):
 *
 *   root host   ADMIN          → ok, redirect `/admin/dashboard` (same host)
 *   root host   CASHIER/KITCHEN→ 403 "wajib login melalui subdomain toko"
 *   store host  CASHIER/KITCHEN→ ok if restaurantId === tenant.id,
 *                                 redirect `/admin/orders/new` or `/admin/kitchen`
 *   store host  ADMIN          → 403 "wajib login melalui Portal Utama"
 *   store host  other tenant   → 403 "tidak terdaftar di toko ini"
 *   unscoped    any role       → ok, role home (single-host dev)
 */
export async function authenticateLogin({
  email,
  password,
  scope,
  headers,
}: AuthenticateInput): Promise<LoginOutcome> {
  const normalizedEmail = email.trim();
  if (!normalizedEmail || !password) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      message: LOGIN_MESSAGES.missingFields,
    };
  }

  // 0. Brute-force gate. Checked BEFORE any DB lookup so a blocked caller
  //    cannot use timing/error differences to probe accounts. The response is
  //    the same for a registered and an unknown email.
  const throttleKeys = loginThrottleKeys(
    headers,
    normalizedEmail,
    scope.host ?? scope.rootDomain
  );
  const attempt = await beginLoginAttempt(throttleKeys);
  if (!attempt.allowed) {
    return {
      ok: false,
      status: 429,
      code:
        attempt.reason === "IP_RATE_LIMIT"
          ? "LOGIN_RATE_LIMITED"
          : "ACCOUNT_LOCKED",
      message: throttledMessage(attempt.retryAfterSeconds),
      retryAfterSeconds: attempt.retryAfterSeconds,
    };
  }

  // 1. The store subdomain must name an existing, active tenant — checked
  //    BEFORE touching credentials so an unknown host can never authenticate.
  let tenant: { id: string; slug: string; isActive: boolean } | null = null;
  if (scope.kind === "tenant") {
    tenant = await prisma.restaurant.findUnique({
      where: { slug: scope.tenantSlug as string },
      select: { id: true, slug: true, isActive: true },
    });
    if (!tenant) {
      return {
        ok: false,
        status: 404,
        code: "TENANT_NOT_FOUND",
        message: LOGIN_MESSAGES.tenantNotFound,
      };
    }
    if (!tenant.isActive) {
      return {
        ok: false,
        status: 403,
        code: "TENANT_INACTIVE",
        message: LOGIN_MESSAGES.tenantInactive,
      };
    }
  }

  // 2. Credentials.
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      name: true,
      email: true,
      password: true,
      role: true,
      isActive: true,
      sessionVersion: true,
      emailVerifiedAt: true,
      createdAt: true,
      restaurantId: true,
      restaurant: { select: { slug: true, isActive: true } },
    },
  });

  const passwordValid =
    !!user && user.isActive
      ? await bcrypt.compare(password, user.password)
      : false;

  if (!user || !user.isActive || !passwordValid) {
    const failure = await recordLoginFailure(throttleKeys);
    if (!failure.allowed) {
      return {
        ok: false,
        status: 429,
        code: "ACCOUNT_LOCKED",
        message: throttledMessage(failure.retryAfterSeconds),
        retryAfterSeconds: failure.retryAfterSeconds,
      };
    }
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: LOGIN_MESSAGES.invalidCredentials,
    };
  }

  // Credentials are valid: reset the account's failure streak. The per-IP
  // attempt counter deliberately keeps its window.
  await clearLoginFailures(throttleKeys);

  // Optional owner-email verification (see email-verification-policy.ts).
  // Staff accounts are never blocked here — their credentials are managed by
  // the owner, and existing accounts created before the configured cutoff are
  // permanently exempt.
  if (
    user.role === "ADMIN" &&
    isEmailVerificationRequired({
      createdAt: user.createdAt,
      emailVerifiedAt: user.emailVerifiedAt,
    })
  ) {
    return {
      ok: false,
      status: 403,
      code: "EMAIL_NOT_VERIFIED",
      message: LOGIN_MESSAGES.emailNotVerified,
    };
  }

  const scopedUser: ScopedLoginUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    sessionVersion: user.sessionVersion,
    restaurantId: user.restaurantId,
    restaurantSlug: user.restaurant?.slug ?? null,
  };

  // 3. STORE SUBDOMAIN → staff operations only (CASHIER / KITCHEN of THIS
  //    tenant). The platform owner is rejected first, then any non-staff role,
  //    so each account is always pointed at the correct portal.
  if (tenant) {
    if (user.role === "SUPER_ADMIN") {
      return {
        ok: false,
        status: 403,
        code: "SUPER_ADMIN_ON_STORE_DOMAIN",
        message: LOGIN_MESSAGES.superAdminOnStore,
      };
    }
    if (!isStaffRole(user.role)) {
      return {
        ok: false,
        status: 403,
        code: "OWNER_ON_TENANT_DOMAIN",
        message: ownerOnTenantMessage(scope.rootDomain),
      };
    }
    if (user.restaurantId !== tenant.id) {
      return {
        ok: false,
        status: 403,
        code: "TENANT_MISMATCH",
        message: LOGIN_MESSAGES.wrongTenant,
      };
    }
    return {
      ok: true,
      user: scopedUser,
      redirectUrl: operationalHomePath(user.role),
    };
  }

  // 4. ROOT DOMAIN → owner portal only. The owner STAYS on the root host:
  //    the management dashboard lives at `<ROOT_DOMAIN>/admin/dashboard`.
  if (scope.kind === "root") {
    // The root host serves BOTH the business owner (ADMIN) and the platform
    // owner (SUPER_ADMIN); the role decides the destination.
    if (user.role === "SUPER_ADMIN") {
      return {
        ok: true,
        user: scopedUser,
        redirectUrl: SUPER_ADMIN_HOME_PATH,
      };
    }
    if (user.role !== "ADMIN") {
      return {
        ok: false,
        status: 403,
        code: "STAFF_ON_ROOT_DOMAIN",
        message: LOGIN_MESSAGES.staffOnRoot,
      };
    }
    if (!user.restaurant?.isActive) {
      return {
        ok: false,
        status: 403,
        code: "TENANT_INACTIVE",
        message: LOGIN_MESSAGES.tenantInactive,
      };
    }
    return {
      ok: true,
      user: scopedUser,
      redirectUrl: OWNER_HOME_PATH,
    };
  }

  // 5. Unscoped host (localhost / raw IP / no root domain): legacy behaviour.
  //    The platform owner is still sent to its dashboard.
  if (user.role === "SUPER_ADMIN") {
    return {
      ok: true,
      user: scopedUser,
      redirectUrl: SUPER_ADMIN_HOME_PATH,
    };
  }
  if (!user.restaurant?.isActive) {
    return {
      ok: false,
      status: 403,
      code: "TENANT_INACTIVE",
      message: LOGIN_MESSAGES.tenantInactive,
    };
  }
  return {
    ok: true,
    user: scopedUser,
    redirectUrl: portalHomePath(user.role),
  };
}
