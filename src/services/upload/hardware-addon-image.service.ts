import crypto from "crypto";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { isSuperAdminRole } from "@/lib/superadmin";
import {
  HARDWARE_ADDON_IMAGE_MAX_BYTES,
  HARDWARE_ADDON_IMAGE_STORAGE_SCOPE,
  HARDWARE_ADDON_IMAGE_URL_PREFIX,
  validateHardwareAddonImage,
} from "@/lib/hardware-addon-image";
import { logPlatformAudit } from "@/services/saas/platform-audit.service";
import {
  createStorageAdapter,
  storageTarget,
  type StorageAdapter,
} from "@/services/storage/storage";

// ============================================================
// ADD-ON HARDWARE IMAGE UPLOAD
//
// Optional catalog picture for a HardwareAddon. Persistence goes through the
// SAME platform storage adapter as the platform logo (local directory, or S3
// when STORAGE_DRIVER=s3), under the `hardware` scope:
//
//   /uploads/platform/hardware/<uuid>.<ext>
//
// Security invariants:
//  - the actor is re-read from the DB and must be an ACTIVE `SUPER_ADMIN`
//    role (an allow-listed legacy admin email alone cannot upload here);
//  - JPEG/PNG/WebP only, max 2 MB, decided from magic bytes (no SVG);
//  - filename is server-generated — the client filename is never used;
//  - nothing is deleted automatically: replacing/clearing an image only
//    changes `imageUrl`, so a shared/mistyped file can never be lost.
// ============================================================

let hardwareStorage: StorageAdapter | null = null;
function getHardwareStorage(): StorageAdapter {
  hardwareStorage ??= createStorageAdapter(storageTarget("platform"));
  return hardwareStorage;
}

/** Reject every actor whose DB role is not an active SUPER_ADMIN. */
export async function assertHardwareImageUploader(actorId: string): Promise<void> {
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { role: true, isActive: true },
  });
  if (!actor || !actor.isActive) {
    throw new UnauthorizedError("Sesi sudah berakhir, silakan masuk kembali");
  }
  if (!isSuperAdminRole(actor.role)) {
    throw new ForbiddenError(
      "Hanya akun SUPER_ADMIN yang dapat mengunggah gambar add-on hardware"
    );
  }
}

export interface HardwareAddonImageUploadResult {
  url: string;
  mime: string;
  size: number;
}

/** Validate + persist one add-on image, returning its public URL. */
export async function uploadHardwareAddonImage(
  actorId: string,
  file: File
): Promise<HardwareAddonImageUploadResult> {
  await assertHardwareImageUploader(actorId);

  // Size gate before buffering the whole payload.
  if (!file || file.size > HARDWARE_ADDON_IMAGE_MAX_BYTES) {
    validateHardwareAddonImage({
      declaredType: file?.type ?? null,
      size: file?.size ?? 0,
      bytes: new Uint8Array(0),
    });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const { mime, ext } = validateHardwareAddonImage({
    declaredType: file.type,
    size: file.size,
    bytes,
  });

  const filename = `${crypto.randomUUID()}.${ext}`;
  await getHardwareStorage().save({
    scopeId: HARDWARE_ADDON_IMAGE_STORAGE_SCOPE,
    filename,
    bytes,
    contentType: mime,
  });

  // Always persist the CANONICAL internal path, even when the S3 adapter would
  // return an absolute bucket URL: `imageUrl` may only hold our own upload
  // path, and the serving route resolves it through the adapter (local or S3).
  const url = `${HARDWARE_ADDON_IMAGE_URL_PREFIX}${filename}`;

  await logPlatformAudit({
    actorId,
    action: "HARDWARE_ADDON_IMAGE_UPLOADED",
    entityType: "HardwareAddon",
    entityId: filename,
    details: { mime, size: bytes.byteLength, url },
  });

  return { url, mime, size: bytes.byteLength };
}
