import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  countRealtimeListeners,
  emitRealtime,
  subscribeRealtime,
} from "@/lib/realtime/bus";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";

describe("realtime bus process-local fallback", () => {
  it("delivers an event only to subscribers of the same restaurant", () => {
    process.env.REDIS_URL = "";
    const receivedA: string[] = [];
    const receivedB: string[] = [];

    const offA = subscribeRealtime("resto_a", (event) =>
      receivedA.push(event.id)
    );
    const offB = subscribeRealtime("resto_b", (event) =>
      receivedB.push(event.id)
    );

    assert.equal(countRealtimeListeners("resto_a"), 1);
    emitRealtime("resto_a", REALTIME_EVENT_TYPES.ORDER_CREATED, "order-1", {
      orderId: "order-1",
    });

    assert.equal(receivedA.length, 1);
    assert.match(receivedA[0], /order-created_order-1/);
    assert.equal(receivedB.length, 0);

    offA();
    offB();
    assert.equal(countRealtimeListeners("resto_a"), 0);
    assert.equal(countRealtimeListeners("resto_b"), 0);
  });

  it("never throws when an individual subscriber throws", () => {
    const off = subscribeRealtime("resto_c", () => {
      throw new Error("closed stream");
    });
    assert.doesNotThrow(() =>
      emitRealtime("resto_c", REALTIME_EVENT_TYPES.ORDER_UPDATED, "order-2")
    );
    off();
  });
});
