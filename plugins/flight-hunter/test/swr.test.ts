import { describe, expect, it } from "vitest";
import { createSwr } from "../lib/swr.js";

describe("SWR verify dedup (5-minute window)", () => {
  it("second call within window returns cached without fetching", async () => {
    const swr = createSwr();
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return { price: 1280 };
    };
    const a = await swr.get("PVG-NRT", fetcher);
    const b = await swr.get("PVG-NRT", fetcher);
    expect(a.cached).toBe(false);
    expect(b.cached).toBe(true);
    expect(calls).toBe(1);
  });
  it("concurrent duplicate requests merge into one RPC", async () => {
    const swr = createSwr();
    let calls = 0;
    let resolveFetch: (v: unknown) => void = () => {};
    const fetcher = () => {
      calls++;
      return new Promise((r) => {
        resolveFetch = r;
      });
    };
    const p1 = swr.get("SHA-ICN", fetcher);
    const p2 = swr.get("SHA-ICN", fetcher);
    resolveFetch({ price: 900 });
    const [a, b] = await Promise.all([p1, p2]);
    expect(calls).toBe(1);
    expect(a.merged).toBe(false);
    expect(b.merged).toBe(true);
    expect(b.value).toEqual({ price: 900 });
  });
  it("expired window refetches", async () => {
    const swr = createSwr({ windowMs: 10 });
    let calls = 0;
    const fetcher = async () => ++calls;
    await swr.get("k", fetcher);
    await new Promise((r) => setTimeout(r, 20));
    const b = await swr.get("k", fetcher);
    expect(b.cached).toBe(false);
    expect(calls).toBe(2);
  });
  it("failed fetch does not poison the cache", async () => {
    const swr = createSwr();
    let calls = 0;
    const fetcher = async () => {
      calls++;
      if (calls === 1) throw new Error("429");
      return "ok";
    };
    await expect(swr.get("k", fetcher)).rejects.toThrow("429");
    const b = await swr.get("k", fetcher);
    expect(b.value).toBe("ok");
    expect(calls).toBe(2);
  });
});