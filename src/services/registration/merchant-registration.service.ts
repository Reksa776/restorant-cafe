import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ConflictError } from "@/lib/errors";
import { generateUniqueSlug } from "@/lib/tenant";
import { normalizePhone } from "@/lib/phone";
import { STARTER_TRIAL_DAYS, addDays } from "@/lib/subscription";
import { getOrCreateWallet } from "@/services/wallet/wallet.service";

// ============================================================
// MERCHANT REGISTRATION — shared tenant creation
//
// ONE implementation of "create a brand-new tenant", used by BOTH:
//   * POST /api/public/merchants/register (legacy direct signup), and
//   * POST /api/auth/register/verify-otp (new OTP-verified signup).
//
// The caller owns the transaction. `createTenantInTransaction` writes:
//   Restaurant → first Branch → RestaurantSettings → restaurantSubscription
//   (STARTER trial) → merchant wallet → ADMIN User → default ExpenseCategories.
//
// Isolation notes (unchanged from the original route):
// - the slug is generated server-side from the restaurant name (random suffix on
//   collision), so a client can never claim another tenant's slug;
// - `User.email` is globally unique and re-checked inside the transaction;
// - each registration writes a NEW restaurant row — data can never attach to an
//   existing tenant.
// ============================================================

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Bahan Baku",
  "Operasional",
  "Gaji",
  "Sewa & Utilitas",
  "Lainnya",
] as const;

export interface MerchantRegistrationInput {
  restaurantName: string;
  branchName?: string;
  ownerName: string;
  email: string;
  phone: string;
  /** Already hashed by the caller (bcrypt cost 12) — never plaintext. */
  passwordHash: string;
  address?: string;
  city?: string;
  businessType?: string;
  referralSource?: string;
  /**
   * Set for signups proven through the EMAIL OTP channel. WhatsApp-verified
   * signups keep it null (the email itself was never proven).
   */
  emailVerifiedAt?: Date | null;
}

export interface CreatedTenant {
  restaurant: { id: string; slug: string; name: string };
  branch: { id: string; code: string; name: string };
  user: { id: string; email: string; name: string };
}

export async function createTenantInTransaction(
  tx: Prisma.TransactionClient,
  input: MerchantRegistrationInput,
  trialDays: number
): Promise<CreatedTenant> {
  const existingUser = await tx.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existingUser) {
    throw new ConflictError(
      "Email sudah terdaftar. Silakan masuk atau gunakan email lain."
    );
  }

  const slug = await generateUniqueSlug(tx, input.restaurantName);

  const restaurant = await tx.restaurant.create({
    data: {
      slug,
      name: input.restaurantName,
      address: input.address?.trim() || null,
      phone: input.phone,
      email: input.email,
      city: input.city?.trim() || null,
      businessType: input.businessType?.trim() || null,
      referralSource: input.referralSource?.trim() || null,
      isActive: true,
    },
    select: { id: true, slug: true, name: true },
  });

  const branch = await tx.branch.create({
    data: {
      restaurantId: restaurant.id,
      code: "PUSAT",
      name: input.branchName?.trim() || "Cabang Pusat",
      address: input.address?.trim() || null,
      phone: input.phone,
      isActive: true,
    },
    select: { id: true, code: true, name: true },
  });

  // Default row so branding settings exist immediately (all fields null → the
  // app falls back to Restaurant.name and the default palette).
  await tx.restaurantSettings.create({
    data: { restaurantId: restaurant.id },
  });

  // Every new tenant starts on the STARTER free trial. Created in the SAME
  // transaction as the tenant, so a registration can never leave a restaurant
  // without a subscription row.
  await tx.restaurantSubscription.create({
    data: {
      restaurantId: restaurant.id,
      planCode: "STARTER",
      billingCycle: "MONTHLY",
      status: "TRIAL",
      extraBranchesCount: 0,
      currentPeriodStart: new Date(),
      currentPeriodEnd: addDays(new Date(), trialDays),
    },
  });

  // Merchant wallet — 0 balance until the first PAID online order.
  await getOrCreateWallet(restaurant.id, tx);

  const user = await tx.user.create({
    data: {
      restaurantId: restaurant.id,
      name: input.ownerName,
      email: input.email,
      password: input.passwordHash,
      role: "ADMIN",
      isActive: true,
      // User.phone is stored normalized (62…); the OTP path already passes a
      // normalized number, the legacy path may send 08….
      phone: normalizePhone(input.phone) ?? input.phone,
      emailVerifiedAt: input.emailVerifiedAt ?? null,
    },
    select: { id: true, email: true, name: true },
  });

  // The OWNER is deliberately NOT inserted into UserBranch: an explicit
  // assignment would mark the owner as branch-scoped and hide every branch
  // they add later. UserBranch is for staff-level restriction only.

  await tx.expenseCategory.createMany({
    data: DEFAULT_EXPENSE_CATEGORIES.map((name) => ({
      restaurantId: restaurant.id,
      name,
    })),
  });

  return { restaurant, branch, user };
}

/** Registration policy row from /super-admin/settings (fail-open when absent). */
export async function loadRegistrationPolicy(): Promise<{
  open: boolean;
  trialDays: number;
}> {
  const platform = await prisma.platformSetting.findUnique({
    where: { id: "platform" },
    select: { registrationOpen: true, defaultTrialDays: true },
  });

  return {
    open: platform ? platform.registrationOpen : true,
    trialDays:
      platform?.defaultTrialDays && platform.defaultTrialDays > 0
        ? platform.defaultTrialDays
        : STARTER_TRIAL_DAYS,
  };
}

/** Prisma P2002 on the restaurant slug (a slug race, not a user error). */
export function isUniqueSlugViolation(error: unknown): boolean {
  const err = error as { code?: string; meta?: { target?: unknown } } | null;
  if (!err || err.code !== "P2002") return false;
  const target = err.meta?.target;
  const text = Array.isArray(target) ? target.map(String).join(",") : String(target ?? "");
  return text.includes("slug");
}
