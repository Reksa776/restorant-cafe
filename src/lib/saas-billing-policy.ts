// ============================================================
// PURE SAAS BILLING POLICIES
//
// Shared by the webhook/confirm-mock routes and unit tests. No Prisma, no
// network — just the security decisions that must be provable in isolation.
// ============================================================

/**
 * Read the paid amount from an iPaymu callback payload. iPaymu has used
 * several spellings (`amount`, `Total`, nested `Data`), so every documented
 * field is checked. Returns null when no usable number exists — callers must
 * treat that as unverified, never as "paid".
 */
export function extractWebhookAmount(
  payload: Record<string, unknown>
): number | null {
  const seen = new Set<unknown>();
  const queue: unknown[] = [payload];
  const amountKeys = [
    "amount",
    "Amount",
    "total",
    "Total",
    "paidAmount",
    "paid_amount",
    "grandTotal",
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const record = current as Record<string, unknown>;

    for (const key of amountKeys) {
      const raw = record[key];
      if (typeof raw === "number" && Number.isFinite(raw)) return raw;
      if (typeof raw === "string" && raw.trim() !== "") {
        const normalized = raw
          .replace(/[^\d.,-]/g, "")
          .replace(/\.(?=\d{3}\b)/g, "")
          .replace(",", ".");
        const value = Number(normalized);
        if (Number.isFinite(value)) return value;
      }
    }

    for (const value of Object.values(record)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }
  return null;
}

/** Rupiah invoices are integer amounts; tolerate gateway decimals/rounding. */
export function paidAmountMatches(
  expected: number,
  received: number | null
): boolean {
  if (received === null || !Number.isFinite(received)) return false;
  return Math.round(expected) === Math.round(received);
}

export type MockBillingDeniedReason =
  | "FLAG_DISABLED"
  | "PRODUCTION_OVERRIDE_REQUIRED";

export interface MockBillingAccess {
  allowed: boolean;
  /** In live production only a platform owner may settle a simulated invoice. */
  requiresPlatformOwner: boolean;
  reason: MockBillingDeniedReason | null;
}

export function evaluateMockBillingAccess(input: {
  allowMock: boolean;
  production: boolean;
  productionGateway: boolean;
  productionOverride: boolean;
}): MockBillingAccess {
  if (!input.allowMock) {
    return {
      allowed: false,
      requiresPlatformOwner: false,
      reason: "FLAG_DISABLED",
    };
  }
  if (
    input.production &&
    input.productionGateway &&
    !input.productionOverride
  ) {
    return {
      allowed: false,
      requiresPlatformOwner: false,
      reason: "PRODUCTION_OVERRIDE_REQUIRED",
    };
  }
  return {
    allowed: true,
    requiresPlatformOwner: input.production && input.productionGateway,
    reason: null,
  };
}
