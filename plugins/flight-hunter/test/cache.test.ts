import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createCache } from "../lib/cache.js";

const tmpDirs: string[] = [];
function ctx() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fh-cache-"));
  tmpDirs.push(dataDir);
  return { dataDir };
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("5MB hard cap + LRU", () => {
  it("evicts oldest-accessed files until under the cap", () => {
    const c = createCache(ctx(), { maxBytes: 1024 * 1024 }); // 1MB cap for speed
    // write 4 × 400KB = 1.6MB
    for (let i = 0; i < 4; i++) {
      c.write(`big_${i}`, { blob: "x".repeat(400 * 1024) });
      // stagger access times: big_0 oldest
      const file = path.join(c.dir, `big_${i}.json`);
      const t = new Date(Date.now() - (4 - i) * 60_000);
      fs.utimesSync(file, t, t);
    }
    const stats = c.cleanup();
    expect(stats.bytesAfter).toBeLessThanOrEqual(1024 * 1024);
    expect(stats.removedFiles).toContain("big_0.json");
    expect(fs.existsSync(path.join(c.dir, "big_3.json"))).toBe(true);
  });
  it("read refreshes LRU access time", () => {
    const c = createCache(ctx(), { maxBytes: 1024 * 1024 });
    c.write("a", { blob: "x".repeat(400 * 1024) });
    c.write("b", { blob: "x".repeat(400 * 1024) });
    c.write("c", { blob: "x".repeat(400 * 1024) });
    const old = new Date(Date.now() - 3600_000);
    fs.utimesSync(path.join(c.dir, "a.json"), old, old);
    fs.utimesSync(path.join(c.dir, "b.json"), old, old);
    c.read("a"); // a becomes most-recently-used
    const stats = c.cleanup();
    expect(stats.removedFiles).toContain("b.json");
    expect(fs.existsSync(path.join(c.dir, "a.json"))).toBe(true);
  });
});

describe("24h TTL + expired flights", () => {
  it("deletes query caches older than TTL but keeps snapshots", () => {
    const c = createCache(ctx(), { ttlHours: 24 });
    c.write("query_old", { deals: [] });
    c.writeSnapshot("latest.json", { deals: [] });
    const old = new Date(Date.now() - 25 * 3600_000);
    fs.utimesSync(path.join(c.dir, "query_old.json"), old, old);
    fs.utimesSync(path.join(c.dir, "latest.json"), old, old);
    const stats = c.cleanup();
    expect(stats.removedFiles).toContain("query_old.json");
    expect(fs.existsSync(path.join(c.dir, "latest.json"))).toBe(true);
  });
  it("deletes caches whose flights are all expired", () => {
    const c = createCache(ctx());
    c.write("query_expired", {
      deals: [{ legs: [{ date: "2020-01-01" }] }],
    });
    c.write("query_future", {
      deals: [{ legs: [{ date: "2099-01-01" }] }],
    });
    const stats = c.cleanup();
    expect(stats.removedFiles).toContain("query_expired.json");
    expect(fs.existsSync(path.join(c.dir, "query_future.json"))).toBe(true);
  });
  it("usage reports bytes and limit", () => {
    const c = createCache(ctx());
    c.write("q", { a: 1 });
    const u = c.usage();
    expect(u.bytes).toBeGreaterThan(0);
    expect(u.limitBytes).toBe(5 * 1024 * 1024);
  });
});