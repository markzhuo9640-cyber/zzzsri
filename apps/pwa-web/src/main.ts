/**
 * Flight Hunter PWA — first paint reads latest.json directly (no framework).
 * Data files sit next to index.html on gh-pages; dev server proxies them.
 */
import type { Deal, HistoryFile, LatestSnapshot, Region } from "@flight-hunter/core";
import { applyFilters, type RegionFilter, type WindowFilter } from "./filters.js";
import { agoText, escapeHtml, fmtPrice, mdDate, weekday } from "./format.js";
import { renderTrendSvg, sortPoints } from "./chart.js";

const REGION_LABELS: Record<Region, string> = {
  domestic: "国内",
  jp_kr_hk_mo_tw: "日韩港澳台",
  sea: "东南亚",
  anz: "澳新",
  eu_us: "欧美",
};

const TRIP_LABELS: Record<string, string> = {
  "one-way": "单程",
  "round-trip": "往返",
  "multi-city": "多程",
  "open-jaw": "开口程",
  "split-ticket": "拼票",
};

interface State {
  snapshot: LatestSnapshot | null;
  history: HistoryFile | null;
  windowFilter: WindowFilter;
  regionFilter: RegionFilter;
  fromCache: boolean;
}

const state: State = {
  snapshot: null,
  history: null,
  windowFilter: "all",
  regionFilter: "all",
  fromCache: false,
};

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}

function legLine(deal: Deal, index: number): string {
  const leg = deal.legs[index]!;
  const tag = index === 0 ? "去" : deal.legs.length === 2 && index === 1 ? "返" : `程${index + 1}`;
  const crossDay = leg.arriveDate !== leg.date ? ` (+1)` : "";
  const ref = leg.timesReference ? `<span class="ref">参考时刻</span>` : "";
  const stops = leg.stops > 0 ? `<span class="ref">转${leg.stops}次</span>` : "";
  return `<div class="leg"><span class="tag">${tag}</span>
    <span>${mdDate(leg.date)} ${weekday(leg.date)} ${leg.depart}→${leg.arrive}${crossDay}</span>
    <span class="tag">${escapeHtml(leg.from)}→${escapeHtml(leg.to)}</span>${stops}${ref}</div>`;
}

function dealCard(deal: Deal): string {
  const badges: string[] = [];
  badges.push(`<span class="badge region">${REGION_LABELS[deal.region]}</span>`);
  badges.push(`<span class="badge">${TRIP_LABELS[deal.tripType] ?? deal.tripType}</span>`);
  if (deal.baseline.isGodPrice) badges.push(`<span class="badge god">🔥 神价${deal.baseline.godTrigger === "discount>=45" ? " · 低于均价45%+" : " · 破大区线"}</span>`);
  else if (deal.baseline.discountPct !== null && deal.baseline.discountPct > 0)
    badges.push(`<span class="badge">低于30天均价 ${deal.baseline.discountPct}%</span>`);
  if (deal.pto.label) badges.push(`<span class="badge pto">${escapeHtml(deal.pto.label)}</span>`);
  if (deal.window.kind === "weekend") badges.push(`<span class="badge">🎒 周末特种兵</span>`);
  if (deal.window.kind === "god-exception") badges.push(`<span class="badge god">破格请4-5天</span>`);
  if (deal.stale) badges.push(`<span class="badge stale">⚠️ 缓存价</span>`);

  const links = [
    `<a href="${escapeHtml(deal.links.ctrip)}" target="_blank" rel="noopener">携程</a>`,
    `<a href="${escapeHtml(deal.links.qunar)}" target="_blank" rel="noopener">去哪儿</a>`,
    `<a href="${escapeHtml(deal.links.google)}" target="_blank" rel="noopener">Google</a>`,
    `<a href="${escapeHtml(deal.links.skyscanner)}" target="_blank" rel="noopener">Skyscanner</a>`,
    deal.links.spring ? `<a href="${escapeHtml(deal.links.spring)}" target="_blank" rel="noopener">春秋</a>` : "",
    `<button data-trend="${escapeHtml(deal.origin)}-${escapeHtml(deal.destination)}" data-city="${escapeHtml(deal.destinationCity)}">📈 趋势</button>`,
  ].join("");

  return `<article class="card${deal.baseline.isGodPrice ? " god" : ""}">
    <div class="card-head">
      <div class="route">${escapeHtml(deal.origin)}→${escapeHtml(deal.destinationCity)}<small>${escapeHtml(deal.destination)}</small></div>
      <div class="price">${fmtPrice(deal.price.total, deal.price.currency)}</div>
    </div>
    <div class="badges">${badges.join("")}</div>
    <div class="legs">${deal.legs.map((_, i) => legLine(deal, i)).join("")}</div>
    <div class="links">${links}</div>
  </article>`;
}

function render(): void {
  const snap = state.snapshot;
  if (!snap) return;
  const filtered = applyFilters(snap.deals, state.windowFilter, state.regionFilter);
  $("count").textContent = `共 ${filtered.length} 条好价 · 总 ${snap.summary.total} 条 · 神价 ${snap.summary.godPriceCount} 条`;
  $("deals").innerHTML = filtered.map(dealCard).join("");
  $("empty").hidden = filtered.length > 0;
  $("updated").textContent = agoText(snap.generatedAt);
  $("source-note").textContent = state.fromCache ? "（离线缓存）" : "";
  $("breaker-note").textContent = snap.run.breaker.tripped
    ? `⚠️ ${snap.run.breaker.note || "部分航线使用缓存价"}（${snap.run.breaker.trippedRoutes.join(", ")}）`
    : "";
}

async function load(): Promise<void> {
  $("error").hidden = true;
  if (!state.snapshot) {
    $("deals").innerHTML = `<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>`;
  }
  try {
    state.snapshot = await fetchJson<LatestSnapshot>("latest.json");
    state.fromCache = false;
  } catch (err) {
    // SW network-first already falls back to cache; if we still have nothing, show error
    if (!state.snapshot) {
      $("deals").innerHTML = "";
      $("error").hidden = false;
      $("updated").textContent = "加载失败";
      console.error(err);
      return;
    }
    state.fromCache = true;
  }
  render();
}

async function showTrend(routeKey: string, city: string): Promise<void> {
  const panel = $("chart-panel");
  panel.hidden = false;
  $("chart-title").textContent = `${city}（${routeKey}）30 天价格趋势`;
  $("chart-body").innerHTML = `<p class="chart-meta">加载历史价格…</p>`;
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    state.history ??= await fetchJson<HistoryFile>("history_30d.json");
    const route = state.history.routes[routeKey];
    const points = route ? sortPoints(route.days) : [];
    const prices = points.map((p) => p.price);
    const avg = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null;
    $("chart-body").innerHTML =
      renderTrendSvg(points) +
      (avg !== null
        ? `<div class="chart-meta"><span>30天均价 ¥${avg}</span><span>最低 ¥${Math.min(...prices)}</span><span>最高 ¥${Math.max(...prices)}</span><span>${points.length} 个数据点</span></div>`
        : "");
  } catch {
    $("chart-body").innerHTML = `<p class="chart-meta">⚠️ 历史价格加载失败（离线时暂不可用）</p>`;
  }
}

function bindEvents(): void {
  $("refresh").addEventListener("click", () => void load());
  $("retry").addEventListener("click", () => void load());
  $("chart-close").addEventListener("click", () => {
    $("chart-panel").hidden = true;
  });
  $("window-chips").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-window]");
    if (!btn) return;
    state.windowFilter = btn.dataset.window as WindowFilter;
    for (const c of $("window-chips").querySelectorAll(".chip")) c.classList.toggle("active", c === btn);
    render();
  });
  $("region-chips").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-region]");
    if (!btn) return;
    state.regionFilter = btn.dataset.region as RegionFilter;
    for (const c of $("region-chips").querySelectorAll(".chip")) c.classList.toggle("active", c === btn);
    render();
  });
  $("deals").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-trend]");
    if (!btn) return;
    void showTrend(btn.dataset.trend!, btn.dataset.city ?? "");
  });
  // keep the "updated X minutes ago" label fresh
  setInterval(() => {
    if (state.snapshot) $("updated").textContent = agoText(state.snapshot.generatedAt);
  }, 30_000);
  // PWA install prompt
  let deferredPrompt: any = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $("install").hidden = false;
  });
  $("install").addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $("install").hidden = true;
  });
}

bindEvents();
void load();