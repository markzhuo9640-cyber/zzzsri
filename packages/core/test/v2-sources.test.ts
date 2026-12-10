import { describe, expect, it } from "vitest";
import { aggregateDeals, attachCoarseQuotes, dealMergeKey } from "../src/aggregate.js";
import { scoreDeal, isDirect, isRedEye, priceDelta24h, is30dLow } from "../src/scoring.js";
import { parseExplore, emptyQuota, quotaAllows, quotaConsume, SERPAPI_DAILY_LIMIT } from "../src/sources/serpapi-explore.js";
import { parseDomesticCalendar } from "../src/sources/domestic-lowfare.js";
import { parseRss, filterRelevant } from "../src/sources/promo-rss.js";
import type { Deal, HistoryFile } from "../src/types.js";
import { makeDeal } from "./helpers.js";

describe("multi-source aggregation", () => {
  const a = makeDeal({ source: "google-rpc", price: { total: 1500, currency: "CNY", taxIncluded: true } });
  const b = makeDeal({ source: "serpapi-explore", price: { total: 1200, currency: "CNY", taxIncluded: true } });
  it("merges same route+dates into one record with quotes and network-lowest", () => {
    const merged = aggregateDeals([a, b]);
    expect(merged).toHaveLength(1);
    const m = merged[0]!;
    expect(m.price.total).toBe(1200);
    expect(m.sources!.sort()).toEqual(["google-rpc", "serpapi-explore"]);
    expect(m.quotes!.map((q) => q.price)).toEqual([1200, 1500]);
    expect(m.multi_source_low).toBe(true);
  });
  it("different dates stay separate", () => {
    const c = makeDeal({ source: "google-rpc", legs: [ { ...a.legs[0]!, date: "2026-12-25" }, a.legs[1]! ] });
    expect(aggregateDeals([a, c])).toHaveLength(2);
    expect(dealMergeKey(a)).not.toBe(dealMergeKey(c));
  });
  it("attachCoarseQuotes adds cheaper coarse quote and flags not-lowest", () => {
    const coarse = [{ origin: "PVG", destination: "NRT", region: "jp_kr_hk_mo_tw" as const, departDate: a.legs[0]!.date, price: 1100, currency: "CNY", source: "domestic-lowfare" as const }];
    const withQ = attachCoarseQuotes(a, coarse);
    expect(withQ.quotes!.some((q) => q.source === "domestic-lowfare")).toBe(true);
    expect(withQ.multi_source_low).toBe(false); // rpc 1500 > coarse 1100
  });
});

describe("v2 deal_score weights 50/30/20", () => {
  it("max score 100 = discount50 + belowLine30 + direct/time20", () => {
    const d = makeDeal({
      price: { total: 500, currency: "CNY", taxIncluded: true },
      baseline: { avg30d: 2000, discountPct: 60, isGodPrice: true, godLine: 1000, godTrigger: "discount>=45" },
      window: { kind: "weekend", holidayId: null },
      legs: [
        { date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10", arriveDate: "2026-12-18", airline: "MU", stops: 0, durationMin: 165 },
        { date: "2026-12-21", from: "NRT", to: "PVG", depart: "15:00", arrive: "17:30", arriveDate: "2026-12-21", airline: "MU", stops: 0, durationMin: 190 },
      ],
    });
    d.direct = isDirect(d); d.red_eye = isRedEye(d);
    expect(scoreDeal(d)).toBe(100);
  });
  it("redeye + connecting loses the 20 friend component", () => {
    const d = makeDeal({
      baseline: { avg30d: null, discountPct: null, isGodPrice: false, godLine: 0, godTrigger: null },
      window: { kind: "any", holidayId: null },
      legs: [ { date: "2026-12-18", from: "PVG", to: "NRT", depart: "02:00", arrive: "06:00", arriveDate: "2026-12-18", airline: "MU", stops: 1, durationMin: 240 } ],
    });
    d.direct = isDirect(d); d.red_eye = isRedEye(d);
    expect(d.red_eye).toBe(true);
    expect(d.direct).toBe(false);
    expect(scoreDeal(d)).toBe(0);
  });
});

describe("history-derived fields", () => {
  const history: HistoryFile = { schemaVersion: 1, updatedAt: "2026-12-10", routes: { "PVG-NRT": { region: "jp_kr_hk_mo_tw", days: { "2026-12-09": 2000, "2026-12-10": 1500, "2026-12-01": 1800 } } } };
  it("price_delta_24h = today - yesterday", () => {
    expect(priceDelta24h(history, "PVG-NRT", "2026-12-10")).toBe(-500);
    expect(priceDelta24h(history, "PVG-XXX", "2026-12-10")).toBeNull();
  });
  it("is_30d_low true at min", () => {
    expect(is30dLow(history, "PVG-NRT", 1500)).toBe(true);
    expect(is30dLow(history, "PVG-NRT", 1600)).toBe(false);
  });
});

describe("source parsers + quota", () => {
  it("parseExplore keeps valid priced IATA rows", () => {
    const rows = parseExplore({ destinations: [ { price: 1200, destination_id: "NRT" }, { price: 0, destination_id: "CAN" }, { price: 500, destination_id: "xx" } ] }, "PVG", "jp_kr_hk_mo_tw");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.destination).toBe("NRT");
    expect(rows[0]!.source).toBe("serpapi-explore");
  });
  it("serpapi daily quota caps at 8", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    let q = emptyQuota(now);
    for (let i = 0; i < SERPAPI_DAILY_LIMIT; i++) { expect(quotaAllows(q, now)).toBe(true); q = quotaConsume(q, now); }
    expect(quotaAllows(q, now)).toBe(false);
    const nextDay = new Date("2026-12-11T00:00:00Z");
    expect(quotaAllows(q, nextDay)).toBe(true);
  });
  it("domestic parser removes zero/decoy/zero-remaining", () => {
    const rows = parseDomesticCalendar({ data: { lowestPrices: [ { price: 300, depDate: "2026-12-18" }, { price: 0, depDate: "2026-12-18" }, { price: 999999, depDate: "2026-12-18" }, { price: 200, depDate: "2026-12-19", remaining: 0 } ] } }, "PVG", "CAN");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.price).toBe(300);
  });
  it("rss parse + Shanghai filter", () => {
    const xml = `<rss><channel><item><title>Shanghai to Tokyo $99</title><link>https://x/1</link><pubDate>Wed, 10 Dec 2026 00:00:00 GMT</pubDate></item><item><title>London to Paris $20</title><link>https://x/2</link></item></channel></rss>`;
    const alerts = filterRelevant(parseRss(xml, "SecretFlying"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.matched).toContain("shanghai");
  });
});