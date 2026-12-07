import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createSaasPayment,
  IpaymuConfigError,
  isMockBillingExplicitlyAllowed,
  isSaasPaymentMockMode,
  resolveSaasIpaymuConfig,
} from "@/services/billing/saas-payment";
import {
  evaluateMockBillingAccess,
  extractWebhookAmount,
  paidAmountMatches,
} from "@/lib/saas-billing-policy";
import {
  decideSubscriptionLifecycle,
  evaluateSubscriptionUsability,
} from "@/lib/subscription-policy";
import { isEmailVerificationRequired } from "@/lib/email-verification-policy";

const KEYS = [
  "IPAYMU_ENV",
  "IPAYMU_ENVIRONMENT",
  "IPAYMU_VA",
  "IPAYMU_API_KEY",
  "IPAYMU_PRODUCTION_VA",
  "IPAYMU_PRODUCTION_API_KEY",
  "IPAYMU_SANDBOX_VA",
  "IPAYMU_SANDBOX_API_KEY",
  "IPAYMU_PRODUCTION_BASE_URL",
  "IPAYMU_SANDBOX_BASE_URL",
  "IPAYMU_BASE_URL",
  "SAAS_ALLOW_MOCK_BILLING",
  "SAAS_ALLOW_PRODUCTION_SIMULATION",
  "EMAIL_VERIFICATION_ENFORCE",
  "EMAIL_VERIFICATION_REQUIRE_AFTER",
  "EMAIL_VERIFICATION_GRACE_DAYS",
] as const;

function withEnv(
  values: Partial<Record<(typeof KEYS)[number], string | undefined>>,
  fn: () => void | Promise<void>
): void | Promise<void> {
  const saved = new Map<string, string | undefined>();
  for (const key of KEYS) saved.set(key, process.env[key]);
  for (const key of KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) process.env[key] = value;
  }
  const restore = () => {
    for (const key of KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    const result = fn();
    if (result instanceof Promise) return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

describe("iPaymu SaaS credential selection", () => {
  it("uses sandbox-specific credentials and falls back to legacy keys", () =>
    withEnv(
      {
        IPAYMU_ENV: "sandbox",
        IPAYMU_SANDBOX_VA: "sandbox-va",
        IPAYMU_SANDBOX_API_KEY: "sandbox-key",
        IPAYMU_PRODUCTION_VA: "live-va",
        IPAYMU_PRODUCTION_API_KEY: "live-key",
      },
      () => {
        const config = resolveSaasIpaymuConfig();
        assert.equal(config.environment, "sandbox");
        assert.equal(config.va, "sandbox-va");
        assert.equal(config.apiKey, "sandbox-key");
        assert.match(config.baseUrl, /sandbox\.ipaymu\.com/);
      }
    ));

  it("uses production credentials and the live base URL", () =>
    withEnv(
      {
        IPAYMU_ENV: "production",
        IPAYMU_PRODUCTION_VA: "live-va",
        IPAYMU_PRODUCTION_API_KEY: "live-key",
        IPAYMU_SANDBOX_VA: "sandbox-va",
        IPAYMU_SANDBOX_API_KEY: "sandbox-key",
      },
      () => {
        const config = resolveSaasIpaymuConfig();
        assert.equal(config.environment, "production");
        assert.equal(config.va, "live-va");
        assert.equal(config.apiKey, "live-key");
        assert.match(config.baseUrl, /my\.ipaymu\.com/);
      }
    ));

  it("falls back to IPAYMU_VA / IPAYMU_API_KEY when mode-specific keys are absent", () =>
    withEnv(
      {
        IPAYMU_ENV: "sandbox",
        IPAYMU_VA: "legacy-va",
        IPAYMU_API_KEY: "legacy-key",
      },
      () => {
        const config = resolveSaasIpaymuConfig();
        assert.equal(config.va, "legacy-va");
        assert.equal(config.apiKey, "legacy-key");
      }
    ));

  it("rejects an unknown IPAYMU_ENV instead of silently choosing sandbox", () =>
    withEnv({ IPAYMU_ENV: "prod" }, () => {
      assert.throws(() => resolveSaasIpaymuConfig(), IpaymuConfigError);
    }));

  it("never reports mock mode in production", () =>
    withEnv({ IPAYMU_ENV: "production" }, () => {
      assert.equal(isSaasPaymentMockMode(), false);
    }));

  it("throws a clear configuration error in production without credentials", () =>
    withEnv({ IPAYMU_ENV: "production" }, async () => {
      await assert.rejects(
        () =>
          createSaasPayment({
            invoiceNumber: "INV-TEST",
            amount: 1000,
            description: "Test",
            customerName: "Test",
            customerEmail: "test@example.com",
            customerPhone: "0812",
          }),
        (error: unknown) =>
          error instanceof IpaymuConfigError &&
          error.code === "IPAYMU_CONFIG_INVALID"
      );
    }));

  it("still allows explicit mock mode in sandbox without credentials", () =>
    withEnv({ IPAYMU_ENV: "sandbox" }, async () => {
      assert.equal(isSaasPaymentMockMode(), true);
      const payment = await createSaasPayment({
        invoiceNumber: "INV-MOCK",
        amount: 1000,
        description: "Test",
        customerName: "Test",
        customerEmail: "test@example.com",
        customerPhone: "0812",
      });
      assert.equal(payment.mode, "MOCK");
      assert.match(payment.externalRef, /^MOCK-/);
    }));
});

describe("SaaS mock settlement gate", () => {
  it("is disabled unless the explicit flag is true", () =>
    withEnv({}, () => {
      assert.equal(isMockBillingExplicitlyAllowed(), false);
      assert.equal(
        evaluateMockBillingAccess({
          allowMock: false,
          production: false,
          productionGateway: false,
          productionOverride: false,
        }).reason,
        "FLAG_DISABLED"
      );
    }));

  it("requires the production override for a live gateway", () =>
    withEnv({ SAAS_ALLOW_MOCK_BILLING: "true" }, () => {
      const denied = evaluateMockBillingAccess({
        allowMock: true,
        production: true,
        productionGateway: true,
        productionOverride: false,
      });
      assert.equal(denied.allowed, false);
      assert.equal(denied.reason, "PRODUCTION_OVERRIDE_REQUIRED");

      const allowed = evaluateMockBillingAccess({
        allowMock: true,
        production: true,
        productionGateway: true,
        productionOverride: true,
      });
      assert.equal(allowed.allowed, true);
      assert.equal(allowed.requiresPlatformOwner, true);
    }));

  it("allows staging (production NODE_ENV + sandbox gateway) with the flag", () => {
    const access = evaluateMockBillingAccess({
      allowMock: true,
      production: true,
      productionGateway: false,
      productionOverride: false,
    });
    assert.equal(access.allowed, true);
    assert.equal(access.requiresPlatformOwner, false);
  });
});

describe("webhook amount verification", () => {
  it("reads amount/Total and nested Data shapes", () => {
    assert.equal(extractWebhookAmount({ amount: "100000.00" }), 100000);
    assert.equal(extractWebhookAmount({ Total: "Rp100.000" }), 100000);
    assert.equal(
      extractWebhookAmount({ Data: { amount: 250000, status: "SUCCESS" } }),
      250000
    );
    assert.equal(extractWebhookAmount({ status: "SUCCESS" }), null);
  });

  it("rejects a mismatch, a missing amount, and accepts the exact amount", () => {
    assert.equal(paidAmountMatches(100000, 99999), false);
    assert.equal(paidAmountMatches(100000, null), false);
    assert.equal(paidAmountMatches(100000, 100000.4), true);
    assert.equal(paidAmountMatches(100000, 100000), true);
  });
});

describe("subscription grace and downgrade policy", () => {
  const now = new Date("2026-12-06T12:00:00.000Z");
  const day = 86_400_000;

  it("keeps an active subscription usable", () => {
    const result = evaluateSubscriptionUsability(
      { status: "ACTIVE", currentPeriodEnd: new Date(now.getTime() + day) },
      now,
      3
    );
    assert.equal(result.usable, true);
    assert.equal(result.reason, "OK");
    assert.equal(result.inGrace, false);
  });

  it("keeps access during grace and flags it", () => {
    const result = evaluateSubscriptionUsability(
      { status: "ACTIVE", currentPeriodEnd: new Date(now.getTime() - day) },
      now,
      3
    );
    assert.equal(result.usable, true);
    assert.equal(result.reason, "GRACE");
    assert.equal(result.inGrace, true);
  });

  it("locks after the grace window", () => {
    const result = evaluateSubscriptionUsability(
      { status: "ACTIVE", currentPeriodEnd: new Date(now.getTime() - 4 * day) },
      now,
      3
    );
    assert.equal(result.usable, false);
    assert.equal(result.reason, "PERIOD_ENDED");
  });

  it("rejects EXPIRED immediately", () => {
    const result = evaluateSubscriptionUsability(
      { status: "EXPIRED", currentPeriodEnd: new Date(now.getTime() + day) },
      now,
      3
    );
    assert.equal(result.usable, false);
  });

  it("moves to PAST_DUE inside grace and DOWNGRADE afterwards", () => {
    assert.equal(
      decideSubscriptionLifecycle(
        {
          status: "ACTIVE",
          planCode: "PRO",
          currentPeriodEnd: new Date(now.getTime() - day),
        },
        now,
        3
      ),
      "PAST_DUE"
    );
    assert.equal(
      decideSubscriptionLifecycle(
        {
          status: "PAST_DUE",
          planCode: "PRO",
          currentPeriodEnd: new Date(now.getTime() - 4 * day),
        },
        now,
        3
      ),
      "DOWNGRADE"
    );
    assert.equal(
      decideSubscriptionLifecycle(
        {
          status: "EXPIRED",
          planCode: "STARTER",
          currentPeriodEnd: new Date(now.getTime() - 30 * day),
        },
        now,
        3
      ),
      "NONE"
    );
  });
});

describe("owner email verification policy", () => {
  const now = new Date("2026-12-06T12:00:00.000Z");
  const cutoff = new Date("2026-12-01T00:00:00.000Z");

  it("is off by default", () =>
    withEnv({}, () => {
      assert.equal(
        isEmailVerificationRequired(
          { createdAt: new Date("2026-12-02T00:00:00.000Z"), emailVerifiedAt: null },
          now
        ),
        false
      );
    }));

  it("always exempts accounts created before the cutoff", () =>
    withEnv(
      {
        EMAIL_VERIFICATION_ENFORCE: "true",
        EMAIL_VERIFICATION_REQUIRE_AFTER: cutoff.toISOString(),
        EMAIL_VERIFICATION_GRACE_DAYS: "7",
      },
      () => {
        assert.equal(
          isEmailVerificationRequired(
            {
              createdAt: new Date("2026-11-01T00:00:00.000Z"),
              emailVerifiedAt: null,
            },
            now
          ),
          false
        );
      }
    ));

  it("gives new accounts a grace period before requiring verification", () =>
    withEnv(
      {
        EMAIL_VERIFICATION_ENFORCE: "true",
        EMAIL_VERIFICATION_REQUIRE_AFTER: cutoff.toISOString(),
        EMAIL_VERIFICATION_GRACE_DAYS: "7",
      },
      () => {
        const createdAt = new Date("2026-12-02T00:00:00.000Z");
        assert.equal(
          isEmailVerificationRequired({ createdAt, emailVerifiedAt: null }, now),
          false
        );
        assert.equal(
          isEmailVerificationRequired(
            { createdAt, emailVerifiedAt: null },
            new Date("2026-12-10T00:00:00.000Z")
          ),
          true
        );
      }
    ));
});
