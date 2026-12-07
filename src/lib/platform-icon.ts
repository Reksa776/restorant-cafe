import { promises as fs } from "fs";
import path from "path";

// Committed default favicon (a copy of src/app/favicon.ico under public/ so it
// is present in `next start` and standalone builds). Read lazily, only when no
// platform logo is configured.
export async function readDefaultPlatformIcon(): Promise<Buffer> {
  return fs.readFile(
    path.join(process.cwd(), "public", "platform-fallback-icon.ico")
  );
}
