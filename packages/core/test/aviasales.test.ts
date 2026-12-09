import { describe, expect, it } from "vitest";
import { AviasalesError, fetchPricesForDates, parsePricesForDates } from "../src/aviasales.js";

const query = { origin: "SHA", destination: "NRT", departDate: "2026-12-18" };

const fixture = {
  success: true,
  data: [
    { departure_at: "2026-12-18T10:00:00", price: 980, origin: "SHA", destination: "NRT", airline: "9C", transfers: 0 },
    { departure_at: "2026-12-19T10:00:00", return_at: "2026-12-21T12:00:00", price: 1400, origin: "SHA", destination: "NRT" },
    { price: 0 }, // invalid price skipped
    { departure_at: "garbage", price: 100 }, // invalid date skipped
  ],
};

describe("parsePricesForDates", () => {
  it("parses valid rows into coarse candidates", () => {
    const out = parsePricesForDates(fixture, query, "cny");
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      origin: "SHA",
      destination: "NRT",
      region: "jp_kr_hk_mo_tw",
      departDate: "2026-12-18",
      price: 980,
      currency: "CNY",
      source: "aviasales-cache",
    });
    expect(out[1]!.returnDate).toBe("2026-12-21");
  });
  it("tolerates malformed payloads", () => {
    expect(parsePricesForDates(null, query, "cny")).toEqual([]);
    expect(parsePricesForDates({}, query, "cny")).toEqual([]);
  });
});

describe("fetchPricesForDates", () => {
  it("degrades to [] without a token (no network)", async () => {
    expect(await fetchPricesForDates(query, { token: "" })).toEqual([]);
  });
  it("uses injected fetch and parses the response", async () => {
    const fakeFetch = (async () => new Response(JSON.stringify(fixture), { status: 200 })) as typeof fetch;
    const out = await fetchPricesForDates(query, { token: "t", fetchImpl: fakeFetch });
    expect(out).toHaveLength(2);
  });
  it("throws AviasalesError on 401", async () => {
    const fakeFetch = (async () => new Response("", { status: 401 })) as typeof fetch;
    await expect(fetchPricesForDates(query, { token: "bad", fetchImpl: fakeFetch })).rejects.toBeInstanceOf(AviasalesError);
  });
});