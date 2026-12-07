import crypto from "crypto";
import { withRedis } from "@/lib/redis";

// ============================================================
// LOGIN BRUTE-FORCE THROTTLE
//
// Applied inside `authenticateLogin()` — the ONE credential path shared by
// POST /api/auth/login and the Auth.js `authorize()` callback — so neither
// entry point can bypass it.
//
// Two independent keys are enforced:
//   - per client IP:      caps the total number of attempts in a window,
//                         regardless of which email is tried;
//   - per host + email:   locks that account/host pair temporarily after N
//                         consecutive failures.
//
// Storage: Redis when REDIS_URL is configured (shared across processes),
// otherwise the process-local table documented for single-node deployments.
// Error messages never reveal whether the email exists: unknown emails and
// wrong passwords go through the same failure counter and responses.
// ============================================================

interface Entry {
  attempts: number;
  failures: number;
  windowStart: number;
  lockedUntil: number;
}

const entries = new Map<string, Entry>();
const MAX_ENTRIES = 50_000;

export interface LoginThrottleConfig {
  /** Max total attempts per IP in the window. */
  ipMaxAttempts: number;
  /** Consecutive failures per host+email before lockout. */
  accountMaxFailures: number;
  /** Failure/attempt window. */
  windowMs: number;
  /** How long the account remains locked after threshold. */
  lockoutMs: number;
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] || "").trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function loginThrottleConfig(): LoginThrottleConfig {
  return {
    ipMaxAttempts: envInt("LOGIN_IP_MAX_ATTEMPTS", 30, 3, 10_000),
    accountMaxFailures: envInt("LOGIN_MAX_FAILURES", 5, 2, 100),
    windowMs: envInt("LOGIN_ATTEMPT_WINDOW_SECONDS", 15 * 60, 10, 86_400) * 1000,
    lockoutMs: envInt("LOGIN_LOCKOUT_SECONDS", 15 * 60, 10, 86_400) * 1000,
  };
}

export interface LoginThrottleKeys {
  ipKey: string;
  accountKey: string;
}

function hashEmail(email: string): string {
  return crypto
    .createHash("sha256")
    .update(email.trim().toLowerCase(), "utf8")
    .digest("hex")
    .slice(0, 24);
}

/** Best-effort client IP using the project's trusted-proxy convention. */
export function requestClientIp(headers: Headers): string {
  const cf = headers.get("cf-connecting-ip");
  if (cf?.trim()) return cf.trim();
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = headers.get("x-real-ip");
  if (real?.trim()) return real.trim();
  return "unknown";
}

export function loginThrottleKeys(
  headers: Headers,
  email: string,
  hostScope: string | null
): LoginThrottleKeys {
  const ip = requestClientIp(headers);
  const host = (hostScope || "unscoped").trim().toLowerCase();
  return {
    ipKey: `login:ip:${ip}`,
    accountKey: `login:acct:${host}:${hashEmail(email)}`,
  };
}

function emptyEntry(now: number): Entry {
  return { attempts: 0, failures: 0, windowStart: now, lockedUntil: 0 };
}

function sweep(now: number, windowMs: number): void {
  if (entries.size < MAX_ENTRIES) return;
  for (const [key, entry] of entries) {
    if (entry.lockedUntil <= now && entry.windowStart + windowMs <= now) {
      entries.delete(key);
    }
  }
  if (entries.size >= MAX_ENTRIES) {
    const oldest = [...entries.entries()]
      .sort((a, b) => a[1].windowStart - b[1].windowStart)
      .slice(0, Math.ceil(MAX_ENTRIES / 10));
    for (const [key] of oldest) entries.delete(key);
  }
}

// ------------------------------------------------------------
// Redis state helpers. A login state is a tiny JSON object with a TTL.
// ------------------------------------------------------------
const REDIS_PREFIX = "loginstate:";

function stateTtlMs(config: LoginThrottleConfig): number {
  return Math.max(config.windowMs, config.lockoutMs) + 60_000;
}

async function redisRead(
  key: string,
  now: number
): Promise<{ entry: Entry; backend: "redis" } | null> {
  return withRedis(async (redis) => {
    const raw = await redis.get(`${REDIS_PREFIX}${key}`);
    if (!raw) return { entry: emptyEntry(now), backend: "redis" as const };
    try {
      const parsed = JSON.parse(raw) as Entry;
      return { entry: { ...emptyEntry(now), ...parsed }, backend: "redis" as const };
    } catch {
      return { entry: emptyEntry(now), backend: "redis" as const };
    }
  });
}

async function redisWrite(
  key: string,
  entry: Entry,
  config: LoginThrottleConfig
): Promise<void> {
  await withRedis(async (redis) => {
    await redis.set(
      `${REDIS_PREFIX}${key}`,
      JSON.stringify(entry),
      "PX",
      stateTtlMs(config)
    );
  });
}

export interface ThrottleDecision {
  allowed: boolean;
  /** Seconds until the caller may try again (only when blocked). */
  retryAfterSeconds: number;
  reason: "IP_RATE_LIMIT" | "ACCOUNT_LOCKED" | null;
}

/** Check + count ONE login attempt before credential verification. */
export async function beginLoginAttempt(
  keys: LoginThrottleKeys,
  config: LoginThrottleConfig = loginThrottleConfig(),
  now: number = Date.now()
): Promise<ThrottleDecision> {
  const redisIp = await redisRead(keys.ipKey, now);
  const redisAccount = await redisRead(keys.accountKey, now);

  const ipEntry = redisIp?.entry ?? entries.get(keys.ipKey) ?? emptyEntry(now);
  const accountEntry =
    redisAccount?.entry ?? entries.get(keys.accountKey) ?? emptyEntry(now);

  if (accountEntry.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((accountEntry.lockedUntil - now) / 1000),
      reason: "ACCOUNT_LOCKED",
    };
  }

  if (ipEntry.windowStart + config.windowMs > now) {
    if (ipEntry.attempts >= config.ipMaxAttempts) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(
          (ipEntry.windowStart + config.windowMs - now) / 1000
        ),
        reason: "IP_RATE_LIMIT",
      };
    }
    ipEntry.attempts += 1;
  } else {
    Object.assign(ipEntry, { attempts: 1, failures: 0, windowStart: now });
  }

  if (accountEntry.windowStart + config.windowMs <= now) {
    Object.assign(accountEntry, {
      attempts: 1,
      failures: 0,
      windowStart: now,
      lockedUntil: accountEntry.lockedUntil,
    });
  } else {
    accountEntry.attempts += 1;
  }

  if (redisIp && redisAccount) {
    await Promise.all([
      redisWrite(keys.ipKey, ipEntry, config),
      redisWrite(keys.accountKey, accountEntry, config),
    ]);
  } else {
    sweep(now, config.windowMs);
    entries.set(keys.ipKey, ipEntry);
    entries.set(keys.accountKey, accountEntry);
  }

  return { allowed: true, retryAfterSeconds: 0, reason: null };
}

/** Record a failed credential check; lock after the configured threshold. */
export async function recordLoginFailure(
  keys: LoginThrottleKeys,
  config: LoginThrottleConfig = loginThrottleConfig(),
  now: number = Date.now()
): Promise<ThrottleDecision> {
  const fromRedis = await redisRead(keys.accountKey, now);
  const current = fromRedis?.entry ?? entries.get(keys.accountKey) ?? emptyEntry(now);

  if (current.windowStart + config.windowMs <= now) {
    current.failures = 0;
    current.windowStart = now;
  }
  current.failures += 1;
  if (current.failures >= config.accountMaxFailures) {
    current.lockedUntil = now + config.lockoutMs;
  }

  if (fromRedis) {
    await redisWrite(keys.accountKey, current, config);
  } else {
    entries.set(keys.accountKey, current);
  }

  return {
    allowed: current.lockedUntil <= now,
    retryAfterSeconds:
      current.lockedUntil > now
        ? Math.ceil((current.lockedUntil - now) / 1000)
        : 0,
    reason: current.lockedUntil > now ? "ACCOUNT_LOCKED" : null,
  };
}

/** Successful sign-in clears the account failure streak, not the IP counter. */
export async function clearLoginFailures(keys: LoginThrottleKeys): Promise<void> {
  entries.delete(keys.accountKey);
  await withRedis(async (redis) => {
    await redis.del(`${REDIS_PREFIX}${keys.accountKey}`);
  });
}

/** Test helper — never called from application code. */
export function resetLoginThrottle(): void {
  entries.clear();
}
