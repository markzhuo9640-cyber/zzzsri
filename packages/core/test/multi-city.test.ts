import { describe, expect, it } from "vitest";
import {
  MIN_CONNECTION_MIN,
  assembleSplitTicket,
  buildHubSplitCandidates,
  buildOpenJawCandidates,
  connectionMinutes,
  hasValidConnections,
  validateConnectionChain,
} from "../src/multi-city.js";
import { makeDeal, makeLeg } from "./helpers.js";

describe("150-minute connection rule", () => {
  it("computes same-airport wall-clock connection minutes", () => {
    expect(connectionMinutes("2026-12-18", "10:00", "2026-12-18", "12:29")).toBe(149);
    expect(connectionMinutes("2026-12-18", "10:00", "2026-12-18", "12:30")).toBe(150);
    expect(connectionMinutes("2026-12-18", "23:00", "2026-12-19", "02:00")).toBe(180);
  });
  it("rejects 149-minute self-built transfer", () => {
    const legs = [
      makeLeg({ date: "2026-12-18", from: "PVG", to: "HKG", depart: "08:00", arrive: "10:00" }),
      makeLeg({ date: "2026-12-18", from: "HKG", to: "SYD", depart: "12:29", arrive: "23:00" }),
    ];
    const check = validateConnectionChain(legs);
    expect(check.ok).toBe(false);
    expect(check.minutes).toBe(149);
    expect(hasValidConnections(legs)).toBe(false);
  });
  it("accepts exactly 150 minutes", () => {
    const legs = [
      makeLeg({ date: "2026-12-18", from: "PVG", to: "HKG", depart: "08:00", arrive: "10:00" }),
      makeLeg({ date: "2026-12-18", from: "HKG", to: "SYD", depart: "12:30", arrive: "23:00" }),
    ];
    expect(hasValidConnections(legs)).toBe(true);
    expect(MIN_CONNECTION_MIN).toBe(150);
  });
  it("rejects airport mismatch (surface gap)", () => {
    const legs = [
      makeLeg({ date: "2026-12-18", from: "PVG", to: "HKG", depart: "08:00", arrive: "10:00" }),
      makeLeg({ date: "2026-12-18", from: "MFM", to: "SYD", depart: "14:00", arrive: "23:00" }),
    ];
    expect(validateConnectionChain(legs).ok).toBe(false);
  });
});

describe("open-jaw candidates", () => {
  it("builds SHA→NRT / KIX→SHA multi-city requests", () => {
    const reqs = buildOpenJawCandidates({
      origin: "SHA",
      pairs: [{ a: "NRT", b: "KIX" }],
      departDate: "2026-12-18",
      returnDate: "2026-12-21",
    });
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.tripType).toBe("open-jaw");
    expect(reqs[0]!.legs).toEqual([
      { date: "2026-12-18", from: "SHA", to: "NRT" },
      { date: "2026-12-21", from: "KIX", to: "SHA" },
    ]);
  });
  it("filters degenerate same-airport pairs", () => {
    const reqs = buildOpenJawCandidates({
      origin: "SHA",
      pairs: [{ a: "NRT", b: "NRT" }],
      departDate: "2026-12-18",
      returnDate: "2026-12-21",
    });
    expect(reqs).toHaveLength(0);
  });
});

describe("hub split candidates", () => {
  it("builds 5 hubs × (out+back) one-way pair requests", () => {
    const reqs = buildHubSplitCandidates({
      origin: "PVG",
      destination: "SYD",
      departDate: "2026-12-18",
      returnDate: "2026-12-27",
    });
    expect(reqs).toHaveLength(10);
    expect(reqs.every((r) => r.tripType === "one-way" && r.legs.length === 2)).toBe(true);
  });
  it("skips a hub equal to the destination", () => {
    const reqs = buildHubSplitCandidates({
      origin: "PVG",
      destination: "SIN",
      departDate: "2026-12-18",
    });
    expect(reqs).toHaveLength(4); // HKG ICN NRT BKK, no return
  });
});

describe("split-ticket assembly", () => {
  const outbound = makeDeal({
    tripType: "one-way",
    destination: "SYD",
    region: "anz",
    destinationCity: "悉尼",
    price: { total: 1300, currency: "CNY", taxIncluded: true },
    legs: [
      makeLeg({ date: "2026-12-18", from: "PVG", to: "HKG", depart: "08:00", arrive: "10:30" }),
      makeLeg({ date: "2026-12-18", from: "HKG", to: "SYD", depart: "13:30", arrive: "23:59" }),
    ],
  });
  const inbound = makeDeal({
    tripType: "one-way",
    origin: "SYD",
    destination: "PVG",
    region: "anz",
    price: { total: 1200, currency: "CNY", taxIncluded: true },
    legs: [
      makeLeg({ date: "2026-12-27", from: "SYD", to: "SIN", depart: "08:00", arrive: "14:00" }),
      makeLeg({ date: "2026-12-27", from: "SIN", to: "PVG", depart: "17:00", arrive: "22:30" }),
    ],
  });
  it("assembles a split-ticket deal with summed price", () => {
    const combo = assembleSplitTicket(outbound, inbound);
    expect(combo).not.toBeNull();
    expect(combo!.tripType).toBe("split-ticket");
    expect(combo!.price.total).toBe(2500);
    expect(combo!.legs).toHaveLength(4);
  });
  it("returns null when a side violates the 150-minute rule", () => {
    const bad = makeDeal({
      tripType: "one-way",
      destination: "SYD",
      region: "anz",
      legs: [
        makeLeg({ date: "2026-12-18", from: "PVG", to: "HKG", depart: "08:00", arrive: "10:30" }),
        makeLeg({ date: "2026-12-18", from: "HKG", to: "SYD", depart: "12:00", arrive: "23:59" }),
      ],
    });
    expect(assembleSplitTicket(bad, inbound)).toBeNull();
  });
});