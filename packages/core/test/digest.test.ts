import { describe, expect, it } from "vitest";
import { pickDigestSections, renderDigest } from "../src/digest.js";
import { makeDeal, makeLeg, makeSnapshot } from "./helpers.js";

const weekendDeal = makeDeal({
  window: { kind: "weekend", holidayId: null },
  legs: [
    makeLeg({ date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10" }),
    makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "23:30", arrive: "07:10", arriveDate: "2026-12-21" }),
  ],
});
const holidayDeal = makeDeal({
  destination: "ICN",
  destinationCity: "首尔",
  window: { kind: "holiday", holidayId: "national-2027" },
  pto: { days: 3, totalDaysOff: 6, label: "请3休6" },
});
const godDeal = makeDeal({
  destination: "BKK",
  destinationCity: "曼谷",
  region: "sea",
  baseline: { avg30d: 2500, discountPct: 60, isGodPrice: true, godLine: 1500, godTrigger: "discount>=45" },
  window: { kind: "god-exception", holidayId: null },
  pto: { days: 4, totalDaysOff: 7, label: "请4休7" },
});
const multiDeal = makeDeal({
  tripType: "open-jaw",
  destination: "KIX",
  destinationCity: "大阪",
});

describe("digest rendering", () => {
  it("picks the 4 sections by window / trip type", () => {
    const snap = makeSnapshot([weekendDeal, holidayDeal, godDeal, multiDeal]);
    const s = pickDigestSections(snap);
    expect(s.weekend.map((d) => d.id)).toContain(weekendDeal.id);
    expect(s.holiday3.map((d) => d.id)).toContain(holidayDeal.id);
    expect(s.godPrice.map((d) => d.id)).toContain(godDeal.id);
    expect(s.multiCity.map((d) => d.id)).toContain(multiDeal.id);
  });
  it("renders markdown with all 4 sections, PTO labels and PWA link", () => {
    const snap = makeSnapshot([weekendDeal, holidayDeal, godDeal, multiDeal]);
    const digest = renderDigest(snap, { pwaUrl: "https://example.github.io/flight-hunter/", date: "2026-11-20" });
    expect(digest.markdown).toContain("本周末/下周末说走就走");
    expect(digest.markdown).toContain("请假 ≤ 3 天");
    expect(digest.markdown).toContain("破格神价警报");
    expect(digest.markdown).toContain("多程/开口程捡漏精选");
    expect(digest.markdown).toContain("请3休6");
    expect(digest.markdown).toContain("请4休7");
    expect(digest.markdown).toContain("https://example.github.io/flight-hunter/");
    expect(digest.footer.breakerNote).toBe("");
  });
  it("marks stale routes in the footer when the breaker tripped", () => {
    const stale = makeDeal({ stale: true });
    const snap = makeSnapshot([stale], {
      run: {
        mode: "full",
        runId: "r",
        rpcUsed: 60,
        rpcBudget: 60,
        breaker: { tripped: true, trippedRoutes: ["PVG-NRT"], note: "" },
      },
    });
    const digest = renderDigest(snap, { pwaUrl: "https://x/" });
    expect(digest.footer.staleRoutes).toContain("PVG-NRT");
    expect(digest.footer.breakerNote).toContain("熔断");
    expect(digest.markdown).toContain("缓存价");
  });
  it("never blanks: empty sections get hints", () => {
    const digest = renderDigest(makeSnapshot([]), { pwaUrl: "https://x/" });
    expect(digest.markdown).toContain("本期无符合周末卡点的好价");
  });
});