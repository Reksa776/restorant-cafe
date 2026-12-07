import crypto from "crypto";
import { ForbiddenError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { invalidatePublicPlatformSettings } from "@/lib/platform-settings";
import { updatePlatformSettings } from "@/lib/super-admin-data";
import {
  PLATFORM_LOGO_MAX_BYTES,
  validatePlatformLogo,
} from "@/lib/platform-logo";
import { logPlatformAudit } from "@/services/saas/platform-audit.service";
import {
  createStorageAdapter,
  storageTarget,
  type StorageAdapter,
  type StorageReadResult,
} from "@/services/storage/storage";

// ============================================================
// PLATFORM LOGO SERVICE
//
// One logo for the whole platform (`PlatformSetting.logoUrl`), managed ONLY by
// a SUPER_ADMIN from /super-admin/settings. Files go through the central
// storage adapter (`STORAGE_DRIVER=local|s3`) — never written to disk here.
//
// Security invariants:
//  - PNG/WebP only, max 2 MB, decided from magic bytes (see lib/platform-logo);
//  - filename is server-generated (uuid + detected extension);
//  - replacing/removing a logo deletes the OLD object best-effort, after the
//    DB update, so a missing/deleted file can never fail the operation;
//  - every upload/removal writes a PlatformAuditLog row.
// ============================================================

/** Storage "tenant" scope used for platform-wide files. */
const PLATFORM_LOGO_SCOPE = "app";

export interface PlatformActor {
  userId: string;
  role: string;
}

export interface PlatformLogoState {
  storedUrl: string | null;
  updatedAt: Date | null;
}

let platformStorage: StorageAdapter | null = null;
function getPlatformStorage(): StorageAdapter {
  platformStorage ??= createStorageAdapter(storageTarget("platform"));
  return platformStorage;
}

/** Guard used by the service itself (the route also calls requireSuperAdmin). */
export function assertPlatformLogoManager(actor: PlatformActor): void {
  if (actor.role !== "SUPER_ADMIN") {
    throw new ForbiddenError(
      "Hanya Pengelola Aplikasi yang boleh mengubah logo aplikasi"
    );
  }
}

async function readState(): Promise<PlatformLogoState> {
  const row = await prisma.platformSetting.findUnique({
    where: { id: "platform" },
    select: { logoUrl: true, logoUpdatedAt: true },
  });
  return {
    storedUrl: row?.logoUrl ?? null,
    updatedAt: row?.logoUpdatedAt ?? null,
  };
}

/** Upload a validated logo, store it, swap the DB pointer and audit. */
export async function uploadPlatformLogo(
  actor: PlatformActor,
  file: File
): Promise<PlatformLogoState & { mime: string; size: number }> {
  assertPlatformLogoManager(actor);

  if (!file) {
    throw new ForbiddenError("Tidak ada file logo yang diunggah");
  }

  // Size gate before buffering the whole payload.
  if (file.size > PLATFORM_LOGO_MAX_BYTES) {
    validatePlatformLogo({
      declaredType: file.type,
      size: file.size,
      bytes: new Uint8Array(0),
    });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const { mime, ext } = validatePlatformLogo({
    declaredType: file.type,
    size: file.size,
    bytes,
  });

  const filename = `${crypto.randomUUID()}.${ext}`;
  const { url } = await getPlatformStorage().save({
    scopeId: PLATFORM_LOGO_SCOPE,
    filename,
    bytes,
    contentType: mime,
  });

  const previous = await readState();
  // Strictly increasing stamp: two uploads inside the same millisecond must
  // still produce a different `?v=`, otherwise an immutable favicon URL would
  // keep serving the previous logo.
  const now = new Date(
    Math.max(Date.now(), (previous.updatedAt?.getTime() ?? 0) + 1)
  );

  try {
    await updatePlatformSettings({ logoUrl: url, logoUpdatedAt: now });
  } catch (error) {
    // DB rejected the new pointer: do not leave an orphan object behind.
    await getPlatformStorage().deleteByUrl(url, PLATFORM_LOGO_SCOPE);
    throw error;
  }

  // Best-effort cleanup of the OLD object — never fails the upload.
  if (previous.storedUrl && previous.storedUrl !== url) {
    await getPlatformStorage().deleteByUrl(
      previous.storedUrl,
      PLATFORM_LOGO_SCOPE
    );
  }

  invalidatePublicPlatformSettings();
  await logPlatformAudit({
    actorId: actor.userId,
    action: "PLATFORM_LOGO_UPLOADED",
    entityType: "PlatformSetting",
    entityId: "platform",
    details: {
      mime,
      size: bytes.byteLength,
      previousUrl: previous.storedUrl,
      url,
    },
  });

  return { storedUrl: url, updatedAt: now, mime, size: bytes.byteLength };
}

/** Remove the logo (back to the built-in brand) and audit. */
export async function removePlatformLogo(
  actor: PlatformActor
): Promise<PlatformLogoState> {
  assertPlatformLogoManager(actor);

  const previous = await readState();
  const now = new Date();
  await updatePlatformSettings({ logoUrl: null, logoUpdatedAt: null });

  if (previous.storedUrl) {
    await getPlatformStorage().deleteByUrl(
      previous.storedUrl,
      PLATFORM_LOGO_SCOPE
    );
  }

  invalidatePublicPlatformSettings();
  await logPlatformAudit({
    actorId: actor.userId,
    action: "PLATFORM_LOGO_REMOVED",
    entityType: "PlatformSetting",
    entityId: "platform",
    details: { previousUrl: previous.storedUrl, removedAt: now.toISOString() },
  });

  return { storedUrl: null, updatedAt: null };
}

/**
 * Read the current logo bytes. Returns null when no logo is configured OR the
 * object/file no longer exists — the caller then serves the default icon.
 */
export async function readPlatformLogo(): Promise<StorageReadResult | null> {
  const state = await readState();
  if (!state.storedUrl) return null;
  return getPlatformStorage().readByUrl(state.storedUrl);
}

/** Current state without exposing the storage key to public consumers. */
export async function getPlatformLogoState(): Promise<PlatformLogoState> {
  return readState();
}
