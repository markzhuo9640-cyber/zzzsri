/**
 * Daily digest renderer — 4 fixed high-signal sections + PWA deep link.
 * Shared by the cloud push job and the local /flight-digest command.
 */
import type { Deal, DigestFile, LatestSnapshot } from "./types.js";
import { REGION_LABELS } from "./types.js";
import { sortDeals } from "./scoring.js";

export interface DigestOptions {
  pwaUrl: string;
  date?: string; // YYYY-MM-DD, defaults to snapshot generatedAt (Beijing) date
  topN?: number;
}

function mdDate(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function dealLine(d: Deal): string {
  const out = d.legs[0]!;
  const back = d.legs.length > 1 ? d.legs[d.legs.length - 1]! : null;
  const times =
    `${mdDate(out.date)} ${out.depart}→${out.arrive}` +
    (back ? ` · 返 ${mdDate(back.date)} ${back.depart}→${back.arrive}(${back.arriveDate !== back.date ? "跨日" : ""}落地${back.to})` : "");
  const discount =
    d.baseline.discountPct !== null ? `（低于30天均价 ${d.baseline.discountPct}%）` : "";
  const god = d.baseline.isGodPrice ? " 🔥神价" : "";
  const stale = d.stale ? " ⚠️缓存价" : "";
  const pto = d.pto.label ? ` · ${d.pto.label}` : "";
  const tripLabel: Record<string, string> = {
    "one-way": "单程",
    "round-trip": "往返",
    "multi-city": "多程",
    "open-jaw": "开口程",
    "split-ticket": "分段拼票",
  };
  return (
    `- **${d.origin}→${d.destinationCity}(${d.destination})** ${tripLabel[d.tripType] ?? d.tripType}` +
    ` ¥${d.price.total}${discount}${god}${stale}\n` +
    `  ${times}${pto} · [携程](${d.links.ctrip}) [去哪儿](${d.links.qunar}) [Google](${d.links.google})` +
    (d.links.spring ? ` [春秋](${d.links.spring})` : "")
  );
}

function section(title: string, deals: Deal[], emptyHint: string): string {
  if (deals.length === 0) return `### ${title}\n${emptyHint}\n`;
  return `### ${title}\n${deals.map(dealLine).join("\n")}\n`;
}

export function pickDigestSections(snapshot: LatestSnapshot, topN = 5): DigestFile["sections"] {
  const deals = snapshot.deals;
  const weekend = sortDeals(deals.filter((d) => d.window.kind === "weekend")).slice(0, topN);
  const holiday3 = sortDeals(
    deals.filter((d) => d.window.kind === "holiday" && d.pto.days <= 3),
  ).slice(0, topN);
  const godPrice = sortDeals(deals.filter((d) => d.baseline.isGodPrice)).slice(0, topN);
  const multiCity = sortDeals(
    deals.filter((d) => ["multi-city", "open-jaw", "split-ticket"].includes(d.tripType)),
  ).slice(0, topN);
  return { weekend, holiday3, godPrice, multiCity };
}

export function renderDigest(snapshot: LatestSnapshot, opts: DigestOptions): DigestFile {
  const topN = opts.topN ?? 5;
  const sections = pickDigestSections(snapshot, topN);
  const date = opts.date ?? snapshot.generatedAt.slice(0, 10);
  const staleRoutes = [...new Set(snapshot.deals.filter((d) => d.stale).map((d) => `${d.origin}-${d.destination}`))];
  const breakerNote = snapshot.run.breaker.tripped
    ? `部分航线触风控熔断，使用上一次有效缓存价（${snapshot.run.breaker.trippedRoutes.join(", ")}）。`
    : "";

  const regionSummary = Object.entries(snapshot.summary.byRegion)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${REGION_LABELS[r as keyof typeof REGION_LABELS] ?? r} ${n}`)
    .join(" · ");

  const markdown = [
    `## ✈️ 特价机票日报 ${date}`,
    `> 上海出发（PVG/SHA） · 共 ${snapshot.summary.total} 条好价 · ${regionSummary}`,
    "",
    section("1️⃣ 本周末/下周末说走就走（周五18:00后出发 · 周日14:00后/周一07:30前落地上海）", sections.weekend, "本期无符合周末卡点的好价。"),
    section("2️⃣ 法定节假日好价（请假 ≤ 3 天）", sections.holiday3, "本期无请假≤3天的节假日好价。"),
    section("3️⃣ 破格神价警报（请假 4–5 天也超值的史低/Bug 价）", sections.godPrice, "本期未触发神价线。"),
    section("4️⃣ 多程/开口程捡漏精选", sections.multiCity, "本期无多程/开口程捡漏。"),
    breakerNote ? `> ⚠️ ${breakerNote}` : "",
    `📊 完整榜单与30天价格趋势：${opts.pwaUrl}`,
  ]
    .filter((l) => l !== "")
    .join("\n");

  return {
    schemaVersion: 1,
    date,
    generatedAt: snapshot.generatedAt,
    pwaUrl: opts.pwaUrl,
    sections,
    markdown,
    footer: { staleRoutes, breakerNote },
  };
}