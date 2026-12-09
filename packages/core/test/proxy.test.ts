import { afterEach, describe, expect, it } from "vitest";
import { buildDispatcher, installScopedFetch, withScopedFetch } from "../src/proxy.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("scoped fetch wrapper", () => {
  it("passes non-Google traffic through untouched", async () => {
    let passthrough = 0;
    const stub = (async () => {
      passthrough++;
      return new Response("ok");
    }) as unknown as typeof fetch;
    globalThis.fetch = stub;
    const restore = installScopedFetch("http://127.0.0.1:9");
    const res = await fetch("https://api.travelpayouts.com/aviasales/v3/prices_for_dates");
    expect(await res.text()).toBe("ok");
    expect(passthrough).toBe(1);
    restore();
    expect(globalThis.fetch).toBe(stub);
  });

  it("routes Google traffic through the proxy dispatcher (refused here, not passthrough)", async () => {
    let passthrough = 0;
    globalThis.fetch = (async () => {
      passthrough++;
      return new Response("ok");
    }) as unknown as typeof fetch;
    const restore = installScopedFetch("http://127.0.0.1:9");
    // port 9 (discard) refuses connections → proves the request went via ProxyAgent
    await expect(fetch("https://www.google.com/_/FlightsFrontendUi/data/x")).rejects.toThrow();
    expect(passthrough).toBe(0);
    restore();
  });

  it("empty proxyUrl is a no-op", () => {
    const before = globalThis.fetch;
    const restore = installScopedFetch("");
    expect(globalThis.fetch).toBe(before);
    restore();
  });

  it("withScopedFetch restores fetch after success and failure", async () => {
    const before = globalThis.fetch;
    await withScopedFetch("http://127.0.0.1:9", async () => 42);
    expect(globalThis.fetch).toBe(before);
    await expect(
      withScopedFetch("http://127.0.0.1:9", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(globalThis.fetch).toBe(before);
  });
});

describe("dispatcher construction", () => {
  it("supports http/https/socks5 URLs and rejects unknown protocols", () => {
    expect(buildDispatcher("http://127.0.0.1:7890")).toBeTruthy();
    expect(buildDispatcher("https://proxy.example.com:8443")).toBeTruthy();
    expect(buildDispatcher("socks5://127.0.0.1:1080")).toBeTruthy();
    expect(() => buildDispatcher("ftp://x")).toThrow(/unsupported proxy protocol/);
  });
});