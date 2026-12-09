/**
 * Zero-bloat gh-pages publisher: ORPHAN single-commit force push.
 * Builds a fresh temp repo containing only the publish files, one commit,
 * `git push --force` → remote gh-pages history NEVER grows (repo stays < 5 MB).
 *
 *   node dist/publish.js [--dir output] [--pwa apps/pwa-web/dist] [--dry-run]
 * CI env: GITHUB_REPOSITORY + GITHUB_TOKEN (or --remote <url>).
 */
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { parseCliArgs } from "./io.js";

const exec = promisify(execFile);

export interface PublishOptions {
  /** data dir (latest.json / history / digests) */
  dir: string;
  /** optional PWA static build dir */
  pwaDir?: string;
  remote?: string;
  branch?: string;
  message?: string;
  dryRun?: boolean;
  log?: (msg: string) => void;
}

export interface PublishPlan {
  files: Array<{ name: string; bytes: number }>;
  totalBytes: number;
  remote: string;
  branch: string;
}

function listFiles(dir: string, prefix = ""): Array<{ rel: string; abs: string }> {
  const out: Array<{ rel: string; abs: string }> = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const abs = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(abs, rel));
    else out.push({ rel, abs });
  }
  return out;
}

export function buildPublishPlan(opts: PublishOptions): PublishPlan {
  const files = [
    ...listFiles(opts.dir),
    ...(opts.pwaDir ? listFiles(opts.pwaDir) : []),
  ];
  const plan = {
    files: files.map((f) => ({ name: f.rel, bytes: fs.statSync(f.abs).size })),
    totalBytes: 0,
    remote:
      opts.remote ??
      (process.env.GITHUB_REPOSITORY && process.env.GITHUB_TOKEN
        ? `https://x-access-token:${process.env.GITHUB_TOKEN}@github.com/${process.env.GITHUB_REPOSITORY}.git`
        : ""),
    branch: opts.branch ?? "gh-pages",
  };
  plan.totalBytes = plan.files.reduce((a, f) => a + f.bytes, 0);
  return plan;
}

export async function publishGhPages(opts: PublishOptions): Promise<PublishPlan> {
  const log = opts.log ?? console.log;
  const plan = buildPublishPlan(opts);
  if (plan.files.length === 0) throw new Error("nothing to publish");
  if (plan.totalBytes > 5 * 1024 * 1024) {
    throw new Error(`publish payload ${(plan.totalBytes / 1024 / 1024).toFixed(2)} MB exceeds 5 MB limit`);
  }
  log(`[publish] ${plan.files.length} files, ${(plan.totalBytes / 1024).toFixed(1)} KB → ${plan.branch} (orphan force)`);
  if (opts.dryRun) {
    for (const f of plan.files) log(`  ${f.name} (${f.bytes} B)`);
    return plan;
  }
  if (!plan.remote) throw new Error("no remote: set GITHUB_REPOSITORY+GITHUB_TOKEN or --remote");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fh-publish-"));
  try {
    // PWA shell first, runner data LAST so real data always wins over any sample file
    for (const f of [...(opts.pwaDir ? listFiles(opts.pwaDir) : []), ...listFiles(opts.dir)]) {
      const dest = path.join(tmp, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(f.abs, dest);
    }
    const git = (args: string[]) => exec("git", args, { cwd: tmp });
    await git(["init", "-b", plan.branch]);
    await git(["config", "user.name", "flight-hunter-bot"]);
    await git(["config", "user.email", "actions@github.com"]);
    await git(["add", "-A"]);
    await git(["commit", "-m", opts.message ?? `flight-hunter data ${new Date().toISOString()}`]);
    await git(["push", "--force", plan.remote, plan.branch]);
    log(`[publish] force-pushed orphan single commit to ${plan.branch}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return plan;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  publishGhPages({
    dir: args.dir ?? "output",
    pwaDir: args.pwa ?? (fs.existsSync("apps/pwa-web/dist") ? "apps/pwa-web/dist" : undefined),
    remote: args.remote,
    dryRun: args["dry-run"] === "true",
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}