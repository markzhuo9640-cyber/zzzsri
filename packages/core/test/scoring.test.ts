import { describe, expect, it } from "vitest";
import { avg30d, computeBaseline, enrichDeal, scoreDeal, sortDeals } from "../src/scoring.js";
import { PRESET_CALENDAR_2027, DEFAULT_GOD_LINES } from "../src/index.js";
import type { HistoryFile } from "../src/types.js";
import { makeDeal, makeLeg } from "./helpers.js";

describe("baseline & god-price detection", () => {
  it("exactly 45% below average triggers god price", () => {
    const b = computeBaseline(1100, 2000, 1200);
    expect(b.discountPct).toBe(45);
    expect(b.isGodPrice).toBe(true);
    expect(b.godTrigger).toBe("discount>=45");
  });
  it("44.9% does NOT trigger even though display rounds to 45", () => {
    const b = computeBaseline(1102, 2000, 1000); // god line below price → isolates discount rounding
    expect(b.discountPct).toBe(45); // display rounding
    expect(b.isGodPrice).toBe(false); // trigger uses raw ratio
  });
  it("below region god line triggers without history", () => {
    const b = computeBaseline(1100, null, 1200);
    expect(b.isGodPrice).toBe(true);
    expect(b.godTrigger).toBe("below-line");
  });
  it("ordinary price is not god", () => {
    expect(computeBaseline(1300, null, 1200).isGodPrice).toBe(false);
    expect(computeBaseline(1500, 2000, 1200).isGodPrice).toBe(false);
  });
  it("zero/missing price never triggers god price", () => {
    expect(computeBaseline(0, 2000, 1200).isGodPrice).toBe(false);
    expect(computeBaseline(0, null, 1200).isGodPrice).toBe(false);
  });
  it("avg30d averages daily minima", () => {
    const history: HistoryFile = {
      schemaVersion: 1,
      updatedAt: "2026-11-19",
      routes: { "PVG-NRT": { region: "jp_kr_hk_mo_tw", days: { "2026-11-01": 1000, "2026-11-02": 2000 } } },
    };
    expect(avg30d(history, "PVG-NRT")).toBe(1500);
    expect(avg30d(history, "PVG-XXX")).toBeNull();
    expect(avg30d(null, "PVG-NRT")).toBeNull();
  });
});

describe("deal enrichment (window + PTO)", () => {
  const ctx = { calendar: PRESET_CALENDAR_2027, godLines: DEFAULT_GOD_LINES };
  it("classifies a weekend commando deal", () => {
    const deal = makeDeal({
      legs: [
        makeLeg({ date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10" }),
        makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "23:30", arrive: "07:10", arriveDate: "2026-12-21" }),
      ],
    });
    const e = enrichDeal(deal, ctx);
    expect(e.window.kind).toBe("weekend");
    expect(e.pto.days).toBe(0);
    expect(e.pto.label).toBe("请0休4");
    expect(e.score).toBeGreaterThan(0);
  });
  it("classifies a 请3休6 national-day deal as holiday", () => {
    const deal = makeDeal({
      legs: [
        makeLeg({ date: "2027-09-30", from: "PVG", to: "NRT", depart: "08:00", arrive: "12:00" }),
        makeLeg({ date: "2027-10-05", from: "NRT", to: "PVG", depart: "15:00", arrive: "22:00" }),
      ],
    });
    const e = enrichDeal(deal, ctx);
    expect(e.window.kind).toBe("holiday");
    expect(e.window.holidayId).toBe("national-2027");
    expect(e.pto.label).toBe("请3休6");
  });
  it("unlocks god-exception (请4休7) only for god prices", () => {
    const legs = [
      makeLeg({ date: "2027-09-29", from: "PVG", to: "NRT", depart: "08:00", arrive: "12:00" }),
      makeLeg({ date: "2027-10-05", from: "NRT", to: "PVG", depart: "15:00", arrive: "22:00" }),
    ];
    const ordinary = enrichDeal(makeDeal({ legs, price: { total: 1800, currency: "CNY", taxIncluded: true } }), ctx);
    expect(ordinary.pto.days).toBe(4);
    expect(ordinary.window.kind).toBe("any"); // 4 PTO without god price → not surfaced
    const god = enrichDeal(makeDeal({ legs, price: { total: 900, currency: "CNY", taxIncluded: true } }), ctx);
    expect(god.baseline.isGodPrice).toBe(true);
    expect(god.window.kind).toBe("god-exception");
    expect(god.pto.label).toBe("请4休7");
  });
  it("scores stay in 0..100 and sorting is score-desc", () => {
    const a = enrichDeal(makeDeal({ price: { total: 500, currency: "CNY", taxIncluded: true } }), ctx);
    const b = enrichDeal(makeDeal({ price: { total: 3000, currency: "CNY", taxIncluded: true } }), ctx);
    for (const d of [a, b]) {
      expect(d.score).toBeGreaterThanOrEqual(0);
      expect(d.score).toBeLessThanOrEqual(100);
    }
    expect(sortDeals([b, a])[0]!.score).toBeGreaterThanOrEqual(sortDeals([b, a])[1]!.score);
    expect(scoreDeal(a)).toBe(a.score);
  });
});