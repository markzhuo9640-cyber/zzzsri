/**
 * Google Flights RPC engine — fast-flights-ts wrapper.
 * Adds: scoped proxy, request gate (token bucket + jitter + concurrency <= 2),
 * per-run hard quota, immediate 429/403/CAPTCHA circuit breaking (maxRetries: 0).
 */
import {
  CaptchaError,
  HttpError,
  ParseError,
  Passengers,
  createQuery,
  getFlights,
  type Flights,
  type FlightQueryInput,
  type SimpleDatetime,
  type SingleFlight,
  type TripType as FftTripType,
} from "fast-flights-ts";
import type { Deal, Leg, SearchRequest, Segment, TripType } from "./types.js";
import { dealId, routeKey } from "./types.js";
import { cityName, regionOf } from "./cities.js";
import { CircuitBreaker, CircuitOpenError } from "./circuit-breaker.js";
import { Quota, RequestGate, jitterMs, systemClock } from "./rate-limiter.js";
import { withScopedFetch } from "./proxy.js";
import { buildDealLinks } from "./deeplinks.js";
import { diffDays } from "./holiday-pto.js";
import { hhmmToMinutes } from "./weekend-filter.js";

export class QuotaExhaustedError extends Error {
  constructor(budget: number) {
    super(`RPC quota exhausted (${budget})`);
    this.name = "QuotaExhaustedError";
  }
}

export interface EngineDeps {
  gate?: RequestGate;
  breaker?: CircuitBreaker;
  quota?: Quota;
  proxyUrl?: string | null;
  timeoutMs?: number;
  /** injectable for tests; defaults to fast-flights-ts getFlights */
  fetcher?: typeof getFlights;
  /** bounded retries for transient ErrorResponse/ParseError (NOT for 429/403/captcha) */
  maxSoftRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  /** notified when a reference-timetable query fails (leg stays incomplete) */
  onReferenceError?: (legKey: string, err: unknown) => void;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function mapDatetime(dt: SimpleDatetime): { date: string; time: string } {
  const [y, m, d] = dt.date;
  const [hh, mm] = dt.time;
  return { date: `${y}-${pad(m ?? 1)}-${pad(d ?? 1)}`, time: `${pad(hh ?? 0)}:${pad(mm ?? 0)}` };
}

export function mapSegment(s: SingleFlight, airline: string): Segment {
  const dep = mapDatetime(s.departure);
  const arr = mapDatetime(s.arrival);
  return {
    date: dep.date,
    from: s.from_airport.code,
    to: s.to_airport.code,
    depart: dep.time,
    arrive: arr.time,
    arriveDate: arr.date,
    airline,
    durationMin: s.duration,
    planeType: s.plane_type || undefined,
  };
}

/** Wall-clock minutes between two local datetimes (same-airport frame). */
function wallMinutes(aDate: string, aTime: string, bDate: string, bTime: string): number {
  return diffDays(aDate, bDate) * 1440 + hhmmToMinutes(bTime) - hhmmToMinutes(aTime);
}

/**
 * Group itinerary segments into query legs. For each requested leg we consume
 * segments until we reach that leg's destination airport.
 */
export function groupSegments(segments: Segment[], queryLegs: { from: string; to: string }[]): Leg[] {
  const legs: Leg[] = [];
  let i = 0;
  for (const q of queryLegs) {
    const group: Segment[] = [];
    while (i < segments.length) {
      const s = segments[i]!;
      group.push(s);
      i++;
      if (s.to === q.to) break;
    }
    if (group.length === 0) continue;
    legs.push(segmentsToLeg(group));
  }
  // any leftover segments (unexpected shape) attach to the last leg
  if (i < segments.length && legs.length > 0) {
    const last = legs[legs.length - 1]!;
    const merged = [...(last.segments ?? []), ...segments.slice(i)];
    legs[legs.length - 1] = segmentsToLeg(merged);
  }
  return legs;
}

export function segmentsToLeg(group: Segment[]): Leg {
  const first = group[0]!;
  const last = group[group.length - 1]!;
  let durationMin = 0;
  for (let k = 0; k < group.length; k++) {
    durationMin += group[k]!.durationMin;
    if (k > 0) {
      const prev = group[k - 1]!;
      const cur = group[k]!;
      durationMin += Math.max(
        0,
        wallMinutes(prev.arriveDate, prev.arrive, cur.date, cur.depart),
      );
    }
  }
  return {
    date: first.date,
    from: first.from,
    to: last.to,
    depart: first.depart,
    arrive: last.arrive,
    arriveDate: last.arriveDate,
    airline: [...new Set(group.map((s) => s.airline))].join("/"),
    stops: group.length - 1,
    durationMin,
    segments: group,
  };
}

function rpcTrip(t: TripType): FftTripType {
  if (t === "one-way") return "one-way";
  if (t === "round-trip") return "round-trip";
  return "multi-city"; // multi-city / open-jaw / split-ticket assemblies
}

export function buildQuery(req: SearchRequest) {
  const flights: FlightQueryInput[] = req.legs.map((l) => ({
    date: l.date,
    from_airport: l.from,
    to_airport: l.to,
  }));
  return createQuery({
    flights,
    trip: rpcTrip(req.tripType),
    seat: "economy",
    passengers: new Passengers({
      adults: req.passengers?.adults ?? 1,
      children: req.passengers?.children ?? 0,
      infants_on_lap: req.passengers?.infantsOnLap ?? 0,
    }),
    currency: (req.currency ?? "CNY") as "CNY",
    max_stops: req.maxStops ?? null,
  });
}

/** Placeholder for a query leg the RPC has not returned segments for (yet). */
export function placeholderLeg(q: { date: string; from: string; to: string }): Leg {
  return {
    date: q.date,
    from: q.from,
    to: q.to,
    depart: "",
    arrive: "",
    arriveDate: q.date,
    airline: "",
    stops: 0,
    durationMin: 0,
    incomplete: true,
  };
}

/** Pure mapper (unit-testable without network). */
export function mapFlightsToDeal(f: Flights, req: SearchRequest, now = new Date()): Deal {
  const airline = f.airlines.join("/") || "未知航司";
  const segments = f.flights.map((s) => mapSegment(s, airline));
  const legs = groupSegments(segments, req.legs);
  // GetShoppingResults returns only the FIRST leg's itinerary with the whole-trip
  // price; fill remaining query legs as incomplete placeholders.
  while (legs.length < req.legs.length) legs.push(placeholderLeg(req.legs[legs.length]!));
  const outbound = req.legs[0]!;
  const destination =
    req.tripType === "round-trip" || req.tripType === "one-way"
      ? outbound.to
      : req.legs[req.legs.length - 1]!.to;
  const origin = outbound.from;
  const departDate = legs[0]?.date ?? outbound.date;
  const returnDate =
    req.tripType === "one-way" ? null : req.legs[req.legs.length - 1]!.date;
  return {
    id: dealId(origin, destination, departDate, returnDate, req.tripType),
    region: regionOf(destination),
    tripType: req.tripType,
    origin,
    destination,
    destinationCity: cityName(destination),
    legs,
    price: { total: f.price, currency: req.currency ?? "CNY", taxIncluded: true },
    baseline: { avg30d: null, discountPct: null, isGodPrice: false, godLine: 0, godTrigger: null },
    window: { kind: "any", holidayId: null },
    pto: { days: 0, totalDaysOff: 0, label: "" },
    score: 0,
    source: "google-rpc",
    verifiedAt: now.toISOString(),
    stale: false,
    links: buildDealLinks(req),
  };
}

/**
 * Live RPC search. Budget order: breaker check → gate (token + jitter +
 * concurrency) → per-attempt quota consume → fetch. Transient ErrorResponse
 * (ParseError) gets bounded soft retries with jitter; risk-control errors
 * (429/403/CAPTCHA) trip the breaker immediately with zero retries.
 */
export async function searchFlights(req: SearchRequest, deps: EngineDeps = {}): Promise<Deal[]> {
  const first = req.legs[0]!;
  const key = routeKey(first.from, first.to);
  if (deps.breaker?.isOpen(key)) throw new CircuitOpenError(key);

  const query = buildQuery(req);
  const fetcher = deps.fetcher ?? getFlights;
  const maxAttempts = (deps.maxSoftRetries ?? 3) + 1;
  const sleep = deps.sleep ?? systemClock.sleep;

  const run = async () => {
    for (let attempt = 1; ; attempt++) {
      if (deps.quota && !deps.quota.tryConsume()) throw new QuotaExhaustedError(deps.quota.budget);
      try {
        return await fetcher(query, { timeout: deps.timeoutMs ?? 20_000, maxRetries: 0 });
      } catch (err) {
        if (err instanceof ParseError && attempt < maxAttempts) {
          await sleep(jitterMs());
          continue;
        }
        throw err;
      }
    }
  };

  try {
    const results = deps.gate
      ? await deps.gate.schedule(() => withScopedFetch(deps.proxyUrl, run))
      : await withScopedFetch(deps.proxyUrl, run);
    deps.breaker?.recordSuccess(key);
    const now = new Date();
    // RPC sometimes returns itineraries without a price (0) — never surface them
    return results.filter((f) => f.price > 0).map((f) => mapFlightsToDeal(f, req, now));
  } catch (err) {
    deps.breaker?.recordFailure(key, err);
    throw err;
  }
}

export { HttpError, CaptchaError, ParseError };

/**
 * Complete-times search for round-trip / multi-city / open-jaw.
 *
 * GetShoppingResults returns only the FIRST leg's itinerary together with the
 * whole-trip price. This helper keeps that authoritative total price and fills
 * each missing leg with the cheapest one-way option on that date (one extra RPC
 * per unique missing leg, cached across deals, counted against the same quota).
 * Filled legs carry `timesReference: true` — they are the day's reference
 * timetable, and the exact ticketed return is confirmed via the deep links.
 */
export async function searchWithCompleteTimes(
  req: SearchRequest,
  deps: EngineDeps = {},
): Promise<Deal[]> {
  const deals = await searchFlights(req, deps);
  if (req.tripType === "one-way" || deals.length === 0) return deals;
  const refCache = new Map<string, Leg | null>();
  const out: Deal[] = [];
  for (const d of deals) {
    const legs = [...d.legs];
    for (let i = 0; i < req.legs.length; i++) {
      if (!legs[i]?.incomplete) continue;
      const q = req.legs[i]!;
      const key = `${q.date}-${q.from}-${q.to}`;
      if (!refCache.has(key)) {
        let leg: Leg | null = null;
        try {
          const options = await searchFlights(
            { tripType: "one-way", legs: [q], passengers: req.passengers, currency: req.currency },
            // reference queries get extra patience: Google soft-errors come in bursts
            { ...deps, maxSoftRetries: 4, sleep: async (ms) => (deps.sleep ?? systemClock.sleep)(ms * 2) },
          );
          const cheapest = [...options].sort((a, b) => a.price.total - b.price.total)[0];
          if (cheapest?.legs[0]) leg = { ...cheapest.legs[0], timesReference: true };
        } catch (err) {
          leg = null; // reference unavailable (breaker/quota/network) → keep placeholder
          deps.onReferenceError?.(key, err);
        }
        refCache.set(key, leg);
      }
      const ref = refCache.get(key);
      if (ref) legs[i] = ref;
    }
    out.push({ ...d, legs });
  }
  return out;
}