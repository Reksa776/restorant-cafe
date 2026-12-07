import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { emailService } from "@/services/email/email.service";
import { maskEmailAddress } from "@/services/email/adapters/outbox.adapter";

const ENV_KEYS = [
  "EMAIL_PROVIDER",
  "EMAIL_FROM",
  "EMAIL_OUTBOX_DIR",
  "EMAIL_REPLY_TO",
  "RESEND_API_KEY",
  "SMTP_HOST",
] as const;

let dir = "";
const saved = new Map<string, string | undefined>();

before(async () => {
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  dir = await mkdtemp(path.join(os.tmpdir(), "resto-email-"));
  process.env.EMAIL_PROVIDER = "outbox";
  process.env.EMAIL_FROM = "RestoPOS <no-reply@example.com>";
  process.env.EMAIL_OUTBOX_DIR = dir;
});

after(async () => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(dir, { recursive: true, force: true });
});

describe("email service outbox fallback", () => {
  it("reports queued, not delivered, when no provider is configured", async () => {
    const result = await emailService.send({
      to: "owner@toko.test",
      subject: "Halo",
      html: "<p>Halo</p>",
      text: "Halo",
    });

    assert.equal(result.delivered, false);
    assert.equal(result.queued, true);
    assert.equal(result.provider, "outbox");
    assert.ok(result.outboxPath);

    const files = await readdir(dir);
    assert.ok(files.some((file) => file.endsWith(".json")));
    const json = JSON.parse(
      await readFile(result.outboxPath as string, "utf8")
    ) as { subject: string; note: string };
    assert.equal(json.subject, "Halo");
    assert.match(json.note, /OUTBOX/);
  });

  it("falls back to the outbox when a configured provider rejects the message", async () => {
    process.env.EMAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "test-key";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: "invalid key" }), {
        status: 401,
      })) as typeof fetch;

    try {
      const result = await emailService.send({
        to: "owner@toko.test",
        subject: "Gagal kirim",
        html: "<p>Gagal</p>",
      });
      assert.equal(result.delivered, false);
      assert.equal(result.queued, true);
      assert.equal(result.provider, "outbox");
      assert.match(result.error || "", /resend:/);
    } finally {
      globalThis.fetch = originalFetch;
      process.env.EMAIL_PROVIDER = "outbox";
      delete process.env.RESEND_API_KEY;
    }
  });

  it("masks recipients in logs", () => {
    assert.equal(maskEmailAddress("owner@toko.test"), "ow***@toko.test");
    assert.equal(maskEmailAddress("no-at-sign"), "***");
  });
});
