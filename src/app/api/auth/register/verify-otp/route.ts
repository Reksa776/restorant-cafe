import { NextRequest } from "next/server";
import { z } from "zod";
import { createdResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { setTenantCookie } from "@/lib/tenant";
import { buildTenantPublicUrl } from "@/lib/tenant-url";
import { signIn } from "@/lib/auth";
import { verifyRegistrationOtp } from "@/services/registration/registration-otp.service";

// ============================================================
// POST /api/auth/register/verify-otp
//
// Step 2 of the verified merchant signup. Consumes a valid 6-digit code and,
// in ONE transaction, claims the code and creates the tenant + owner account
// (Restaurant → Branch → settings → STARTER trial → wallet → ADMIN user).
//
// After the commit an Auth.js session is issued through the SAME
// `signIn("credentials")` used by /api/auth/login — the login rules and the
// PIN/POS flows are untouched. If session creation fails the account still
// exists; the response then reports `sessionIssued: false` plus the login URL
// instead of pretending the user is signed in.
// ============================================================

const VerifyOtpSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(3, "Tujuan verifikasi tidak valid")
    .max(190),
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  code: z.string().trim().regex(/^\d{6}$/, "Kode verifikasi harus 6 digit angka"),
});

export async function POST(request: NextRequest) {
  try {
    // A code has a 5-attempt budget; this coarse per-IP cap only stops a
    // single host from hammering many identifiers.
    await assertRateLimit(
      rateLimitKey("register-verify-otp", request),
      20,
      10 * 60_000
    );

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.message);
    }

    const result = await verifyRegistrationOtp(parsed.data);

    let sessionIssued = false;
    try {
      await signIn("credentials", {
        email: result.session.email,
        password: result.session.password,
        redirect: false,
      });
      sessionIssued = true;
    } catch (error) {
      console.error("Registration OTP — session creation failed:", error);
    }

    const response = createdResponse(
      {
        restaurant: {
          slug: result.restaurant.slug,
          name: result.restaurant.name,
        },
        branch: result.branch,
        emailVerified: result.emailVerified,
        verifiedVia: result.channel,
        sessionIssued,
        loginUrl: "/login",
        storeUrl: `/r/${result.restaurant.slug}`,
        subdomainUrl: buildTenantPublicUrl(
          result.restaurant.slug,
          request.headers
        ),
      },
      "Verifikasi berhasil. Akun toko Anda sudah aktif."
    );

    setTenantCookie(response, result.restaurant.slug);
    return response;
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error verifying registration OTP:", error);
    return errorResponse(
      "Gagal memverifikasi kode pendaftaran",
      "INTERNAL_ERROR",
      500
    );
  }
}
