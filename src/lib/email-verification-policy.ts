// ============================================================
// EMAIL VERIFICATION POLICY (pure)
//
// Enforcement is OFF by default. When enabled, only accounts created AFTER
// EMAIL_VERIFICATION_REQUIRE_AFTER are subject to it, and each new account
// gets EMAIL_VERIFICATION_GRACE_DAYS of access before verification is
// required. Accounts that existed before the cutoff are always exempt, so an
// upgrade can never lock out an existing tenant.
// ============================================================

export interface VerificationPolicyUser {
  createdAt: Date;
  emailVerifiedAt: Date | null;
}

export function emailVerificationGraceDays(): number {
  const parsed = Number.parseInt(
    (process.env.EMAIL_VERIFICATION_GRACE_DAYS || "").trim(),
    10
  );
  if (!Number.isFinite(parsed)) return 7;
  return Math.min(90, Math.max(0, parsed));
}

export function emailVerificationCutoff(): Date | null {
  const raw = (process.env.EMAIL_VERIFICATION_REQUIRE_AFTER || "").trim();
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isEmailVerificationRequired(
  user: VerificationPolicyUser,
  now: Date = new Date()
): boolean {
  if (user.emailVerifiedAt) return false;
  if ((process.env.EMAIL_VERIFICATION_ENFORCE || "").toLowerCase() !== "true") {
    return false;
  }

  const cutoff = emailVerificationCutoff();
  // No cutoff configured → do not guess: keep enforcement off so a deployment
  // cannot accidentally lock the entire existing customer base.
  if (!cutoff) return false;
  if (user.createdAt.getTime() < cutoff.getTime()) return false;

  const graceEndsAt =
    user.createdAt.getTime() + emailVerificationGraceDays() * 86_400_000;
  return now.getTime() >= graceEndsAt;
}
