import { describe, expect, it } from "vitest";
import type { Flights } from "fast-flights-ts";
import {
  buildQuery,
  groupSegments,
  mapDatetime,
  mapFlightsToDeal,
  mapSegment,
  segmentsToLeg,
} from "../src/google-flights.js";
import type { SearchRequest } from "../src/types.js";

const rtRequest: SearchRequest = {
  tripType: "round-trip",
  legs: [
    { date: "2026-12-18", from: "PVG", to: "NRT" },
    { date: "2026-12-21", from: "NRT", to: "PVG" },
  ],
};

function seg(from: string, to: string, d: [number, number, number], dep: [number, number], a: [number, number, number], arr: [number, number], duration: number) {
  return {
    from_airport: { code: from, name: from },
    to_airport: { code: to, name: to },
    departure: { date: d, time: dep },
    arrival: { date: a, time: arr },
    duration,
    plane_type: "A320",
  };
}

const rtFixture: Flights = {
  type: "best",
  price: 1280,
  airlines: ["9C"],
  flights: [
    seg("PVG", "NRT", [2026, 12, 18], [18, 25], [2026, 12, 18], [22, 10], 165),
    seg("NRT", "PVG", [2026, 12, 21], [15, 0], [2026, 12, 21], [17, 30], 210),
  ],
  carbon: { typical_on_route: 200000, emission: 180000 },
};

describe("datetime / segment mapping", () => {
  it("maps SimpleDatetime to local ISO strings", () => {
    expect(mapDatetime({ date: [2026, 12, 8], time: [7, 5] })).toEqual({ date: "2026-12-08", time: "07:05" });
  });
  it("maps a segment with local arrival date", () => {
    const s = mapSegment(rtFixture.flights[0]!, "9C");
    expect(s).toMatchObject({ date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10", arriveDate: "2026-12-18", durationMin: 165 });
  });
});

describe("itinerary grouping", () => {
  it("splits round-trip segments into outbound + return legs", () => {
    const segments = rtFixture.flights.map((s) => mapSegment(s, "9C"));
    const legs = groupSegments(segments, rtRequest.legs);
    expect(legs).toHaveLength(2);
    expect(legs[0]!.to).toBe("NRT");
    expect(legs[1]!.from).toBe("NRT");
    expect(legs[1]!.to).toBe("PVG");
  });
  it("merges connecting segments into one leg with stops and layover time", () => {
    const connecting = [
      seg("PVG", "HKG", [2026, 12, 18], [8, 0], [2026, 12, 18], [10, 30], 150),
      seg("HKG", "NRT", [2026, 12, 18], [13, 30], [2026, 12, 18], [18, 0], 210),
    ].map((s) => mapSegment(s, "CX"));
    const legs = groupSegments(connecting, [{ from: "PVG", to: "NRT" }]);
    expect(legs).toHaveLength(1);
    expect(legs[0]!.stops).toBe(1);
    expect(legs[0]!.depart).toBe("08:00");
    expect(legs[0]!.arrive).toBe("18:00");
    // 150 + 210 flight + 180 layover
    expect(legs[0]!.durationMin).toBe(540);
    expect(segmentsToLeg(connecting).segments).toHaveLength(2);
  });
});

describe("deal mapping", () => {
  it("maps RPC results to the Deal contract", () => {
    const deal = mapFlightsToDeal(rtFixture, rtRequest, new Date("2026-11-19T22:00:00Z"));
    expect(deal.id).toBe("PVG-NRT-2026-12-18-2026-12-21-rt");
    expect(deal.region).toBe("jp_kr_hk_mo_tw");
    expect(deal.destinationCity).toBe("东京");
    expect(deal.price).toEqual({ total: 1280, currency: "CNY", taxIncluded: true });
    expect(deal.source).toBe("google-rpc");
    expect(deal.legs).toHaveLength(2);
    expect(deal.links.google).toContain("google.com");
    expect(deal.links.ctrip).toContain("ctrip.com");
  });
  it("fills incomplete return leg as placeholder when RPC returns outbound only", () => {
    const outboundOnly: Flights = { ...rtFixture, flights: [rtFixture.flights[0]!] };
    const deal = mapFlightsToDeal(outboundOnly, rtRequest);
    expect(deal.legs).toHaveLength(2);
    expect(deal.legs[1]!.incomplete).toBe(true);
    expect(deal.legs[1]!.date).toBe("2026-12-21");
    expect(deal.id).toBe("PVG-NRT-2026-12-18-2026-12-21-rt");
    // whole-trip price is preserved
    expect(deal.price.total).toBe(1280);
  });
  it("buildQuery produces a Google Flights search URL (protobuf tfs payload)", () => {
    const q = buildQuery(rtRequest);
    const url = q.url();
    expect(url).toContain("google.com/travel/flights");
    expect(url).toMatch(/tfs=[A-Za-z0-9%+/=]+/);
    expect(url).toContain("curr=CNY");
    // airports are encoded inside the base64 protobuf payload
    expect(Buffer.from(q.toBytes()).length).toBeGreaterThan(0);
  });
});