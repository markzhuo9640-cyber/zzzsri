/**
 * Local cache with HARD 5 MB cap + lazy cleanup (no timers, zero background).
 * All files live strictly inside ctx.dataDir = plugin-data/flight-hunter/.
 *
 * Rules (executed on every load/query, lazily):
 *  - query/verify caches older than TTL (default 24h) are deleted
 *  - caches containing only expired flights (departure < today) are deleted
 *  - total size > maxBytes (default 5MB) → evict LRU (oldest access) until under cap
 *  - latest.json / digest.json snapshots are kept as last-good fallback (still LRU-bound)
 */
import * as fs from "node:fs";
import * as path from "node:path";

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_TTL_HOURS = 24;

const SNAPSHOT_FILES = new Set(["latest.json", "digest.json"]);

export function createCache(ctx, opts = {}) {
  const dir = path.join(ctx.dataDir, "cache");
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const ttlMs = (opts.ttlHours ?? DEFAULT_TTL_HOURS) * 3600_000;

  function ensureDir() {
    fs.mkdirSync(dir, { recursive: true });
  }

  function listFiles() {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".json"))
      .map((name) => {
        const file = path.join(dir, name);
        const st = fs.statSync(file);
        return { name, file, bytes: st.size, atimeMs: st.atimeMs, mtimeMs: st.mtimeMs };
      });
  }

  function totalBytes(files) {
    return files.reduce((a, f) => a + f.bytes, 0);
  }

  function hasOnlyExpiredFlights(entry) {
    if (SNAPSHOT_FILES.has(entry.name)) return false;
    try {
      const data = JSON.parse(fs.readFileSync(entry.file, "utf8"));
      const deals = data?.deals;
      if (!Array.isArray(deals) || deals.length === 0) return false;
      const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      return deals.every((d) => {
        const first = d?.legs?.[0];
        return first?.date && first.date < today;
      });
    } catch {
      return false;
    }
  }

  /** Lazy cleanup. Returns stats; safe to call on every request. */
  function cleanup() {
    ensureDir();
    const before = listFiles();
    const bytesBefore = totalBytes(before);
    const removed = [];
    const now = Date.now();
    let kept = [];
    for (const f of before) {
      const isSnapshot = SNAPSHOT_FILES.has(f.name);
      const expiredTtl = !isSnapshot && now - f.mtimeMs > ttlMs;
      if (expiredTtl || hasOnlyExpiredFlights(f)) {
        fs.rmSync(f.file, { force: true });
        removed.push(f.name);
      } else {
        kept.push(f);
      }
    }
    // LRU eviction until under hard cap
    kept.sort((a, b) => a.atimeMs - b.atimeMs);
    let total = totalBytes(kept);
    while (total > maxBytes && kept.length > 0) {
      const victim = kept.shift();
      fs.rmSync(victim.file, { force: true });
      removed.push(victim.name);
      total -= victim.bytes;
    }
    return { bytesBefore, bytesAfter: total, removedFiles: removed, limitBytes: maxBytes };
  }

  function fileFor(key) {
    const safe = key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
    return path.join(dir, `${safe}.json`);
  }

  function read(key) {
    const file = fileFor(key);
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const now = new Date();
      fs.utimesSync(file, now, now); // refresh LRU access time
      return data;
    } catch {
      return null;
    }
  }

  function write(key, value) {
    ensureDir();
    const file = fileFor(key);
    fs.writeFileSync(file, JSON.stringify(value), "utf8");
    return file;
  }

  function readSnapshot(name) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    } catch {
      return null;
    }
  }

  function writeSnapshot(name, value) {
    ensureDir();
    fs.writeFileSync(path.join(dir, name), JSON.stringify(value), "utf8");
  }

  function usage() {
    const files = listFiles();
    return { bytes: totalBytes(files), files: files.length, limitBytes: maxBytes };
  }

  return { dir, cleanup, read, write, readSnapshot, writeSnapshot, usage };
}