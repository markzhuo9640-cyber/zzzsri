/**
 * Three-layer funnel:
 *  L1 coarse  — Aviasales/Travelpayouts cached matrix (lightweight HTTP, NOT RPC quota)
 *               + priority city pool (20 domestic + 30 international) + weekday long-tail rotation
 *  L2 filter  — weekend windows / holiday PTO windows + 30d price baseline ranking,
 *               region-diverse selection into a bounded RPC slot list
 *  L3 precise — fast-flights-ts RPC, hard quota (60 full / 20 incremental),
 *               concurrency <= 2, 1.5–3.5s jitter, immediate 429/403 break with
 *               last-good snapshot carry-over (stale flag).
 */
import {
  ASIAN_HUBS,
  CircuitBreaker,
  DEFAULT_GOD_LINES,
  DEFAULT_WEEKEND_RULES,
  HttpError,
  PRESET_CALENDAR_2027,
  Quota,
  RequestGate,
  assembleSplitTicket,
  avg30d,
  buildOpenJawCandidates,
  cityName,
  dealId,
  enrichDeal,
  fetchPricesForDates,
  holidayWindows,
  loadCalendar,
  poolForDay,
  regionOf,
  routeKey,
  searchWithCompleteTimes,
  sortDeals,
  upcomingWeekends,
  attachCoarseQuotes,
  fetchExplore,
  quotaAllows,
  quotaConsume,
  emptyQuota,
  fetchDomesticCalendar,
  DOMESTIC_MAX_CALLS_PER_RUN,
  fetchPromoAlerts,
  type CoarseCandidate,
  type Deal,
  type HolidayCalendar,
  type HistoryFile,
  type LatestSnapshot,
  type Region,
  type SearchRequest,
  type WeekendRules,
  type SourceStatus,
  type PromoAlert,
  type SerpApiQuotaState,
} from "@flight-hunter/core";
import { REGIONS, SHANGHAI_ORIGINS } from "@flight-hunter/core";

export interface FunnelOptions {
  mode: "full" | "incremental";
  now?: Date;
  origins?: string[];
  budget?: number;
  token?: string;
  proxyUrl?: string | null;
  calendar?: HolidayCalendar;
  godLines?: Record<Region, number>;
  weekendRules?: WeekendRules;
  history?: HistoryFile | null;
  prevSnapshot?: LatestSnapshot | null;
  maxCoarseCalls?: number;
  /** injectable for tests */
  search?: typeof searchWithCompleteTimes;
  coarseFetch?: typeof fetchPricesForDates;
  gate?: RequestGate;
  serpapiKey?: string;
  serpapiQuota?: SerpApiQuotaState;
  domesticEnable?: boolean;
  promoEnable?: boolean;
  exploreFetch?: typeof fetchExplore;
  domesticFetch?: typeof fetchDomesticCalendar;
  promoFetch?: typeof fetchPromoAlerts;
  /** pinned route+window combos always included (e.g. Italy June 2027) */
  focus?: Array<{ origin: string; destination: string; departDate: string; returnDate: string }>;
  log?: (msg: string) => void;
}

export interface FunnelResult {
  deals: Deal[];
  rpcUsed: number;
  rpcBudget: number;
  breaker: { tripped: boolean; trippedRoutes: string[]; note: string };
  staleRoutes: string[];
  softFailures: number;
  coarseCalls: number;
  candidateCount: number;
  selectedCount: number;
  sources: SourceStatus[];
  promoAlerts: PromoAlert[];
  serpapiQuota: SerpApiQuotaState;
}

interface Candidate {
  kind: "weekend" | "holiday";
  origin: string;
  destination: string;
  departDate: string;
  returnDate: string;
  region: Region;
  holidayId?: string;
  cachePrice?: number;
  rank: number;
}

export function beijingDate(now: Date): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function beijingNow(now: Date): Date {
  return new Date(now.getTime() + 8 * 3600_000);
}

/** L1/L2 candidate generation: weekend windows + nearby holiday PTO windows. */
export function generateCandidates(opts: {
  now: Date;
  mode: "full" | "incremental";
  origins: string[];
  calendar: HolidayCalendar;
  weekendRules: WeekendRules;
}): Candidate[] {
  const bj = beijingNow(opts.now);
  const today = beijingDate(opts.now);
  // full: one weekend sample per month across the next 12 months; incremental: nearest only
  let weekends = upcomingWeekends(bj, opts.mode === "full" ? 53 : 1);
  if (opts.mode === "full") {
    const seenMonth = new Set<string>();
    weekends = weekends.filter((w) => {
      const m = w.friday.slice(0, 7);
      if (seenMonth.has(m)) return false;
      seenMonth.add(m);
      return true;
    }).slice(0, 12);
  }
  const pool =
    opts.mode === "full" ? poolForDay(bj.getUTCDay()) : poolForDay(bj.getUTCDay()).filter((c) => c.priority);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const push = (c: Candidate) => {
    const key = `${c.origin}-${c.destination}-${c.departDate}-${c.returnDate}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };

  for (const w of weekends) {
    for (const origin of opts.origins) {
      for (const city of pool) {
        const codes = [city.code, ...(city.altCodes ?? [])];
        for (const dest of codes) {
          // Friday evening out, Sunday afternoon or Monday red-eye back
          push({ kind: "weekend", origin, destination: dest, departDate: w.friday, returnDate: w.sunday, region: city.region, rank: 0 });
          push({ kind: "weekend", origin, destination: dest, departDate: w.friday, returnDate: w.monday, region: city.region, rank: 0 });
          if (opts.weekendRules.relaxSaturdayMorning) {
            push({ kind: "weekend", origin, destination: dest, departDate: w.saturday, returnDate: w.monday, region: city.region, rank: 0 });
          }
        }
      }
    }
  }

  // holiday windows: full scans all festivals in the next 12 months; incremental 60 days
  const horizonDays = opts.mode === "full" ? 365 : 60;
  const horizon = new Date(bj.getTime() + horizonDays * 86400_000).toISOString().slice(0, 10);
  for (const fest of opts.calendar.festivals) {
    if (fest.end < today || fest.start > horizon) continue;
    const windows = holidayWindows(opts.calendar, fest, 3).slice(0, 3);
    for (const w of windows) {
      for (const origin of opts.origins) {
        for (const city of pool) {
          push({
            kind: "holiday",
            origin,
            destination: city.code,
            departDate: w.departDate,
            returnDate: w.returnDate,
            region: city.region,
            holidayId: fest.id,
            rank: 0,
          });
        }
      }
    }
  }
  return out;
}

/** L2 ranking: cache/history discount + window priority; region-diverse selection. */
export function selectCandidates(
  candidates: Candidate[],
  slots: number,
  history: HistoryFile | null | undefined,
): Candidate[] {
  for (const c of candidates) {
    const avg = avg30d(history, routeKey(c.origin, c.destination));
    const discount = c.cachePrice && avg ? ((avg - c.cachePrice) / avg) * 100 : 0;
    c.rank = discount + (c.kind === "weekend" ? 10 : 5);
  }
  // Bucket by departure month, then by region (rank-sorted) so selection spreads
  // across the whole year AND across regions, not just the nearest weekend.
  const byMonth = new Map<string, Map<Region, Candidate[]>>();
  for (const c of [...candidates].sort((a, b) => b.rank - a.rank)) {
    const m = c.departDate.slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, new Map(REGIONS.map((r) => [r, []])));
    byMonth.get(m)!.get(c.region)!.push(c);
  }
  const months = [...byMonth.keys()].sort();
  const selected: Candidate[] = [];
  const used = new Set<string>();
  const keyOf = (c: Candidate) => `${c.origin}-${c.destination}-${c.departDate}-${c.returnDate}`;
  let progress = true;
  let round = 0;
  while (selected.length < slots && progress) {
    progress = false;
    months.forEach((m, mi) => {
      if (selected.length >= slots) return;
      // rotate region start per month+round so all regions get coverage across the year
      const order = REGIONS.map((_, i) => REGIONS[(i + mi + round) % REGIONS.length]!);
      for (const r of order) {
        if (selected.length >= slots) break;
        const next = byMonth.get(m)!.get(r)!.find((c) => !used.has(keyOf(c)));
        if (next) {
          used.add(keyOf(next));
          selected.push(next);
          progress = true;
        }
      }
    });
    round++;
  }
  return selected;
}

export async function runFunnel(opts: FunnelOptions): Promise<FunnelResult> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date();
  const mode = opts.mode;
  const budget = opts.budget ?? (mode === "full" ? 60 : 20);
  const origins = opts.origins ?? [...SHANGHAI_ORIGINS];
  const calendar = opts.calendar ?? loadCalendar(PRESET_CALENDAR_2027);
  const godLines = opts.godLines ?? DEFAULT_GOD_LINES;
  const weekendRules = opts.weekendRules ?? DEFAULT_WEEKEND_RULES;
  const search = opts.search ?? searchWithCompleteTimes;
  const coarseFetch = opts.coarseFetch ?? fetchPricesForDates;

  const quota = new Quota(budget);
  const gate = opts.gate ?? new RequestGate({ perMinute: 20, burst: 4, concurrency: 2 });
  const breaker = new CircuitBreaker();
  const engineDeps = { quota, gate, breaker, proxyUrl: opts.proxyUrl, timeoutMs: 20_000 };
  const enrichCtx = { calendar, history: opts.history, godLines, weekendRules };

  const coarseAll: CoarseCandidate[] = [];
  const sources: SourceStatus[] = [];
  let serpapiQuota = opts.serpapiQuota ?? emptyQuota(now);
  let promoAlerts: PromoAlert[] = [];

  const candidates = generateCandidates({ now, mode, origins, calendar, weekendRules });
  log(`L1/L2 candidates: ${candidates.length}`);

  // ---- Layer 1: coarse cache matrix (lightweight, outside RPC quota) ----
  let coarseCalls = 0;
  const maxCoarse = opts.maxCoarseCalls ?? 40;
  if (opts.token) {
    const routes = new Map<string, Candidate>();
    for (const c of candidates) {
      const key = routeKey(c.origin, c.destination);
      if (!routes.has(key)) routes.set(key, c);
    }
    for (const [key, sample] of routes) {
      if (coarseCalls >= maxCoarse) break;
      try {
        const rows: CoarseCandidate[] = await coarseFetch(
          { origin: sample.origin, destination: sample.destination, departDate: sample.departDate },
          { token: opts.token, currency: "cny" },
        );
        coarseCalls++;
        coarseAll.push(...rows);
        const min = rows.length ? Math.min(...rows.map((r) => r.price)) : undefined;
        if (min !== undefined) {
          for (const c of candidates) {
            if (routeKey(c.origin, c.destination) === key) c.cachePrice = min;
          }
        }
      } catch (err) {
        coarseCalls++;
        log(`coarse ${key} failed: ${(err as Error).message}`);
      }
    }
    log(`L1 coarse calls: ${coarseCalls}`);
  } else {
    log("L1 coarse skipped (no TRAVELPAYOUTS_TOKEN) — priority pool rotation only");
  }

  // ---- Source 1: SerpApi Explore (broad discovery, quota-guarded, optional) ----
  const exploreFetch = opts.exploreFetch ?? fetchExplore;
  if (opts.serpapiKey && quotaAllows(serpapiQuota, now)) {
    let hits = 0;
    let tripped = false;
    for (const region of REGIONS) {
      if (!quotaAllows(serpapiQuota, now)) break;
      try {
        const rows = await exploreFetch({ origin: origins[0]!, region, timePeriod: "next_weekend" }, { key: opts.serpapiKey });
        serpapiQuota = quotaConsume(serpapiQuota, now);
        hits += rows.length;
        coarseAll.push(...rows);
        const [w] = upcomingWeekends(beijingNow(now), 1);
        for (const r of rows) {
          if (w) candidates.push({ kind: "weekend", origin: r.origin, destination: r.destination, departDate: w.friday, returnDate: w.monday, region: r.region, rank: 0 });
        }
      } catch (err) {
        serpapiQuota = quotaConsume(serpapiQuota, now);
        tripped = (err as any)?.status === 429 || (err as any)?.status === 403;
        log(`serpapi explore ${region} failed: ${(err as Error).message}`);
      }
    }
    sources.push({ id: "serpapi-explore", name: "SerpApi Explore", last_fetch_at: now.toISOString(), hits, tripped, degraded: false, quota_used: serpapiQuota.monthUsed, quota_budget: 250 });
  } else {
    sources.push({ id: "serpapi-explore", name: "SerpApi Explore", last_fetch_at: null, hits: 0, tripped: false, degraded: true, note: opts.serpapiKey ? "quota exhausted" : "no SERPAPI_KEY" });
  }

  // ---- Source 3: domestic low-fare calendar (gentle, optional) ----
  const domesticFetch = opts.domesticFetch ?? fetchDomesticCalendar;
  if (opts.domesticEnable !== false) {
    let hits = 0;
    let calls = 0;
    let tripped = false;
    const domesticCities = poolForDay(beijingNow(now).getUTCDay()).filter((c) => c.region === "domestic");
    for (const city of domesticCities) {
      if (calls >= DOMESTIC_MAX_CALLS_PER_RUN) break;
      try {
        const rows = await domesticFetch({ origin: origins[0]!, destination: city.code }, { enabled: true });
        calls++;
        hits += rows.length;
        coarseAll.push(...rows);
      } catch (err) {
        calls++;
        if ((err as any)?.status === 403 || (err as any)?.status === 429) { tripped = true; break; }
      }
    }
    sources.push({ id: "domestic-lowfare", name: "国内低价日历", last_fetch_at: now.toISOString(), hits, tripped, degraded: false });
  } else {
    sources.push({ id: "domestic-lowfare", name: "国内低价日历", last_fetch_at: null, hits: 0, tripped: false, degraded: true, note: "disabled" });
  }

  // ---- Source 4: promo / bug-fare RSS ----
  const promoFetch = opts.promoFetch ?? fetchPromoAlerts;
  try {
    promoAlerts = await promoFetch({ enabled: opts.promoEnable !== false });
    sources.push({ id: "promo-rss", name: "大促/Bug价 RSS", last_fetch_at: now.toISOString(), hits: promoAlerts.length, tripped: false, degraded: false });
  } catch {
    sources.push({ id: "promo-rss", name: "大促/Bug价 RSS", last_fetch_at: null, hits: 0, tripped: false, degraded: true });
  }

  // ---- Layer 2: selection ----
  const reserveSpecials = mode === "full" ? Math.min(8, Math.floor(budget / 3)) : 0;
  const rtSlots = Math.max(0, Math.floor((budget - reserveSpecials) / 2));
  const focusCands: Candidate[] = (opts.focus ?? []).map((f) => ({
    kind: "weekend" as const, origin: f.origin, destination: f.destination,
    departDate: f.departDate, returnDate: f.returnDate, region: regionOf(f.destination), rank: 0,
  }));
  const focusKeys = new Set(focusCands.map((c) => `${c.origin}-${c.destination}-${c.departDate}-${c.returnDate}`));
  const rest = selectCandidates(candidates, Math.max(0, rtSlots - focusCands.length), opts.history)
    .filter((c) => !focusKeys.has(`${c.origin}-${c.destination}-${c.departDate}-${c.returnDate}`));
  const selected = [...focusCands, ...rest];
  log(`L2 selected ${selected.length} round-trip candidates (RPC budget ${budget}, focus ${focusCands.length})`);

  // ---- Layer 3: precise RPC ----
  const deals: Deal[] = [];
  const staleRoutes: string[] = [];
  let softFailures = 0;
  const today = beijingDate(now);

  const carryOver = (key: string) => {
    const prev = opts.prevSnapshot?.deals.filter(
      (d) => routeKey(d.origin, d.destination) === key && d.legs[0] && d.legs[0].date >= today,
    );
    if (prev?.length) {
      deals.push(...prev.map((d) => ({ ...d, stale: true })));
      staleRoutes.push(key);
    }
  };

  for (const cand of selected) {
    if (quota.remaining < 2) break; // round-trip needs main + return-reference RPC
    const key = routeKey(cand.origin, cand.destination);
    const req: SearchRequest = {
      tripType: "round-trip",
      legs: [
        { date: cand.departDate, from: cand.origin, to: cand.destination },
        { date: cand.returnDate, from: cand.destination, to: cand.origin },
      ],
    };
    try {
      const found = await search(req, engineDeps);
      let top = [...found].sort((a, b) => a.price.total - b.price.total).slice(0, 3);
      if (top.length === 0 && quota.remaining >= 2) {
        // RPC returned no priced round-trip fares → fall back to two one-ways
        // assembled as a self-built split-ticket (honest summed price).
        try {
          const outFound = await search({ tripType: "one-way", legs: [req.legs[0]!] }, engineDeps);
          const backFound = await search({ tripType: "one-way", legs: [req.legs[1]!] }, engineDeps);
          const o = [...outFound].sort((a, b) => a.price.total - b.price.total)[0];
          const b = [...backFound].sort((a, b) => a.price.total - b.price.total)[0];
          if (o && b) {
            const combo = assembleSplitTicket(o, b);
            if (combo) top = [combo];
          }
        } catch {
          softFailures++;
        }
      }
      for (const d of top) deals.push(enrichDeal(d, enrichCtx));
    } catch (err) {
      if (breaker.isOpen(key)) {
        log(`breaker open ${key} — carrying over last-good snapshot`);
        carryOver(key);
      } else {
        softFailures++;
        log(`soft failure ${key}: ${(err as Error).name}`);
      }
    }
  }

  // ---- specials: open-jaw + hub split-ticket (full mode, budget permitting) ----
  if (mode === "full") {
    const bj = beijingNow(now);
    const [nearest] = upcomingWeekends(bj, 1);
    if (nearest && quota.remaining >= 4) {
      const pairs = [
        { a: "NRT", b: "KIX" },
        { a: "SYD", b: "MEL" },
      ];
      for (const pair of pairs) {
        if (quota.remaining < 2) break;
        const [req] = buildOpenJawCandidates({
          origin: "PVG",
          pairs: [pair],
          departDate: nearest.friday,
          returnDate: nearest.monday,
        });
        if (!req) continue;
        try {
          const found = await search(req, engineDeps);
          for (const d of found.slice(0, 2)) deals.push(enrichDeal(d, enrichCtx));
        } catch (err) {
          softFailures++;
          log(`open-jaw ${pair.a}/${pair.b} failed: ${(err as Error).name}`);
        }
      }
    }
    if (nearest && quota.remaining >= 4) {
      // one hub split-ticket probe: PVG→HKG→SYD and back
      const hub = ASIAN_HUBS[0]; // HKG
      const dest = "SYD";
      try {
        const legsOut: SearchRequest[] = [
          { tripType: "one-way", legs: [{ date: nearest.friday, from: "PVG", to: hub }] },
          { tripType: "one-way", legs: [{ date: nearest.friday, from: hub, to: dest }] },
        ];
        const legsBack: SearchRequest[] = [
          { tripType: "one-way", legs: [{ date: nearest.monday, from: dest, to: hub }] },
          { tripType: "one-way", legs: [{ date: nearest.monday, from: hub, to: "PVG" }] },
        ];
        const parts: Deal[] = [];
        for (const r of [...legsOut, ...legsBack]) {
          if (quota.remaining < 1) break;
          const found = await search(r, engineDeps);
          const cheapest = [...found].sort((a, b) => a.price.total - b.price.total)[0];
          if (cheapest) parts.push(cheapest);
        }
        if (parts.length === 4) {
          const outbound: Deal = {
            ...parts[0]!,
            id: dealId("PVG", dest, nearest.friday, null, "one-way"),
            destination: dest,
            destinationCity: cityName(dest),
            region: regionOf(dest),
            legs: [parts[0]!.legs[0]!, parts[1]!.legs[0]!],
            price: { total: parts[0]!.price.total + parts[1]!.price.total, currency: "CNY", taxIncluded: true },
          };
          const inbound: Deal = {
            ...parts[2]!,
            id: dealId(dest, "PVG", nearest.monday, null, "one-way"),
            origin: dest,
            destination: "PVG",
            destinationCity: cityName("PVG"),
            legs: [parts[2]!.legs[0]!, parts[3]!.legs[0]!],
            price: { total: parts[2]!.price.total + parts[3]!.price.total, currency: "CNY", taxIncluded: true },
          };
          const combo = assembleSplitTicket(outbound, inbound);
          if (combo) deals.push(enrichDeal(combo, enrichCtx));
        }
      } catch (err) {
        softFailures++;
        log(`hub split probe failed: ${(err as Error).name}`);
      }
    }
  }

  const trippedRoutes = breaker.trippedRoutes();
  const withQuotes = deals.map((d) => attachCoarseQuotes(d, coarseAll));
  const sorted = sortDeals(withQuotes).slice(0, 300);
  sources.unshift({ id: "google-rpc", name: "Google Flights RPC", last_fetch_at: now.toISOString(), hits: sorted.filter((d) => !d.stale).length, tripped: trippedRoutes.length > 0, degraded: false, quota_used: quota.used, quota_budget: budget });
  sources.push({ id: "aviasales-cache", name: "Aviasales 缓存", last_fetch_at: opts.token ? now.toISOString() : null, hits: coarseAll.filter((c) => c.source === "aviasales-cache").length, tripped: false, degraded: !opts.token });
  log(`L3 done: rpcUsed=${quota.used}/${budget}, deals=${sorted.length}, stale=${staleRoutes.length}, softFailures=${softFailures}`);
  return {
    deals: sorted,
    rpcUsed: quota.used,
    rpcBudget: budget,
    breaker: {
      tripped: trippedRoutes.length > 0,
      trippedRoutes,
      note: trippedRoutes.length ? "部分航线触风控熔断，沿用上一次有效快照" : "",
    },
    staleRoutes,
    softFailures,
    coarseCalls,
    candidateCount: candidates.length,
    selectedCount: selected.length,
    sources,
    promoAlerts,
    serpapiQuota,
  };
}