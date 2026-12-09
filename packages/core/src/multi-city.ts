/**
 * Multi-city / open-jaw combiner + Asian-hub split-ticket builder.
 *
 * Hard rule: any self-assembled connection (split ticket via HKG/ICN/NRT/SIN/BKK,
 * or chained legs) must have >= 150 minutes between arrival and next departure
 * at the same airport. Airline-sold protected connections inside one RPC itinerary
 * are kept as-is (they are valid tickets), but self-built combos are filtered.
 */
import type { Deal, Leg, SearchRequest } from "./types.js";
import { dealId } from "./types.js";
import { ASIAN_HUBS, cityName, regionOf } from "./cities.js";
import { diffDays, isoAddDays } from "./holiday-pto.js";
import { hhmmToMinutes } from "./weekend-filter.js";

export const MIN_CONNECTION_MIN = 150;

/** Minutes between arrival (local) and next departure (local) at the SAME airport. */
export function connectionMinutes(
  arriveDate: string,
  arrive: string,
  departDate: string,
  depart: string,
): number {
  return diffDays(arriveDate, departDate) * 1440 + hhmmToMinutes(depart) - hhmmToMinutes(arrive);
}

export interface ConnectionCheck {
  ok: boolean;
  minutes: number;
  reason?: string;
}

/** Validate a self-assembled chain of legs (same-airport transfers only). */
export function validateConnectionChain(legs: Leg[]): ConnectionCheck {
  for (let i = 1; i < legs.length; i++) {
    const prev = legs[i - 1]!;
    const next = legs[i]!;
    if (prev.to !== next.from) {
      return { ok: false, minutes: 0, reason: `地面缺口 ${prev.to}→${next.from} 需自行衔接` };
    }
    const minutes = connectionMinutes(prev.arriveDate, prev.arrive, next.date, next.depart);
    if (!Number.isFinite(minutes)) {
      return { ok: false, minutes: 0, reason: "时刻缺失，无法验证中转" };
    }
    if (minutes < MIN_CONNECTION_MIN) {
      return { ok: false, minutes, reason: `中转仅 ${minutes} 分钟 (<${MIN_CONNECTION_MIN})` };
    }
  }
  return { ok: true, minutes: Infinity };
}

export function hasValidConnections(legs: Leg[]): boolean {
  return validateConnectionChain(legs).ok;
}

export interface OpenJawPair {
  /** arrive city airport */
  a: string;
  /** depart-back city airport */
  b: string;
}

/**
 * Open-jaw candidates: SHA→A ... B→SHA (surface segment A→B handled by traveler).
 * Example: 上海-东京(NRT)进 / 大阪(KIX)出.
 */
export function buildOpenJawCandidates(opts: {
  origin: string;
  pairs: OpenJawPair[];
  departDate: string;
  returnDate: string;
}): SearchRequest[] {
  return opts.pairs
    .filter((p) => p.a !== p.b)
    .map((p) => ({
      tripType: "open-jaw" as const,
      legs: [
        { date: opts.departDate, from: opts.origin, to: p.a },
        { date: opts.returnDate, from: p.b, to: opts.origin },
      ],
    }));
}

/**
 * Hub split-ticket candidates (one-way pairs): origin→hub + hub→destination on the
 * same day, and the mirrored return. Each pair is priced separately; the combiner
 * below assembles them only when the 150-minute rule holds.
 */
export function buildHubSplitCandidates(opts: {
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string;
  hubs?: readonly string[];
}): SearchRequest[] {
  const hubs = opts.hubs ?? ASIAN_HUBS;
  const out: SearchRequest[] = [];
  for (const hub of hubs) {
    if (hub === opts.origin || hub === opts.destination) continue;
    out.push({
      tripType: "one-way",
      legs: [
        { date: opts.departDate, from: opts.origin, to: hub },
        { date: opts.departDate, from: hub, to: opts.destination },
      ],
    });
    if (opts.returnDate) {
      out.push({
        tripType: "one-way",
        legs: [
          { date: opts.returnDate, from: opts.destination, to: hub },
          { date: opts.returnDate, from: hub, to: opts.origin },
        ],
      });
    }
  }
  return out;
}

/**
 * Assemble two one-way deals (outbound + return, possibly via different hubs)
 * into a split-ticket round-trip deal. Returns null when either side has an
 * invalid self-built connection. PTO/window/baseline enrichment happens in scoring.
 */
export function assembleSplitTicket(outbound: Deal, inbound: Deal): Deal | null {
  if (!hasValidConnections(outbound.legs) || !hasValidConnections(inbound.legs)) return null;
  const legs = [...outbound.legs, ...inbound.legs];
  const origin = outbound.origin;
  const destination = outbound.destination;
  const departDate = legs[0]!.date;
  const returnDate = legs[legs.length - 1]!.date;
  return {
    id: dealId(origin, destination, departDate, returnDate, "split-ticket"),
    region: regionOf(destination),
    tripType: "split-ticket",
    origin,
    destination,
    destinationCity: cityName(destination),
    legs,
    price: {
      total: outbound.price.total + inbound.price.total,
      currency: outbound.price.currency,
      taxIncluded: true,
    },
    baseline: outbound.baseline,
    window: { kind: "any", holidayId: null },
    pto: { days: 0, totalDaysOff: diffDays(departDate, returnDate) + 1, label: "" },
    score: 0,
    source: "google-rpc",
    verifiedAt: new Date().toISOString(),
    stale: false,
    links: outbound.links,
  };
}

/** Convenience: next N dates from a start date. */
export function departDateOptions(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => isoAddDays(start, i));
}