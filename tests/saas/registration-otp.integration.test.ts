import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  requestRegistrationOtp,
  verifyRegistrationOtp,
  type RequestRegistrationOtpInput,
} from "@/services/registration/registration-otp.service";
import { setOtpDeliveryOverrideForTests } from "@/services/registration/otp-delivery";

// ============================================================
// REGISTRATION OTP — integration (real rows, real transaction)
//
// Proves:
//   1. request stores only the HMAC of the code (+ encrypted payload), refuses
//      a resend on the same channel within 60s (429), and never returns the code;
//   2. a valid code creates Restaurant + Branch PUSAT + ADMIN User, marks the
//      code consumed, and can never be replayed;
//   3. 5 wrong guesses burn the code, and an expired code is rejected (400);
//   4. an email that already belongs to an account is refused with 409;
//   5. the WhatsApp channel stores a normalized `628…` identifier and creates
//      the account without marking the email verified;
//   6. switching channel is possible immediately (per-channel cooldown).
// ============================================================

const tag = `Otp${Date.now()}`;
const createdRestaurantIds: string[] = [];
/** Every OTP destination this suite touches — cleanup is scoped to these. */
const otpIdentifiers: string[] = [];

/** Every code the delivery layer was asked to send (stubbed — no SMTP/WA). */
const outbox: Array<{ channel: "EMAIL" | "WHATSAPP"; to: string; code: string }> =
  [];

function emailFor(suffix: string): string {
  const value = `otp-${tag}-${suffix}@test.local`.toLowerCase();
  otpIdentifiers.push(value);
  return value;
}

function phoneFor(offset: number): string {
  const tail = String(Date.now() + offset).slice(-8).padStart(8, "0");
  const value = `62812${tail}`;
  otpIdentifiers.push(value);
  return value;
}

function lastCodeFor(to: string): string {
  const entry = [...outbox].reverse().find((item) => item.to === to);
  assert.ok(entry, `no code was delivered to ${to}`);
  return entry.code;
}

function rowFor(identifier: string, channel: "EMAIL" | "WHATSAPP" = "EMAIL") {
  return prisma.registrationOtp.findFirst({
    where: { identifier, channel },
    orderBy: { createdAt: "desc" },
  });
}

function baseInput(
  overrides: Partial<RequestRegistrationOtpInput> = {}
): RequestRegistrationOtpInput {
  return {
    name: "Budi Santoso",
    restaurantName: `${tag} Kafe`,
    email: emailFor("utama"),
    phone: phoneFor(0),
    password: "RahasiaAwal-123",
    channel: "EMAIL",
    city: "Bandung",
    ...overrides,
  };
}

before(() => {
  // Stub both channels: no SMTP connection and no WhatsApp socket in tests.
  // The service still stores only the hash — the captured code exists purely
  // in this process to simulate what the user received.
  setOtpDeliveryOverrideForTests({
    EMAIL: async (message) => {
      outbox.push({ channel: "EMAIL", to: message.to, code: message.code });
      return { delivered: true, queued: false, provider: "test" };
    },
    WHATSAPP: async (message) => {
      outbox.push({ channel: "WHATSAPP", to: message.to, code: message.code });
      return { delivered: true, queued: false, provider: "test" };
    },
  });
});

after(async () => {
  setOtpDeliveryOverrideForTests(null);

  const restaurants = createdRestaurantIds.filter(Boolean);
  if (restaurants.length > 0) {
    const users = await prisma.user.findMany({
      where: { restaurantId: { in: restaurants } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);

    await prisma.platformAuditLog.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.auditLog.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.userBranch.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.expenseCategory.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.restaurantSubscription.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.restaurantSettings.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.restaurantWallet.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.branch.deleteMany({
      where: { restaurantId: { in: restaurants } },
    });
    await prisma.restaurant.deleteMany({ where: { id: { in: restaurants } } });
  }

  // OTP rows carry no restaurant relation — remove exactly the destinations
  // this suite generated (never another suite's rows).
  await prisma.registrationOtp.deleteMany({
    where: { identifier: { in: [...new Set(otpIdentifiers)] } },
  });

  await prisma.$disconnect();
});

describe("Registration OTP — request + verify", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(tag.length > 0);
  });

  it("stores only a hash, encrypts the payload and enforces the 60s cooldown", async () => {
    const input = baseInput();
    const result = await requestRegistrationOtp(input);
    const code = lastCodeFor(input.email);

    assert.equal(result.channel, "EMAIL");
    assert.equal(result.delivery, "sent");
    assert.equal(result.resendAfterSeconds, 60);
    assert.match(result.identifier, /@test\.local$/);
    assert.ok(result.identifier.includes("*"), "destination must be masked");
    assert.equal(
      JSON.stringify(result).includes(code),
      false,
      "the API response must never contain the OTP code"
    );

    const row = await rowFor(input.email);
    assert.ok(row, "an OTP row must exist");
    assert.match(row.codeHash, /^[a-f0-9]{64}$/);
    assert.notEqual(row.codeHash, code);
    assert.equal(row.consumedAt, null);
    assert.equal(row.attempts, 0);
    assert.ok(
      row.expiresAt.getTime() - row.createdAt.getTime() >= 9 * 60_000,
      "the code must be valid for ~10 minutes"
    );

    const stored = JSON.stringify(row.payloadJson);
    assert.equal(stored.includes(code), false, "no plaintext code in payload");
    assert.equal(
      stored.includes(input.password),
      false,
      "the signup password must never be stored in plaintext"
    );

    // Same channel, inside the cooldown window → 429 and NO second email.
    const emailsBefore = outbox.filter((item) => item.to === input.email).length;
    await assert.rejects(
      () =>
        requestRegistrationOtp(
          baseInput({ restaurantName: `${tag} Kafe Duplikat` })
        ),
      (error: unknown) => (error as { code?: string }).code === "RATE_LIMITED"
    );
    assert.equal(
      outbox.filter((item) => item.to === input.email).length,
      emailsBefore,
      "a cooldown rejection must not send another code"
    );
  });

  it("creates the tenant + owner account once and burns the code", async () => {
    const email = emailFor("utama");
    const code = lastCodeFor(email);

    const verified = await verifyRegistrationOtp({
      identifier: email,
      channel: "EMAIL",
      code,
    });

    createdRestaurantIds.push(verified.restaurant.id);
    assert.equal(verified.restaurant.name, `${tag} Kafe`);
    assert.ok(verified.restaurant.slug);
    assert.equal(verified.branch.code, "PUSAT");
    assert.equal(verified.branch.name, "Cabang Pusat");
    assert.equal(verified.emailVerified, true);
    assert.equal(verified.session.email, email);
    assert.equal(verified.session.password, "RahasiaAwal-123");

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.equal(user.role, "ADMIN");
    assert.equal(user.restaurantId, verified.restaurant.id);
    assert.equal(user.isActive, true);
    assert.ok(user.emailVerifiedAt, "EMAIL verification proves the address");
    assert.equal(
      await bcrypt.compare("RahasiaAwal-123", user.password),
      true,
      "bcrypt hash of the password captured at request time"
    );

    const subscription = await prisma.restaurantSubscription.findUnique({
      where: { restaurantId: verified.restaurant.id },
    });
    assert.ok(subscription, "a STARTER trial must exist");
    assert.equal(subscription.planCode, "STARTER");
    assert.equal(subscription.status, "TRIAL");

    const row = await rowFor(email);
    assert.ok(row?.consumedAt, "the code must be marked consumed");

    // Replay of the same code must fail — no second tenant.
    await assert.rejects(
      () => verifyRegistrationOtp({ identifier: email, channel: "EMAIL", code }),
      (error: unknown) => (error as { statusCode?: number }).statusCode === 400
    );
    assert.equal(
      await prisma.restaurant.count({ where: { name: `${tag} Kafe` } }),
      1
    );
  });

  it("refuses an email that already belongs to an account with 409", async () => {
    await assert.rejects(
      () =>
        requestRegistrationOtp(
          baseInput({
            email: emailFor("utama"),
            phone: phoneFor(1),
            channel: "EMAIL",
          })
        ),
      (error: unknown) => (error as { code?: string }).code === "CONFLICT"
    );
  });

  it("locks the code after 5 wrong guesses", async () => {
    const input = baseInput({
      email: emailFor("salah"),
      phone: phoneFor(2),
      restaurantName: `${tag} Kafe Salah`,
    });
    await requestRegistrationOtp(input);
    const correct = lastCodeFor(input.email);
    const wrong = correct === "000000" ? "111111" : "000000";

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await assert.rejects(
        () =>
          verifyRegistrationOtp({
            identifier: input.email,
            channel: "EMAIL",
            code: wrong,
          }),
        (error: unknown) => (error as { statusCode?: number }).statusCode === 400
      );
    }

    const burned = await rowFor(input.email);
    assert.equal(burned?.attempts, 5);
    assert.ok(burned?.consumedAt, "a burned code is consumed");

    // Even the CORRECT code is now rejected.
    await assert.rejects(
      () =>
        verifyRegistrationOtp({
          identifier: input.email,
          channel: "EMAIL",
          code: correct,
        }),
      (error: unknown) => (error as { statusCode?: number }).statusCode === 400
    );
    assert.equal(
      await prisma.user.count({ where: { email: input.email } }),
      0,
      "no account is created from a locked code"
    );
  });

  it("rejects an expired code with 400", async () => {
    const identifier = emailFor("kedaluwarsa");
    await prisma.registrationOtp.create({
      data: {
        identifier,
        channel: "EMAIL",
        codeHash: "a".repeat(64),
        payloadJson: {},
        attempts: 0,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    await assert.rejects(
      () =>
        verifyRegistrationOtp({
          identifier,
          channel: "EMAIL",
          code: "123456",
        }),
      (error: unknown) => (error as { statusCode?: number }).statusCode === 400
    );

    const row = await rowFor(identifier);
    assert.ok(row?.consumedAt, "an expired code is retired");
  });

  it("supports WhatsApp signup with a normalized 628… identifier", async () => {
    const phone = phoneFor(3);
    const email = emailFor("wa");
    const input = baseInput({
      email,
      phone,
      channel: "WHATSAPP",
      restaurantName: `${tag} Kafe WA`,
    });

    const requested = await requestRegistrationOtp(input);
    assert.equal(requested.channel, "WHATSAPP");
    assert.equal(requested.delivery, "sent");

    const identifier = phone;
    const row = await rowFor(identifier, "WHATSAPP");
    assert.ok(row, "WhatsApp OTP row must use the 628… number");
    assert.match(row.identifier, /^628\d{8,10}$/);
    assert.equal(row.identifier.startsWith("0"), false);

    const code = lastCodeFor(identifier);
    const verified = await verifyRegistrationOtp({
      identifier,
      channel: "WHATSAPP",
      code,
    });
    createdRestaurantIds.push(verified.restaurant.id);

    assert.equal(verified.emailVerified, false, "WhatsApp does not prove email");
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.equal(user.phone, identifier);
    assert.equal(user.emailVerifiedAt, null);
  });

  it("allows switching channel immediately without re-typing the form", async () => {
    const email = emailFor("ganti");
    const phone = phoneFor(4);
    const input = baseInput({
      email,
      phone,
      restaurantName: `${tag} Kafe Ganti Channel`,
    });

    const emailRequest = await requestRegistrationOtp(input);
    assert.equal(emailRequest.channel, "EMAIL");

    // The destination for WHATSAPP is the phone, so the email cooldown does not
    // block a channel switch — the user can move to WhatsApp right away.
    const waRequest = await requestRegistrationOtp({
      ...input,
      channel: "WHATSAPP",
    });
    assert.equal(waRequest.channel, "WHATSAPP");
    assert.equal(waRequest.delivery, "sent");

    assert.ok(await rowFor(email, "EMAIL"));
    assert.ok(await rowFor(phone, "WHATSAPP"));
  });
});
