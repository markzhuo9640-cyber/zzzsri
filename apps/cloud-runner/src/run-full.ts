/**
 * Full / incremental run entry.
 *   node dist/run-full.js [--prev .prev] [--out output] [--budget 60] [--offline]
 *   node dist/run-incremental.js  (budget 20, nearest weekend + nearest holiday)
 *
 * --offline: no network; rebuild outputs from the previous snapshot only
 *            (pipeline dry-run / digest regeneration).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  estimateBytes,
  mergeHistoryDay,
  pruneDigestFiles,
  pruneExpiredDeals,
  renderDigest,
  routeKey,
  trimHistory,
  type Deal,
  type HistoryFile,
  type LatestSnapshot,
  type Region,
  type SourceStatus,
  type PromoAlert,
  type SerpApiQuotaState,
} from "@flight-hunter/core";
import { REGIONS } from "@flight-hunter/core";
import { beijingDate, runFunnel } from "./funnel.js";
import { emptyHistory, loadPrev, parseCliArgs, readJson, writeJson } from "./io.js";

function parseFocus(raw?: string): Array<{ origin: string; destination: string; departDate: string; returnDate: string }> | undefined {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return undefined;
    const ok = arr.filter((x) => x && x.origin && x.destination && x.departDate && x.returnDate);
    return ok.length ? ok : undefined;
  } catch {
    return undefined;
  }
}

export interface RunOptions {
  mode: "full" | "incremental";
  prevDir: string;
  outDir: string;
  budget?: number;
  offline?: boolean;
  pwaUrl?: string;
  now?: Date;
}

export async function run(opts: RunOptions): Promise<LatestSnapshot> {
  const now = opts.now ?? new Date();
  const today = beijingDate(now);
  const prev = loadPrev(opts.prevDir);
  const owner = process.env.PAGES_OWNER ?? process.env.GITHUB_REPOSITORY_OWNER ?? "your-name";
  const repoName = (process.env.GITHUB_REPOSITORY ?? "").split("/")[1] || "flight-hunter";
  const pwaUrl = opts.pwaUrl ?? `https://${owner}.github.io/${repoName}/`;

  let deals: Deal[];
  let rpcUsed = 0;
  let breaker = { tripped: false, trippedRoutes: [] as string[], note: "" };
  let sources: SourceStatus[] = [];
  let promoAlerts: PromoAlert[] = [];
  let serpapiQuota: SerpApiQuotaState | undefined;

  if (opts.offline) {
    deals = pruneExpiredDeals(prev.snapshot?.deals ?? [], today).map((d) => ({ ...d, stale: true }));
    breaker = { tripped: false, trippedRoutes: [], note: "offline 重建：全部沿用上一次快照" };
    sources = prev.snapshot?.meta?.sources ?? [];
    promoAlerts = prev.snapshot?.promo_alerts ?? [];
    console.log(`[offline] rebuilt from previous snapshot: ${deals.length} deals`);
  } else {
    const result = await runFunnel({
      mode: opts.mode,
      now,
      budget: opts.budget,
      token: process.env.TRAVELPAYOUTS_TOKEN ?? "",
      proxyUrl: process.env.PROXY_URL || null,
      history: prev.history,
      prevSnapshot: prev.snapshot,
      serpapiKey: process.env.SERPAPI_KEY ?? "",
      serpapiQuota: readJson<SerpApiQuotaState>(path.join(opts.prevDir, "serpapi-quota.json")) ?? undefined,
      domesticEnable: process.env.DOMESTIC_LOWFARE_ENABLE !== "false",
      promoEnable: process.env.PROMO_RSS_ENABLE !== "false",
      focus: parseFocus(process.env.FOCUS),
      log: (m) => console.log(`[funnel] ${m}`),
    });
    deals = result.deals;
    rpcUsed = result.rpcUsed;
    breaker = result.breaker;
    sources = result.sources;
    promoAlerts = result.promoAlerts;
    serpapiQuota = result.serpapiQuota;
  }

  // zero-bloat: hard-delete expired departures
  deals = pruneExpiredDeals(deals, today);

  // history: merge today's per-route minima, then trim to trailing 30 days
  let history: HistoryFile = prev.history ?? emptyHistory(today);
  const minima = new Map<string, { region: Region; price: number }>();
  for (const d of deals) {
    if (d.stale) continue; // don't pollute history with carried-over prices
    const key = routeKey(d.origin, d.destination);
    const cur = minima.get(key);
    if (!cur || d.price.total < cur.price) minima.set(key, { region: d.region, price: d.price.total });
  }
  for (const [key, { region, price }] of minima) {
    history = mergeHistoryDay(history, key, region, today, price);
  }
  history = trimHistory({ ...history, updatedAt: now.toISOString() }, today, 30);

  const byRegion = Object.fromEntries(REGIONS.map((r) => [r, 0])) as Record<Region, number>;
  for (const d of deals) byRegion[d.region]++;
  const snapshot: LatestSnapshot = {
    schemaVersion: 2,
    generatedAt: now.toISOString(),
    run: {
      mode: opts.mode,
      runId: process.env.GITHUB_RUN_ID ?? `local-${now.getTime()}`,
      rpcUsed,
      rpcBudget: opts.budget ?? (opts.mode === "full" ? 60 : 20),
      breaker,
    },
    meta: { sources },
    promo_alerts: promoAlerts,
    origins: ["PVG", "SHA"],
    deals,
    summary: {
      total: deals.length,
      byRegion,
      godPriceCount: deals.filter((d) => d.baseline.isGodPrice).length,
      multiSourceCount: deals.filter((d) => (d.sources ?? []).length > 1).length,
      low30dCount: deals.filter((d) => d.is_30d_low).length,
    },
  };

  const digest = renderDigest(snapshot, { pwaUrl, date: today });

  // write outputs
  fs.mkdirSync(opts.outDir, { recursive: true });
  const sizes: Record<string, number> = {};
  sizes["latest.json"] = writeJson(path.join(opts.outDir, "latest.json"), snapshot);
  sizes["history_30d.json"] = writeJson(path.join(opts.outDir, "history_30d.json"), history);
  sizes["digest_latest.json"] = writeJson(path.join(opts.outDir, "digest_latest.json"), digest);
  sizes[`digest_${today}.json`] = writeJson(path.join(opts.outDir, `digest_${today}.json`), digest);
  if (serpapiQuota) writeJson(path.join(opts.outDir, "serpapi-quota.json"), serpapiQuota);

  // digest retention: keep newest 7 total (6 old + today)
  const oldNames = [...prev.digests.keys()].filter((n) => n !== `digest_${today}.json`);
  const toDelete = new Set(pruneDigestFiles(oldNames, 6));
  for (const [name, d] of prev.digests) {
    if (name === `digest_${today}.json` || toDelete.has(name)) continue;
    sizes[name] = writeJson(path.join(opts.outDir, name), d);
  }

  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  console.log(`[run] mode=${opts.mode} deals=${deals.length} rpc=${rpcUsed} god=${snapshot.summary.godPriceCount}`);
  for (const [name, size] of Object.entries(sizes)) console.log(`  ${name}: ${(size / 1024).toFixed(1)} KB`);
  console.log(`[run] total output: ${(total / 1024 / 1024).toFixed(2)} MB (limit 5 MB)`);
  if (total > 5 * 1024 * 1024) throw new Error("output exceeds 5 MB zero-bloat limit");
  return snapshot;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  run({
    mode: "full",
    prevDir: args.prev ?? ".prev",
    outDir: args.out ?? "output",
    budget: args.budget ? Number(args.budget) : undefined,
    offline: args.offline === "true",
    pwaUrl: args["pwa-url"],
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}