import Redis from "ioredis";

// ============================================================
// SHARED REDIS CONNECTION (optional)
//
// REDIS_URL is OPTIONAL. When it is empty the app uses the explicitly
// documented in-memory fallbacks (rate limiting and realtime SSE) for a
// single-process/PM2 deployment. When it is set, every feature here uses
// Redis and can be scaled to multiple Node processes.
//
// The client is created lazily, only when a feature first asks for it. A
// unreachable Redis must never take the app down: commands fail fast (no
// offline queue) and callers fall back to the in-memory implementation.
// ============================================================

let client: Redis | null = null;
let lastErrorLogAt = 0;
let lastError = "";

export function isRedisConfigured(): boolean {
  return Boolean((process.env.REDIS_URL || "").trim());
}

function createClient(): Redis {
  const instance = new Redis((process.env.REDIS_URL || "").trim(), {
    lazyConnect: true,
    // Fail fast: do not queue commands indefinitely while Redis is down.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    enableReadyCheck: false,
    retryStrategy(times) {
      return times > 3 ? null : Math.min(times * 250, 2000);
    },
  });

  instance.on("error", (error) => {
    const message = error instanceof Error ? error.message : String(error);
    const now = Date.now();
    // Log the same problem at most once a minute; a down Redis must not spam
    // the application log on every request.
    if (message !== lastError || now - lastErrorLogAt > 60_000) {
      lastError = message;
      lastErrorLogAt = now;
      console.warn("[Redis] unavailable — using in-memory fallback:", message);
    }
  });

  return instance;
}

/**
 * Run `fn` against Redis when configured and reachable. Returns null when
 * Redis is not configured, still connecting, or errored — the caller then
 * uses its in-memory fallback.
 */
export async function withRedis<T>(
  fn: (redis: Redis) => Promise<T>
): Promise<T | null> {
  if (!isRedisConfigured()) return null;

  try {
    if (!client) client = createClient();
    if (client.status === "wait") {
      await client.connect();
    }
    if (client.status !== "ready" && client.status !== "connect") {
      return null;
    }
    return await fn(client);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const now = Date.now();
    if (message !== lastError || now - lastErrorLogAt > 60_000) {
      lastError = message;
      lastErrorLogAt = now;
      console.warn("[Redis] command failed — using in-memory fallback:", message);
    }
    return null;
  }
}

/**
 * Dedicated subscriber connection (Redis pub/sub requires its own socket).
 * Returns null when Redis is not configured or cannot be reached.
 */
export async function createRedisSubscriber(): Promise<Redis | null> {
  if (!isRedisConfigured()) return null;
  const subscriber = createClient();
  try {
    await subscriber.connect();
    return subscriber;
  } catch (error) {
    console.warn(
      "[Redis] subscriber unavailable — realtime stays process-local:",
      error instanceof Error ? error.message : error
    );
    subscriber.disconnect();
    return null;
  }
}

/** Test/diagnostic helper: does not open a connection. */
export function redisStatus(): string {
  return client?.status ?? (isRedisConfigured() ? "not-connected" : "disabled");
}
