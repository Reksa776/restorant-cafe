import { assertLiveTestTarget } from "../setup"; // MUST stay first (DB pin + safety)

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { prisma } from "@/lib/prisma";
import { importMenuCsv } from "@/services/menu/menu-import.service";

// ============================================================
// MENU CSV IMPORT — restaurantId ISOLATION (real MariaDB)
//
// Proves that a bulk import for tenant A:
//   - creates products/categories ONLY under A's restaurantId;
//   - never touches tenant B's catalog;
//   - is atomic for ALL_OR_NOTHING (a bad row writes nothing);
//   - writes only valid rows for the explicit VALID_ONLY choice.
//
// Run:
//   npx tsx --test tests/integration/menu-import.integration.test.ts
// ============================================================

const TAG = `mci-${Date.now()}`;
const REST_A = `${TAG}-rest-a`;
const REST_B = `${TAG}-rest-b`;

const CSV_A = [
  "nama,harga,kategori,status,tersedia",
  "Es Kopi Susu,18000,Minuman,aktif,ya",
  "Croissant,25000,Makanan,aktif,ya",
].join("\n");

before(async () => {
  await prisma.restaurant.create({
    data: { id: REST_A, slug: `${TAG}-a`, name: `${TAG} A` },
  });
  await prisma.restaurant.create({
    data: { id: REST_B, slug: `${TAG}-b`, name: `${TAG} B` },
  });
});

after(async () => {
  const ids = [REST_A, REST_B];
  await prisma.product.deleteMany({ where: { restaurantId: { in: ids } } });
  await prisma.category.deleteMany({ where: { restaurantId: { in: ids } } });
  await prisma.restaurantSubscription.deleteMany({
    where: { restaurantId: { in: ids } },
  });
  await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe("menu CSV import tenant isolation", () => {
  it("runs against the approved test database", async () => {
    await assertLiveTestTarget(prisma);
  });

  it("imports categories/products only for the requesting restaurantId", async () => {
    const result = await importMenuCsv(REST_A, {
      csv: CSV_A,
      mode: "ALL_OR_NOTHING",
    });

    assert.equal(result.imported, 2);
    assert.equal(result.categoriesCreated, 2);
    assert.equal(result.skipped.length, 0);

    const productsA = await prisma.product.findMany({
      where: { restaurantId: REST_A },
      select: { name: true },
      orderBy: { name: "asc" },
    });
    assert.deepEqual(
      productsA.map((product) => product.name),
      ["Croissant", "Es Kopi Susu"]
    );

    const categoriesA = await prisma.category.findMany({
      where: { restaurantId: REST_A },
      select: { name: true },
      orderBy: { name: "asc" },
    });
    assert.deepEqual(
      categoriesA.map((category) => category.name),
      ["Makanan", "Minuman"]
    );

    // Tenant B is completely untouched.
    assert.equal(
      await prisma.product.count({ where: { restaurantId: REST_B } }),
      0
    );
    assert.equal(
      await prisma.category.count({ where: { restaurantId: REST_B } }),
      0
    );
  });

  it("rejects the whole batch for ALL_OR_NOTHING without writing anything", async () => {
    const beforeCount = await prisma.product.count({
      where: { restaurantId: REST_B },
    });

    await assert.rejects(
      () =>
        importMenuCsv(REST_B, {
          csv: [
            "nama,harga,kategori",
            "Teh Manis,5000,Minuman",
            "Rusak,-100,Minuman",
          ].join("\n"),
          mode: "ALL_OR_NOTHING",
        }),
      /baris bermasalah/i
    );

    assert.equal(
      await prisma.product.count({ where: { restaurantId: REST_B } }),
      beforeCount
    );
    assert.equal(
      await prisma.category.count({ where: { restaurantId: REST_B } }),
      0
    );
  });

  it("imports only valid rows for the explicit VALID_ONLY choice", async () => {
    const result = await importMenuCsv(REST_B, {
      csv: [
        "nama,harga,kategori",
        "Teh Manis,5000,Minuman",
        "Rusak,-100,Minuman",
      ].join("\n"),
      mode: "VALID_ONLY",
    });

    assert.equal(result.imported, 1);
    assert.equal(result.skipped.length, 1);
    assert.equal(result.skipped[0].line, 3);

    const productsB = await prisma.product.findMany({
      where: { restaurantId: REST_B },
      select: { name: true },
    });
    assert.deepEqual(
      productsB.map((product) => product.name),
      ["Teh Manis"]
    );

    // A still owns exactly its original two products.
    assert.equal(
      await prisma.product.count({ where: { restaurantId: REST_A } }),
      2
    );
  });

  it("does not duplicate an existing tenant product on re-import", async () => {
    await assert.rejects(
      () =>
        importMenuCsv(REST_A, {
          csv: ["nama,harga,kategori", "Es Kopi Susu,18000,Minuman"].join("\n"),
          mode: "ALL_OR_NOTHING",
        }),
      /sudah ada/i
    );

    assert.equal(
      await prisma.product.count({ where: { restaurantId: REST_A } }),
      2
    );
  });
});
