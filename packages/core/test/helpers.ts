import type { Deal, Leg, LatestSnapshot, Region, TripType } from "../src/types.js";
import { dealId } from "../src/types.js";

export function makeLeg(p: Partial<Leg> & { date: string; from: string; to: string }): Leg {
  return {
    depart: "18:00",
    arrive: "21:00",
    arriveDate: p.date,
    airline: "MU",
    stops: 0,
    durationMin: 180,
    ...p,
  };
}

export function makeDeal(p: Partial<Deal> & { origin?: string; destination?: string } = {}): Deal {
  const origin = p.origin ?? "PVG";
  const destination = p.destination ?? "NRT";
  const legs = p.legs ?? [
    makeLeg({ date: "2026-12-18", from: origin, to: destination, depart: "18:25", arrive: "22:10" }),
    makeLeg({ date: "2026-12-21", from: destination, to: origin, depart: "15:00", arrive: "17:30" }),
  ];
  const tripType: TripType = p.tripType ?? "round-trip";
  const region: Region = p.region ?? "jp_kr_hk_mo_tw";
  return {
    id: dealId(origin, destination, legs[0]!.date, legs[legs.length - 1]!.date, tripType),
    region,
    tripType,
    origin,
    destination,
    destinationCity: p.destinationCity ?? "东京",
    legs,
    price: p.price ?? { total: 1500, currency: "CNY", taxIncluded: true },
    baseline: p.baseline ?? { avg30d: null, discountPct: null, isGodPrice: false, godLine: 1200, godTrigger: null },
    window: p.window ?? { kind: "any", holidayId: null },
    pto: p.pto ?? { days: 0, totalDaysOff: 4, label: "请0休4" },
    score: p.score ?? 50,
    source: p.source ?? "google-rpc",
    verifiedAt: p.verifiedAt ?? "2026-11-19T22:00:00Z",
    stale: p.stale ?? false,
    links: p.links ?? {
      google: "https://www.google.com/travel/flights",
      ctrip: "https://flights.ctrip.com/",
      qunar: "https://flight.qunar.com/",
      skyscanner: "https://www.skyscanner.net/",
    },
  };
}

export function makeSnapshot(deals: Deal[], p: Partial<LatestSnapshot> = {}): LatestSnapshot {
  const byRegion: Record<Region, number> = {
    domestic: 0,
    jp_kr_hk_mo_tw: 0,
    sea: 0,
    anz: 0,
    eu_us: 0,
  };
  for (const d of deals) byRegion[d.region]++;
  return {
    schemaVersion: 1,
    generatedAt: "2026-11-20T06:00:00+08:00",
    run: {
      mode: "full",
      runId: "test-run",
      rpcUsed: 10,
      rpcBudget: 60,
      breaker: { tripped: false, trippedRoutes: [], note: "" },
    },
    origins: ["PVG", "SHA"],
    deals,
    summary: { total: deals.length, byRegion, godPriceCount: deals.filter((d) => d.baseline.isGodPrice).length },
    ...p,
  };
}

/** Fake clock for deterministic rate-limiter / breaker tests. */
export function fakeClock(start = 1_000_000) {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
    sleeps,
  };
}