import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  DuitkuProvider,
  callbackSignatureV1,
  callbackSignatureV2,
  createInvoiceSignatureV2,
  resolveDuitkuConfig,
  transactionStatusSignature,
} from "../../src/services/payment/providers/duitku/duitku.provider";
import { resolvePaymentGateway } from "../../src/services/payment/provider-factory";

function withEnv(overrides: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  return Promise.resolve()
    .then(fn)
    .finally(restore);
}

async function withFetch(
  handler: (url: string, init: RequestInit) => Promise<Response>,
  fn: () => Promise<void>
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init ?? {})) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const baseEnv = {
  DUITKU_ENV: "sandbox",
  DUITKU_MERCHANT_CODE: "D0001",
  DUITKU_API_KEY: "secret-key",
  DUITKU_CALLBACK_URL: "https://tersaji.id/api/webhooks/duitku",
  DUITKU_RETURN_URL: "https://tersaji.id/payment/callback",
};

test("resolves sandbox/production Duitku config and env fallbacks", () => {
  return withEnv(
    {
      ...baseEnv,
      DUITKU_CALLBACK_URL: undefined,
      DUITKU_RETURN_URL: undefined,
      NEXT_PUBLIC_APP_URL: "https://tersaji.id/",
    },
    () => {
      const sandbox = resolveDuitkuConfig();
      assert.equal(sandbox.environment, "sandbox");
      assert.equal(
        sandbox.createInvoiceUrl,
        "https://api-sandbox.duitku.com/api/merchant/createInvoice"
      );
      assert.equal(
        sandbox.transactionStatusUrl,
        "https://sandbox.duitku.com/webapi/api/merchant/transactionStatus"
      );
      assert.equal(sandbox.callbackUrl, "https://tersaji.id/api/webhooks/duitku");
      assert.equal(sandbox.returnUrl, "https://tersaji.id/payment/callback");
    }
  );
});

test("selects production endpoints when DUITKU_ENV=production", () => {
  return withEnv({ ...baseEnv, DUITKU_ENV: "production" }, () => {
    const config = resolveDuitkuConfig();
    assert.equal(config.environment, "production");
    assert.equal(
      config.createInvoiceUrl,
      "https://api-prod.duitku.com/api/merchant/createInvoice"
    );
    assert.equal(
      config.transactionStatusUrl,
      "https://passport.duitku.com/webapi/api/merchant/transactionStatus"
    );
  });
});

test("gateway resolver keeps iPaymu when DUITKU_ENV is empty and selects Duitku for sandbox", () => {
  return withEnv(
    { PAYMENT_GATEWAY: undefined, DUITKU_ENV: undefined },
    async () => {
      assert.equal(resolvePaymentGateway(), "ipaymu");
      await withEnv({ DUITKU_ENV: "sandbox" }, () => {
        assert.equal(resolvePaymentGateway(), "duitku");
      });
      await withEnv(
        { DUITKU_ENV: "sandbox", PAYMENT_GATEWAY: "ipaymu" },
        () => {
          assert.equal(resolvePaymentGateway(), "ipaymu");
        }
      );
    }
  );
});

test("createPayment sends POP V2 headers, valid signature and matching item total", async () => {
  return withEnv(baseEnv, async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | null = null;

    await withFetch(
      async (url, init) => {
        capturedUrl = url;
        capturedInit = init;
        return new Response(
          JSON.stringify({
            merchantCode: "D0001",
            reference: "DS123456",
            paymentUrl: "https://sandbox.duitku.com/topup/MD0001DS123456",
            statusCode: "00",
            statusMessage: "SUCCESS",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
      async () => {
        const provider = new DuitkuProvider();
        const result = await provider.createPayment({
          orderId: "order-1",
          orderNumber: "ORD-001",
          amount: 30000,
          customerName: "Budi Santoso",
          customerPhone: "0812-3456-7890",
          customerEmail: "budi@example.com",
          channel: "qris",
          items: [
            { name: "Kopi", quantity: 2, price: 10000 },
            { name: "Roti", quantity: 1, price: 10000 },
          ],
        });

        assert.equal(result.reference, "DS123456");
        assert.equal(
          result.paymentUrl,
          "https://sandbox.duitku.com/topup/MD0001DS123456"
        );
        assert.equal(result.qrImage, null);
        assert.ok(result.expiresAt instanceof Date);
      }
    );

    assert.equal(
      capturedUrl,
      "https://api-sandbox.duitku.com/api/merchant/createInvoice"
    );
    assert.ok(capturedInit);
    const headers = (capturedInit as RequestInit).headers as Record<string, string>;
    const bodyJson = (capturedInit as RequestInit).body as string;
    const parsed = JSON.parse(bodyJson);

    assert.equal(parsed.merchantCode, "D0001");
    assert.equal(parsed.paymentAmount, 30000);
    assert.equal(parsed.merchantOrderId, "ORD-001");
    assert.deepEqual(
      parsed.itemDetails.map((i: { price: number; quantity: number }) => i.price * i.quantity),
      [20000, 10000]
    );
    assert.equal(parsed.customerVaName.length <= 20, true);
    assert.equal(parsed.callbackUrl, "https://tersaji.id/api/webhooks/duitku");
    assert.equal(parsed.returnUrl, "https://tersaji.id/payment/callback");
    assert.equal(headers["x-duitku-merchantcode"], "D0001");
    assert.equal(headers["x-duitku-signature-version"], "2");

    const expectedSignature = crypto
      .createHmac("sha256", "secret-key")
      .update(
        "D0001" +
          headers["x-duitku-timestamp"] +
          crypto.createHash("sha256").update(bodyJson).digest("hex")
      )
      .digest("hex");
    assert.equal(headers["x-duitku-signature"], expectedSignature);
    assert.equal(
      createInvoiceSignatureV2(
        "D0001",
        headers["x-duitku-timestamp"],
        bodyJson,
        "secret-key"
      ),
      expectedSignature
    );
  });
});

test("createPayment falls back to one summary item when item sum differs from amount", async () => {
  return withEnv(baseEnv, async () => {
    const sentBodies: Array<{ itemDetails: Array<{ name: string; price: number; quantity: number }>; paymentAmount: number }> = [];
    await withFetch(
      async (_url, init) => {
        sentBodies.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            reference: "DS9",
            paymentUrl: "https://sandbox.duitku.com/pay/DS9",
            statusCode: "00",
          }),
          { status: 200 }
        );
      },
      async () => {
        const provider = new DuitkuProvider();
        await provider.createPayment({
          orderId: "o",
          orderNumber: "ORD-002",
          amount: 25000,
          customerName: "A",
          customerPhone: "0812",
          customerEmail: "a@example.com",
          items: [{ name: "Kopi", quantity: 2, price: 10000 }],
        });
      }
    );
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].paymentAmount, 25000);
    assert.deepEqual(sentBodies[0].itemDetails, [
      { name: "Pesanan ORD-002", price: 25000, quantity: 1 },
    ]);
  });
});

test("createPayment fails clearly when credentials are missing", async () => {
  return withEnv(
    { ...baseEnv, DUITKU_MERCHANT_CODE: "", DUITKU_API_KEY: "" },
    async () => {
      const provider = new DuitkuProvider();
      await assert.rejects(
        () =>
          provider.createPayment({
            orderId: "o",
            orderNumber: "ORD-003",
            amount: 10000,
            customerName: "A",
            customerPhone: "0812",
            customerEmail: "a@example.com",
            items: [],
          }),
        /DUITKU_MERCHANT_CODE/
      );
    }
  );
});

test("validateWebhook accepts valid V2/V1 signatures and rejects tampering", async () => {
  return withEnv(baseEnv, async () => {
    const provider = new DuitkuProvider();
    const payload: Record<string, unknown> = {
      merchantCode: "D0001",
      amount: "30000",
      merchantOrderId: "ORD-001",
      reference: "DS123456",
      paymentCode: "NQ",
      resultCode: "00",
      publisherOrderId: "PUB-1",
      signature: "",
    };

    // sanity check helper matches manual concatenation (merchantCode + amount
    // + merchantOrderId + reference + paymentCode + resultCode + publisherOrderId)
    assert.equal(
      callbackSignatureV2(payload, "secret-key"),
      crypto
        .createHmac("sha256", "secret-key")
        .update("D000130000ORD-001DS123456NQ00PUB-1")
        .digest("hex")
    );
    payload.signature = callbackSignatureV2(payload, "secret-key");
    assert.equal(await provider.validateWebhook(payload), true);

    payload.signature = callbackSignatureV1(payload, "secret-key");
    assert.equal(await provider.validateWebhook(payload), true);

    payload.signature = callbackSignatureV2({ ...payload, amount: "1" }, "secret-key");
    assert.equal(await provider.validateWebhook(payload), false);

    payload.signature = callbackSignatureV2(payload, "secret-key");
    assert.equal(
      await provider.validateWebhook({ ...payload, merchantCode: "OTHER" }),
      false
    );
  });
});

test("parseWebhookPayload maps resultCode and extracts amount/order", async () => {
  return withEnv(baseEnv, async () => {
    const provider = new DuitkuProvider();
    const paid = await provider.parseWebhookPayload({
      merchantOrderId: "ORD-001",
      amount: "30000",
      resultCode: "00",
    });
    assert.equal(paid.status, "PAID");
    assert.equal(paid.amount, 30000);
    assert.equal(paid.reference, "ORD-001");

    const pending = await provider.parseWebhookPayload({
      merchantOrderId: "ORD-001",
      amount: "30000",
      resultCode: "01",
    });
    assert.equal(pending.status, "PENDING");

    const failed = await provider.parseWebhookPayload({
      merchantOrderId: "ORD-001",
      amount: "30000",
      resultCode: "02",
    });
    assert.equal(failed.status, "FAILED");

    const unknown = await provider.parseWebhookPayload({
      merchantOrderId: "ORD-001",
      amount: "30000",
      resultCode: "99",
    });
    assert.equal(unknown.status, "FAILED");
  });
});

test("checkStatus signs with merchantCode+merchantOrderId and maps status", async () => {
  return withEnv(baseEnv, async () => {
    const sentRequests: Array<{ merchantCode: string; merchantOrderId: string; signature: string }> = [];
    await withFetch(
      async (url, init) => {
        assert.equal(
          url,
          "https://sandbox.duitku.com/webapi/api/merchant/transactionStatus"
        );
        sentRequests.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({
            merchantCode: "D0001",
            amount: "30000",
            merchantOrderId: "ORD-001",
            reference: "DS123456",
            statusCode: "00",
            statusMessage: "SUCCESS",
          }),
          { status: 200 }
        );
      },
      async () => {
        const provider = new DuitkuProvider();
        const status = await provider.checkStatus("ORD-001");
        assert.equal(status.status, "PAID");
        assert.equal(status.amount, 30000);
        assert.equal(status.reference, "DS123456");
      }
    );
    assert.equal(sentRequests.length, 1);
    assert.equal(
      sentRequests[0].signature,
      transactionStatusSignature("D0001", "ORD-001", "secret-key")
    );
  });
});
