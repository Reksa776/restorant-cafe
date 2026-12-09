import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, successResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertRateLimit, rateLimitKey } from "@/lib/rate-limit";
import { requestRegistrationOtp } from "@/services/registration/registration-otp.service";

// ============================================================
// POST /api/auth/register/request-otp
//
// Step 1 of the verified merchant signup. The visitor only fills the form and
// presses "Daftar": this endpoint validates it, checks the email is not already
// an account (409), enforces the resend cooldown / hourly cap (429) and emails a
// 6-digit code to the login email (SMTP + REGISTRATION_OTP_SECRET). No channel
// is chosen — email is the only destination.
//
// The response NEVER contains the code — only a masked email, the validity
// window and how long until a resend is allowed. A failed delivery is reported
// as 503 so the UI does not show a false "kode terkirim".
// ============================================================

const RequestOtpSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nama pemilik minimal 2 karakter")
    .max(120, "Nama pemilik maksimal 120 karakter"),
  restaurantName: z
    .string()
    .trim()
    .min(2, "Nama restoran minimal 2 karakter")
    .max(120, "Nama restoran maksimal 120 karakter"),
  branchName: z.string().trim().min(2).max(120).optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Email tidak valid")
    .max(190),
  phone: z
    .string()
    .trim()
    .min(8, "Nomor HP minimal 8 digit")
    .max(30, "Nomor HP maksimal 30 karakter"),
  password: z
    .string()
    .min(8, "Password minimal 8 karakter")
    .max(72, "Password maksimal 72 karakter"),
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().max(120).optional(),
  businessType: z.string().trim().max(60).optional(),
  referralSource: z.string().trim().max(120).optional(),
});

export async function POST(request: NextRequest) {
  try {
    // Coarse per-IP cap (the authoritative per-identifier limits live in the
    // service, backed by the database so they survive a restart).
    await assertRateLimit(
      rateLimitKey("register-request-otp", request),
      30,
      60 * 60_000
    );

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = RequestOtpSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.message);
    }

    const result = await requestRegistrationOtp(parsed.data);

    return successResponse(
      result,
      result.delivery === "sent"
        ? `Kode verifikasi dikirim ke ${result.identifier}.`
        : `Kode verifikasi dibuat untuk ${result.identifier}, tetapi email belum benar-benar terkirim (SMTP belum dikonfigurasi di server ini).`
    );
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error requesting registration OTP:", error);
    return errorResponse(
      "Gagal mengirim kode verifikasi",
      "INTERNAL_ERROR",
      500
    );
  }
}
