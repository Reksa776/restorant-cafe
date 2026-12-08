import { assertLiveTestTarget } from "../setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { uploadHardwareAddonImage } from "@/services/upload/hardware-addon-image.service";
import {
  createHardwareAddon,
  getPublicHardwareAddons,
  listHardwareAddons,
  updateHardwareAddon,
} from "@/services/saas/hardware-addon.service";
import { getBranchBillingBreakdown } from "@/services/billing/branch-billing.service";

// ============================================================
// ADD-ON HARDWARE — katalog sekali beli, terpisah dari langganan.
//
// Proves:
//   1. only SUPER_ADMIN (verified in the DB) may write the catalog (403);
//   2. price <= 0 is refused with a 400 validation error;
//   3. the public query returns ONLY isActive rows, ordered by
//      sortOrder ASC (then createdAt ASC);
//   4. hardware never changes the recurring subscription total;
//   5. the optional catalog image can only be uploaded by an active
//      SUPER_ADMIN, only real JPEG/PNG/WebP bytes under 2 MB are accepted,
//      and `imageUrl` accepts only our own upload path (or null).
// ============================================================

// Minimal valid PNG header (enough for the magic-byte sniff).
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52,
]);

const tag = `Hw${Date.now()}`;
let restaurantId = "";
let superAdminId = "";
let tenantAdminId = "";
let imageUploadDir = "";
let uploadedImageUrl = "";
const slugs = [`${tag}-a`, `${tag}-b`, `${tag}-c`].map((slug) =>
  slug.toLowerCase()
);

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}
function statusCode(error: unknown): number | undefined {
  return (error as { statusCode?: number } | null)?.statusCode;
}

before(async () => {
  imageUploadDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "resto-hardware-image-")
  );
  process.env.STORAGE_DRIVER = "local";
  process.env.PLATFORM_UPLOAD_DIR = imageUploadDir;

  const passwordHash = await bcrypt.hash("TestPass-123", 10);
  const restaurant = await prisma.restaurant.create({
    data: { slug: `${tag}-tenant`.toLowerCase(), name: `${tag} Tenant` },
  });
  restaurantId = restaurant.id;
  await prisma.branch.create({
    data: { restaurantId, code: "MAIN", name: "Main" },
  });
  await prisma.restaurantSubscription.create({
    data: {
      restaurantId,
      planCode: "PRO",
      billingCycle: "MONTHLY",
      status: "ACTIVE",
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    },
  });

  const users = await Promise.all([
    prisma.user.create({
      data: {
        restaurantId: null,
        name: "Platform Owner",
        email: `${tag.toLowerCase()}-super@test.local`,
        password: passwordHash,
        role: "SUPER_ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        restaurantId,
        name: "Tenant Admin",
        email: `${tag.toLowerCase()}-admin@test.local`,
        password: passwordHash,
        role: "ADMIN",
      },
    }),
  ]);
  superAdminId = users[0].id;
  tenantAdminId = users[1].id;
});

after(async () => {
  const ids = [restaurantId].filter(Boolean);
  await prisma.hardwareAddon.deleteMany({
    where: { slug: { contains: tag.toLowerCase() } },
  });
  await prisma.platformAuditLog.deleteMany({
    where: { entityType: "HardwareAddon" },
  });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: ids } },
  });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: ids } } });
  await prisma.user.deleteMany({
    where: { email: { contains: tag.toLowerCase() } },
  });
  await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
  await fs.rm(imageUploadDir, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("Hardware add-on catalog", () => {
  it("is connected to the approved isolated test database", async () => {
    await assertLiveTestTarget(prisma);
    assert.ok(superAdminId && tenantAdminId);
  });

  it("rejects a non-SUPER_ADMIN writer with 403", async () => {
    await assert.rejects(
      () =>
        createHardwareAddon(
          { name: "Tablet Kasir", price: 2_500_000 },
          tenantAdminId
        ),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );
  });

  it("rejects price <= 0 with a 400 validation error", async () => {
    for (const price of [0, -1, 1.5]) {
      await assert.rejects(
        () =>
          createHardwareAddon(
            { name: "Printer Struk", price, slug: `${tag}-bad` },
            superAdminId
          ),
        (error: unknown) =>
          errorCode(error) === "VALIDATION_ERROR" && statusCode(error) === 400
      );
    }
  });

  it("creates rows and publishes only active ones, ordered by sortOrder", async () => {
    const second = await createHardwareAddon(
      {
        name: "Printer Struk",
        slug: slugs[0],
        price: 1_200_000,
        unitLabel: "unit",
        sortOrder: 20,
      },
      superAdminId
    );
    await createHardwareAddon(
      {
        name: "Tablet Kasir",
        slug: slugs[1],
        price: 3_500_000,
        unitLabel: "unit",
        sortOrder: 10,
      },
      superAdminId
    );
    await createHardwareAddon(
      {
        name: "Laci Uang (nonaktif)",
        slug: slugs[2],
        price: 900_000,
        isActive: false,
        sortOrder: 0,
      },
      superAdminId
    );

    const publicRows = await getPublicHardwareAddons();
    const ours = publicRows.filter((row) => slugs.includes(row.slug));
    assert.equal(ours.length, 2);
    assert.deepEqual(
      ours.map((row) => row.slug),
      [slugs[1], slugs[0]]
    );
    assert.ok(ours.every((row) => row.isActive));

    const all = (await listHardwareAddons()).filter((row) =>
      slugs.includes(row.slug)
    );
    assert.equal(all.length, 3);
    assert.ok(second.id);

    await updateHardwareAddon(second.id, { price: 1_300_000 }, superAdminId);
    const updated = await prisma.hardwareAddon.findUniqueOrThrow({
      where: { id: second.id },
    });
    assert.equal(updated.price, 1_300_000);
  });

  it("rejects a non-SUPER_ADMIN image upload with 403", async () => {
    await assert.rejects(
      () =>
        uploadHardwareAddonImage(
          tenantAdminId,
          new File([PNG], "tablet.png", { type: "image/png" })
        ),
      (error: unknown) =>
        errorCode(error) === "FORBIDDEN" && statusCode(error) === 403
    );
  });

  it("rejects SVG and spoofed files with 400", async () => {
    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    );
    await assert.rejects(
      () =>
        uploadHardwareAddonImage(
          superAdminId,
          new File([svg], "tablet.svg", { type: "image/svg+xml" })
        ),
      (error: unknown) =>
        errorCode(error) === "UNSUPPORTED_IMAGE_TYPE" &&
        statusCode(error) === 400
    );

    // A `.png` name + `image/png` Content-Type over non-image bytes must fail:
    // only magic bytes decide.
    const fake = new TextEncoder().encode("this is not an image");
    await assert.rejects(
      () =>
        uploadHardwareAddonImage(
          superAdminId,
          new File([fake], "fake.png", { type: "image/png" })
        ),
      (error: unknown) =>
        errorCode(error) === "UNSUPPORTED_IMAGE_TYPE" &&
        statusCode(error) === 400
    );
  });

  it("rejects an oversized image with 400", async () => {
    const oversized = new Uint8Array(2 * 1024 * 1024 + 1);
    await assert.rejects(
      () =>
        uploadHardwareAddonImage(
          superAdminId,
          new File([oversized], "big.png", { type: "image/png" })
        ),
      (error: unknown) =>
        errorCode(error) === "IMAGE_TOO_LARGE" && statusCode(error) === 400
    );
  });

  it("accepts a valid image and stores it under the hardware scope", async () => {
    const result = await uploadHardwareAddonImage(
      superAdminId,
      new File([PNG], "tablet.png", { type: "image/png" })
    );
    uploadedImageUrl = result.url;

    assert.match(
      result.url,
      /^\/uploads\/platform\/hardware\/[0-9a-f-]{36}\.png$/
    );
    assert.equal(result.mime, "image/png");

    const diskPath = path.join(
      imageUploadDir,
      "hardware",
      path.basename(result.url)
    );
    assert.deepEqual(Buffer.from(await fs.readFile(diskPath)), Buffer.from(PNG));
  });

  it("only accepts a stored upload URL (or null) for imageUrl", async () => {
    for (const imageUrl of [
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "https://evil.example/tablet.png",
      "/uploads/products/resto1/tablet.png",
      "/uploads/platform/hardware/../../etc/passwd.png",
    ]) {
      await assert.rejects(
        () =>
          createHardwareAddon(
            {
              name: "Tablet Kasir",
              slug: `${tag}-bad-image`,
              price: 1_000_000,
              imageUrl,
            },
            superAdminId
          ),
        (error: unknown) =>
          errorCode(error) === "VALIDATION_ERROR" &&
          statusCode(error) === 400
      );
    }

    const created = await createHardwareAddon(
      {
        name: "Tablet Kasir Gambar",
        slug: `${tag}-image`,
        price: 1_000_000,
        imageUrl: uploadedImageUrl,
        sortOrder: 30,
      },
      superAdminId
    );
    assert.equal(created.imageUrl, uploadedImageUrl);

    const cleared = await updateHardwareAddon(
      created.id,
      { imageUrl: null },
      superAdminId
    );
    assert.equal(cleared.imageUrl, null);

    const restored = await updateHardwareAddon(
      created.id,
      { imageUrl: uploadedImageUrl },
      superAdminId
    );
    assert.equal(restored.imageUrl, uploadedImageUrl);

    // Omitting the field must never wipe an existing picture.
    const untouched = await updateHardwareAddon(
      created.id,
      { price: 1_100_000 },
      superAdminId
    );
    assert.equal(untouched.imageUrl, uploadedImageUrl);
  });

  it("publishes imageUrl without changing the active filter or order", async () => {
    const rows = await getPublicHardwareAddons();
    const ours = rows.filter((row) => slugs.includes(row.slug));

    assert.deepEqual(
      ours.map((row) => row.slug),
      [slugs[1], slugs[0]]
    );
    assert.ok(ours.every((row) => row.isActive));

    const withImage = rows.find(
      (row) => row.slug === `${tag}-image`.toLowerCase()
    );
    assert.equal(withImage?.imageUrl, uploadedImageUrl);
  });

  it("stays outside the recurring subscription total", async () => {
    const before = await getBranchBillingBreakdown(restaurantId);
    await createHardwareAddon(
      {
        name: "Kiosk Stand",
        slug: `${tag}-d`,
        price: 750_000,
      },
      superAdminId
    );
    const after = await getBranchBillingBreakdown(restaurantId);
    slugs.push(`${tag}-d`.toLowerCase());

    assert.equal(after.totalRecurring, before.totalRecurring);
    assert.equal(after.baseAmount, before.baseAmount);
    assert.equal(after.extraBranchAmount, before.extraBranchAmount);
  });
});
