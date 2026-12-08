import crypto from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { AppError } from "@/lib/errors";

// ============================================================
// FILE STORAGE ABSTRACTION
//
// Default: the existing local filesystem adapter (same directories, same
// public URLs, same serving routes). Optional: any S3-compatible bucket via
// STORAGE_DRIVER=s3 and S3_* env vars.
//
// The upload services keep ALL validation (size, magic-byte MIME, server
// generated filename) and only delegate persistence/deletion here. That keeps
// the local path unchanged while making the S3 switch a configuration change.
// ============================================================

export type StorageDriver = "local" | "s3";

export type StorageKind = "products" | "branding" | "avatars" | "platform";

export interface StorageSaveInput {
  /** Tenant/user directory scope. Sanitized by the caller already. */
  scopeId: string;
  filename: string;
  bytes: Buffer;
  contentType: string;
}

export interface StorageReadResult {
  bytes: Buffer;
  contentType: string;
}

export interface StorageAdapter {
  readonly driver: StorageDriver;
  save(input: StorageSaveInput): Promise<{ url: string }>;
  /** `scopeId` (tenant/user) is enforced when provided. */
  deleteByUrl(
    url: string | null | undefined,
    scopeId?: string
  ): Promise<boolean>;
  /**
   * Read an object previously stored by this adapter (used by the platform
   * logo/favicon routes). Returns null for a missing/foreign object — callers
   * fall back to the built-in icon instead of failing the request.
   */
  readByUrl(url: string | null | undefined): Promise<StorageReadResult | null>;
}

export interface StorageTarget {
  kind: StorageKind;
  rootDir: string;
  urlPrefix: string;
}

export function storageTarget(kind: StorageKind): StorageTarget {
  if (kind === "products") {
    return {
      kind,
      rootDir: path.resolve(
        process.env.PRODUCT_UPLOAD_DIR?.trim() || "uploads/products"
      ),
      urlPrefix: "/uploads/products/",
    };
  }
  if (kind === "branding") {
    return {
      kind,
      rootDir: path.resolve(
        process.env.BRANDING_UPLOAD_DIR?.trim() || "uploads/branding"
      ),
      urlPrefix: "/uploads/branding/",
    };
  }
  if (kind === "platform") {
    return {
      kind,
      rootDir: path.resolve(
        process.env.PLATFORM_UPLOAD_DIR?.trim() || "uploads/platform"
      ),
      urlPrefix: "/uploads/platform/",
    };
  }
  return {
    kind,
    rootDir: path.resolve(
      process.env.AVATAR_UPLOAD_DIR?.trim() || "uploads/avatars"
    ),
    urlPrefix: "/uploads/avatars/",
  };
}

function storageDriver(): StorageDriver {
  return (process.env.STORAGE_DRIVER || "local").trim().toLowerCase() === "s3"
    ? "s3"
    : "local";
}

// ------------------------------------------------------------
// Local filesystem adapter (default)
// ------------------------------------------------------------
class LocalStorageAdapter implements StorageAdapter {
  readonly driver = "local" as const;

  constructor(
    private readonly rootDir: string,
    private readonly urlPrefix: string
  ) {}

  async save(input: StorageSaveInput): Promise<{ url: string }> {
    const dir = path.join(/* turbopackIgnore: true */ this.rootDir, input.scopeId);
    try {
      await fs.mkdir(dir, { recursive: true });
      // FileHandle avoids Turbopack treating the dynamic tenant/UUID path as
      // a build-time file glob.
      const handle = await fs.open(
        path.join(/* turbopackIgnore: true */ dir, input.filename),
        "wx"
      );
      try {
        await handle.writeFile(input.bytes);
      } finally {
        await handle.close();
      }
    } catch (error) {
      console.error("Failed to save uploaded file:", error);
      throw new AppError("Upload failed", 500, "UPLOAD_FAILED");
    }

    return { url: `${this.urlPrefix}${input.scopeId}/${input.filename}` };
  }

  private contentTypeFor(relative: string): string {
    const ext = relative.slice(relative.lastIndexOf(".") + 1).toLowerCase();
    const byExt: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      ico: "image/x-icon",
    };
    return byExt[ext] ?? "application/octet-stream";
  }

  async readByUrl(
    url: string | null | undefined
  ): Promise<StorageReadResult | null> {
    if (!url || !url.startsWith(this.urlPrefix)) return null;
    const relative = url.slice(this.urlPrefix.length);
    const absolute = path.resolve(this.rootDir, relative);
    const rootWithSep = this.rootDir.endsWith(path.sep)
      ? this.rootDir
      : `${this.rootDir}${path.sep}`;
    if (!absolute.startsWith(rootWithSep)) return null;
    try {
      const bytes = await fs.readFile(absolute);
      return { bytes, contentType: this.contentTypeFor(relative) };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        console.warn(`Failed to read stored file ${url}:`, error);
      }
      return null;
    }
  }

  async deleteByUrl(
    url: string | null | undefined,
    scopeId?: string
  ): Promise<boolean> {
    if (!url || !url.startsWith(this.urlPrefix)) return false;

    const relative = url.slice(this.urlPrefix.length);
    if (scopeId && !relative.startsWith(`${scopeId}/`)) return false;
    const absolute = path.resolve(this.rootDir, relative);
    const rootWithSep = this.rootDir.endsWith(path.sep)
      ? this.rootDir
      : `${this.rootDir}${path.sep}`;
    if (absolute !== this.rootDir && !absolute.startsWith(rootWithSep)) {
      console.warn(`Refusing to delete file outside upload root: ${url}`);
      return false;
    }

    try {
      await fs.unlink(absolute);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        console.warn(`Failed to delete uploaded file ${url}:`, error);
      }
      return false;
    }
  }
}

// ------------------------------------------------------------
// S3-compatible adapter (AWS SigV4 over fetch, no SDK dependency)
// ------------------------------------------------------------
interface S3Config {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
  forcePathStyle: boolean;
}

function s3Config(): S3Config {
  const endpoint = (process.env.S3_ENDPOINT || "").trim().replace(/\/+$/, "");
  const bucket = (process.env.S3_BUCKET || "").trim();
  const accessKeyId = (process.env.S3_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.S3_SECRET_ACCESS_KEY || "").trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new AppError(
      "STORAGE_DRIVER=s3 membutuhkan S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, dan S3_SECRET_ACCESS_KEY.",
      500,
      "STORAGE_CONFIG_INVALID"
    );
  }

  return {
    endpoint,
    bucket,
    region: (process.env.S3_REGION || "us-east-1").trim(),
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: (process.env.S3_PUBLIC_BASE_URL || "")
      .trim()
      .replace(/\/+$/, ""),
    forcePathStyle:
      (process.env.S3_FORCE_PATH_STYLE || "true").trim().toLowerCase() !==
      "false",
  };
}

function sha256Hex(value: Buffer | string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hmac(key: Buffer | string, value: string): Buffer {
  return crypto.createHmac("sha256", key).update(value, "utf8").digest();
}

function amzDate(now = new Date()): string {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

function signedRequest(
  method: "GET" | "PUT" | "DELETE",
  objectUrl: URL,
  body: Buffer,
  contentType: string | null
): { headers: Record<string, string> } {
  const config = s3Config();
  const date = amzDate();
  const shortDate = date.slice(0, 8);
  const payloadHash = sha256Hex(body);

  const headers: Record<string, string> = {
    host: objectUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": date,
  };
  if (contentType) headers["content-type"] = contentType;

  const signedHeaders = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaders
    .map((key) => `${key}:${headers[key].trim()}\n`)
    .join("");
  const signedHeadersValue = signedHeaders.join(";");
  const canonicalRequest = [
    method,
    objectUrl.pathname,
    "",
    canonicalHeaders,
    signedHeadersValue,
    payloadHash,
  ].join("\n");

  const scope = `${shortDate}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    date,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = hmac(
    hmac(
      hmac(hmac(`AWS4${config.secretAccessKey}`, shortDate), config.region),
      "s3"
    ),
    "aws4_request"
  );
  const signature = crypto
    .createHmac("sha256", signingKey)
    .update(stringToSign, "utf8")
    .digest("hex");

  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeadersValue}, Signature=${signature}`;

  // `host` is supplied by fetch from the URL, not as a header.
  delete headers.host;
  return { headers };
}

class S3StorageAdapter implements StorageAdapter {
  readonly driver = "s3" as const;
  private readonly prefix: string;

  constructor(private readonly target: StorageTarget) {
    this.prefix = target.urlPrefix.replace(/^\/+|\/+$/g, "");
  }

  private keyFor(scopeId: string, filename: string): string {
    return `${this.prefix}/${scopeId}/${filename}`;
  }

  private objectUrl(key: string): URL {
    const config = s3Config();
    const encoded = key
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    if (config.forcePathStyle) {
      return new URL(`${config.endpoint}/${config.bucket}/${encoded}`);
    }
    const base = new URL(config.endpoint);
    return new URL(`${base.protocol}//${config.bucket}.${base.host}/${encoded}`);
  }

  private keyFromUrl(value: string): string | null {
    const config = s3Config();
    try {
      // Root-relative path = the canonical key we expose through our own
      // serving routes (`/uploads/<kind>/...`), independent of the bucket URL.
      if (value.startsWith("/")) {
        const relativeKey = decodeURIComponent(value.replace(/^\/+/, ""));
        return relativeKey.startsWith(`${this.prefix}/`) ? relativeKey : null;
      }
      if (config.publicBaseUrl && value.startsWith(`${config.publicBaseUrl}/`)) {
        return decodeURIComponent(
          value.slice(config.publicBaseUrl.length + 1)
        );
      }
      const parsed = new URL(value);
      let pathname = parsed.pathname.replace(/^\/+/, "");
      if (config.forcePathStyle && pathname.startsWith(`${config.bucket}/`)) {
        pathname = pathname.slice(config.bucket.length + 1);
      }
      const key = decodeURIComponent(pathname);
      return key.startsWith(`${this.prefix}/`) ? key : null;
    } catch {
      return null;
    }
  }

  save(input: StorageSaveInput): Promise<{ url: string }> {
    const config = s3Config();
    const key = this.keyFor(input.scopeId, input.filename);
    const url = this.objectUrl(key);
    const { headers } = signedRequest("PUT", url, input.bytes, input.contentType);

    return fetch(url, {
      method: "PUT",
      headers,
      body: new Uint8Array(input.bytes),
    }).then(async (response) => {
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        console.error(`S3 upload failed (HTTP ${response.status}):`, text.slice(0, 300));
        throw new AppError("Upload failed", 500, "UPLOAD_FAILED");
      }
      const publicUrl = config.publicBaseUrl
        ? `${config.publicBaseUrl}/${key}`
        : url.toString();
      return { url: publicUrl };
    });
  }

  async readByUrl(
    url: string | null | undefined
  ): Promise<StorageReadResult | null> {
    if (!url) return null;
    const key = this.keyFromUrl(url);
    if (!key) return null;
    try {
      const objectUrl = this.objectUrl(key);
      const { headers } = signedRequest("GET", objectUrl, Buffer.alloc(0), null);
      const response = await fetch(objectUrl, { method: "GET", headers });
      if (!response.ok) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      return {
        bytes,
        contentType:
          response.headers.get("content-type") ?? "application/octet-stream",
      };
    } catch (error) {
      console.warn(`S3 read failed for ${key}:`, error);
      return null;
    }
  }

  async deleteByUrl(
    url: string | null | undefined,
    scopeId?: string
  ): Promise<boolean> {
    if (!url) return false;
    const key = this.keyFromUrl(url);
    if (!key) return false;
    if (scopeId && !key.startsWith(`${this.prefix}/${scopeId}/`)) return false;

    try {
      const objectUrl = this.objectUrl(key);
      const { headers } = signedRequest("DELETE", objectUrl, Buffer.alloc(0), null);
      const response = await fetch(objectUrl, { method: "DELETE", headers });
      if (response.ok || response.status === 404) return true;
      console.warn(`S3 delete failed (HTTP ${response.status}) for ${key}`);
      return false;
    } catch (error) {
      console.warn(`S3 delete failed for ${key}:`, error);
      return false;
    }
  }
}

export function createStorageAdapter(target: StorageTarget): StorageAdapter {
  return storageDriver() === "s3"
    ? new S3StorageAdapter(target)
    : new LocalStorageAdapter(target.rootDir, target.urlPrefix);
}

export { LocalStorageAdapter, S3StorageAdapter };
