/** Lightweight incremental run: nearest weekend + nearest holiday, RPC budget 20. */
import { pathToFileURL } from "node:url";
import { run } from "./run-full.js";
import { parseCliArgs } from "./io.js";

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  run({
    mode: "incremental",
    prevDir: args.prev ?? ".prev",
    outDir: args.out ?? "output",
    budget: args.budget ? Number(args.budget) : 20,
    offline: args.offline === "true",
    pwaUrl: args["pwa-url"],
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}