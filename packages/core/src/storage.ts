/**
 * Zero-bloat storage rules (cloud side):
 *  - hard-delete deals whose departure date < today
 *  - history_30d keeps only the trailing 30 days per route
 *  - daily digests keep only the latest 7
 * Pure functions; fs orchestration lives in apps/cloud-runner.
 */
import type { Deal, HistoryFile, Region } from "./types.js";

export function pruneExpiredDeals(deals: Deal[], today: string): Deal[] {
  return deals.filter((d) => {
    const first = d.legs[0];
    return first ? first.date >= today : false;
  });
}

export function trimHistory(
  history: HistoryFile,
  now: string,
  keepDays = 30,
): HistoryFile {
  const cutoff = isoAddDaysUtc(now, -(keepDays - 1));
  const routes: HistoryFile["routes"] = {};
  for (const [key, route] of Object.entries(history.routes)) {
    const days: Record<string, number> = {};
    for (const [date, price] of Object.entries(route.days)) {
      if (date >= cutoff && date <= now) days[date] = price;
    }
    if (Object.keys(days).length > 0) routes[key] = { region: route.region, days };
  }
  return { schemaVersion: 1, updatedAt: history.updatedAt, routes };
}

export function mergeHistoryDay(
  history: HistoryFile,
  key: string,
  region: Region,
  date: string,
  price: number,
): HistoryFile {
  const route = history.routes[key] ?? { region, days: {} };
  const prev = route.days[date];
  const days = { ...route.days, [date]: prev === undefined ? price : Math.min(prev, price) };
  return {
    ...history,
    routes: { ...history.routes, [key]: { region, days } },
  };
}

/** Keep the newest `keep` digest_YYYY-MM-DD.json files; returns names to delete. */
export function pruneDigestFiles(names: string[], keep = 7): string[] {
  const dated = names
    .filter((n) => /^digest_\d{4}-\d{2}-\d{2}\.json$/.test(n))
    .sort()
    .reverse();
  const keepSet = new Set(dated.slice(0, keep));
  return names.filter((n) => /^digest_\d{4}-\d{2}-\d{2}\.json$/.test(n) && !keepSet.has(n));
}

export function estimateBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function isoAddDaysUtc(date: string, days: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}