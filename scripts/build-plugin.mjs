/**
 * Build the install-ready plugin (zero npm install at install time):
 *  1. core bundle (core + fast-flights-ts + undici + socks) → lib/core.bundle.mjs
 *  2. official @hana/plugin-sdk bundle (from openhanako repo) → assets/hana-sdk.mjs
 *  3. panel.js / panel.css → assets/
 *
 *   node scripts/build-plugin.mjs [--hana-repo D:/cindy-program/openhanako]
 */
import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = path.join(ROOT, "plugins/flight-hunter");
const args = process.argv.slice(2);
const hanaRepoIdx = args.indexOf("--hana-repo");
const HANA_REPO = hanaRepoIdx >= 0 ? args[hanaRepoIdx + 1] : path.resolve(ROOT, "../openhanako");

// 1. core bundle
const coreResult = await esbuild.build({
  entryPoints: [path.join(ROOT, "packages/core/src/index.ts")],
  outfile: path.join(PLUGIN, "lib/core.bundle.mjs"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  minify: true,
  sourcemap: false,
  // bundled CJS deps (undici/socks) call require() for node builtins at init;
  // provide a real require so the ESM shim works inside the host process
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
const coreSize = fs.statSync(path.join(PLUGIN, "lib/core.bundle.mjs")).size;
console.log(`core.bundle.mjs: ${(coreSize / 1024).toFixed(1)} KB`);

// 2. SDK bundle (browser)
const sdkEntry = path.join(HANA_REPO, "packages/plugin-sdk/src/index.ts");
const protocolEntry = path.join(HANA_REPO, "packages/plugin-protocol/src/index.ts");
if (!fs.existsSync(sdkEntry)) {
  console.warn(`WARN: openhanako repo not found at ${HANA_REPO} — SDK bundle skipped (panel falls back to raw protocol)`);
} else {
  fs.mkdirSync(path.join(PLUGIN, "assets"), { recursive: true });
  await esbuild.build({
    entryPoints: [sdkEntry],
    outfile: path.join(PLUGIN, "assets/hana-sdk.mjs"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    alias: { "@hana/plugin-protocol": protocolEntry },
    logLevel: "warning",
  });
  const sdkSize = fs.statSync(path.join(PLUGIN, "assets/hana-sdk.mjs")).size;
  console.log(`hana-sdk.mjs: ${(sdkSize / 1024).toFixed(1)} KB`);
}

// 3. panel assets
fs.mkdirSync(path.join(PLUGIN, "assets"), { recursive: true });
fs.copyFileSync(path.join(PLUGIN, "assets-src/panel.js"), path.join(PLUGIN, "assets/panel.js"));
fs.copyFileSync(path.join(PLUGIN, "assets-src/panel.css"), path.join(PLUGIN, "assets/panel.css"));
console.log("panel.js / panel.css copied to assets/");

// 4. stamp build id into ?v= queries so host module cache busts across rebuilds
//    (host freshImport only cache-busts top-level files, not static dep graphs)
const BUILD = Date.now().toString(36);
const stampTargets = [
  "lib/service.js",
  "lib/parse.js",
  "lib/command-lib.js",
  "routes/api.js",
  ...fs.readdirSync(path.join(PLUGIN, "tools")).filter((f) => f.endsWith(".js")).map((f) => `tools/${f}`),
  ...fs.readdirSync(path.join(PLUGIN, "commands")).filter((f) => f.endsWith(".js")).map((f) => `commands/${f}`),
];
for (const rel of stampTargets) {
  const file = path.join(PLUGIN, rel);
  const src = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, src.replace(/\?v=[A-Za-z0-9_]+/g, `?v=${BUILD}`), "utf8");
}
console.log(`stamped build id ${BUILD} into ${stampTargets.length} files`);
console.log("plugin build done.");