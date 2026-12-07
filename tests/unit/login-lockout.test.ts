import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  beginLoginAttempt,
  clearLoginFailures,
  loginThrottleConfig,
  loginThrottleKeys,
  recordLoginFailure,
  resetLoginThrottle,
  type LoginThrottleConfig,
} from "@/lib/login-rate-limit";

const CONFIG: LoginThrottleConfig = {
  ipMaxAttempts: 100,
  accountMaxFailures: 3,
  windowMs: 60_000,
  lockoutMs: 60_000,
};

function headers(ip: string): Headers {
  return new Headers({ "x-forwarded-for": ip });
}

describe("login throttle", () => {
  beforeEach(() => resetLoginThrottle());

  it("locks a host+email after repeated failures and blocks further attempts", async () => {
    const keys = loginThrottleKeys(
      headers("203.0.113.10"),
      "owner@toko.test",
      "toko.example.com"
    );

    for (let i = 0; i < 3; i += 1) {
      const begin = await beginLoginAttempt(keys, CONFIG, 1_000);
      assert.equal(begin.allowed, true);
      const failure = await recordLoginFailure(keys, CONFIG, 1_000 + i);
      assert.equal(failure.allowed, i < 2);
    }

    const blocked = await beginLoginAttempt(keys, CONFIG, 2_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.reason, "ACCOUNT_LOCKED");
    assert.ok(blocked.retryAfterSeconds > 0);
  });

  it("uses the same failure path for an unknown email (no enumeration)", async () => {
    const keys = loginThrottleKeys(
      headers("203.0.113.11"),
      "nobody@toko.test",
      "toko.example.com"
    );
    for (let i = 0; i < 2; i += 1) {
      await beginLoginAttempt(keys, CONFIG, 1_000);
      await recordLoginFailure(keys, CONFIG, 1_000);
    }
    const third = await recordLoginFailure(keys, CONFIG, 1_000);
    assert.equal(third.allowed, false);
    assert.equal(third.reason, "ACCOUNT_LOCKED");
  });

  it("allows a retry after the lockout expires", async () => {
    const keys = loginThrottleKeys(
      headers("203.0.113.12"),
      "owner@toko.test",
      "toko.example.com"
    );
    for (let i = 0; i < 3; i += 1) {
      await beginLoginAttempt(keys, CONFIG, 1_000);
      await recordLoginFailure(keys, CONFIG, 1_000);
    }
    const later = await beginLoginAttempt(keys, CONFIG, 1_000 + 61_000);
    assert.equal(later.allowed, true);
    assert.equal(later.reason, null);
  });

  it("caps total attempts per IP across different emails", async () => {
    const config: LoginThrottleConfig = { ...CONFIG, ipMaxAttempts: 2 };
    const ip = headers("203.0.113.13");
    const first = loginThrottleKeys(ip, "a@toko.test", "toko.example.com");
    const second = loginThrottleKeys(ip, "b@toko.test", "toko.example.com");

    assert.equal((await beginLoginAttempt(first, config, 1_000)).allowed, true);
    assert.equal((await beginLoginAttempt(second, config, 1_000)).allowed, true);
    const blocked = await beginLoginAttempt(second, config, 1_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.reason, "IP_RATE_LIMIT");
  });

  it("clears the account failure streak after a successful sign-in", async () => {
    const keys = loginThrottleKeys(
      headers("203.0.113.14"),
      "owner@toko.test",
      "toko.example.com"
    );
    for (let i = 0; i < 2; i += 1) {
      await beginLoginAttempt(keys, CONFIG, 1_000);
      await recordLoginFailure(keys, CONFIG, 1_000);
    }
    await clearLoginFailures(keys);
    const next = await beginLoginAttempt(keys, CONFIG, 1_001);
    assert.equal(next.allowed, true);
    const failure = await recordLoginFailure(keys, CONFIG, 1_001);
    assert.equal(failure.allowed, true);
  });

  it("reads overrides from env with sane bounds", () => {
    const saved = {
      LOGIN_MAX_FAILURES: process.env.LOGIN_MAX_FAILURES,
      LOGIN_LOCKOUT_SECONDS: process.env.LOGIN_LOCKOUT_SECONDS,
    };
    process.env.LOGIN_MAX_FAILURES = "7";
    process.env.LOGIN_LOCKOUT_SECONDS = "120";
    try {
      const config = loginThrottleConfig();
      assert.equal(config.accountMaxFailures, 7);
      assert.equal(config.lockoutMs, 120_000);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
