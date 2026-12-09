import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createdResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { setTenantCookie } from "@/lib/tenant";
import { buildTenantPublicUrl } from "@/lib/tenant-url";
import { sendVerificationEmail } from "@/services/email/auth-email.service";
import { auditService } from "@/services/audit/audit.service";
import {
  createTenantInTransaction,
  isUniqueSlugViolation,
  loadRegistrationPolicy,
  type MerchantRegistrationInput,
} from "@/services/registration/merchant-registration.service";

// ============================================================
// POST /api/public/merchants/register — SELF-SERVICE SAAS ONBOARDING
//
// Direct (unverified) signup kept for API compatibility. The /register PAGE now
// uses the OTP flow (`/api/auth/register/request-otp` → `verify-otp`), which
// reuses the SAME tenant creation service (`createTenantInTransaction`) and adds
// a 6-digit email/WhatsApp verification before the account exists.
//
// Creates a brand-new tenant in ONE atomic transaction:
//   Restaurant (active, unique slug) → first Branch → RestaurantSettings →
//   ADMIN User (bcrypt cost 12) → default ExpenseCategories.
//
// Isolation notes:
// - The slug is generated server-side from the restaurant name (random suffix
//   on collision). A client can never choose/claim another tenant's slug.
// - Email is globally unique (User.email), checked here and enforced by the
//   unique index; a duplicate rolls the whole transaction back.
// - Nothing is written for an existing tenant; each registration is a new
//   restaurant row, so one merchant's data can never attach to another's.
// ============================================================

const RegisterMerchantSchema = z.object({
  restaurantName: z
    .string()
    .trim()
    .min(2, "Nama restoran minimal 2 karakter")
    .max(120, "Nama restoran maksimal 120 karakter"),
  branchName: z
    .string()
    .trim()
    .min(2, "Nama cabang minimal 2 karakter")
    .max(120, "Nama cabang maksimal 120 karakter")
    .optional(),
  ownerName: z
    .string()
    .trim()
    .min(2, "Nama pemilik minimal 2 karakter")
    .max(120, "Nama pemilik maksimal 120 karakter"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Email tidak valid")
    .max(190),
  password: z
    .string()
    .min(8, "Password minimal 8 karakter")
    .max(72, "Password maksimal 72 karakter"),
  phone: z
    .string()
    .trim()
    .min(8, "Nomor HP minimal 8 digit")
    .max(30, "Nomor HP maksimal 30 karakter"),
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().max(120).optional(),
  businessType: z.string().trim().max(60).optional(),
  referralSource: z.string().trim().max(120).optional(),
});

type RegisterMerchantInput = z.infer<typeof RegisterMerchantSchema>;

async function createTenant(input: RegisterMerchantInput, trialDays: number) {
  const passwordHash = await bcrypt.hash(input.password, 12);
  const registration: MerchantRegistrationInput = {
    restaurantName: input.restaurantName,
    branchName: input.branchName,
    ownerName: input.ownerName,
    email: input.email,
    phone: input.phone,
    passwordHash,
    address: input.address,
    city: input.city,
    businessType: input.businessType,
    referralSource: input.referralSource,
  };

  return prisma.$transaction((tx) =>
    createTenantInTransaction(tx, registration, trialDays)
  );
}

export async function POST(request: NextRequest) {
  try {
    // Anti-abuse: merchant registration is the most attractive endpoint to
    // spam (it writes a whole tenant). 5 attempts / 10 minutes / IP.
    await assertRateLimit(rateLimitKey("merchant-register", request), 5, 10 * 60_000);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = RegisterMerchantSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.message);
    }

    const policy = await loadRegistrationPolicy();
    if (!policy.open) {
      throw new AppError(
        "Pendaftaran toko baru sedang ditutup. Silakan hubungi Pengelola Aplikasi.",
        403,
        "FORBIDDEN"
      );
    }

    let created: Awaited<ReturnType<typeof createTenant>>;
    try {
      created = await createTenant(parsed.data, policy.trialDays);
    } catch (error) {
      // Slug race: another registration claimed the generated slug between the
      // check and the insert. Retry once with a fresh suffix.
      if (isUniqueSlugViolation(error)) {
        created = await createTenant(parsed.data, policy.trialDays);
      } else {
        throw error;
      }
    }

    // Best-effort verification email. Registration MUST succeed even when no
    // SMTP/Resend provider is configured: the message is then preserved in
    // the outbox and the response honestly reports it as not delivered.
    let verification: Awaited<ReturnType<typeof sendVerificationEmail>> | null =
      null;
    try {
      verification = await sendVerificationEmail({
        userId: created.user.id,
        email: created.user.email,
        name: created.user.name,
      });
    } catch (error) {
      console.error("Failed to send verification email:", error);
    }

    await auditService.log({
      restaurantId: created.restaurant.id,
      userId: created.user.id,
      action: "EMAIL_VERIFICATION_SENT",
      entityType: "User",
      entityId: created.user.id,
      details: {
        delivered: verification?.delivered ?? false,
        queued: verification?.queued ?? false,
        provider: verification?.provider ?? null,
        error: verification?.error ?? null,
      },
    });

    const response = createdResponse(
      {
        restaurant: {
          slug: created.restaurant.slug,
          name: created.restaurant.name,
        },
        branch: created.branch,
        emailVerification: {
          sent: verification?.delivered ?? false,
          queued: verification?.queued ?? false,
        },
        loginUrl: "/login",
        storeUrl: `/r/${created.restaurant.slug}`,
        subdomainUrl: buildTenantPublicUrl(
          created.restaurant.slug,
          request.headers
        ),
      },
      "Restoran berhasil didaftarkan. Silakan masuk dengan email dan password Anda."
    );

    // Convenience: remember the tenant on this browser so the merchant can
    // immediately preview their own storefront at /menu.
    setTenantCookie(response, created.restaurant.slug);
    return response;
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error registering merchant:", error);
    return errorResponse("Gagal mendaftarkan restoran", "INTERNAL_ERROR", 500);
  }
}
