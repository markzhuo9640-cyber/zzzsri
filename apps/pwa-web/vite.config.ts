import { defineConfig } from "vite";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Dev server serves the data contract files from the runner output (../../output)
 * or the bundled sample data. In production the files sit next to index.html on
 * gh-pages, so the app fetches them with plain relative URLs.
 */
function dataMiddleware() {
  const candidates = [
    path.resolve(__dirname, "../../output"),
    path.resolve(__dirname, "sample"),
  ];
  const dataDir = candidates.find((d) => fs.existsSync(path.join(d, "latest.json"))) ?? candidates[1]!;
  return {
    name: "flight-hunter-data",
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const m = /^\/(latest|history_30d|digest_latest)\.json/.exec(req.url ?? "");
        if (m) {
          const file = path.join(dataDir, `${m[1]}.json`);
          if (fs.existsSync(file)) {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(fs.readFileSync(file));
            return;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [dataMiddleware()],
  build: {
    target: "es2022",
    assetsInlineLimit: 2048,
  },
  server: { port: 5173 },
  preview: { port: 4173 },
});