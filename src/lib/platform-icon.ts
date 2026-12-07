import { promises as fs } from "fs";
import path from "path";

// Committed default favicon (a copy of public/favicon.ico, which is also served
// directly at /favicon.ico for tenants). Read lazily, only when no platform
// logo is configured.
export async function readDefaultPlatformIcon(): Promise<Buffer> {
  return fs.readFile(
    path.join(process.cwd(), "public", "platform-fallback-icon.ico")
  );
}
