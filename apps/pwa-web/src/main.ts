/**
 * Flight Hunter PWA v2 — sort engine, time capsules, combo filters, favorites,
 * sparklines, promo banner, source-health panel. Zero framework.
 */
import type { Deal, HistoryFile, LatestSnapshot, Region } from "@flight-hunter/core";
import { applyFiltersV2, type FilterStateV2, type PtoTier } from "./filters.js";
import { sortDealsBy, SORT_LABELS, SORT_MODES, type SortMode } from "./sort.js";
import { buildCapsules } from "./capsules.js";
import { dealBadges } from "./badges.js";
import { loadFavorites, saveFavorites, toggleFavorite } from "./favorites.js";
import { sparklineSvg } from "./sparkline.js";
import { agoText, escapeHtml, fmtPrice, mdDate, weekday } from "./format.js";

const REGION_LABELS: Record<Region, string> = {
  domestic: "国内", jp_kr_hk_mo_tw: "日韩港澳台", sea: "东南亚", anz: "澳新", eu_us: "欧美",
};
const TRIP_LABELS: Record<string, string> = {
  "one-way": "单程", "round-trip": "往返", "multi-city": "多程", "open-jaw": "开口程", "split-ticket": "拼票",
};
const SOURCE_LABELS: Record<string, string> = {
  "google-rpc": "Google", "aviasales-cache": "Aviasales", "serpapi-explore": "Explore", "domestic-lowfare": "国内日历",
};

interface State extends FilterStateV2 {
  snapshot: LatestSnapshot | null;
  history: HistoryFile | null;
  sort: SortMode;
  showSources: boolean;
  fromCache: boolean;
}

const state: State = {
  snapshot: null, history: null, sort: (localStorage.getItem("fh-sort") as SortMode) || "score",
  showSources: false, fromCache: false,
  capsule: "all", region: "all", ptoTier: "all", directOnly: false, noRedeye: false,
  origin: "all", budget: null, query: "", favOnly: false, favorites: loadFavorites(localStorage),
};

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const now = () => new Date();

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function apt(code: string): string {
  const hl = code === "PVG" || code === "SHA";
  return `<span class="apt${hl ? " hl" : ""}">${escapeHtml(code)}</span>`;
}

function legLine(d: Deal, i: number): string {
  const l = d.legs[i]!;
  const tag = i === 0 ? "去" : d.legs.length === 2 ? "返" : `程${i + 1}`;
  const cross = l.arriveDate !== l.date ? " (+1)" : "";
  const ref = l.timesReference ? ` <i class="ref">参考</i>` : "";
  const stops = l.stops > 0 ? ` <i class="ref">转${l.stops}</i>` : "";
  return `<div class="leg"><span class="tag">${tag}</span>
    <span><b>${weekday(l.date)}</b> ${l.depart} ${apt(l.from)} → ${l.arrive}${cross} ${apt(l.to)}</span>${stops}${ref}</div>`;
}

function quotesTag(d: Deal): string {
  const qs = d.quotes ?? [];
  if (qs.length < 2) return "";
  return `<div class="quotes">${qs.map((q) => `<span class="q${q.price === d.price.total ? " low" : ""}">${SOURCE_LABELS[q.source] ?? q.source} ¥${q.price}</span>`).join("")}</div>`;
}

function card(d: Deal): string {
  const badges = dealBadges(d).map((b) => `<span class="b ${b.color}">${escapeHtml(b.text)}</span>`).join("");
  const spark = sparklineSvg(state.history?.routes[`${d.origin}-${d.destination}`]?.days);
  const fav = state.favorites.has(d.id);
  const links = [
    ["携程", d.links.ctrip], ["去哪儿", d.links.qunar], ["Google", d.links.google],
    ["飞猪", d.links.fliggy], ["Skyscanner", d.links.skyscanner], ["春秋", d.links.spring],
  ].filter(([, u]) => u).map(([n, u]) => `<a href="${escapeHtml(u!)}" target="_blank" rel="noopener">${n}</a>`).join("");
  return `<article class="card${d.baseline.isGodPrice ? " god" : ""}" data-id="${escapeHtml(d.id)}">
    <div class="head">
      <b>${escapeHtml(d.origin)}→${escapeHtml(d.destinationCity)}<small>${escapeHtml(d.destination)} · ${TRIP_LABELS[d.tripType] ?? d.tripType}</small></b>
      <span class="price">${fmtPrice(d.price.total, d.price.currency)}</span>
      <button class="star${fav ? " on" : ""}" data-fav="${escapeHtml(d.id)}" title="收藏">${fav ? "★" : "☆"}</button>
    </div>
    <div class="badges">${badges}</div>
    ${spark ? `<div class="sparkrow">${spark}<span class="sparklabel">30天走势</span></div>` : ""}
    <div class="legs">${d.legs.map((_, i) => legLine(d, i)).join("")}</div>
    ${quotesTag(d)}
    <div class="links">${links}</div>
  </article>`;
}

function renderSources(): void {
  const srcs = state.snapshot?.meta?.sources ?? [];
  $("sources-panel").innerHTML = srcs.map((s) =>
    `<div class="src"><span class="dot ${s.tripped ? "bad" : s.degraded ? "warn" : "ok"}"></span>
     <b>${escapeHtml(s.name)}</b>
     <span>${s.degraded ? "降级/跳过" : s.tripped ? "熔断" : "正常"} · 命中 ${s.hits}${s.quota_budget ? ` · 配额 ${s.quota_used ?? 0}/${s.quota_budget}` : ""}</span>
     ${s.note ? `<i>${escapeHtml(s.note)}</i>` : ""}</div>`).join("") || "<div class='src'>暂无源状态</div>";
}

function render(): void {
  const snap = state.snapshot;
  if (!snap) return;
  const filtered = sortDealsBy(applyFiltersV2(snap.deals, state, now()), state.sort);
  // capsules with counts
  $("capsules").innerHTML = buildCapsules(snap.deals, now()).map((c) =>
    `<button class="chip${state.capsule === c.id ? " active" : ""}" data-capsule="${c.id}">${c.label}<span class="cnt">${c.count}</span></button>`).join("");
  $("count").textContent = `共 ${filtered.length} 条 · 总 ${snap.summary.total} · 神价 ${snap.summary.godPriceCount} · 多源 ${snap.summary.multiSourceCount ?? 0}`;
  $("deals").innerHTML = filtered.map(card).join("");
  $("empty").hidden = filtered.length > 0;
  $("updated").textContent = agoText(snap.generatedAt);
  $("source-note").textContent = state.fromCache ? "（离线缓存）" : "";
  // promo banner
  const promos = snap.promo_alerts ?? [];
  $("promo").hidden = promos.length === 0;
  $("promo").innerHTML = promos.slice(0, 3).map((p) =>
    `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">🚨 ${escapeHtml(p.title)}</a>`).join("");
  renderSources();
  $("sources-panel").hidden = !state.showSources;
}

async function load(): Promise<void> {
  $("error").hidden = true;
  if (!state.snapshot) $("deals").innerHTML = `<div class="skeleton"></div><div class="skeleton"></div>`;
  try {
    state.snapshot = await fetchJson<LatestSnapshot>("latest.json");
    state.fromCache = false;
  } catch {
    if (!state.snapshot) { $("deals").innerHTML = ""; $("error").hidden = false; $("updated").textContent = "加载失败"; return; }
    state.fromCache = true;
  }
  try { state.history ??= await fetchJson<HistoryFile>("history_30d.json"); } catch { /* sparkline optional */ }
  render();
}

function bind(): void {
  $("refresh").addEventListener("click", () => void load());
  $("retry").addEventListener("click", () => void load());
  $("sources-toggle").addEventListener("click", () => { state.showSources = !state.showSources; render(); });
  $("sort").addEventListener("change", (e) => {
    state.sort = (e.target as HTMLSelectElement).value as SortMode;
    localStorage.setItem("fh-sort", state.sort);
    render();
  });
  $("capsules").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-capsule]");
    if (!b) return;
    state.capsule = b.dataset.capsule!;
    render();
  });
  $("region").addEventListener("change", (e) => { state.region = (e.target as HTMLSelectElement).value as any; render(); });
  $("pto").addEventListener("change", (e) => { state.ptoTier = (e.target as HTMLSelectElement).value as PtoTier; render(); });
  $("origin").addEventListener("change", (e) => { state.origin = (e.target as HTMLSelectElement).value as any; render(); });
  $("direct").addEventListener("change", (e) => { state.directOnly = (e.target as HTMLInputElement).checked; render(); });
  $("redeye").addEventListener("change", (e) => { state.noRedeye = (e.target as HTMLInputElement).checked; render(); });
  $("favonly").addEventListener("change", (e) => { state.favOnly = (e.target as HTMLInputElement).checked; render(); });
  $("budget").addEventListener("input", (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    state.budget = v >= Number((e.target as HTMLInputElement).max) ? null : v;
    $("budget-label").textContent = state.budget === null ? "不限" : `≤¥${state.budget}`;
    render();
  });
  $("search").addEventListener("input", (e) => { state.query = (e.target as HTMLInputElement).value; render(); });
  $("deals").addEventListener("click", (e) => {
    const star = (e.target as HTMLElement).closest<HTMLElement>("[data-fav]");
    if (!star) return;
    state.favorites = toggleFavorite(state.favorites, star.dataset.fav!);
    saveFavorites(localStorage, state.favorites);
    render();
  });
  setInterval(() => { if (state.snapshot) $("updated").textContent = agoText(state.snapshot.generatedAt); }, 30_000);
}

// init sort select
$("sort").innerHTML = SORT_MODES.map((m) => `<option value="${m}"${m === state.sort ? " selected" : ""}>${SORT_LABELS[m]}</option>`).join("");
bind();
void load();