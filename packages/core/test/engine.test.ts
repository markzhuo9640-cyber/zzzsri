import { describe, expect, it } from "vitest";
import { HttpError, ParseError, type FlightResults } from "fast-flights-ts";
import { searchFlights, QuotaExhaustedError } from "../src/google-flights.js";
import { Quota } from "../src/rate-limiter.js";
import { CircuitBreaker } from "../src/circuit-breaker.js";
import type { SearchRequest } from "../src/types.js";

const req: SearchRequest = {
  tripType: "round-trip",
  legs: [
    { date: "2026-12-18", from: "PVG", to: "NRT" },
    { date: "2026-12-21", from: "NRT", to: "PVG" },
  ],
};

const emptyResults = Object.assign([] as FlightResults, {
  metadata: { airlines: [], alliances: [] },
});

const noSleep = async () => {};

describe("bounded soft retry vs immediate risk-control break", () => {
  it("retries transient ErrorResponse (ParseError) and succeeds", async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      if (calls < 3) throw new ParseError("RPC response missing flight data at [0][2]");
      return emptyResults;
    }) as unknown as typeof import("fast-flights-ts").getFlights;
    const quota = new Quota(60);
    const deals = await searchFlights(req, { fetcher, quota, sleep: noSleep });
    expect(calls).toBe(3);
    expect(quota.used).toBe(3); // every HTTP attempt counts against the budget
    expect(deals).toEqual([]);
  });

  it("never retries 429 — trips the breaker on the first hit", async () => {
    let calls = 0;
    const breaker = new CircuitBreaker();
    const fetcher = (async () => {
      calls++;
      throw new HttpError(429, 0);
    }) as unknown as typeof import("fast-flights-ts").getFlights;
    await expect(searchFlights(req, { fetcher, breaker, sleep: noSleep })).rejects.toBeInstanceOf(HttpError);
    expect(calls).toBe(1);
    expect(breaker.isOpen("PVG-NRT")).toBe(true);
  });

  it("gives up after maxSoftRetries and surfaces the ParseError", async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      throw new ParseError("RPC response missing flight data at [0][2]");
    }) as unknown as typeof import("fast-flights-ts").getFlights;
    await expect(
      searchFlights(req, { fetcher, maxSoftRetries: 2, sleep: noSleep }),
    ).rejects.toBeInstanceOf(ParseError);
    expect(calls).toBe(3);
  });

  it("filters zero-price itineraries (RPC sometimes omits fares)", async () => {
    const seg = {
      from_airport: { code: "PVG", name: "PVG" },
      to_airport: { code: "NRT", name: "NRT" },
      departure: { date: [2026, 12, 18] as [number, number, number], time: [18, 25] as [number, number] },
      arrival: { date: [2026, 12, 18] as [number, number, number], time: [22, 10] as [number, number] },
      duration: 165,
      plane_type: "A320",
    };
    const priced = { type: "best", price: 1280, airlines: ["MU"], flights: [seg], carbon: { emission: 0, typical_on_route: 0 } };
    const zero = { ...priced, price: 0 };
    const results = Object.assign([zero, priced] as FlightResults, { metadata: { airlines: [], alliances: [] } });
    const fetcher = (async () => results) as unknown as typeof import("fast-flights-ts").getFlights;
    const deals = await searchFlights(
      { tripType: "one-way", legs: [{ date: "2026-12-18", from: "PVG", to: "NRT" }] },
      { fetcher, sleep: noSleep },
    );
    expect(deals).toHaveLength(1);
    expect(deals[0]!.price.total).toBe(1280);
  });

  it("quota exhaustion during soft retries stops immediately", async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      throw new ParseError("RPC response missing flight data at [0][2]");
    }) as unknown as typeof import("fast-flights-ts").getFlights;
    const quota = new Quota(2);
    await expect(searchFlights(req, { fetcher, quota, sleep: noSleep })).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(calls).toBe(2);
    expect(quota.used).toBe(2);
  });
});