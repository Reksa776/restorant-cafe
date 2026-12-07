import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkDatabaseHealth } from "@/services/health/health.service";

describe("database health probe", () => {
  it("reports ok for a successful query", async () => {
    const result = await checkDatabaseHealth(100, async () => [{ "1": 1 }]);
    assert.equal(result.ok, true);
    assert.ok(result.latencyMs >= 0);
  });

  it("reports failure when the query rejects", async () => {
    const result = await checkDatabaseHealth(100, async () => {
      throw new Error("connection refused");
    });
    assert.equal(result.ok, false);
  });

  it("times out instead of hanging the health endpoint", async () => {
    const result = await checkDatabaseHealth(
      20,
      () => new Promise(() => undefined)
    );
    assert.equal(result.ok, false);
  });
});
