/**
 * Source 1 — SerpApi Google Travel Explore (broad international discovery).
 * Free tier guard: <= 250 calls/month AND <= 8 calls/day. No SERPAPI_KEY → degrade (skip).
 * Quota state is persisted by the caller (cloud runner) between runs.
 */
import type { CoarseCandidate, Region } from "../types.js";
import { regionOf } from "../cities.js";

export const SERPAPI_MONTHLY_LIMIT = 250;
export const SERPAPI_DAILY_LIMIT = 8;
export const SERPAPI_HOST = "serpapi.com";

export interface SerpApiQuotaState {
  month: string; // YYYY-MM
  monthUsed: number;
  day: string; // YYYY-MM-DD
  dayUsed: number;
}

export function emptyQuota(now: Date): SerpApiQuotaState {
  const iso = now.toISOString();
  return { month: iso.slice(0, 7), monthUsed: 0, day: iso.slice(0, 10), dayUsed: 0 };
}

export function quotaAllows(state: SerpApiQuotaState, now: Date): boolean {
  const iso = now.toISOString();
  const month = iso.slice(0, 7);
  const day = iso.slice(0, 10);
  const monthUsed = state.month === month ? state.monthUsed : 0;
  const dayUsed = state.day === day ? state.dayUsed : 0;
  return monthUsed < SERPAPI_MONTHLY_LIMIT && dayUsed < SERPAPI_DAILY_LIMIT;
}

export function quotaConsume(state: SerpApiQuotaState, now: Date): SerpApiQuotaState {
  const iso = now.toISOString();
  const month = iso.slice(0, 7);
  const day = iso.slice(0, 10);
  return {
    month,
    monthUsed: (state.month === month ? state.monthUsed : 0) + 1,
    day,
    dayUsed: (state.day === day ? state.dayUsed : 0) + 1,
  };
}

interface ExploreRow {
  price?: number;
  destination_id?: string;
  arrival_id?: string;
  code?: string;
  name?: string;
  destination?: string;
}

/** Defensive parser: SerpApi explore shapes vary; scan common containers. */
export function parseExplore(json: unknown, origin: string, fallbackRegion: Region): CoarseCandidate[] {
  const root = json as Record<string, unknown>;
  const containers = [root?.destinations, root?.explore_results, root?.results, root?.destinations_results];
  const out: CoarseCandidate[] = [];
  for (const c of containers) {
    if (!Array.isArray(c)) continue;
    for (const row of c as ExploreRow[]) {
      const price = typeof row?.price === "number" ? row.price : NaN;
      const code = row?.destination_id ?? row?.arrival_id ?? row?.code ?? "";
      if (!Number.isFinite(price) || price <= 0 || !/^[A-Z]{3}$/.test(code)) continue;
      out.push({
        origin,
        destination: code,
        region: regionOf(code) ?? fallbackRegion,
        departDate: "",
        price,
        currency: "CNY",
        source: "serpapi-explore",
      });
    }
  }
  return out;
}

export interface SerpApiConfig {
  key: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class SerpApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "SerpApiError";
  }
}

/** One explore call for a region/time-period. Returns [] when no key (degrade). */
export async function fetchExplore(
  opts: { origin: string; region: Region; timePeriod?: string; departDate?: string },
  cfg: SerpApiConfig,
): Promise<CoarseCandidate[]> {
  if (!cfg.key) return [];
  const params = new URLSearchParams({
    engine: "google_travel_explore",
    departure_id: opts.origin,
    currency: "CNY",
    hl: "zh-cn",
    gl: "cn",
    api_key: cfg.key,
  });
  if (opts.timePeriod) params.set("time_period", opts.timePeriod);
  if (opts.departDate) params.set("departure_date", opts.departDate);
  const url = `https://${SERPAPI_HOST}/search.json?${params}`;
  const doFetch = cfg.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 12_000);
  try {
    const res = await doFetch(url, { signal: controller.signal });
    if (!res.ok) throw new SerpApiError(`explore HTTP ${res.status}`, res.status);
    return parseExplore(await res.json(), opts.origin, opts.region);
  } finally {
    clearTimeout(timer);
  }
}