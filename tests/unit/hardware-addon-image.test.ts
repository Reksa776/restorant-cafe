import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AppError } from "@/lib/errors";
import {
  HARDWARE_ADDON_IMAGE_MAX_BYTES,
  parseHardwareAddonImageUrl,
  validateHardwareAddonImage,
} from "@/lib/hardware-addon-image";

// Minimal headers are enough: validation only inspects magic bytes.
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
);

function errorCode(error: unknown): string | undefined {
  return (error as AppError | undefined)?.code;
}

describe("hardware add-on image validation", () => {
  it("accepts JPEG, PNG and WebP magic bytes", () => {
    assert.deepEqual(
      validateHardwareAddonImage({
        declaredType: "image/png",
        size: PNG.byteLength,
        bytes: PNG,
      }),
      { mime: "image/png", ext: "png" }
    );
    assert.deepEqual(
      validateHardwareAddonImage({
        declaredType: "image/jpeg",
        size: JPEG.byteLength,
        bytes: JPEG,
      }),
      { mime: "image/jpeg", ext: "jpg" }
    );
    assert.deepEqual(
      validateHardwareAddonImage({
        declaredType: "image/webp",
        size: WEBP.byteLength,
        bytes: WEBP,
      }),
      { mime: "image/webp", ext: "webp" }
    );
  });

  it("rejects SVG (declared and disguised) with 400", () => {
    assert.throws(
      () =>
        validateHardwareAddonImage({
          declaredType: "image/svg+xml",
          size: SVG.byteLength,
          bytes: SVG,
        }),
      (error: unknown) => errorCode(error) === "UNSUPPORTED_IMAGE_TYPE"
    );

    // `.png` name + image/png Content-Type over SVG bytes must not pass.
    assert.throws(
      () =>
        validateHardwareAddonImage({
          declaredType: "image/png",
          size: SVG.byteLength,
          bytes: SVG,
        }),
      (error: unknown) =>
        errorCode(error) === "UNSUPPORTED_IMAGE_TYPE" &&
        (error as AppError).statusCode === 400
    );
  });

  it("rejects non-image bytes with 400", () => {
    const fake = new TextEncoder().encode("this is not an image");
    assert.throws(
      () =>
        validateHardwareAddonImage({
          declaredType: "image/png",
          size: fake.byteLength,
          bytes: fake,
        }),
      (error: unknown) =>
        errorCode(error) === "UNSUPPORTED_IMAGE_TYPE" &&
        (error as AppError).statusCode === 400
    );
  });

  it("rejects an oversized image with 400", () => {
    const oversized = new Uint8Array(HARDWARE_ADDON_IMAGE_MAX_BYTES + 1);
    oversized.set(PNG);
    assert.throws(
      () =>
        validateHardwareAddonImage({
          declaredType: "image/png",
          size: oversized.byteLength,
          bytes: oversized,
        }),
      (error: unknown) =>
        errorCode(error) === "IMAGE_TOO_LARGE" &&
        (error as AppError).statusCode === 400
    );
  });
});

describe("hardware add-on imageUrl", () => {
  it("accepts null/blank (item without a picture) and our upload path", () => {
    assert.equal(parseHardwareAddonImageUrl(null), null);
    assert.equal(parseHardwareAddonImageUrl(undefined), null);
    assert.equal(parseHardwareAddonImageUrl("   "), null);

    const url =
      "/uploads/platform/hardware/2b0c9e7a-4d1f-4c3a-9d5e-8f6a1b2c3d4e.png";
    assert.equal(parseHardwareAddonImageUrl(url), url);
  });

  it("rejects javascript:, data:, foreign and traversal URLs with 400", () => {
    for (const value of [
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "https://evil.example/tablet.png",
      "/uploads/products/resto1/tablet.png",
      "/uploads/platform/hardware/../../etc/passwd.png",
      "/uploads/platform/hardware/not-a-uuid.png",
      "/uploads/platform/hardware/2b0c9e7a-4d1f-4c3a-9d5e-8f6a1b2c3d4e.svg",
    ]) {
      assert.throws(
        () => parseHardwareAddonImageUrl(value),
        (error: unknown) =>
          errorCode(error) === "INVALID_IMAGE_URL" &&
          (error as AppError).statusCode === 400,
        `expected rejection for ${value}`
      );
    }
  });
});
