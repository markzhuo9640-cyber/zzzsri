/**
 * Package the install-ready plugin as a .zip for drag-install into HanaAgent.
 * Excludes tests / source-only dirs. Output: dist-plugin/flight-hunter-<version>.zip
 *   node scripts/package-plugin.mjs
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = path.join(ROOT, "plugins/flight-hunter");
const OUT = path.join(ROOT, "dist-plugin");
const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, "manifest.json"), "utf8"));

// ensure built artifacts exist
if (!fs.existsSync(path.join(PLUGIN, "lib/core.bundle.mjs"))) {
  console.error("core.bundle.mjs missing — run: node scripts/build-plugin.mjs");
  process.exit(1);
}

fs.mkdirSync(OUT, { recursive: true });
const staging = path.join(OUT, "flight-hunter");
fs.rmSync(staging, { recursive: true, force: true });

const EXCLUDE_DIRS = new Set(["test", "assets-src", "node_modules"]);
function copy(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isDirectory() && EXCLUDE_DIRS.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copy(s, d);
    else fs.copyFileSync(s, d);
  }
}
copy(PLUGIN, staging);

const zipName = `flight-hunter-${manifest.version}.zip`;
const zipPath = path.join(OUT, zipName);
fs.rmSync(zipPath, { force: true });

// Use bundled git's archive? No — use PowerShell Compress-Archive on Windows, zip elsewhere.
if (process.platform === "win32") {
  execFileSync("powershell", [
    "-NoProfile", "-Command",
    `Compress-Archive -Path '${staging}' -DestinationPath '${zipPath}' -Force`,
  ]);
} else {
  execFileSync("zip", ["-r", "-q", zipPath, "flight-hunter"], { cwd: OUT });
}

const bytes = fs.statSync(zipPath).size;
console.log(`packaged ${zipName} (${(bytes / 1024).toFixed(1)} KB)`);
console.log(`drag this zip into HanaAgent → 设置 → 插件 install area`);