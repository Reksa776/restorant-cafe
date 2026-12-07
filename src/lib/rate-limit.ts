import { RateLimitError } from "@/lib/errors";
import { withRedis } from "@/lib/redis";

// ============================================================
// RATE LIMITER
//
// Redis-backed when REDIS_URL is configured (multi-process safe), with an
// explicit process-local fallback for single-node/dev deployments. The
// fallback is fail-safe: an overloaded table fails OPEN rather than blocking
// legitimate customers.
//
// Redis path: one atomic Lua script does INCR + PEXPIRE, so a burst can never
// create a key without a TTL.
// ============================================================

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

const MAX_BUCKETS = 20_000;
const SWEEP_INTERVAL_MS = 60_000;

const INCR_WITH_TTL = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
return current
`;

let lastSweepAt = Date.now();

function sweepExpired(now: number): void {
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function assertInMemory(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  sweepExpired(now);

  if (buckets.size >= MAX_BUCKETS) {
    return;
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }

  bucket.count += 1;
  if (bucket.count > limit) {
    throw new RateLimitError();
  }
}

/**
 * Throws RateLimitError (HTTP 429) when `key` exceeds `limit` requests within
 * `windowMs`. Redis is used when available; otherwise the process-local table.
 */
export async function assertRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<void> {
  const redisCount = await withRedis((redis) =>
    redis.eval(INCR_WITH_TTL, 1, `ratelimit:${key}`, String(windowMs))
  );

  if (typeof redisCount === "number" || typeof redisCount === "string") {
    if (Number(redisCount) > limit) throw new RateLimitError();
    return;
  }

  assertInMemory(key, limit, windowMs);
}

/** Test helper — resets the in-memory fallback only. */
export function resetRateLimitForTests(): void {
  buckets.clear();
  lastSweepAt = 0;
}

/**
 * Best-effort client identifier from the reverse-proxy headers.
 * Cloudflare sets CF-Connecting-IP; otherwise fall back to the first
 * X-Forwarded-For hop, then X-Real-IP, then a shared bucket.
 */
export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  return "unknown";
}

/**
 * Convenience: build a namespaced rate-limit key for an endpoint + IP.
 */
export function rateLimitKey(route: string, request: Request): string {
  return `${route}:${clientIp(request)}`;
}
