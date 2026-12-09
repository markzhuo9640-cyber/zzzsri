/**
 * Lightweight plugin panel (no framework). Uses the official @hana/plugin-sdk
 * bundle for host handshake, same-plugin API calls and external deep links.
 */
import { hana } from "./hana-sdk.mjs";

const REGION_LABELS = {
  domestic: "国内",
  jp_kr_hk_mo_tw: "日韩港澳台",
  sea: "东南亚",
  anz: "澳新",
  eu_us: "欧美",
};

const state = { snapshot: null, window: "all" };
const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ago(iso) {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return "";
  if (min < 1) return "刚刚更新";
  if (min < 60) return `${min} 分钟前更新`;
  return `${Math.floor(min / 60)} 小时前更新`;
}

function match(d) {
  if (state.window === "weekend") return d.window.kind === "weekend";
  if (state.window === "holiday3") return d.window.kind === "holiday" && d.pto.days <= 3;
  if (state.window === "god") return d.baseline.isGodPrice;
  return true;
}

function card(d) {
  const out = d.legs[0];
  const back = d.legs.length > 1 ? d.legs[d.legs.length - 1] : null;
  const badges = [
    `<span class="b region">${REGION_LABELS[d.region] ?? d.region}</span>`,
    d.baseline.isGodPrice ? `<span class="b god">🔥 神价</span>` : d.baseline.discountPct > 0 ? `<span class="b">省${d.baseline.discountPct}%</span>` : "",
    d.pto.label ? `<span class="b pto">${esc(d.pto.label)}</span>` : "",
    d.stale ? `<span class="b stale">⚠️缓存价</span>` : "",
  ].join("");
  const times =
    `<div class="leg">去 ${out.date.slice(5)} ${out.depart}→${out.arrive}${out.arriveDate !== out.date ? " (+1)" : ""}</div>` +
    (back ? `<div class="leg">返 ${back.date.slice(5)} ${back.depart}→${back.arrive}${back.timesReference ? " <i>(参考时刻)</i>" : ""}</div>` : "");
  return `<article class="card${d.baseline.isGodPrice ? " god" : ""}">
    <div class="head"><b>${esc(d.origin)}→${esc(d.destinationCity)}</b><span class="price">¥${d.price.total}</span></div>
    <div class="badges">${badges}</div>
    ${times}
    <div class="links">
      <button data-open="${esc(d.links.ctrip)}">携程</button>
      <button data-open="${esc(d.links.qunar)}">去哪儿</button>
      <button data-open="${esc(d.links.google)}">Google</button>
      ${d.links.spring ? `<button data-open="${esc(d.links.spring)}">春秋</button>` : ""}
    </div>
  </article>`;
}

function render() {
  if (!state.snapshot) return;
  const deals = (state.snapshot.deals ?? []).filter(match).sort((a, b) => b.score - a.score);
  $("deals").innerHTML = deals.length
    ? deals.map(card).join("")
    : `<p class="empty">当前筛选暂无好价，试试「全部」。</p>`;
  $("updated").textContent = ago(state.snapshot.generatedAt);
}

async function load() {
  $("deals").innerHTML = `<p class="empty">加载中…</p>`;
  try {
    const res = await hana.api.fetch("latest");
    state.snapshot = await res.json();
    render();
  } catch (err) {
    $("deals").innerHTML = `<p class="empty">⚠️ 加载失败：${esc(err?.message ?? err)}<br>请在插件设置配置 pagesBaseUrl。</p>`;
  }
}

$("refresh").addEventListener("click", load);
$("chips").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-window]");
  if (!btn) return;
  state.window = btn.dataset.window;
  for (const c of $("chips").querySelectorAll(".chip")) c.classList.toggle("active", c === btn);
  render();
});
$("deals").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-open]");
  if (!btn) return;
  hana.external.open(btn.dataset.open).catch(() => window.open(btn.dataset.open, "_blank"));
});

hana.ready();
load();