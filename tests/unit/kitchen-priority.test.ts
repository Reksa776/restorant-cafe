import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Order } from "@/services/order.service";
import {
  formatWaitDuration,
  kitchenPriorityLabel,
  kitchenStatusAction,
  kitchenWaitLevel,
  selectKitchenPriority,
} from "@/lib/kitchen-priority";

const NOW = Date.parse("2026-12-08T10:00:00.000Z");
const MINUTE = 60_000;

/** Minimal Order row — the selector only reads status + createdAt. */
function order({
  id,
  status,
  minutesAgo,
  orderNumber = id,
}: {
  id: string;
  status: string;
  minutesAgo: number;
  orderNumber?: string;
}): Order {
  return {
    id,
    orderNumber,
    status,
    createdAt: new Date(NOW - minutesAgo * MINUTE).toISOString(),
  } as unknown as Order;
}

describe("KDS priority selection", () => {
  it("picks the earliest createdAt among active orders", () => {
    const priority = selectKitchenPriority(
      [
        order({ id: "new", status: "PENDING", minutesAgo: 2 }),
        order({ id: "oldest", status: "PROCESSING", minutesAgo: 18 }),
        order({ id: "middle", status: "CONFIRMED", minutesAgo: 7 }),
      ],
      NOW
    );

    assert.equal(priority?.order.id, "oldest");
    assert.equal(priority?.elapsedMs, 18 * MINUTE);
  });

  it("ignores READY, COMPLETED and CANCELLED orders", () => {
    const priority = selectKitchenPriority(
      [
        order({ id: "ready", status: "READY", minutesAgo: 40 }),
        order({ id: "done", status: "COMPLETED", minutesAgo: 35 }),
        order({ id: "cancelled", status: "CANCELLED", minutesAgo: 30 }),
        order({ id: "cooking", status: "PROCESSING", minutesAgo: 5 }),
      ],
      NOW
    );

    assert.equal(priority?.order.id, "cooking");
  });

  it("returns null for an empty or non-actionable queue", () => {
    assert.equal(selectKitchenPriority([], NOW), null);
    assert.equal(
      selectKitchenPriority(
        [order({ id: "ready", status: "READY", minutesAgo: 12 })],
        NOW
      ),
      null
    );
  });

  it("labels the head of the queue TERLAMA / LAMA / URGENT", () => {
    assert.equal(kitchenPriorityLabel(kitchenWaitLevel(3 * MINUTE)), "TERLAMA");
    assert.equal(kitchenPriorityLabel(kitchenWaitLevel(15 * MINUTE)), "LAMA");
    assert.equal(kitchenPriorityLabel(kitchenWaitLevel(25 * MINUTE)), "URGENT");

    assert.equal(formatWaitDuration(3 * MINUTE), "3m");
    assert.equal(formatWaitDuration(30_000), "<1m");
    assert.equal(formatWaitDuration(75 * MINUTE), "1h 15m");
  });

  it("uses the same status action as the kanban cards", () => {
    assert.deepEqual(kitchenStatusAction("PENDING"), {
      label: "MULAI",
      targetStatus: "PROCESSING",
      intermediateStatus: "CONFIRMED",
    });
    assert.deepEqual(kitchenStatusAction("CONFIRMED"), {
      label: "MULAI",
      targetStatus: "PROCESSING",
    });
    assert.deepEqual(kitchenStatusAction("PROCESSING"), {
      label: "SIAP",
      targetStatus: "READY",
    });
    assert.equal(kitchenStatusAction("CANCELLED"), null);
  });

  it("exposes the matching action on the selected priority", () => {
    const priority = selectKitchenPriority(
      [order({ id: "p", status: "PROCESSING", minutesAgo: 12 })],
      NOW
    );

    assert.equal(priority?.label, "LAMA");
    assert.equal(priority?.action.label, "SIAP");
    assert.equal(priority?.action.targetStatus, "READY");
  });
});
