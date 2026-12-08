import { RateLimitError } from "@/lib/errors";

// ============================================================
// PERMANENT TENANT DELETE — failed-password throttle
//
// Deleting a tenant is irreversible and gated by the acting Super Admin's
// password. A simple process-local counter prevents password brute-force from
// a stolen Super Admin session: after MAX_FAILURES wrong passwords the actor
// is locked out of the endpoint for LOCK_MS. Successful verification clears
// the counter.
//
// This mirrors the login lockout philosophy (src/lib/login-rate-limit.ts) but
// is scoped per actorUserId, not per IP: the attacker already holds a session,
// so the account is the meaningful key.
// ============================================================

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

interface FailureState {
  failures: number;
  lockedUntil: number;
}

const failures = new Map<string, FailureState>();

/** Throws RateLimitError (429) while the actor is locked out. */
export function assertTenantDeleteNotThrottled(actorUserId: string): void {
  const state = failures.get(actorUserId);
  if (!state) return;
  if (state.lockedUntil > Date.now()) {
    throw new RateLimitError(
      "Terlalu banyak percobaan kata sandi. Coba lagi dalam beberapa menit."
    );
  }
  if (state.lockedUntil !== 0 && state.lockedUntil <= Date.now()) {
    failures.delete(actorUserId);
  }
}

/** Record one failed password attempt; locks the actor after MAX_FAILURES. */
export function recordTenantDeleteFailure(actorUserId: string): void {
  const current = failures.get(actorUserId);
  const count = (current?.failures ?? 0) + 1;
  failures.set(actorUserId, {
    failures: count,
    lockedUntil: count >= MAX_FAILURES ? Date.now() + LOCK_MS : 0,
  });
}

/** Clear the counter after a successful password verification. */
export function clearTenantDeleteFailures(actorUserId: string): void {
  failures.delete(actorUserId);
}

/** Test helper — never used by application code. */
export function resetTenantDeleteThrottleForTests(): void {
  failures.clear();
}
