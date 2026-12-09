import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  RateLimitError,
  ValidationError,
} from "@/lib/errors";
import {
  OTP_MAX_ATTEMPTS,
  OTP_MAX_REQUESTS_PER_HOUR,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  decryptRegistrationPayload,
  encryptRegistrationPayload,
  generateOtpCode,
  hashOtpCode,
  isOtpSecretConfigured,
  isSixDigitCode,
  maskOtpIdentifier,
  normalizeOtpIdentifier,
  otpCodeMatches,
  type OtpChannel,
  type RegistrationPayload,
} from "@/lib/registration-otp";
import { auditService } from "@/services/audit/audit.service";
import {
  createTenantInTransaction,
  isUniqueSlugViolation,
  loadRegistrationPolicy,
  type CreatedTenant,
} from "./merchant-registration.service";
import {
  deliverRegistrationOtp,
  type OtpDeliveryResult,
} from "./otp-delivery";

// ============================================================
// REGISTRATION OTP — request + verify
//
// STEP 1 (request): validate the signup, refuse a duplicate email (409), apply
// per-(identifier, channel) resend cooldown + per-identifier hourly cap, then
// store ONLY the HMAC of a fresh 6-digit code and the AES-256-GCM encrypted
// signup payload, and send the code over the chosen channel. The code is never
// stored plaintext, logged, or returned by the API.
//
// STEP 2 (verify): the newest unconsumed code for that destination is checked
// (expiry, single use, ≤5 wrong guesses, constant-time hash compare). On
// success a SINGLE transaction claims the code and creates the tenant + owner
// account through the same shared creation path the direct signup uses.
// ============================================================

const OTP_EXPIRES_MINUTES = Math.round(OTP_TTL_MS / 60_000);

export interface RequestRegistrationOtpInput {
  name: string;
  restaurantName: string;
  branchName?: string;
  email: string;
  phone: string;
  password: string;
  channel: OtpChannel;
  address?: string;
  city?: string;
  businessType?: string;
  referralSource?: string;
}

export interface RequestRegistrationOtpResult {
  channel: OtpChannel;
  /** Masked destination: `bu***@example.com` / `6281***89`. */
  identifier: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  /** `queued` means no real provider was configured (development outbox). */
  delivery: "sent" | "queued";
}

function assertOtpAvailable(): void {
  if (!isOtpSecretConfigured() && process.env.NODE_ENV === "production") {
    throw new AppError(
      "Verifikasi OTP belum dikonfigurasi di server. Hubungi pengelola aplikasi.",
      503,
      "OTP_NOT_CONFIGURED"
    );
  }
}

function destinationFor(input: {
  channel: OtpChannel;
  email: string;
  phone: string;
}): string {
  const identifier = normalizeOtpIdentifier(
    input.channel,
    input.channel === "EMAIL" ? input.email : input.phone
  );
  if (!identifier) {
    throw new ValidationError(
      input.channel === "EMAIL"
        ? "Email tidak valid untuk menerima kode verifikasi."
        : "Nomor WhatsApp tidak valid. Gunakan format Indonesia, mis. 081234567890."
    );
  }
  return identifier;
}

export async function requestRegistrationOtp(
  input: RequestRegistrationOtpInput
): Promise<RequestRegistrationOtpResult> {
  assertOtpAvailable();

  const email = input.email.trim().toLowerCase();
  const phone = normalizeOtpIdentifier("WHATSAPP", input.phone);
  if (!phone) {
    throw new ValidationError(
      "Nomor WhatsApp tidak valid. Gunakan format Indonesia, mis. 081234567890."
    );
  }

  const identifier = destinationFor({ channel: input.channel, email, phone });

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    throw new ConflictError(
      "Email sudah terdaftar. Silakan masuk atau gunakan email lain."
    );
  }

  const policy = await loadRegistrationPolicy();
  if (!policy.open) {
    throw new ForbiddenError(
      "Pendaftaran toko baru sedang ditutup. Silakan hubungi Pengelola Aplikasi."
    );
  }

  const now = new Date();

  // Cooldown is per (identifier, channel): switching channel stays possible
  // immediately (e.g. the WhatsApp code never arrived), while hammering the
  // same channel is blocked for 60 seconds.
  const lastOnChannel = await prisma.registrationOtp.findFirst({
    where: { identifier, channel: input.channel },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (lastOnChannel) {
    const elapsed = now.getTime() - lastOnChannel.createdAt.getTime();
    if (elapsed < OTP_RESEND_COOLDOWN_MS) {
      const wait = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000));
      throw new RateLimitError(
        `Tunggu ${wait} detik sebelum meminta kode baru di channel yang sama.`
      );
    }
  }

  // Hourly cap across BOTH channels for this identifier.
  const hourlyCount = await prisma.registrationOtp.count({
    where: {
      identifier,
      createdAt: { gte: new Date(now.getTime() - 60 * 60_000) },
    },
  });
  if (hourlyCount >= OTP_MAX_REQUESTS_PER_HOUR) {
    throw new RateLimitError(
      "Terlalu banyak permintaan kode verifikasi. Coba lagi dalam 1 jam."
    );
  }

  const code = generateOtpCode();
  const codeHash = hashOtpCode({ identifier, channel: input.channel, code });
  const payload: RegistrationPayload = {
    name: input.name.trim(),
    restaurantName: input.restaurantName.trim(),
    branchName: input.branchName?.trim() || undefined,
    email,
    phone,
    password: input.password,
    address: input.address?.trim() || undefined,
    city: input.city?.trim() || undefined,
    businessType: input.businessType?.trim() || undefined,
    referralSource: input.referralSource?.trim() || undefined,
  };

  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  // Supersede any outstanding code for this destination, then insert the new
  // one — one row is always the single active code.
  const created = await prisma.$transaction(async (tx) => {
    await tx.registrationOtp.updateMany({
      where: { identifier, consumedAt: null },
      data: { consumedAt: now },
    });
    return tx.registrationOtp.create({
      data: {
        identifier,
        channel: input.channel,
        codeHash,
        payloadJson: encryptRegistrationPayload(
          payload
        ) as unknown as Prisma.InputJsonValue,
        expiresAt,
      },
      select: { id: true },
    });
  });

  let delivery: OtpDeliveryResult;
  try {
    delivery = await deliverRegistrationOtp({
      channel: input.channel,
      to: identifier,
      name: payload.name,
      code,
      expiresMinutes: OTP_EXPIRES_MINUTES,
    });
  } catch (error) {
    delivery = {
      delivered: false,
      queued: false,
      provider: input.channel === "EMAIL" ? "smtp" : "whatsapp",
      error: error instanceof Error ? error.message : "Pengiriman kode gagal.",
    };
  }

  if (!delivery.delivered && !delivery.queued) {
    // The destination never received anything → burn the row so a code that
    // leaked nowhere can never be guessed into a valid signup.
    await prisma.registrationOtp.updateMany({
      where: { id: created.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    throw new AppError(
      delivery.error ||
        "Kode verifikasi gagal dikirim. Silakan coba lagi atau pilih channel lain.",
      503,
      "OTP_DELIVERY_FAILED"
    );
  }

  return {
    channel: input.channel,
    identifier: maskOtpIdentifier(input.channel, identifier),
    expiresInSeconds: OTP_EXPIRES_MINUTES * 60,
    resendAfterSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
    delivery: delivery.delivered ? "sent" : "queued",
  };
}

export interface VerifyRegistrationOtpInput {
  identifier: string;
  channel: OtpChannel;
  code: string;
}

export interface VerifyRegistrationOtpResult extends CreatedTenant {
  channel: OtpChannel;
  emailVerified: boolean;
  /** Only for creating the Auth.js session right after the commit. */
  session: { email: string; password: string };
}

export async function verifyRegistrationOtp(
  input: VerifyRegistrationOtpInput
): Promise<VerifyRegistrationOtpResult> {
  assertOtpAvailable();

  const identifier = normalizeOtpIdentifier(input.channel, input.identifier);
  if (!identifier) {
    throw new ValidationError("Tujuan verifikasi tidak valid.");
  }
  if (!isSixDigitCode(input.code)) {
    throw new ValidationError("Kode verifikasi harus 6 digit angka.");
  }

  const now = new Date();
  const row = await prisma.registrationOtp.findFirst({
    where: { identifier, channel: input.channel, consumedAt: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      codeHash: true,
      payloadJson: true,
      attempts: true,
      expiresAt: true,
    },
  });

  if (!row) {
    throw new ValidationError(
      "Kode verifikasi tidak ditemukan atau sudah dipakai. Minta kode baru."
    );
  }

  if (row.expiresAt.getTime() <= now.getTime()) {
    await prisma.registrationOtp.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: now },
    });
    throw new ValidationError(
      "Kode verifikasi sudah kedaluwarsa. Minta kode baru."
    );
  }

  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    throw new ValidationError(
      "Kode verifikasi sudah dikunci karena terlalu banyak percobaan. Minta kode baru."
    );
  }

  if (
    !otpCodeMatches(row.codeHash, {
      identifier,
      channel: input.channel,
      code: input.code,
    })
  ) {
    const updated = await prisma.registrationOtp.update({
      where: { id: row.id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });

    if (updated.attempts >= OTP_MAX_ATTEMPTS) {
      await prisma.registrationOtp.updateMany({
        where: { id: row.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      throw new ValidationError(
        "Terlalu banyak percobaan salah. Kode ini hangus — minta kode baru."
      );
    }

    throw new ValidationError(
      `Kode verifikasi salah. Sisa percobaan: ${
        OTP_MAX_ATTEMPTS - updated.attempts
      }.`
    );
  }

  const payload = decryptRegistrationPayload(row.payloadJson);
  if (!payload) {
    throw new ValidationError(
      "Data pendaftaran tidak dapat dibaca. Silakan ulangi pendaftaran."
    );
  }

  const policy = await loadRegistrationPolicy();
  const passwordHash = await bcrypt.hash(payload.password, 12);

  let created: CreatedTenant;
  try {
    created = await prisma.$transaction(async (tx) => {
      // Atomic claim: only ONE concurrent verify can consume this code.
      const claimed = await tx.registrationOtp.updateMany({
        where: {
          id: row.id,
          consumedAt: null,
          expiresAt: { gt: new Date() },
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: { consumedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new ValidationError(
          "Kode verifikasi sudah dipakai. Minta kode baru."
        );
      }

      return createTenantInTransaction(
        tx,
        {
          restaurantName: payload.restaurantName,
          branchName: payload.branchName,
          ownerName: payload.name,
          email: payload.email,
          phone: payload.phone,
          passwordHash,
          address: payload.address,
          city: payload.city,
          businessType: payload.businessType,
          referralSource: payload.referralSource,
          emailVerifiedAt: input.channel === "EMAIL" ? new Date() : null,
        },
        policy.trialDays
      );
    });
  } catch (error) {
    if (isUniqueSlugViolation(error)) {
      // Slug race: retry once with a fresh suffix. The OTP claim rolled back
      // with the transaction, so the code is still usable for this retry.
      created = await prisma.$transaction(async (tx) => {
        const claimed = await tx.registrationOtp.updateMany({
          where: { id: row.id, consumedAt: null },
          data: { consumedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new ValidationError(
            "Kode verifikasi sudah dipakai. Minta kode baru."
          );
        }
        return createTenantInTransaction(
          tx,
          {
            restaurantName: payload.restaurantName,
            branchName: payload.branchName,
            ownerName: payload.name,
            email: payload.email,
            phone: payload.phone,
            passwordHash,
            address: payload.address,
            city: payload.city,
            businessType: payload.businessType,
            referralSource: payload.referralSource,
            emailVerifiedAt: input.channel === "EMAIL" ? new Date() : null,
          },
          policy.trialDays
        );
      });
    } else {
      throw error;
    }
  }

  await auditService.log({
    restaurantId: created.restaurant.id,
    userId: created.user.id,
    action: "TENANT_REGISTERED",
    entityType: "Restaurant",
    entityId: created.restaurant.id,
    details: {
      channel: input.channel,
      emailVerified: input.channel === "EMAIL",
      otpVerified: true,
    },
  });

  return {
    ...created,
    channel: input.channel,
    emailVerified: input.channel === "EMAIL",
    session: { email: payload.email, password: payload.password },
  };
}
