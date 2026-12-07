import { promises as fs } from "fs";
import path from "path";

// Committed BRAND fallback icon (the same multi-size ICO as public/favicon.ico:
// an espresso/cream receipt mark, never the Next.js triangle). Read lazily,
// only when no platform logo is configured.
export async function readDefaultPlatformIcon(): Promise<Buffer> {
  return fs.readFile(
    path.join(process.cwd(), "public", "platform-fallback-icon.ico")
  );
}
