import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { GET as faviconGET } from "@/app/api/platform/favicon/route";
import {
  getPlatformLogoState,
  removePlatformLogo,
  uploadPlatformLogo,
} from "@/services/upload/platform-logo.service";

// ============================================================
// Platform application logo — isolated test DB + local storage.
//
// Proves:
//   - a non-SUPER_ADMIN actor is refused with HTTP 403 semantics;
//   - upload persists through the storage adapter (no base64 in DB) and
//     writes PLATFORM_LOGO_UPLOADED to PlatformAuditLog;
//   - the favicon route answers 200 with the uploaded PNG;
//   - removal deletes the stored file, audits PLATFORM_LOGO_REMOVED and the
//     favicon route still answers 200 with the built-in fallback icon.
// ============================================================

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52,
]);

const SUPER_ADMIN = { userId: "test-super-admin", role: "SUPER_ADMIN" };

let uploadDir = "";
let previousLogoUrl: string | null = null;
let previousLogoUpdatedAt: Date | null = null;

before(async () => {
  await assertLiveTestTarget(prisma);

  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "resto-platform-logo-"));
  process.env.STORAGE_DRIVER = "local";
  process.env.PLATFORM_UPLOAD_DIR = uploadDir;

  const row = await prisma.platformSetting.findUnique({
    where: { id: "platform" },
    select: { logoUrl: true, logoUpdatedAt: true },
  });
  previousLogoUrl = row?.logoUrl ?? null;
  previousLogoUpdatedAt = row?.logoUpdatedAt ?? null;

  await prisma.platformSetting.upsert({
    where: { id: "platform" },
    create: { id: "platform" },
    update: { logoUrl: null, logoUpdatedAt: null },
  });
  await prisma.platformAuditLog.deleteMany({
    where: {
      entityType: "PlatformSetting",
      action: { in: ["PLATFORM_LOGO_UPLOADED", "PLATFORM_LOGO_REMOVED"] },
    },
  });
});

after(async () => {
  await prisma.platformSetting.update({
    where: { id: "platform" },
    data: {
      logoUrl: previousLogoUrl,
      logoUpdatedAt: previousLogoUpdatedAt,
    },
  });
  await prisma.platformAuditLog.deleteMany({
    where: {
      entityType: "PlatformSetting",
      action: { in: ["PLATFORM_LOGO_UPLOADED", "PLATFORM_LOGO_REMOVED"] },
    },
  });
  await fs.rm(uploadDir, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("platform logo", () => {
  it("rejects a non-SUPER_ADMIN actor with 403", async () => {
    const file = new File([PNG], "logo.png", { type: "image/png" });
    await assert.rejects(
      () => uploadPlatformLogo({ userId: "tenant-admin", role: "ADMIN" }, file),
      (error: unknown) =>
        (error as { statusCode?: number }).statusCode === 403
    );
    assert.equal((await getPlatformLogoState()).storedUrl, null);
  });

  it("stores the logo through the adapter and audits the upload", async () => {
    const file = new File([PNG], "logo.png", { type: "image/png" });
    const state = await uploadPlatformLogo(SUPER_ADMIN, file);

    assert.match(
      state.storedUrl ?? "",
      /^\/uploads\/platform\/app\/[0-9a-f-]{36}\.png$/
    );
    assert.ok(state.updatedAt instanceof Date);

    const stored = await getPlatformLogoState();
    assert.equal(stored.storedUrl, state.storedUrl);

    const diskPath = path.join(
      uploadDir,
      "app",
      path.basename(state.storedUrl ?? "")
    );
    assert.deepEqual(Buffer.from(await fs.readFile(diskPath)), Buffer.from(PNG));

    const audit = await prisma.platformAuditLog.findFirst({
      where: {
        entityType: "PlatformSetting",
        action: "PLATFORM_LOGO_UPLOADED",
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit);
    assert.equal(audit.actorId, SUPER_ADMIN.userId);
    assert.equal((audit.details as { mime?: string }).mime, "image/png");
  });

  it("serves the uploaded logo as the favicon (200, image/png)", async () => {
    const response = await faviconGET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(bytes, Buffer.from(PNG));
  });

  it("removes the logo, deletes the file and audits the removal", async () => {
    const beforeState = await getPlatformLogoState();
    assert.ok(beforeState.storedUrl);
    const diskPath = path.join(
      uploadDir,
      "app",
      path.basename(beforeState.storedUrl ?? "")
    );

    const state = await removePlatformLogo(SUPER_ADMIN);
    assert.equal(state.storedUrl, null);
    assert.equal((await getPlatformLogoState()).storedUrl, null);
    await assert.rejects(() => fs.access(diskPath));

    const audit = await prisma.platformAuditLog.findFirst({
      where: {
        entityType: "PlatformSetting",
        action: "PLATFORM_LOGO_REMOVED",
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit);
    assert.equal(audit.actorId, SUPER_ADMIN.userId);
  });

  it("falls back to the default icon with HTTP 200 (image/x-icon)", async () => {
    const response = await faviconGET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/x-icon");
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.byteLength > 0);
  });
});
