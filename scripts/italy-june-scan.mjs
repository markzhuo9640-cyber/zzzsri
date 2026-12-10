/**
 * Targeted scan: Italy (Rome FCO / Milan MXP / Venice VCE) for June 2027.
 * Windows: 4 June weekends (Fri→Mon) + Dragon-Boat best <=3-PTO holiday window.
 * Usage: node scripts/italy-june-scan.mjs [proxyUrl]
 */
import {
  PRESET_CALENDAR_2027, DEFAULT_GOD_LINES, DEFAULT_WEEKEND_RULES,
  loadCalendar, holidayWindows, enrichDeal, searchWithCompleteTimes,
  RequestGate, Quota, CircuitBreaker, cityName,
} from "../packages/core/dist/index.js";

const proxyUrl = process.argv[2] || process.env.HTTPS_PROXY || null;
const cal = loadCalendar(PRESET_CALENDAR_2027);
const quota = new Quota(60);
const gate = new RequestGate({ perMinute: 20, burst: 4, concurrency: 2 });
const breaker = new CircuitBreaker();
const deps = { quota, gate, breaker, proxyUrl, timeoutMs: 30000 };
const ctx = { calendar: cal, history: null, godLines: DEFAULT_GOD_LINES, weekendRules: DEFAULT_WEEKEND_RULES };

const ROUTES = ["FCO", "MXP", "VCE"];
const dragon = holidayWindows(cal, cal.festivals.find((f) => f.id === "dragonboat-2027"), 3)
  .filter((w) => w.totalDaysOff >= 4)
  .sort((a, b) => a.ptoDays - b.ptoDays || b.totalDaysOff - a.totalDaysOff)[0];
const WINDOWS = [
  { label: "周末6/4-6/7", depart: "2027-06-04", ret: "2027-06-07" },
  { label: "周末6/11-6/14", depart: "2027-06-11", ret: "2027-06-14" },
  { label: "周末6/18-6/21", depart: "2027-06-18", ret: "2027-06-21" },
  { label: "周末6/25-6/28", depart: "2027-06-25", ret: "2027-06-28" },
  ...(dragon ? [{ label: `端午${dragon.departDate.slice(5)}→${dragon.returnDate.slice(5)} 请${dragon.ptoDays}`, depart: dragon.departDate, ret: dragon.returnDate }] : []),
];

console.log("# 2027年6月 意大利特价定向扫描（上海PVG出发）\n");
const rows = [];
for (const dest of ROUTES) {
  for (const w of WINDOWS) {
    if (quota.remaining < 2) { console.log(`_(配额用尽，跳过 ${cityName(dest)} ${w.label})_`); continue; }
    const req = { tripType: "round-trip", legs: [
      { date: w.depart, from: "PVG", to: dest },
      { date: w.ret, from: dest, to: "PVG" },
    ] };
    try {
      const found = await searchWithCompleteTimes(req, deps);
      const cheapest = [...found].sort((a, b) => a.price.total - b.price.total)[0];
      if (cheapest) rows.push({ dest, w, deal: enrichDeal(cheapest, ctx) });
      else console.log(`_(${cityName(dest)} ${w.label}: 暂无可售票价)_`);
    } catch (e) {
      console.log(`_(${cityName(dest)} ${w.label}: ${e.name})_`);
    }
  }
}
console.log("| 目的地 | 窗口 | 含税往返 | 神价分 | 请假 | 去程 | 返程 |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows.sort((a, b) => a.deal.price.total - b.deal.price.total)) {
  const d = r.deal; const o = d.legs[0]; const b = d.legs[d.legs.length - 1];
  console.log(`| ${d.destinationCity}(${r.dest}) | ${r.w.label} | ¥${d.price.total} | ${d.deal_score ?? d.score} | ${d.pto.label} | ${o.date} ${o.depart}→${o.arrive} | ${b.date} ${b.depart}→${b.arrive} |`);
}
console.log(`\n_RPC ${quota.used}/60 · 实时询价，下单以比价页为准_`);