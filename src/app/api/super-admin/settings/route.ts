import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import {
  getPlatformSettings,
  updatePlatformSettings,
} from "@/lib/super-admin-data";
import { requireSuperAdmin } from "@/lib/superadmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SettingsSchema = z.object({
  appName: z
    .string()
    .trim()
    .min(2, "Nama aplikasi minimal 2 karakter")
    .max(80, "Nama aplikasi maksimal 80 karakter")
    .optional(),
  supportContact: z
    .string()
    .trim()
    .max(80, "Kontak bantuan maksimal 80 karakter")
    .optional(),
  registrationOpen: z.boolean().optional(),
  currentPassword: z.string().min(1).max(72).optional(),
  newPassword: z
    .string()
    .min(8, "Kata sandi baru minimal 8 karakter")
    .max(72, "Kata sandi baru maksimal 72 karakter")
    .optional(),
});

async function buildResponse(userId: string) {
  const [settings, user] = await Promise.all([
    getPlatformSettings(),
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true },
    }),
  ]);
  return {
    settings: {
      appName: settings.appName,
      supportContact: settings.supportContact,
      registrationOpen: settings.registrationOpen,
    },
    profile: user,
  };
}

/** GET /api/super-admin/settings — platform settings + own profile. */
export async function GET() {
  try {
    const admin = await requireSuperAdmin();
    return NextResponse.json({
      success: true,
      data: await buildResponse(admin.userId),
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error("GET /api/super-admin/settings failed:", error);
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

/** PATCH /api/super-admin/settings — app settings and/or own password. */
export async function PATCH(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    const body = (await request.json().catch(() => null)) as unknown;
    const parsed = SettingsSchema.safeParse(body);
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

    const {
      appName,
      supportContact,
      registrationOpen,
      currentPassword,
      newPassword,
    } = parsed.data;

    if (newPassword) {
      if (!currentPassword) {
        return NextResponse.json(
          {
            success: false,
            message: "Masukkan kata sandi Anda saat ini untuk mengubahnya",
            error: "VALIDATION_ERROR",
          },
          { status: 400 }
        );
      }
      const user = await prisma.user.findUnique({
        where: { id: admin.userId },
        select: { password: true },
      });
      const valid = user
        ? await bcrypt.compare(currentPassword, user.password)
        : false;
      if (!valid) {
        return NextResponse.json(
          {
            success: false,
            message: "Kata sandi saat ini tidak sesuai",
            error: "FORBIDDEN",
          },
          { status: 403 }
        );
      }
      await prisma.user.update({
        where: { id: admin.userId },
        data: {
          password: await bcrypt.hash(newPassword, 12),
          // Invalidate every existing session, including the current one.
          sessionVersion: { increment: 1 },
        },
      });
    }

    if (
      appName !== undefined ||
      supportContact !== undefined ||
      registrationOpen !== undefined
    ) {
      await updatePlatformSettings({
        ...(appName !== undefined ? { appName } : {}),
        ...(supportContact !== undefined ? { supportContact } : {}),
        ...(registrationOpen !== undefined ? { registrationOpen } : {}),
      });
    }

    return NextResponse.json({
      success: true,
      message: newPassword
        ? "Pengaturan disimpan. Kata sandi diubah — silakan masuk kembali."
        : "Pengaturan aplikasi berhasil disimpan",
      data: {
        ...(await buildResponse(admin.userId)),
        passwordChanged: Boolean(newPassword),
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { success: false, message: error.message, error: error.code },
        { status: error.statusCode }
      );
    }
    console.error("PATCH /api/super-admin/settings failed:", error);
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
