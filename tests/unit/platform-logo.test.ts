import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PLATFORM_FAVICON,
  PLATFORM_LOGO_MAX_BYTES,
  platformFaviconUrl,
  platformLogoUrl,
  resolvePlatformFavicon,
  sniffPlatformLogoMime,
  validatePlatformLogo,
} from "@/lib/platform-logo";
import type { AppError } from "@/lib/errors";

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

describe("platform logo validation", () => {
  it("accepts a valid PNG and WebP", () => {
    assert.deepEqual(
      validatePlatformLogo({
        declaredType: "image/png",
        size: PNG.byteLength,
        bytes: PNG,
      }),
      { mime: "image/png", ext: "png" }
    );
    assert.deepEqual(
      validatePlatformLogo({
        declaredType: "image/webp",
        size: WEBP.byteLength,
        bytes: WEBP,
      }),
      { mime: "image/webp", ext: "webp" }
    );
  });

  it("rejects SVG even when the client claims image/png", () => {
    assert.equal(sniffPlatformLogoMime(SVG), null);
    assert.throws(
      () =>
        validatePlatformLogo({
          declaredType: "image/png",
          size: SVG.byteLength,
          bytes: SVG,
        }),
      (error: unknown) => errorCode(error) === "UNSUPPORTED_LOGO_TYPE"
    );
  });

  it("rejects JPEG/GIF images (only PNG/WebP are allowed)", () => {
    assert.throws(
      () =>
        validatePlatformLogo({
          declaredType: "image/png",
          size: JPEG.byteLength,
          bytes: JPEG,
        }),
      (error: unknown) => errorCode(error) === "UNSUPPORTED_LOGO_TYPE"
    );
  });

  it("rejects a file larger than 2 MB before sniffing", () => {
    const oversized = new Uint8Array(PLATFORM_LOGO_MAX_BYTES + 1);
    oversized.set(PNG);
    assert.throws(
      () =>
        validatePlatformLogo({
          declaredType: "image/png",
          size: oversized.byteLength,
          bytes: oversized,
        }),
      (error: unknown) => errorCode(error) === "LOGO_TOO_LARGE"
    );
  });

  it("builds versioned public URLs and omits them without a stored logo", () => {
    assert.equal(platformLogoUrl(null, 123), null);
    assert.equal(platformLogoUrl("/uploads/platform/app/a.png", 123), "/api/platform/logo?v=123");
    assert.equal(platformFaviconUrl(456), "/api/platform/favicon?v=456");
    assert.equal(platformFaviconUrl(null), "/api/platform/favicon?v=0");
  });

  it("uses the versioned route only on the root host with an uploaded logo", () => {
    assert.equal(
      resolvePlatformFavicon(true, 1700000000000),
      "/api/platform/favicon?v=1700000000000"
    );
    // A newer upload stamp produces a different href, so the browser refetches.
    assert.notEqual(
      resolvePlatformFavicon(true, 1700000000001),
      resolvePlatformFavicon(true, 1700000000000)
    );
    // No logo yet, and every store subdomain, keep the committed default.
    assert.equal(resolvePlatformFavicon(true, null), DEFAULT_PLATFORM_FAVICON);
    assert.equal(resolvePlatformFavicon(false, 1700000000000), DEFAULT_PLATFORM_FAVICON);
    assert.equal(resolvePlatformFavicon(false, null), DEFAULT_PLATFORM_FAVICON);
  });
});
