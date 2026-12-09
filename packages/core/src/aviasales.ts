/**
 * Travelpayouts / Aviasales cached low-price matrix adapter (layer-1 coarse scan).
 * Free token from travelpayouts.com. These are lightweight cached HTTP calls and
 * do NOT consume the Google RPC quota. Without a token the adapter degrades to []
 * and the funnel falls back to the priority city pool rotation.
 *
 * Note: min-prices.aviasales.ru/calendar_preload now returns HTML (verified
 * 2026-11-19) and is intentionally NOT used.
 */
import type { CoarseCandidate } from "./types.js";
import { regionOf } from "./cities.js";

export const TRAVELPAYOUTS_HOST = "api.travelpayouts.com";

export interface AviasalesConfig {
  token: string;
  currency?: string; // lowercase for the API, e.g. "cny"
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PricesForDatesQuery {
  origin: string;
  destination: string;
  departDate: string; // YYYY-MM-DD
  returnDate?: string;
}

interface RawPriceRow {
  departure_at?: string;
  return_at?: string;
  origin?: string;
  destination?: string;
  price?: number;
  airline?: string;
  transfers?: number;
}

/** Pure parser (unit-testable). */
export function parsePricesForDates(
  json: unknown,
  query: PricesForDatesQuery,
  currency: string,
): CoarseCandidate[] {
  const rows = (json as { data?: RawPriceRow[] })?.data;
  if (!Array.isArray(rows)) return [];
  const out: CoarseCandidate[] = [];
  for (const r of rows) {
    if (typeof r.price !== "number" || r.price <= 0) continue;
    const departDate = (r.departure_at ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(departDate)) continue;
    const returnDate = (r.return_at ?? "").slice(0, 10);
    out.push({
      origin: r.origin ?? query.origin,
      destination: r.destination ?? query.destination,
      region: regionOf(r.destination ?? query.destination),
      departDate,
      ...(returnDate && /^\d{4}-\d{2}-\d{2}$/.test(returnDate) ? { returnDate } : {}),
      price: r.price,
      currency: currency.toUpperCase(),
      ...(r.airline ? { airline: r.airline } : {}),
      source: "aviasales-cache",
    });
  }
  return out;
}

export class AviasalesError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "AviasalesError";
  }
}

export async function fetchPricesForDates(
  query: PricesForDatesQuery,
  cfg: AviasalesConfig,
): Promise<CoarseCandidate[]> {
  if (!cfg.token) return []; // graceful degradation
  const currency = (cfg.currency ?? "cny").toLowerCase();
  const params = new URLSearchParams({
    origin: query.origin,
    destination: query.destination,
    depart_date: query.departDate,
    one_way: query.returnDate ? "false" : "true",
    currency,
    token: cfg.token,
  });
  if (query.returnDate) params.set("return_date", query.returnDate);
  const url = `https://${TRAVELPAYOUTS_HOST}/aviasales/v3/prices_for_dates?${params}`;
  const doFetch = cfg.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 10_000);
  try {
    const res = await doFetch(url, { signal: controller.signal });
    if (!res.ok) throw new AviasalesError(`prices_for_dates HTTP ${res.status}`, res.status);
    return parsePricesForDates(await res.json(), query, currency);
  } finally {
    clearTimeout(timer);
  }
}