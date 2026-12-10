import { describe, expect, it } from "vitest";
import type { Deal } from "@flight-hunter/core";
import { sortDealsBy } from "../src/sort.js";
import { buildCapsules, matchCapsule, weekendFriday } from "../src/capsules.js";
import { dealBadges } from "../src/badges.js";
import { loadFavorites, saveFavorites, toggleFavorite } from "../src/favorites.js";
import { sparklineSvg } from "../src/sparkline.js";
import { applyFiltersV2, matchPtoTier, type FilterStateV2 } from "../src/filters.js";

const NOW = new Date("2026-12-09T22:00:00Z"); // Beijing 12-10 (Thu)

function deal(p: Partial<Deal> = {}): Deal {
  return {
    id: p.id ?? "d1",
    region: "domestic",
    tripType: "round-trip",
    origin: "PVG",
    destination: "CAN",
    destinationCity: "广州",
    legs: [
      { date: "2026-12-11", from: "PVG", to: "CAN", depart: "19:00", arrive: "21:30", arriveDate: "2026-12-11", airline: "9C", stops: 0, durationMin: 150 },
      { date: "2026-12-14", from: "CAN", to: "PVG", depart: "08:00", arrive: "10:20", arriveDate: "2026-12-14", airline: "9C", stops: 0, durationMin: 140 },
    ],
    price: { total: 1000, currency: "CNY", taxIncluded: true },
    baseline: { avg30d: null, discountPct: null, isGodPrice: false, godLine: 800, godTrigger: null },
    window: { kind: "weekend", holidayId: null },
    pto: { days: 0, totalDaysOff: 4, label: "请0休4" },
    score: 50,
    source: "google-rpc",
    verifiedAt: "2026-12-10T00:00:00Z",
    stale: false,
    links: { google: "", ctrip: "", qunar: "", skyscanner: "" },
    ...p,
  };
}

const baseFilter: FilterStateV2 = {
  capsule: "all", region: "all", ptoTier: "all", directOnly: false, noRedeye: false,
  origin: "all", budget: null, query: "", favOnly: false, favorites: new Set(),
};

describe("sort engine", () => {
  const a = deal({ id: "a", price: { total: 1000, currency: "CNY", taxIncluded: true }, deal_score: 80, price_delta_24h: -100, total_duration_min: 290 });
  const b = deal({ id: "b", price: { total: 500, currency: "CNY", taxIncluded: true }, deal_score: 40, price_delta_24h: -300, total_duration_min: 200 });
  const c = deal({ id: "c", price: { total: 800, currency: "CNY", taxIncluded: true }, deal_score: 60, price_delta_24h: null, total_duration_min: 250 });
  it("price asc", () => expect(sortDealsBy([a, b, c], "price").map((d) => d.id)).toEqual(["b", "c", "a"]));
  it("score desc", () => expect(sortDealsBy([a, b, c], "score").map((d) => d.id)).toEqual(["a", "c", "b"]));
  it("delta asc with null last", () => expect(sortDealsBy([a, b, c], "delta").map((d) => d.id)).toEqual(["b", "a", "c"]));
  it("duration asc", () => expect(sortDealsBy([a, b, c], "duration").map((d) => d.id)).toEqual(["b", "c", "a"]));
  it("depart asc", () => {
    const late = deal({ id: "late", legs: [{ ...a.legs[0]!, date: "2026-12-18" }, a.legs[1]!] });
    expect(sortDealsBy([late, a], "depart").map((d) => d.id)).toEqual(["a", "late"]);
  });
});

describe("time capsules", () => {
  it("weekendFriday on Thu = next day", () => expect(weekendFriday(NOW)).toBe("2026-12-11"));
  const thisW = deal({ id: "tw" });
  const nextW = deal({ id: "nw", legs: [{ ...thisW.legs[0]!, date: "2026-12-18" }, { ...thisW.legs[1]!, date: "2026-12-21" }] });
  const fest = deal({ id: "f", window: { kind: "holiday", holidayId: "national-2027" }, legs: [{ ...thisW.legs[0]!, date: "2027-10-01" }, { ...thisW.legs[1]!, date: "2027-10-03" }] });
  it("counts per capsule", () => {
    const caps = buildCapsules([thisW, nextW, fest], NOW);
    const get = (id: string) => caps.find((c) => c.id === id)!.count;
    expect(get("all")).toBe(3);
    expect(get("this-weekend")).toBe(1);
    expect(get("next-weekend")).toBe(1);
    expect(get("fest:national-2027")).toBe(1);
    expect(get("fest:newyear-2027")).toBe(0);
  });
  it("month-weekends within 30d", () => {
    expect(matchCapsule(thisW, "month-weekends", NOW)).toBe(true);
    expect(matchCapsule(fest, "month-weekends", NOW)).toBe(false);
  });
});

describe("badges", () => {
  it("zero PTO green", () => {
    const b = dealBadges(deal());
    expect(b.find((x) => x.kind === "pto")!.color).toBe("green");
  });
  it("god 4-5 PTO orange", () => {
    const d = deal({ pto: { days: 4, totalDaysOff: 7, label: "请4休7" }, window: { kind: "god-exception", holidayId: null }, baseline: { avg30d: 2000, discountPct: 50, isGodPrice: true, godLine: 800, godTrigger: "discount>=45" } });
    const pto = dealBadges(d).find((x) => x.kind === "pto")!;
    expect(pto.color).toBe("orange");
    expect(pto.text).toContain("破格神价");
  });
  it("drop + 30d-low + multilow", () => {
    const d = deal({ price_delta_24h: -200, is_30d_low: true, multi_source_low: true, sources: ["google-rpc", "serpapi-explore"] });
    const kinds = dealBadges(d).map((x) => x.kind);
    expect(kinds).toContain("drop");
    expect(kinds).toContain("low30d");
    expect(kinds).toContain("multilow");
    expect(dealBadges(d).find((x) => x.kind === "drop")!.text).toBe("↓ ¥200");
  });
});

describe("favorites", () => {
  const mem = new Map<string, string>();
  const kv = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  it("toggle + persist + load", () => {
    let favs = loadFavorites(kv);
    expect(favs.size).toBe(0);
    favs = toggleFavorite(favs, "x");
    saveFavorites(kv, favs);
    expect(loadFavorites(kv).has("x")).toBe(true);
    favs = toggleFavorite(favs, "x");
    expect(favs.has("x")).toBe(false);
  });
});

describe("sparkline", () => {
  it("renders for >=2 points, empty otherwise", () => {
    expect(sparklineSvg({ "2026-12-01": 100, "2026-12-02": 80 })).toContain("<svg");
    expect(sparklineSvg({ "2026-12-01": 100 })).toBe("");
    expect(sparklineSvg(undefined)).toBe("");
  });
});

describe("combined filters v2", () => {
  const expired = deal({ id: "exp", legs: [{ ...deal().legs[0]!, date: "2026-12-01" }, deal().legs[1]!] });
  const direct = deal({ id: "dir" });
  const connecting = deal({ id: "conn", legs: [{ ...direct.legs[0]!, stops: 1 }, direct.legs[1]!] });
  const redeye = deal({ id: "red", legs: [{ ...direct.legs[0]!, depart: "02:00" }, direct.legs[1]!] });
  const sha = deal({ id: "sha", origin: "SHA" });
  it("filters expired", () => expect(applyFiltersV2([expired, direct], baseFilter, NOW).map((d) => d.id)).toEqual(["dir"]));
  it("directOnly", () => expect(applyFiltersV2([direct, connecting], { ...baseFilter, directOnly: true }, NOW).map((d) => d.id)).toEqual(["dir"]));
  it("noRedeye", () => expect(applyFiltersV2([direct, redeye], { ...baseFilter, noRedeye: true }, NOW).map((d) => d.id)).toEqual(["dir"]));
  it("origin", () => expect(applyFiltersV2([direct, sha], { ...baseFilter, origin: "SHA" }, NOW).map((d) => d.id)).toEqual(["sha"]));
  it("budget", () => expect(applyFiltersV2([direct], { ...baseFilter, budget: 500 }, NOW)).toEqual([]));
  it("query", () => expect(applyFiltersV2([direct], { ...baseFilter, query: "广州" }, NOW).map((d) => d.id)).toEqual(["dir"]));
  it("favOnly", () => expect(applyFiltersV2([direct], { ...baseFilter, favOnly: true, favorites: new Set(["dir"]) }, NOW).map((d) => d.id)).toEqual(["dir"]));
  it("pto tiers", () => {
    expect(matchPtoTier(deal(), "zero")).toBe(true);
    expect(matchPtoTier(deal({ pto: { days: 2, totalDaysOff: 5, label: "请2休5" } }), "le3")).toBe(true);
    expect(matchPtoTier(deal({ pto: { days: 4, totalDaysOff: 7, label: "请4休7" } }), "god45")).toBe(true);
    expect(matchPtoTier(deal({ pto: { days: 4, totalDaysOff: 7, label: "请4休7" } }), "le3")).toBe(false);
  });
});