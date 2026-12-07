import { NextRequest } from "next/server";
import { z } from "zod";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { resetPasswordWithToken } from "@/services/email/auth-email.service";

const Schema = z.object({
  token: z.string().trim().min(20).max(200),
  password: z.string().min(8, "Password minimal 8 karakter").max(72),
});

export async function POST(request: NextRequest) {
  try {
    await assertRateLimit(rateLimitKey("reset-password", request), 10, 15 * 60_000);

    const body = await request.json().catch(() => null);
    const parsed = Schema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message || "Data reset password tidak valid."
      );
    }

    await resetPasswordWithToken(parsed.data.token, parsed.data.password);

    return successResponse(
      { reset: true },
      "Password berhasil diubah. Silakan masuk dengan password baru."
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error resetting password:", error);
    return errorResponse(
      "Gagal mengubah password",
      "INTERNAL_ERROR",
      500
    );
  }
}
