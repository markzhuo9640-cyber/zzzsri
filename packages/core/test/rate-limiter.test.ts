import { describe, expect, it } from "vitest";
import {
  JITTER_MAX_MS,
  JITTER_MIN_MS,
  Quota,
  RequestGate,
  Semaphore,
  TokenBucket,
  jitterMs,
} from "../src/rate-limiter.js";
import { fakeClock } from "./helpers.js";

describe("jitter", () => {
  it("stays within [1500, 3500]", () => {
    expect(jitterMs(() => 0)).toBe(1500);
    expect(jitterMs(() => 0.999999)).toBeLessThanOrEqual(3500);
    for (let i = 0; i < 500; i++) {
      const v = jitterMs();
      expect(v).toBeGreaterThanOrEqual(JITTER_MIN_MS);
      expect(v).toBeLessThanOrEqual(JITTER_MAX_MS);
    }
  });
});

describe("TokenBucket", () => {
  it("allows burst then throttles until refill", () => {
    const clock = fakeClock();
    const bucket = new TokenBucket(2, 60, clock); // 2 burst, 1/sec refill
    expect(bucket.tryAcquire()).toBe(true);
    expect(bucket.tryAcquire()).toBe(true);
    expect(bucket.tryAcquire()).toBe(false);
    clock.advance(1000);
    expect(bucket.tryAcquire()).toBe(true);
    expect(bucket.tryAcquire()).toBe(false);
  });
  it("acquire() waits for refill", async () => {
    const clock = fakeClock();
    const bucket = new TokenBucket(1, 600, clock); // 10/sec
    await bucket.acquire();
    const p = bucket.acquire();
    clock.advance(200);
    await p;
    expect(clock.sleeps.length).toBeGreaterThan(0);
  });
});

describe("Semaphore", () => {
  it("never exceeds max concurrency", async () => {
    const sem = new Semaphore(2);
    let active = 0;
    let peak = 0;
    const task = () =>
      sem.run(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 10));
        active--;
      });
    await Promise.all(Array.from({ length: 8 }, task));
    expect(peak).toBeLessThanOrEqual(2);
  });
});

describe("Quota (hard per-run budget)", () => {
  it("consumes exactly up to budget", () => {
    const q = new Quota(60);
    for (let i = 0; i < 60; i++) expect(q.tryConsume()).toBe(true);
    expect(q.tryConsume()).toBe(false);
    expect(q.used).toBe(60);
    expect(q.remaining).toBe(0);
  });
});

describe("RequestGate", () => {
  it("applies jitter sleep and counts dispatched requests", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({ perMinute: 600, burst: 10, concurrency: 2, clock });
    const results = await Promise.all([1, 2, 3].map((n) => gate.schedule(async () => n * 2)));
    expect(results).toEqual([2, 4, 6]);
    expect(gate.dispatched).toBe(3);
    for (const ms of clock.sleeps) {
      if (ms >= JITTER_MIN_MS) {
        expect(ms).toBeGreaterThanOrEqual(JITTER_MIN_MS);
        expect(ms).toBeLessThanOrEqual(JITTER_MAX_MS);
      }
    }
    expect(clock.sleeps.filter((m) => m >= JITTER_MIN_MS)).toHaveLength(3);
  });
  it("caps concurrency at 2 even when asked for more", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({ perMinute: 6000, burst: 20, concurrency: 8, clock });
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        gate.schedule(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
        }),
      ),
    );
    expect(peak).toBeLessThanOrEqual(2);
  });
});