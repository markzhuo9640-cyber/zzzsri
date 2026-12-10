/**
 * Year-ahead deal scan: 12-month opportunity calendar + bounded live price anchors.
 *  - Part 1 (no network): every 2027 festival's best PTO windows (请X休Y) + weekend rule.
 *  - Part 2 (live, <=60 RPC): 5 region-representative routes priced at 4 major holiday
 *    windows + nearest weekend, enriched with PTO/window/baseline.
 * Usage: node scripts/year-scan.mjs [proxyUrl]
 */
import {
  PRESET_CALENDAR_2027, DEFAULT_GOD_LINES, DEFAULT_WEEKEND_RULES,
  loadCalendar, holidayWindows, upcomingWeekends, enrichDeal, sortDeals,
  searchWithCompleteTimes, RequestGate, Quota, CircuitBreaker, routeKey,
} from "../packages/core/dist/index.js";

const proxyUrl = process.argv[2] || process.env.HTTPS_PROXY || null;
const cal = loadCalendar(PRESET_CALENDAR_2027);
const now = new Date();
const bj = new Date(now.getTime() + 8 * 3600_000);

const ROUTES = [
  { region: "domestic", from: "PVG", to: "SYX", city: "三亚" },
  { region: "jp_kr_hk_mo_tw", from: "PVG", to: "NRT", city: "东京" },
  { region: "sea", from: "PVG", to: "BKK", city: "曼谷" },
  { region: "anz", from: "PVG", to: "SYD", city: "悉尼" },
  { region: "eu_us", from: "PVG", to: "CDG", city: "巴黎" },
];
const PRICE_FESTIVALS = ["newyear-2027", "spring-festival-2027", "labor-2027", "national-2027"];

// ---- Part 1: full holiday opportunity calendar ----
console.log("# 未来一年特价机票全景（上海 PVG/SHA 出发）\n");
console.log("## 一、2027 节假日拼假窗口（请假≤3天，含最优方案）\n");
console.log("| 节假日 | 最优出发→返程 | 请假 | 连休 | 备选窗口数 |");
console.log("|---|---|---|---|---|");
const festivalWindows = {};
for (const f of cal.festivals) {
  const wins = holidayWindows(cal, f, 3);
  festivalWindows[f.id] = wins;
  const best = wins[0];
  if (best) {
    console.log(`| ${f.name} | ${best.departDate}→${best.returnDate} | 请${best.ptoDays} | 休${best.totalDaysOff} | ${wins.length} |`);
  } else {
    console.log(`| ${f.name} | （无≤3天窗口） | - | - | 0 |`);
  }
}
console.log("\n> 周末特种兵规则：去程周五18:00后（可放宽周六08:00前），返程周日14:00后或周一07:30前落地上海，请0休3/4。\n");

// ---- Part 2: live price anchors ----
const quota = new Quota(60);
const gate = new RequestGate({ perMinute: 20, burst: 4, concurrency: 2 });
const breaker = new CircuitBreaker();
const deps = { quota, gate, breaker, proxyUrl, timeoutMs: 20000 };
const ctx = { calendar: cal, history: null, godLines: DEFAULT_GOD_LINES, weekendRules: DEFAULT_WEEKEND_RULES };

const [nearest] = upcomingWeekends(bj, 1);
const jobs = [];
for (const r of ROUTES) {
  for (const fid of PRICE_FESTIVALS) {
    const w = festivalWindows[fid]?.[0];
    if (w) jobs.push({ route: r, depart: w.departDate, ret: w.returnDate, label: cal.festivals.find((f) => f.id === fid).name, pto: w.ptoDays });
  }
  if (nearest) jobs.push({ route: r, depart: nearest.friday, ret: nearest.monday, label: "本周末", pto: 0 });
}

console.log("## 二、代表航线实时含税价（关键节假日 + 本周末）\n");
const results = [];
for (const job of jobs) {
  if (quota.remaining < 2) { console.log(`_（配额用尽，跳过 ${job.route.city} ${job.label}）_`); continue; }
  const req = { tripType: "round-trip", legs: [
    { date: job.depart, from: job.route.from, to: job.route.to },
    { date: job.ret, from: job.route.to, to: job.route.from },
  ] };
  try {
    const found = await searchWithCompleteTimes(req, deps);
    const cheapest = [...found].sort((a, b) => a.price.total - b.price.total)[0];
    if (cheapest) results.push({ ...job, deal: enrichDeal(cheapest, ctx) });
  } catch (e) {
    console.log(`_（${job.route.city} ${job.label} 询价失败: ${e.name}）_`);
  }
}

// group by festival label
const byLabel = new Map();
for (const r of results) {
  if (!byLabel.has(r.label)) byLabel.set(r.label, []);
  byLabel.get(r.label).push(r);
}
for (const [label, rows] of byLabel) {
  console.log(`### ${label}\n`);
  console.log("| 航线 | 含税往返 | 出发→返程 | 请假 | 折扣/神价 |");
  console.log("|---|---|---|---|---|");
  for (const r of sortDeals(rows.map((x) => x.deal)).map((d) => rows.find((x) => x.deal.id === d.id))) {
    const d = r.deal;
    const disc = d.baseline.discountPct !== null ? `省${d.baseline.discountPct}%` : "无历史基线";
    const god = d.baseline.isGodPrice ? " 🔥神价" : "";
    console.log(`| ${d.origin}→${d.destinationCity} | ¥${d.price.total} | ${r.depart}→${r.ret} | 请${r.pto} | ${disc}${god} |`);
  }
  console.log("");
}
console.log(`\n_RPC 用量 ${quota.used}/60 · 数据为实时询价，下单以比价页为准 · PWA: https://markzhuo9640-cyber.github.io/zzzsri/_`);