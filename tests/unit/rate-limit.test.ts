import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { RateLimitError } from "@/lib/errors";
import {
  assertRateLimit,
  clientIp,
  rateLimitKey,
  resetRateLimitForTests,
} from "@/lib/rate-limit";

describe("rate limiter fallback", () => {
  beforeEach(() => {
    process.env.REDIS_URL = "";
    resetRateLimitForTests();
  });

  it("allows up to the limit and rejects the next request", async () => {
    const key = `test-${Date.now()}`;
    await assertRateLimit(key, 2, 60_000);
    await assertRateLimit(key, 2, 60_000);
    await assert.rejects(
      () => assertRateLimit(key, 2, 60_000),
      (error: unknown) => error instanceof RateLimitError
    );
  });

  it("keeps different keys independent", async () => {
    await assertRateLimit("a", 1, 60_000);
    await assertRateLimit("b", 1, 60_000);
    await assert.rejects(() => assertRateLimit("a", 1, 60_000));
  });

  it("extracts the trusted client IP and builds a namespaced key", () => {
    const request = {
      headers: new Headers({
        "cf-connecting-ip": "198.51.100.7",
        "x-forwarded-for": "203.0.113.9, 10.0.0.1",
      }),
    } as unknown as Request;
    assert.equal(clientIp(request), "198.51.100.7");
    assert.equal(rateLimitKey("login", request), "login:198.51.100.7");
  });
});
