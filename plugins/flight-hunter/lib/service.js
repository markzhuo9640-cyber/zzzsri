/**
 * Shared service layer for routes / commands / tools.
 * Zero background: everything is request-driven; cache cleanup is lazy.
 */
const {
  CircuitBreaker,
  DEFAULT_GOD_LINES,
  DEFAULT_WEEKEND_RULES,
  PRESET_CALENDAR_2027,
  Quota,
  TokenBucket,
  enrichDeal,
  filterWeekendDeals,
  loadCalendar,
  routeKey,
  searchWithCompleteTimes,
  sortDeals,
} = await import("./core.bundle.mjs?v=mxgb7vz4");
import { createCache } from "./cache.js";
import { createSwr } from "./swr.js";

const LATEST_FRESH_MS = 60_000;

export function createService(ctx) {
  const cfg = async (key, fallback) => {
    try {
      const v = await ctx.config?.get?.(key);
      return v === undefined || v === null || v === "" ? fallback : v;
    } catch {
      return fallback;
    }
  };

  const cache = createCache(ctx, {
    maxBytes: 5 * 1024 * 1024, // hard cap; config may lower it, never raise above 5MB
    ttlHours: 24,
  });
  const swr = createSwr();
  const breaker = new CircuitBreaker();
  const localBucket = new TokenBucket(3, 6); // local on-demand: 6 searches/min, burst 3

  const netFetch = async (url, init = {}) => {
    if (ctx.network?.fetch) return ctx.network.fetch(url, init);
    return fetch(url, init);
  };

  const pagesBase = async () =>
    (await cfg("pagesBaseUrl", "https://example.github.io/flight-hunter")).replace(/\/$/, "");

  async function enrichCtx() {
    const relaxed = await cfg("weekendRelaxedSaturday", false);
    let history = cache.read("history");
    if (!history) {
      try {
        const res = await netFetch(`${await pagesBase()}/history_30d.json`, { cacheTtlMs: 3600_000 });
        if (res.ok) {
          history = await res.json();
          cache.write("history", history);
        }
      } catch {
        history = null;
      }
    }
    return {
      calendar: loadCalendar(PRESET_CALENDAR_2027),
      history,
      godLines: DEFAULT_GOD_LINES,
      weekendRules: { ...DEFAULT_WEEKEND_RULES, relaxSaturdayMorning: Boolean(relaxed) },
    };
  }

  /** GET /latest — ETag + 60s local cache, stale fallback never blanks. */
  async function getLatest({ force = false } = {}) {
    cache.cleanup();
    const meta = cache.read("latest_meta") ?? {};
    const snapshot = cache.readSnapshot("latest.json");
    if (!force && snapshot && meta.at && Date.now() - meta.at < LATEST_FRESH_MS) {
      return { snapshot, cache: "HIT" };
    }
    try {
      const headers = meta.etag ? { "If-None-Match": meta.etag } : {};
      const res = await netFetch(`${await pagesBase()}/latest.json`, { headers, cacheTtlMs: 0 });
      if (res.status === 304 && snapshot) {
        cache.write("latest_meta", { ...meta, at: Date.now() });
        return { snapshot, cache: "REVALIDATED" };
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const fresh = await res.json();
      cache.writeSnapshot("latest.json", fresh);
      cache.write("latest_meta", { etag: res.headers?.get?.("etag") ?? null, at: Date.now() });
      return { snapshot: fresh, cache: "MISS" };
    } catch (err) {
      if (snapshot) return { snapshot, cache: "STALE", error: String(err?.message ?? err) };
      throw err;
    }
  }

  /** POST /search — live RPC through local proxy config, local rate limit. */
  async function search(request) {
    cache.cleanup();
    if (!localBucket.tryAcquire()) {
      const e = new Error("本地查询限流：每分钟最多 6 次实时查询，请稍后再试");
      e.code = "RATE_LIMITED";
      throw e;
    }
    const proxyUrl = await cfg("proxyUrl", "");
    const quota = new Quota(6); // per-call hard budget (main + references)
    const deals = await searchWithCompleteTimes(request, {
      proxyUrl: proxyUrl || null,
      breaker,
      quota,
      timeoutMs: 20_000,
    });
    const ctxEnrich = await enrichCtx();
    const enriched = sortDeals(deals.map((d) => enrichDeal(d, ctxEnrich)));
    const result = { deals: enriched, rpcUsed: quota.used, request };
    cache.write(`query_${hashKey(JSON.stringify(request))}`, result);
    return result;
  }

  /** POST /verify — SWR: same route within 5 min merges/dedups. */
  async function verify({ dealId, legs } = {}) {
    cache.cleanup();
    let request = null;
    if (Array.isArray(legs) && legs.length > 0) {
      request = { tripType: legs.length === 1 ? "one-way" : legs.length === 2 && legs[0].from === legs[1].to ? "round-trip" : "multi-city", legs };
    } else if (dealId) {
      const { snapshot } = await getLatest();
      const deal = snapshot?.deals?.find((d) => d.id === dealId);
      if (!deal) {
        const e = new Error(`快照中找不到 dealId=${dealId}，请先 /flight-digest 或传 legs`);
        e.code = "NOT_FOUND";
        throw e;
      }
      request = {
        tripType: deal.tripType === "split-ticket" ? "round-trip" : deal.tripType,
        legs: deal.legs.map((l) => ({ date: l.date, from: l.from, to: l.to })),
      };
    } else {
      const e = new Error("需要 dealId 或 legs");
      e.code = "BAD_REQUEST";
      throw e;
    }
    const key = `verify_${hashKey(JSON.stringify(request))}`;
    const { value, cached, merged } = await swr.get(key, () => search(request));
    return { ...value, cached, merged, verifiedAt: new Date().toISOString() };
  }

  /** Daily digest markdown (cloud-rendered). */
  async function digest() {
    cache.cleanup();
    try {
      const res = await netFetch(`${await pagesBase()}/digest_latest.json`, { cacheTtlMs: 300_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      cache.writeSnapshot("digest.json", d);
      return d;
    } catch (err) {
      const fallback = cache.readSnapshot("digest.json");
      if (fallback) return { ...fallback, _stale: true };
      throw err;
    }
  }

  async function weekendDeals() {
    const { snapshot } = await getLatest();
    const relaxed = await cfg("weekendRelaxedSaturday", false);
    return filterWeekendDeals(snapshot?.deals ?? [], { ...DEFAULT_WEEKEND_RULES, relaxSaturdayMorning: Boolean(relaxed) });
  }

  async function holidayDeals({ maxPto = 3, includeGod = true } = {}) {
    const { snapshot } = await getLatest();
    return sortDeals(
      (snapshot?.deals ?? []).filter(
        (d) =>
          (d.window.kind === "holiday" && d.pto.days <= maxPto) ||
          (includeGod && d.baseline.isGodPrice && d.pto.days <= 5),
      ),
    );
  }

  function cleanup() {
    return cache.cleanup();
  }

  return { getLatest, search, verify, digest, weekendDeals, holidayDeals, cleanup, cache, cfg };
}

export function hashKey(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Compact markdown deal list shared by commands. */
export function formatDeals(deals, limit = 5) {
  if (!deals.length) return "暂无符合条件的航班。";
  return deals
    .slice(0, limit)
    .map((d) => {
      const out = d.legs[0];
      const back = d.legs.length > 1 ? d.legs[d.legs.length - 1] : null;
      const times =
        `${out.date.slice(5)} ${out.depart}→${out.arrive}` +
        (back ? ` · 返 ${back.date.slice(5)} ${back.depart}→${back.arrive}${back.timesReference ? "(参考)" : ""}` : "");
      const god = d.baseline.isGodPrice ? " 🔥神价" : "";
      const stale = d.stale ? " ⚠️缓存" : "";
      return `- **${d.origin}→${d.destinationCity}(${d.destination})** ¥${d.price.total}${god}${stale} · ${times} · ${d.pto.label} · [携程](${d.links.ctrip}) [Google](${d.links.google})`;
    })
    .join("\n");
}