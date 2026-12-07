import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ValidationError } from "@/lib/errors";
import { emailVerificationGraceDays } from "@/lib/email-verification-policy";
import { emailService } from "./email.service";
import type { EmailSendResult } from "./types";
import { passwordResetEmail, verificationEmail } from "./templates";

// ============================================================
// AUTH EMAIL FLOWS
//
// Raw tokens are 32 random bytes, returned to the caller ONLY through the
// email. The database stores SHA-256(token), so a dump cannot be replayed.
// Every token is single-use and expiring.
// ============================================================

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function newToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString("hex");
  return { raw, hash: hashToken(raw) };
}

export async function createEmailVerificationToken(userId: string): Promise<{
  raw: string;
  expiresAt: Date;
}> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

  await prisma.$transaction([
    // Revoke outstanding links before issuing a new one.
    prisma.emailVerificationToken.deleteMany({
      where: { userId, usedAt: null },
    }),
    prisma.emailVerificationToken.create({
      data: { userId, tokenHash: token.hash, expiresAt },
    }),
  ]);

  return { raw: token.raw, expiresAt };
}

export async function sendVerificationEmail(input: {
  userId: string;
  email: string;
  name: string;
}): Promise<EmailSendResult> {
  const { raw } = await createEmailVerificationToken(input.userId);
  const url = `${appUrl()}/api/auth/verify-email?token=${encodeURIComponent(raw)}`;
  const content = verificationEmail({
    name: input.name,
    url,
    graceDays: emailVerificationGraceDays(),
  });

  return emailService.send({
    to: input.email,
    subject: content.subject,
    html: content.html,
    text: content.text,
  });
}

/** Consume a verification link. Throws ValidationError when invalid/expired. */
export async function consumeEmailVerificationToken(rawToken: string) {
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const token = await tx.emailVerificationToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        usedAt: true,
        expiresAt: true,
        user: { select: { id: true, email: true, emailVerifiedAt: true } },
      },
    });
    if (!token || token.usedAt || token.expiresAt.getTime() <= now.getTime()) {
      throw new ValidationError(
        "Link verifikasi tidak valid atau sudah kedaluwarsa. Minta link baru."
      );
    }

    const claimed = await tx.emailVerificationToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) {
      throw new ValidationError(
        "Link verifikasi sudah digunakan. Minta link baru."
      );
    }

    await tx.user.update({
      where: { id: token.userId },
      data: { emailVerifiedAt: token.user.emailVerifiedAt ?? now },
    });

    return { userId: token.userId, email: token.user.email };
  });
}

/**
 * Create + send a reset link. Returns null for an unknown/inactive account so
 * the API response is identical (no account enumeration).
 */
export async function requestPasswordReset(
  email: string
): Promise<EmailSendResult | null> {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, email: true, name: true, isActive: true },
  });
  if (!user || !user.isActive) return null;

  const token = newToken();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({
      where: { userId: user.id, usedAt: null },
    }),
    prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: token.hash, expiresAt },
    }),
  ]);

  const url = `${appUrl()}/reset-password?token=${encodeURIComponent(token.raw)}`;
  const content = passwordResetEmail({
    name: user.name,
    url,
    expiresMinutes: PASSWORD_RESET_TTL_MS / 60_000,
  });

  return emailService.send({
    to: user.email,
    subject: content.subject,
    html: content.html,
    text: content.text,
  });
}

/** Consume a reset token and rotate the password + sessionVersion. */
export async function resetPasswordWithToken(
  rawToken: string,
  newPassword: string
) {
  if (!rawToken || newPassword.length < 8 || newPassword.length > 72) {
    throw new ValidationError("Password baru harus 8–72 karakter.");
  }

  const tokenHash = hashToken(rawToken);
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const token = await tx.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        usedAt: true,
        expiresAt: true,
        user: { select: { id: true, isActive: true } },
      },
    });
    if (
      !token ||
      token.usedAt ||
      token.expiresAt.getTime() <= now.getTime() ||
      !token.user.isActive
    ) {
      throw new ValidationError(
        "Link reset password tidak valid atau sudah kedaluwarsa."
      );
    }

    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) {
      throw new ValidationError(
        "Link reset password sudah digunakan. Minta link baru."
      );
    }

    // Incrementing sessionVersion revokes every JWT issued before this reset.
    await tx.user.update({
      where: { id: token.userId },
      data: {
        password: passwordHash,
        sessionVersion: { increment: 1 },
        emailVerifiedAt: now,
      },
    });

    return { userId: token.userId };
  });
}
