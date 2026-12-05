#!/usr/bin/env node
/**
 * Fail-fast gate for a production Next.js build.
 *
 * Run BEFORE `.next` is promoted and BEFORE `next start` is allowed to run:
 *
 *   node tools/verify-production-build.mjs            # checks ./.next
 *   node tools/verify-production-build.mjs .next.incoming
 *
 * Exits 0 only when the directory looks like a COMPLETE `next build` output.
 * A missing/partial `.next` (interrupted build, half-finished rsync, wrong
 * working directory) is the exact cause of Next's runtime error:
 *   "Could not find a production build in the '.next' directory"
 * so this gate turns it into a clear failure at the point where it can still
 * be fixed — without touching the currently running release.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const distDir = path.resolve(process.argv[2] || ".next");
const problems = [];

function readJson(name) {
  const file = path.join(distDir, name);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    problems.push(
      `${name} tidak bisa dibaca/di-parse (${error instanceof Error ? error.message : String(error)}).`
    );
    return null;
  }
}

function requireFile(name) {
  const file = path.join(distDir, name);
  if (!existsSync(file) || !statSync(file).isFile()) {
    problems.push(`${name} tidak ditemukan.`);
    return false;
  }
  return true;
}

if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
  problems.push(`Direktori ${distDir} tidak ada.`);
} else {
  // BUILD_ID is the marker `next start` reads first; without it Next refuses
  // to boot in production.
  if (requireFile("BUILD_ID")) {
    const buildId = readFileSync(path.join(distDir, "BUILD_ID"), "utf8").trim();
    if (!buildId) {
      problems.push("BUILD_ID kosong (build tidak selesai).");
    }
  }

  // Everything `next start` needs to route a request.
  const hasRequiredServerFiles = requireFile("required-server-files.json");
  requireFile("routes-manifest.json");
  requireFile("prerender-manifest.json");
  requireFile("build-manifest.json");

  const requiredServerFiles = hasRequiredServerFiles
    ? readJson("required-server-files.json")
    : null;
  if (requiredServerFiles && typeof requiredServerFiles.config !== "object") {
    problems.push("required-server-files.json tidak berisi konfigurasi server.");
  }

  const staticDir = path.join(distDir, "static");
  if (!existsSync(staticDir) || !statSync(staticDir).isDirectory()) {
    problems.push("Direktori static/ tidak ditemukan (aset klien hilang).");
  }
}

if (problems.length > 0) {
  console.error("");
  console.error("✖ Production build TIDAK valid — server tidak boleh dijalankan.");
  console.error(`  Direktori diperiksa: ${distDir}`);
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("");
  console.error("Perbaikan:");
  console.error("  npm run build          # build di mesin build, harus exit 0");
  console.error("  npm run verify:build   # pastikan artefak .next lengkap");
  console.error(
    "  Jangan jalankan/restart PM2 sebelum artefak .next lengkap terpasang."
  );
  console.error("");
  process.exit(1);
}

const buildId = readFileSync(path.join(distDir, "BUILD_ID"), "utf8").trim();
console.log(`✔ Production build valid (BUILD_ID=${buildId}, dir=${distDir}).`);
