import { NextRequest, NextResponse } from "next/server";
import { successResponse, errorResponse } from "@/lib/api-response";
import { consumeEmailVerificationToken } from "@/services/email/auth-email.service";

// GET  /api/auth/verify-email?token=...  → redirects to /login?verified=1
// POST /api/auth/verify-email { token }  → JSON result
//
// The token is single-use, expiring and stored only as a SHA-256 hash.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function loginRedirect(request: NextRequest, verified: boolean) {
  const url = new URL("/login", request.url);
  url.searchParams.set(verified ? "verified" : "verify_error", "1");
  return NextResponse.redirect(url);
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") || "";
  try {
    await consumeEmailVerificationToken(token);
    return loginRedirect(request, true);
  } catch {
    return loginRedirect(request, false);
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
  } | null;
  const token = typeof body?.token === "string" ? body.token : "";

  try {
    const result = await consumeEmailVerificationToken(token);
    return successResponse(
      { email: result.email },
      "Email berhasil diverifikasi."
    );
  } catch (error) {
    if (error instanceof Error && "statusCode" in error) {
      const appError = error as Error & { statusCode: number; code: string };
      return errorResponse(appError.message, appError.code, appError.statusCode);
    }
    return errorResponse(
      "Link verifikasi tidak valid atau sudah kedaluwarsa.",
      "INVALID_TOKEN",
      400
    );
  }
}
