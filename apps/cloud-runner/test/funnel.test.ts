import { describe, expect, it } from "vitest";
import { HttpError, RequestGate, type Deal, type SearchRequest } from "@flight-hunter/core";
import { dealId, regionOf, cityName } from "@flight-hunter/core";
import { generateCandidates, runFunnel, selectCandidates, beijingDate } from "../src/funnel.js";
import { DEFAULT_WEEKEND_RULES, PRESET_CALENDAR_2027 } from "@flight-hunter/core";

const NOW = new Date("2026-11-19T22:00:00Z"); // 北京 11/20 06:00 周五

/** no-sleep gate for deterministic fast tests */
const fastGate = () =>
  new RequestGate({
    perMinute: 60000,
    burst: 1000,
    concurrency: 2,
    clock: { now: () => Date.now(), sleep: async () => {} },
  });

const noNet = {
  domesticFetch: (async () => []) as any,
  promoFetch: (async () => []) as any,
};

function fakeDeal(req: SearchRequest): Deal {
  const out = req.legs[0]!;
  const back = req.legs[req.legs.length - 1]!;
  const legs = [
    {
      date: out.date, from: out.from, to: out.to,
      depart: "18:25", arrive: "22:10", arriveDate: out.date,
      airline: "MU", stops: 0, durationMin: 165,
    },
  ];
  if (req.tripType !== "one-way") {
    legs.push({
      date: back.date, from: back.from, to: back.to,
      depart: "05:00", arrive: "07:10", arriveDate: back.date,
      airline: "MU", stops: 0, durationMin: 190,
    });
  }
  return {
    id: dealId(out.from, out.to, out.date, req.tripType === "one-way" ? null : back.date, req.tripType),
    region: regionOf(out.to),
    tripType: req.tripType,
    origin: out.from,
    destination: out.to,
    destinationCity: cityName(out.to),
    legs,
    price: { total: 1000 + out.to.charCodeAt(0) * 10, currency: "CNY", taxIncluded: true },
    baseline: { avg30d: null, discountPct: null, isGodPrice: false, godLine: 0, godTrigger: null },
    window: { kind: "any", holidayId: null },
    pto: { days: 0, totalDaysOff: 0, label: "" },
    score: 0,
    source: "google-rpc",
    verifiedAt: NOW.toISOString(),
    stale: false,
    links: { google: "https://g/", ctrip: "https://c/", qunar: "https://q/", skyscanner: "https://s/" },
  };
}

/** Fake engine honoring quota/breaker contracts like the real one. */
function makeFakeSearch(opts: { trip429?: string } = {}) {
  const calls: SearchRequest[] = [];
  const search = (async (req: SearchRequest, deps: any) => {
    calls.push(req);
    deps.quota.tryConsume(); // main RPC
    if (req.tripType !== "one-way") deps.quota.tryConsume(); // return-reference RPC
    const key = `${req.legs[0].from}-${req.legs[0].to}`;
    if (opts.trip429 && key === opts.trip429) {
      const err = new HttpError(429, 0);
      deps.breaker.recordFailure(key, err);
      throw err;
    }
    return [fakeDeal(req)];
  }) as unknown as typeof import("@flight-hunter/core").searchWithCompleteTimes;
  return { search, calls };
}

describe("candidate generation", () => {
  it("covers 12 monthly weekend samples and all 2027 holiday windows", () => {
    const candidates = generateCandidates({
      now: NOW,
      mode: "full",
      origins: ["PVG", "SHA"],
      calendar: PRESET_CALENDAR_2027,
      weekendRules: DEFAULT_WEEKEND_RULES,
    });
    expect(candidates.length).toBeGreaterThan(100);
    const weekend = candidates.filter((c) => c.kind === "weekend");
    expect(weekend.some((c) => c.departDate === "2026-11-20")).toBe(true); // nearest Friday
    expect(weekend.some((c) => c.departDate.startsWith("2027-10"))).toBe(true); // year-ahead sample
    const months = new Set(weekend.map((c) => c.departDate.slice(0, 7)));
    expect(months.size).toBeGreaterThanOrEqual(12);
    const holiday = candidates.filter((c) => c.kind === "holiday");
    expect(holiday.length).toBeGreaterThan(0);
    const festIds = new Set(holiday.map((c) => c.holidayId));
    expect(festIds.size).toBeGreaterThan(1); // multiple festivals across the year
    expect(festIds.has("newyear-2027")).toBe(true);
    expect(festIds.has("national-2027")).toBe(true);
  });
  it("incremental mode only covers the nearest weekend", () => {
    const candidates = generateCandidates({
      now: NOW,
      mode: "incremental",
      origins: ["PVG"],
      calendar: PRESET_CALENDAR_2027,
      weekendRules: DEFAULT_WEEKEND_RULES,
    });
    const weekend = candidates.filter((c) => c.kind === "weekend");
    expect(weekend.every((c) => c.departDate === "2026-11-20")).toBe(true);
  });
});

describe("region-diverse selection", () => {
  it("round-robin gives every region a slot before doubling up", () => {
    const candidates = generateCandidates({
      now: NOW,
      mode: "full",
      origins: ["PVG"],
      calendar: PRESET_CALENDAR_2027,
      weekendRules: DEFAULT_WEEKEND_RULES,
    });
    const selected = selectCandidates(candidates, 5, null);
    const regions = new Set(selected.map((c) => c.region));
    expect(regions.size).toBe(5);
  });
});

describe("funnel budget & breaker carry-over", () => {
  it("full run stays within 60 RPC and carries over tripped routes as stale", async () => {
    const prevDeal = fakeDeal({
      tripType: "round-trip",
      legs: [
        { date: "2026-11-20", from: "PVG", to: "NRT" },
        { date: "2026-11-23", from: "NRT", to: "PVG" },
      ],
    });
    const { search, calls } = makeFakeSearch({ trip429: "PVG-NRT" });
    const result = await runFunnel({
      mode: "full",
      now: NOW,
      budget: 60,
      search,
      gate: fastGate(),
      ...noNet,
      prevSnapshot: {
        schemaVersion: 1,
        generatedAt: NOW.toISOString(),
        run: { mode: "full", runId: "prev", rpcUsed: 60, rpcBudget: 60, breaker: { tripped: false, trippedRoutes: [], note: "" } },
        origins: ["PVG", "SHA"],
        deals: [prevDeal],
        summary: { total: 1, byRegion: { domestic: 0, jp_kr_hk_mo_tw: 1, sea: 0, anz: 0, eu_us: 0 }, godPriceCount: 0 },
      },
    });
    expect(result.rpcUsed).toBeLessThanOrEqual(60);
    expect(result.breaker.tripped).toBe(true);
    expect(result.breaker.trippedRoutes).toContain("PVG-NRT");
    const stale = result.deals.filter((d) => d.stale);
    expect(stale.length).toBeGreaterThan(0);
    expect(stale.every((d) => d.origin === "PVG" && d.destination === "NRT")).toBe(true);
    // no fresh PVG-NRT deals were produced (breaker blocked them)
    expect(result.deals.some((d) => !d.stale && d.destination === "NRT" && d.tripType === "round-trip")).toBe(false);
    expect(calls.length).toBeGreaterThan(20);
    // all five regions covered by fresh deals (breaker may block one top route)
    const freshRegions = new Set(result.deals.filter((d) => !d.stale).map((d) => d.region));
    expect(freshRegions.size).toBeGreaterThanOrEqual(4);
  }, 30000);

  it("incremental run stays within 20 RPC and skips specials", async () => {
    const { search, calls } = makeFakeSearch();
    const result = await runFunnel({ mode: "incremental", now: NOW, budget: 20, search, gate: fastGate(), ...noNet });
    expect(result.rpcUsed).toBeLessThanOrEqual(20);
    expect(calls.every((r) => r.tripType === "round-trip")).toBe(true);
  }, 30000);

  it("falls back to two one-ways (split-ticket) when RT fares are unpriced", async () => {
    const search = (async (req: SearchRequest, deps: any) => {
      deps.quota.tryConsume();
      if (req.tripType === "round-trip") {
        deps.quota.tryConsume();
        return []; // RPC gave no priced round-trip fares
      }
      return [fakeDeal(req)];
    }) as unknown as typeof import("@flight-hunter/core").searchWithCompleteTimes;
    const result = await runFunnel({ mode: "full", now: NOW, budget: 4, search, gate: fastGate(), ...noNet });
    expect(result.rpcUsed).toBe(4);
    expect(result.deals.some((d) => d.tripType === "split-ticket")).toBe(true);
    const combo = result.deals.find((d) => d.tripType === "split-ticket")!;
    expect(combo.legs).toHaveLength(2);
    expect(combo.price.total).toBeGreaterThan(0);
  }, 30000);

  it("beijingDate shifts UTC to Beijing calendar day", () => {
    expect(beijingDate(new Date("2026-11-19T22:00:00Z"))).toBe("2026-11-20");
    expect(beijingDate(new Date("2026-11-19T15:59:00Z"))).toBe("2026-11-19");
  });
});

describe("multi-source end-to-end (injected adapters)", () => {
  it("merges explore+domestic quotes onto RPC deal and reports source health + promo", async () => {
    const { search } = makeFakeSearch();
    const exploreFetch = (async () => [
      { origin: "PVG", destination: "PEK", region: "domestic" as const, departDate: "", price: 900, currency: "CNY", source: "serpapi-explore" as const },
    ]) as any;
    const domesticFetch = (async () => [
      { origin: "PVG", destination: "PEK", region: "domestic" as const, departDate: "2026-11-20", price: 800, currency: "CNY", source: "domestic-lowfare" as const },
    ]) as any;
    const promoFetch = (async () => [
      { id: "p1", title: "Shanghai bug fare", url: "https://x", source: "SecretFlying", published_at: "2026-11-19T00:00:00Z", matched: ["shanghai"] },
    ]) as any;
    const result = await runFunnel({
      mode: "full", now: NOW, budget: 6, search, gate: fastGate(),
      serpapiKey: "test-key", exploreFetch, domesticFetch, promoFetch,
    });
    const can = result.deals.find((d) => d.destination === "PEK" && !d.stale);
    expect(can).toBeTruthy();
    expect((can!.quotes ?? []).length).toBeGreaterThanOrEqual(3);
    expect(can!.sources).toContain("serpapi-explore");
    expect(can!.sources).toContain("domestic-lowfare");
    expect(can!.multi_source_low).toBe(false); // RPC price higher than coarse
    const serp = result.sources.find((s) => s.id === "serpapi-explore")!;
    expect(serp.degraded).toBe(false);
    expect(serp.hits).toBeGreaterThan(0);
    expect(result.promoAlerts).toHaveLength(1);
    expect(result.sources.find((s) => s.id === "promo-rss")!.hits).toBe(1);
  }, 30000);
});