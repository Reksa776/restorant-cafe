import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalStorageAdapter } from "@/services/storage/storage";

let root = "";
let adapter: LocalStorageAdapter;

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "resto-storage-"));
  adapter = new LocalStorageAdapter(root, "/uploads/products/");
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("local storage adapter", () => {
  it("writes a file under the tenant folder and returns the public URL", async () => {
    const bytes = Buffer.from("image-bytes");
    const { url } = await adapter.save({
      scopeId: "resto_a",
      filename: "one.png",
      bytes,
      contentType: "image/png",
    });

    assert.equal(url, "/uploads/products/resto_a/one.png");
    assert.equal(
      (await readFile(path.join(root, "resto_a", "one.png"))).toString(),
      "image-bytes"
    );
  });

  it("refuses to delete another tenant's file", async () => {
    assert.equal(
      await adapter.deleteByUrl("/uploads/products/resto_a/one.png", "resto_b"),
      false
    );
    assert.equal(
      await adapter.deleteByUrl("/uploads/products/resto_a/one.png", "resto_a"),
      true
    );
  });

  it("refuses paths outside the upload root", async () => {
    assert.equal(
      await adapter.deleteByUrl("/uploads/products/../secrets.txt", "resto_a"),
      false
    );
    assert.equal(await adapter.deleteByUrl("https://cdn/x.png", "resto_a"), false);
  });
});
