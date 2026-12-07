import { NextRequest } from "next/server";
import { z } from "zod";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { requestPasswordReset } from "@/services/email/auth-email.service";

// POST /api/auth/forgot-password { email }
//
// ALWAYS returns the same 200 message, whether or not the address exists, so
// this endpoint cannot be used to enumerate accounts. The response never
// depends on whether the email was actually delivered.
const Schema = z.object({
  email: z.string().trim().toLowerCase().email().max(190),
});

export async function POST(request: NextRequest) {
  try {
    await assertRateLimit(
      rateLimitKey("forgot-password", request),
      5,
      15 * 60_000
    );

    const body = await request.json().catch(() => null);
    const parsed = Schema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(
        "Format email tidak valid.",
        "VALIDATION_ERROR",
        400
      );
    }

    const result = await requestPasswordReset(parsed.data.email);
    if (result) {
      console.info(
        `[Auth] password reset requested; delivery=${result.delivered} provider=${result.provider}`
      );
    }

    return successResponse(
      { requested: true },
      "Jika email terdaftar, link reset password sudah dikirim. Periksa inbox dan folder spam."
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error requesting password reset:", error);
    // Keep the generic response even on an internal error.
    return successResponse(
      { requested: true },
      "Jika email terdaftar, link reset password sudah dikirim. Periksa inbox dan folder spam."
    );
  }
}
