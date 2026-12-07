// ============================================================
// SUBSCRIPTION POLICY (pure, no Prisma / no Node APIs)
//
// Shared by the runtime guards, the lifecycle cron and unit tests so the
// "still usable in grace", "past due" and "downgrade" decisions cannot drift.
// ============================================================

export const DEFAULT_GRACE_DAYS = 3;

export function resolveSubscriptionGraceDays(): number {
  const parsed = Number.parseInt(
    (process.env.SAAS_GRACE_PERIOD_DAYS || "").trim(),
    10
  );
  if (!Number.isFinite(parsed)) return DEFAULT_GRACE_DAYS;
  return Math.min(30, Math.max(0, parsed));
}

export type SubscriptionUsabilityReason =
  | "OK"
  | "GRACE"
  | "PERIOD_ENDED"
  | "CANCELLED";

export interface SubscriptionUsability {
  usable: boolean;
  reason: SubscriptionUsabilityReason;
  /** Last instant access is still allowed (period end + grace). */
  graceEndsAt: Date;
  inGrace: boolean;
}

export function evaluateSubscriptionUsability(
  sub: { status: string; currentPeriodEnd: Date },
  now: Date = new Date(),
  graceDays: number = resolveSubscriptionGraceDays()
): SubscriptionUsability {
  const graceEndsAt = new Date(
    sub.currentPeriodEnd.getTime() + graceDays * 86_400_000
  );

  if (sub.status === "EXPIRED" || sub.status === "CANCELLED") {
    return {
      usable: false,
      reason: "CANCELLED",
      graceEndsAt,
      inGrace: false,
    };
  }

  if (now.getTime() >= graceEndsAt.getTime()) {
    return {
      usable: false,
      reason: "PERIOD_ENDED",
      graceEndsAt,
      inGrace: false,
    };
  }

  const inGrace = now.getTime() > sub.currentPeriodEnd.getTime();
  return {
    usable: true,
    reason: inGrace ? "GRACE" : "OK",
    graceEndsAt,
    inGrace,
  };
}

export type SubscriptionLifecycleAction = "NONE" | "PAST_DUE" | "DOWNGRADE";

export interface SubscriptionLifecycleState {
  status: string;
  planCode: string;
  currentPeriodEnd: Date;
}

/**
 * `now >= periodEnd + grace` locks the tenant; between periodEnd and that
 * boundary access continues and the row becomes PAST_DUE.
 */
export function decideSubscriptionLifecycle(
  sub: SubscriptionLifecycleState,
  now: Date,
  graceDays: number
): SubscriptionLifecycleAction {
  const graceEndsAt = sub.currentPeriodEnd.getTime() + graceDays * 86_400_000;

  if (sub.status === "EXPIRED") return "NONE";

  if (sub.status === "CANCELLED") {
    return now.getTime() >= graceEndsAt ? "DOWNGRADE" : "NONE";
  }

  if (sub.status === "PAST_DUE") {
    return now.getTime() >= graceEndsAt ? "DOWNGRADE" : "NONE";
  }

  if (sub.status === "ACTIVE" || sub.status === "TRIAL") {
    if (now.getTime() >= graceEndsAt) return "DOWNGRADE";
    if (now.getTime() >= sub.currentPeriodEnd.getTime()) return "PAST_DUE";
  }

  return "NONE";
}
