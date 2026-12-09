import { describe, expect, it } from "vitest";
import { CaptchaError, HttpError } from "fast-flights-ts";
import { CircuitBreaker, CircuitOpenError, riskReason } from "../src/circuit-breaker.js";
import { Quota } from "../src/rate-limiter.js";
import { QuotaExhaustedError, searchFlights } from "../src/google-flights.js";
import { fakeClock } from "./helpers.js";

describe("risk signal classification", () => {
  it("429 / 403 / captcha trip; 500 / timeout do not", () => {
    expect(riskReason(new HttpError(429, 0))).toBe("http-429");
    expect(riskReason(new HttpError(403, 0))).toBe("http-403");
    expect(riskReason(new CaptchaError(100))).toBe("captcha");
    expect(riskReason(new HttpError(500, 0))).toBeNull();
    expect(riskReason(new Error("timeout"))).toBeNull();
  });
});

describe("CircuitBreaker", () => {
  it("trips immediately on 429 and blocks the route", () => {
    const clock = fakeClock();
    const b = new CircuitBreaker(30 * 60_000, clock);
    expect(b.isOpen("PVG-NRT")).toBe(false);
    expect(b.recordFailure("PVG-NRT", new HttpError(429, 0))).toBe(true);
    expect(b.isOpen("PVG-NRT")).toBe(true);
    expect(b.trippedRoutes()).toEqual(["PVG-NRT"]);
    expect(b.tripped).toBe(true);
  });
  it("does not trip on ordinary errors", () => {
    const b = new CircuitBreaker();
    expect(b.recordFailure("PVG-NRT", new HttpError(503, 0))).toBe(false);
    expect(b.isOpen("PVG-NRT")).toBe(false);
  });
  it("success clears the breaker", () => {
    const b = new CircuitBreaker();
    b.recordFailure("PVG-NRT", new HttpError(429, 0));
    b.recordSuccess("PVG-NRT");
    expect(b.isOpen("PVG-NRT")).toBe(false);
  });
  it("cooldown expires via clock", () => {
    const clock = fakeClock();
    const b = new CircuitBreaker(1000, clock);
    b.recordFailure("PVG-NRT", new HttpError(403, 0));
    clock.advance(999);
    expect(b.isOpen("PVG-NRT")).toBe(true);
    clock.advance(2);
    expect(b.isOpen("PVG-NRT")).toBe(false);
  });
  it("serializes and restores state", () => {
    const clock = fakeClock();
    const b = new CircuitBreaker(60_000, clock);
    b.recordFailure("SHA-ICN", new CaptchaError(50));
    const restored = CircuitBreaker.fromJSON(JSON.parse(JSON.stringify(b.toJSON())), clock);
    expect(restored.isOpen("SHA-ICN")).toBe(true);
  });
});

describe("engine budget guards (no network)", () => {
  const req = {
    tripType: "round-trip" as const,
    legs: [
      { date: "2026-12-18", from: "PVG", to: "NRT" },
      { date: "2026-12-21", from: "NRT", to: "PVG" },
    ],
  };
  it("throws CircuitOpenError before any request when breaker is open", async () => {
    const breaker = new CircuitBreaker();
    breaker.recordFailure("PVG-NRT", new HttpError(429, 0));
    await expect(searchFlights(req, { breaker })).rejects.toBeInstanceOf(CircuitOpenError);
  });
  it("throws QuotaExhaustedError when budget is spent", async () => {
    const quota = new Quota(1);
    quota.tryConsume();
    await expect(searchFlights(req, { quota })).rejects.toBeInstanceOf(QuotaExhaustedError);
  });
});