/**
 * Source 3 — domestic China low-fare calendar adapter (gentle, anti-ban).
 * References the *ideas* of dengmeiluan/ticket-monitoring (Ctrip low-price calendar)
 * and xingxing68876/flight-monitor (segment time filter + zero-remaining decoy removal),
 * but is deliberately NOT a brute scraper: hard per-run cap, jitter, long cache,
 * risk backoff, and full error isolation. Disable via config if desired.
 */
import type { CoarseCandidate } from "../types.js";
import { regionOf } from "../cities.js";

export const DOMESTIC_MAX_CALLS_PER_RUN = 20;
export const DOMESTIC_CACHE_TTL_MS = 6 * 3600_000;
const DECOY_PRICES = new Set([0, 999999, 9999999]);

export interface DomesticConfig {
  enabled?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** injectable sleep for jitter/backoff (tests) */
  sleep?: (ms: number) => Promise<void>;
}

interface CalendarRow {
  price?: number;
  depDate?: string;
  date?: string;
  flightNo?: string;
  remaining?: number;
}

/** Pure parser: drop zero/negative prices and known decoy placeholders & zero-remaining. */
export function parseDomesticCalendar(json: unknown, origin: string, destination: string): CoarseCandidate[] {
  const root = json as Record<string, any>;
  const rows: CalendarRow[] =
    root?.data?.lowestPrices ?? root?.data?.list ?? root?.data ?? root?.lowestPrices ?? [];
  if (!Array.isArray(rows)) return [];
  const out: CoarseCandidate[] = [];
  for (const r of rows) {
    const price = typeof r?.price === "number" ? r.price : NaN;
    const date = (r?.depDate ?? r?.date ?? "").slice(0, 10);
    if (!Number.isFinite(price) || price <= 0 || DECOY_PRICES.has(price)) continue;
    if (r?.remaining === 0) continue; // zero-remaining decoy
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    out.push({
      origin,
      destination,
      region: regionOf(destination),
      departDate: date,
      price,
      currency: "CNY",
      source: "domestic-lowfare",
    });
  }
  return out;
}

export class DomesticError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "DomesticError";
  }
}

/** One gentle calendar call. Returns [] when disabled. Throws on risk (caller backs off). */
export async function fetchDomesticCalendar(
  opts: { origin: string; destination: string; month?: string },
  cfg: DomesticConfig,
): Promise<CoarseCandidate[]> {
  if (cfg.enabled === false) return [];
  const params = new URLSearchParams({
    flightWay: "Oneway",
    dcity: opts.origin,
    acity: opts.destination,
  });
  if (opts.month) params.set("month", opts.month);
  const url = `https://flights.ctrip.com/itinerary/api/12808/lowestPrice?${params}`;
  const doFetch = cfg.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 10_000);
  try {
    const res = await doFetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", Referer: "https://flights.ctrip.com/" },
    });
    if (res.status === 403 || res.status === 429) throw new DomesticError(`risk HTTP ${res.status}`, res.status);
    if (!res.ok) throw new DomesticError(`calendar HTTP ${res.status}`, res.status);
    return parseDomesticCalendar(await res.json(), opts.origin, opts.destination);
  } finally {
    clearTimeout(timer);
  }
}