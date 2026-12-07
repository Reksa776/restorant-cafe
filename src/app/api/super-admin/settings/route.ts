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
import { invalidatePublicPlatformSettings } from "@/lib/platform-settings";
import { platformLogoUrl } from "@/lib/platform-logo";
import { decryptSecret, encryptSecret } from "@/lib/secret-box";
import {
  buildBiteshipWebhookUrl,
  maskBiteshipApiKey,
} from "@/lib/shipping/biteship";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SettingsSchema = z.object({
  appName: z
    .string()
    .trim()
    .min(2, "Nama aplikasi minimal 2 karakter")
    .max(80, "Nama aplikasi maksimal 80 karakter")
    .optional(),
  tagline: z
    .string()
    .trim()
    .max(160, "Slogan maksimal 160 karakter")
    .optional()
    .nullable(),
  supportContact: z
    .string()
    .trim()
    .max(80, "Kontak bantuan maksimal 80 karakter")
    .optional()
    .nullable(),
  supportWhatsapp: z
    .string()
    .trim()
    .max(40, "Nomor WhatsApp maksimal 40 karakter")
    .optional()
    .nullable(),
  supportEmail: z
    .string()
    .trim()
    .max(120, "Email bantuan maksimal 120 karakter")
    .optional()
    .nullable(),
  registrationOpen: z.boolean().optional(),
  defaultTrialDays: z
    .number()
    .int()
    .min(0, "Masa coba tidak boleh negatif")
    .max(365, "Masa coba maksimal 365 hari")
    .optional(),
  maintenanceMode: z.boolean().optional(),
  bankName: z.string().trim().max(80).optional().nullable(),
  bankAccountNumber: z.string().trim().max(40).optional().nullable(),
  bankAccountHolder: z.string().trim().max(80).optional().nullable(),
  paymentInstructions: z.string().trim().max(1000).optional().nullable(),
  // ---- Platform-owned instant delivery (Biteship) ----
  biteshipEnabled: z.boolean().optional(),
  /** Plaintext from the panel; an echoed "****1234" is ignored server-side. */
  biteshipApiKey: z.string().trim().max(500).optional().nullable(),
  clearBiteshipApiKey: z.boolean().optional(),
  biteshipWebhookSecret: z.string().trim().max(500).optional().nullable(),
  clearBiteshipWebhookSecret: z.boolean().optional(),
  currentPassword: z.string().min(1).max(72).optional(),
  newPassword: z
    .string()
    .min(8, "Kata sandi baru minimal 8 karakter")
    .max(72, "Kata sandi baru maksimal 72 karakter")
    .optional(),
});

/** Public base URL for the webhook snippet (ROOT_DOMAIN wins). */
function resolvePublicBaseUrl(request: NextRequest): string {
  const rootDomain = (process.env.NEXT_PUBLIC_ROOT_DOMAIN || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  if (rootDomain) {
    const scheme = /^(localhost|127\.0\.0\.1)(:|$)/i.test(rootDomain)
      ? "http"
      : "https";
    return `${scheme}://${rootDomain}`;
  }

  const host =
    (request.headers.get("x-forwarded-host") || "").trim() ||
    (request.headers.get("host") || "").trim() ||
    new URL(request.url).host;
  const protocol =
    (request.headers.get("x-forwarded-proto") || "").trim() ||
    new URL(request.url).protocol.replace(":", "") ||
    "https";
  return `${protocol}://${host}`;
}

async function buildResponse(userId: string, request: NextRequest) {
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
      // Serving URL (cache-busted) — the raw storage key never leaves the
      // server, and the banner is stored as a URL, never as base64.
      logoUrl: platformLogoUrl(settings.logoUrl, settings.logoUpdatedAt),
      logoUpdatedAt: settings.logoUpdatedAt,
      tagline: settings.tagline,
      supportContact: settings.supportContact,
      supportWhatsapp: settings.supportWhatsapp,
      supportEmail: settings.supportEmail,
      registrationOpen: settings.registrationOpen,
      defaultTrialDays: settings.defaultTrialDays,
      maintenanceMode: settings.maintenanceMode,
      bankName: settings.bankName,
      bankAccountNumber: settings.bankAccountNumber,
      bankAccountHolder: settings.bankAccountHolder,
      paymentInstructions: settings.paymentInstructions,
      // ---- Biteship (platform-owned instant delivery) ----
      biteshipEnabled: settings.biteshipEnabled,
      // Masked only — the decrypted secret never leaves the server.
      biteshipApiKeyMasked: maskBiteshipApiKey(
        decryptSecret(settings.biteshipApiKey)
      ),
      hasBiteshipApiKey: Boolean(decryptSecret(settings.biteshipApiKey)),
      biteshipEnvKeyConfigured: Boolean(
        (process.env.BITESHIP_API_KEY || "").trim()
      ),
      biteshipWebhookSecretConfigured: Boolean(
        decryptSecret(settings.biteshipWebhookSecret) ||
          (process.env.BITESHIP_WEBHOOK_SECRET || "").trim()
      ),
      biteshipWebhookUrl: buildBiteshipWebhookUrl(
        resolvePublicBaseUrl(request)
      ),
    },
    profile: user,
  };
}

/** GET /api/super-admin/settings — platform settings + own profile. */
export async function GET(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    return NextResponse.json({
      success: true,
      data: await buildResponse(admin.userId, request),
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
      tagline,
      supportContact,
      supportWhatsapp,
      supportEmail,
      registrationOpen,
      defaultTrialDays,
      maintenanceMode,
      bankName,
      bankAccountNumber,
      bankAccountHolder,
      paymentInstructions,
      biteshipEnabled,
      biteshipApiKey,
      clearBiteshipApiKey,
      biteshipWebhookSecret,
      clearBiteshipWebhookSecret,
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

    const hasSettingsChange =
      appName !== undefined ||
      biteshipEnabled !== undefined ||
      biteshipApiKey !== undefined ||
      clearBiteshipApiKey !== undefined ||
      biteshipWebhookSecret !== undefined ||
      clearBiteshipWebhookSecret !== undefined ||
      tagline !== undefined ||
      supportContact !== undefined ||
      supportWhatsapp !== undefined ||
      supportEmail !== undefined ||
      registrationOpen !== undefined ||
      defaultTrialDays !== undefined ||
      maintenanceMode !== undefined ||
      bankName !== undefined ||
      bankAccountNumber !== undefined ||
      bankAccountHolder !== undefined ||
      paymentInstructions !== undefined;

    if (hasSettingsChange) {
      // Normalise empty strings to null so the DB never stores "".
      const clean = (value: string | null | undefined) =>
        value === undefined ? undefined : value?.trim() ? value.trim() : null;

      const current = await getPlatformSettings();

      // ---- Biteship credentials: write-only, encrypted at rest ----
      const submittedKey = (biteshipApiKey ?? "").trim();
      const isMaskedKeyEcho = submittedKey.startsWith("****");
      const encryptedKey: string | null | undefined = clearBiteshipApiKey
        ? null
        : submittedKey && !isMaskedKeyEcho
          ? encryptSecret(submittedKey)
          : undefined;

      const submittedSecret = (biteshipWebhookSecret ?? "").trim();
      const isMaskedSecretEcho = submittedSecret.startsWith("****");
      const encryptedWebhookSecret: string | null | undefined =
        clearBiteshipWebhookSecret
          ? null
          : submittedSecret && !isMaskedSecretEcho
            ? encryptSecret(submittedSecret)
            : undefined;

      // Enabling a real courier without any usable key is a hard error; the
      // platform key or the deployment-wide env fallback is enough.
      const nextEnabled = biteshipEnabled ?? current.biteshipEnabled;
      const existingUsableKey =
        decryptSecret(current.biteshipApiKey)?.trim() || "";
      const nextUsableKey =
        encryptedKey === null
          ? ""
          : isMaskedKeyEcho
            ? existingUsableKey
            : submittedKey || existingUsableKey;
      const hasEnvKey = Boolean((process.env.BITESHIP_API_KEY || "").trim());
      if (nextEnabled && !nextUsableKey && !hasEnvKey) {
        return NextResponse.json(
          {
            success: false,
            message:
              "Isi Biteship API Key (atau set BITESHIP_API_KEY di server) sebelum mengaktifkan layanan pengiriman instan.",
            error: "VALIDATION_ERROR",
          },
          { status: 400 }
        );
      }

      await updatePlatformSettings({
        ...(appName !== undefined ? { appName } : {}),
        ...(tagline !== undefined ? { tagline: clean(tagline) } : {}),
        ...(supportContact !== undefined
          ? { supportContact: clean(supportContact) }
          : {}),
        ...(supportWhatsapp !== undefined
          ? { supportWhatsapp: clean(supportWhatsapp) }
          : {}),
        ...(supportEmail !== undefined
          ? { supportEmail: clean(supportEmail) }
          : {}),
        ...(registrationOpen !== undefined ? { registrationOpen } : {}),
        ...(defaultTrialDays !== undefined ? { defaultTrialDays } : {}),
        ...(maintenanceMode !== undefined ? { maintenanceMode } : {}),
        ...(bankName !== undefined ? { bankName: clean(bankName) } : {}),
        ...(bankAccountNumber !== undefined
          ? { bankAccountNumber: clean(bankAccountNumber) }
          : {}),
        ...(bankAccountHolder !== undefined
          ? { bankAccountHolder: clean(bankAccountHolder) }
          : {}),
        ...(paymentInstructions !== undefined
          ? { paymentInstructions: clean(paymentInstructions) }
          : {}),
        ...(biteshipEnabled !== undefined ? { biteshipEnabled } : {}),
        ...(encryptedKey !== undefined ? { biteshipApiKey: encryptedKey } : {}),
        ...(encryptedWebhookSecret !== undefined
          ? { biteshipWebhookSecret: encryptedWebhookSecret }
          : {}),
      });
      // The public projection (landing/login/admin shell) is cached briefly;
      // drop it so the next render already shows the saved brand.
      invalidatePublicPlatformSettings();
    }

    return NextResponse.json({
      success: true,
      message: newPassword
        ? "Pengaturan disimpan. Kata sandi diubah — silakan masuk kembali."
        : "Pengaturan aplikasi berhasil disimpan",
      data: {
        ...(await buildResponse(admin.userId, request)),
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
