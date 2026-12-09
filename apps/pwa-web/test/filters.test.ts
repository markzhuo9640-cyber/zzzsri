import { describe, expect, it } from "vitest";
import type { Deal } from "@flight-hunter/core";
import { applyFilters, matchRegion, matchWindow } from "../src/filters.js";

function deal(p: Partial<Deal> = {}): Deal {
  return {
    id: "x",
    region: "domestic",
    tripType: "round-trip",
    origin: "PVG",
    destination: "CAN",
    destinationCity: "广州",
    legs: [],
    price: { total: 1000, currency: "CNY", taxIncluded: true },
    baseline: { avg30d: null, discountPct: null, isGodPrice: false, godLine: 800, godTrigger: null },
    window: { kind: "any", holidayId: null },
    pto: { days: 0, totalDaysOff: 3, label: "请0休3" },
    score: 50,
    source: "google-rpc",
    verifiedAt: "2026-12-09T00:00:00Z",
    stale: false,
    links: { google: "", ctrip: "", qunar: "", skyscanner: "" },
    ...p,
  };
}

const weekend = deal({ id: "w", window: { kind: "weekend", holidayId: null }, score: 80 });
const holiday2 = deal({ id: "h2", window: { kind: "holiday", holidayId: "newyear-2027" }, pto: { days: 2, totalDaysOff: 5, label: "请2休5" }, score: 70 });
const holiday4 = deal({ id: "h4", window: { kind: "holiday", holidayId: "newyear-2027" }, pto: { days: 4, totalDaysOff: 7, label: "请4休7" }, score: 60 });
const god = deal({ id: "g", region: "sea", baseline: { avg30d: 2400, discountPct: 54, isGodPrice: true, godLine: 1500, godTrigger: "discount>=45" }, window: { kind: "god-exception", holidayId: null }, pto: { days: 4, totalDaysOff: 7, label: "请4休7" }, score: 95 });
const plain = deal({ id: "p", region: "eu_us", score: 30 });

describe("window chips", () => {
  it("本周末可飞 only matches weekend window", () => {
    expect(matchWindow(weekend, "weekend")).toBe(true);
    expect(matchWindow(holiday2, "weekend")).toBe(false);
    expect(matchWindow(god, "weekend")).toBe(false);
  });
  it("节假日请<=3天 excludes 4-day PTO deals", () => {
    expect(matchWindow(holiday2, "holiday3")).toBe(true);
    expect(matchWindow(holiday4, "holiday3")).toBe(false);
    expect(matchWindow(weekend, "holiday3")).toBe(false);
  });
  it("破格神价 matches any god price", () => {
    expect(matchWindow(god, "god")).toBe(true);
    expect(matchWindow(weekend, "god")).toBe(false);
  });
  it("all matches everything", () => {
    for (const d of [weekend, holiday2, holiday4, god, plain]) expect(matchWindow(d, "all")).toBe(true);
  });
});

describe("region chips + combination", () => {
  it("region filter is exact", () => {
    expect(matchRegion(god, "sea")).toBe(true);
    expect(matchRegion(god, "all")).toBe(true);
    expect(matchRegion(god, "domestic")).toBe(false);
  });
  it("window AND region combine, sorted by score desc", () => {
    const all = [plain, weekend, holiday2, holiday4, god];
    expect(applyFilters(all, "all", "all").map((d) => d.id)).toEqual(["g", "w", "h2", "h4", "p"]);
    expect(applyFilters(all, "god", "sea").map((d) => d.id)).toEqual(["g"]);
    expect(applyFilters(all, "holiday3", "domestic").map((d) => d.id)).toEqual(["h2"]);
    expect(applyFilters(all, "weekend", "eu_us")).toEqual([]);
  });
});