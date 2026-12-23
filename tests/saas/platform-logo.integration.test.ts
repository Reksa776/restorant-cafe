import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { GET as faviconGET } from "@/app/api/platform/favicon/route";
import { getPublicPlatformSettings } from "@/lib/platform-settings";
import {
  DEFAULT_PLATFORM_FAVICON,
  resolvePlatformFavicon,
} from "@/lib/platform-logo";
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

  it("bumps the versioned favicon href on every upload", async () => {
    const first = await uploadPlatformLogo(
      SUPER_ADMIN,
      new File([PNG], "logo.png", { type: "image/png" })
    );
    const second = await uploadPlatformLogo(
      SUPER_ADMIN,
      new File([PNG], "logo.png", { type: "image/png" })
    );

    assert.ok(first.updatedAt && second.updatedAt);
    // Even two uploads inside one millisecond get a strictly newer stamp.
    assert.ok(
      second.updatedAt.getTime() > first.updatedAt.getTime(),
      "logoUpdatedAt must strictly increase so ?v= always changes"
    );

    // The root-domain head link is derived from the public projection; before
    // the first upload it pointed at the committed default icon.
    const settings = await getPublicPlatformSettings();
    const beforeUpload = resolvePlatformFavicon({ isRootDomain: true, logoVersion: null });
    const href = resolvePlatformFavicon({
      isRootDomain: true,
      logoVersion: settings.logoVersion,
    });
    assert.equal(settings.logoVersion, second.updatedAt.getTime());
    assert.equal(href, `/api/platform/favicon?v=${second.updatedAt.getTime()}`);
    assert.notEqual(href, beforeUpload);
    assert.notEqual(href, `/api/platform/favicon?v=${first.updatedAt.getTime()}`);

    // A tenant's own logo wins; a tenant without one falls back to the
    // platform favicon (never the Next.js triangle).
    assert.equal(
      resolvePlatformFavicon({
        isRootDomain: false,
        logoVersion: settings.logoVersion,
        tenantLogoUrl: "/uploads/branding/resto1/logo.png",
      }),
      "/uploads/branding/resto1/logo.png"
    );
    assert.equal(
      resolvePlatformFavicon({
        isRootDomain: false,
        logoVersion: settings.logoVersion,
      }),
      `/api/platform/favicon?v=${settings.logoVersion}`
    );
    assert.equal(
      resolvePlatformFavicon({ isRootDomain: false, logoVersion: null }),
      DEFAULT_PLATFORM_FAVICON
    );
  });

  it("serves the uploaded logo bytes as the favicon, versioned and unversioned", async () => {
    const versioned = await faviconGET(
      new Request("http://localhost/api/platform/favicon?v=123")
    );
    assert.equal(versioned.status, 200);
    assert.equal(versioned.headers.get("content-type"), "image/png");
    assert.equal(
      versioned.headers.get("cache-control"),
      "public, max-age=31536000, immutable"
    );
    assert.deepEqual(
      Buffer.from(await versioned.arrayBuffer()),
      Buffer.from(PNG)
    );

    // An unversioned hit must revalidate, never stick to stale bytes.
    const unversioned = await faviconGET(
      new Request("http://localhost/api/platform/favicon")
    );
    assert.equal(unversioned.status, 200);
    assert.equal(unversioned.headers.get("content-type"), "image/png");
    assert.equal(
      unversioned.headers.get("cache-control"),
      "no-cache, must-revalidate"
    );
    assert.deepEqual(
      Buffer.from(await unversioned.arrayBuffer()),
      Buffer.from(PNG)
    );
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
    const response = await faviconGET(
      new Request("http://localhost/api/platform/favicon?v=999")
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/x-icon");
    assert.equal(
      resolvePlatformFavicon({ isRootDomain: true, logoVersion: null }),
      DEFAULT_PLATFORM_FAVICON
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.byteLength > 0);
  });
});
