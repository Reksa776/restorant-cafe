import type { RealtimeEvent, RealtimeEventType } from "./types";
import { createRedisSubscriber, withRedis } from "@/lib/redis";

/**
 * Server-side realtime event bus.
 *
 * Subscribers are grouped by restaurantId — an event is only delivered to
 * subscribers whose restaurantId matches the event's restaurantId. The
 * restaurantId is always derived server-side from the authenticated admin
 * session (see the SSE route), never trusted from the client.
 *
 * TRANSPORT:
 *   - REDIS_URL set → events are published to `resto:realtime:events` and
 *     every app instance receives them (multi-process / horizontal scale).
 *   - REDIS_URL empty/unreachable → an explicit process-local fallback keeps
 *     the single-PM2 deployment working exactly as before.
 *
 * Redis failures never break business writes: publish is fire-and-forget and
 * a faulty subscriber is ignored.
 */

export type RealtimeSink = (event: RealtimeEvent) => void;

const listenersByRestaurant = new Map<string, Set<RealtimeSink>>();
const CHANNEL = "resto:realtime:events";
const RECENT_LIMIT = 2000;

let sequence = 0;
let subscriptionPromise: Promise<boolean> | null = null;
const recentPublished = new Map<string, number>();

function dispatchLocal(event: RealtimeEvent): void {
  const set = listenersByRestaurant.get(event.restaurantId);
  if (!set || set.size === 0) return;
  for (const sink of set) {
    try {
      sink(event);
    } catch {
      // Ignore subscriber errors (e.g. a torn-down SSE stream).
    }
  }
}

function rememberPublished(id: string): void {
  const now = Date.now();
  recentPublished.set(id, now);
  if (recentPublished.size <= RECENT_LIMIT) return;
  for (const [key, at] of recentPublished) {
    if (now - at > 60_000) recentPublished.delete(key);
  }
  if (recentPublished.size > RECENT_LIMIT) {
    const oldest = [...recentPublished.entries()]
      .sort((a, b) => a[1] - b[1])
      .slice(0, Math.ceil(RECENT_LIMIT / 4));
    for (const [key] of oldest) recentPublished.delete(key);
  }
}

function ensureRedisSubscription(): void {
  if (subscriptionPromise) return;

  subscriptionPromise = (async () => {
    const subscriber = await createRedisSubscriber();
    if (!subscriber) return false;

    subscriber.on("message", (channel, raw) => {
      if (channel !== CHANNEL) return;
      try {
        const event = JSON.parse(raw) as RealtimeEvent;
        if (!event?.restaurantId || !event?.id) return;
        // The origin process already delivered this event locally.
        if (recentPublished.has(event.id)) return;
        dispatchLocal(event);
      } catch {
        // Ignore malformed messages from another version/process.
      }
    });

    await subscriber.subscribe(CHANNEL);
    return true;
  })()
    .catch((error) => {
      console.warn(
        "[Realtime] Redis subscription failed — process-local fallback active:",
        error instanceof Error ? error.message : error
      );
      return false;
    })
    .then((ok) => {
      // Allow a later subscriber to retry after a transient startup failure.
      if (!ok) subscriptionPromise = null;
      return ok;
    });

  void subscriptionPromise;
}

/**
 * Subscribe a sink to every event belonging to `restaurantId`.
 * Returns an unsubscribe function.
 */
export function subscribeRealtime(
  restaurantId: string,
  sink: RealtimeSink
): () => void {
  let set = listenersByRestaurant.get(restaurantId);
  if (!set) {
    set = new Set();
    listenersByRestaurant.set(restaurantId, set);
  }
  set.add(sink);
  ensureRedisSubscription();

  return () => {
    const current = listenersByRestaurant.get(restaurantId);
    if (!current) return;
    current.delete(sink);
    if (current.size === 0) {
      listenersByRestaurant.delete(restaurantId);
    }
  };
}

/** Number of subscribers for a restaurant (used by tests/diagnostics). */
export function countRealtimeListeners(restaurantId: string): number {
  return listenersByRestaurant.get(restaurantId)?.size ?? 0;
}

/**
 * Build a stable event id for de-duplication. Create/terminal events use
 * identity-based ids (e.g. `evt_order_created_<orderId>`) so a duplicated
 * delivery of the same write collapses into one event.
 */
export function makeEventId(
  type: RealtimeEventType,
  key: string
): string {
  return `evt_${type.toLowerCase().replace(/_/g, "-")}_${key}`;
}

/**
 * Publish an event to subscribers of the matching restaurant only.
 * Never throws — a faulty subscriber or Redis outage must not break business
 * writes.
 */
export function publishRealtime(event: RealtimeEvent): void {
  dispatchLocal(event);
  rememberPublished(event.id);

  void withRedis((redis) => redis.publish(CHANNEL, JSON.stringify(event)));
}

/**
 * Convenience builder: publish a typed event with a stable id.
 */
export function emitRealtime(
  restaurantId: string,
  type: RealtimeEventType,
  key: string,
  data?: Record<string, unknown>
): void {
  sequence += 1;
  publishRealtime({
    id: makeEventId(type, key),
    type,
    restaurantId,
    timestamp: new Date().toISOString(),
    data: {
      ...data,
      // Monotonic sequence helps consumers order events if ever needed.
      seq: sequence,
    },
  });
}
