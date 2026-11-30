import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ResetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, "Kata sandi minimal 8 karakter")
    .max(72, "Kata sandi maksimal 72 karakter")
    .optional(),
});

/** Readable temporary password (no 0/O/1/l/I ambiguity). */
function temporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(12);
  let out = "";
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return out;
}

/**
 * POST /api/super-admin/tenants/[id]/reset-password
 *
 * Resets the store OWNER's password. When `password` is omitted a temporary
 * one is generated and returned ONCE so the Super Admin can hand it to the
 * owner. The owner's `sessionVersion` is bumped, so every existing owner
 * session is signed out immediately.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin();
    const { id } = await params;

    const body = (await request.json().catch(() => ({}))) as unknown;
    const parsed = ResetPasswordSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsed.error.issues[0]?.message ?? "Data tidak valid",
          error: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const owner = await prisma.user.findFirst({
      where: { restaurantId: id, role: "ADMIN" },
      select: { id: true, name: true, email: true },
    });

    if (!owner) {
      return NextResponse.json(
        {
          success: false,
          message: "Akun pemilik usaha untuk toko ini tidak ditemukan",
          error: "NOT_FOUND",
        },
        { status: 404 }
      );
    }

    const newPassword = parsed.data.password ?? temporaryPassword();
    await prisma.user.update({
      where: { id: owner.id },
      data: {
        password: await bcrypt.hash(newPassword, 12),
        sessionVersion: { increment: 1 },
      },
    });

    return NextResponse.json({
      success: true,
      message:
        "Kata sandi pemilik usaha berhasil diatur ulang. Semua sesi lama otomatis keluar.",
      data: {
        owner,
        generated: parsed.data.password === undefined,
        temporaryPassword: newPassword,
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error(
      "POST /api/super-admin/tenants/[id]/reset-password failed:",
      error
    );
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi gangguan sementara, silakan coba beberapa saat lagi.",
        error: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
