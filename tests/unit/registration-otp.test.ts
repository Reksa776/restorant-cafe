import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  decryptRegistrationPayload,
  encryptRegistrationPayload,
  generateOtpCode,
  hashOtpCode,
  isSixDigitCode,
  maskOtpIdentifier,
  normalizeOtpIdentifier,
  otpCodeMatches,
} from "@/lib/registration-otp";

// ============================================================
// Registration OTP — pure helpers
//
// Proves the two secrets-at-rest rules without a database:
//   1. only an HMAC of the 6-digit code is stored (never the code), and the
//      comparison is constant-time;
//   2. the pending signup payload (which contains the password) is stored as
//      AES-256-GCM ciphertext that fails closed when tampered with.
// ============================================================

before(() => {
  process.env.REGISTRATION_OTP_SECRET = "unit-test-registration-otp-secret";
});

describe("registration OTP — code generation & hashing", () => {
  it("generates exactly 6 numeric digits", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateOtpCode();
      assert.match(code, /^\d{6}$/);
      assert.equal(code.length, 6);
      assert.ok(Number(code) >= 100_000 && Number(code) <= 999_999);
      assert.equal(isSixDigitCode(code), true);
    }
    assert.equal(isSixDigitCode("12345"), false);
    assert.equal(isSixDigitCode("1234567"), false);
    assert.equal(isSixDigitCode("12345a"), false);
  });

  it("stores a hash, never the code, and binds it to channel + identifier", () => {
    const code = "123456";
    const hash = hashOtpCode({
      identifier: "budi@example.com",
      channel: "EMAIL",
      code,
    });

    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.notEqual(hash, code);
    assert.equal(hash.includes(code), false);
    assert.equal(
      hash,
      hashOtpCode({ identifier: "budi@example.com", channel: "EMAIL", code }),
      "deterministic for the same destination"
    );
    assert.notEqual(
      hash,
      hashOtpCode({ identifier: "budi@example.com", channel: "WHATSAPP", code })
    );
    assert.notEqual(
      hash,
      hashOtpCode({ identifier: "ani@example.com", channel: "EMAIL", code })
    );
  });

  it("accepts only the matching code (constant-time hash compare)", () => {
    const hash = hashOtpCode({
      identifier: "628123456789",
      channel: "WHATSAPP",
      code: "654321",
    });

    assert.equal(
      otpCodeMatches(hash, {
        identifier: "628123456789",
        channel: "WHATSAPP",
        code: "654321",
      }),
      true
    );
    assert.equal(
      otpCodeMatches(hash, {
        identifier: "628123456789",
        channel: "WHATSAPP",
        code: "654322",
      }),
      false
    );
    assert.equal(
      otpCodeMatches(hash, {
        identifier: "628999999999",
        channel: "WHATSAPP",
        code: "654321",
      }),
      false
    );
    // Malformed stored hashes must not throw.
    assert.equal(
      otpCodeMatches("not-hex", {
        identifier: "628123456789",
        channel: "WHATSAPP",
        code: "654321",
      }),
      false
    );
  });
});

describe("registration OTP — pending signup encryption", () => {
  const payload = {
    name: "Budi Santoso",
    restaurantName: "Kafe Budi",
    email: "budi@example.com",
    phone: "628123456789",
    password: "RahasiaSekali-123",
    city: "Bandung",
  };

  it("round-trips the payload without exposing the password or code", () => {
    const envelope = encryptRegistrationPayload(payload);
    const serialized = JSON.stringify(envelope);

    assert.equal(serialized.includes(payload.password), false);
    assert.equal(serialized.includes(payload.email), false);

    const decrypted = decryptRegistrationPayload(envelope);
    assert.deepEqual(decrypted, payload);
  });

  it("rejects a tampered ciphertext or auth tag", () => {
    const envelope = encryptRegistrationPayload(payload);

    const tamperedData = {
      ...envelope,
      data: Buffer.from(
        Buffer.from(envelope.data, "base64").map((byte) => byte ^ 0xff)
      ).toString("base64"),
    };
    assert.equal(decryptRegistrationPayload(tamperedData), null);

    const tamperedTag = {
      ...envelope,
      tag: Buffer.alloc(16).toString("base64"),
    };
    assert.equal(decryptRegistrationPayload(tamperedTag), null);

    assert.equal(decryptRegistrationPayload({ v: 2 }), null);
    assert.equal(decryptRegistrationPayload("plaintext"), null);
    assert.equal(decryptRegistrationPayload(null), null);
  });
});

describe("registration OTP — destination normalization", () => {
  it("normalizes emails and Indonesian WhatsApp numbers", () => {
    assert.equal(
      normalizeOtpIdentifier("EMAIL", "  Budi@Example.COM "),
      "budi@example.com"
    );
    assert.equal(normalizeOtpIdentifier("EMAIL", "bukan-email"), null);

    assert.equal(normalizeOtpIdentifier("WHATSAPP", "081234567890"), "6281234567890");
    assert.equal(normalizeOtpIdentifier("WHATSAPP", "+62 812-3456-7890"), "6281234567890");
    assert.equal(normalizeOtpIdentifier("WHATSAPP", "81234567890"), "6281234567890");
    assert.equal(normalizeOtpIdentifier("WHATSAPP", "12345"), null);
  });

  it("masks the destination shown back to the browser", () => {
    assert.equal(maskOtpIdentifier("EMAIL", "budi@example.com"), "bu**@example.com");
    assert.match(maskOtpIdentifier("WHATSAPP", "6281234567890"), /^6281\*+90$/);
  });
});

describe("registration OTP — policy constants", () => {
  it("keeps the agreed 10-minute validity, 60-second cooldown and 5 attempts", () => {
    assert.equal(OTP_TTL_MS, 10 * 60_000);
    assert.equal(OTP_RESEND_COOLDOWN_MS, 60_000);
    assert.equal(OTP_MAX_ATTEMPTS, 5);
  });
});
