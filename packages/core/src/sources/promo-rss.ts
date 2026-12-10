/**
 * Source 4 — flash-sale / bug-fare intel from public RSS (SecretFlying, Fly4Free...).
 * Zero-dependency XML item parsing; filters entries mentioning Shanghai/PVG/China/Asia.
 * Any feed failure degrades gracefully (never breaks the build).
 */
import type { PromoAlert, Region } from "../types.js";

export const PROMO_FEEDS = [
  { name: "SecretFlying", url: "https://www.secretflying.com/feed/" },
  { name: "Fly4Free", url: "https://www.fly4free.com/feed/" },
  { name: "ThePointsGuy", url: "https://thepointsguy.com/feed/" },
  { name: "FlyerTalk", url: "https://www.flyertalk.com/forum/external.php?type=RSS2&forumids=373" },
];

export const PROMO_KEYWORDS = ["shanghai", "pvg", "sha", "china", "asia"];

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function tag(block: string, name: string): string {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? decodeEntities(m[1]!) : "";
}

/** Pure RSS item parser. */
export function parseRss(xml: string, sourceName: string): PromoAlert[] {
  const out: PromoAlert[] = [];
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  for (const block of items) {
    const title = tag(block, "title");
    const link = tag(block, "link");
    const pub = tag(block, "pubDate");
    if (!title || !link) continue;
    out.push({
      id: `${sourceName}-${link}`,
      title,
      url: link,
      source: sourceName,
      published_at: pub ? new Date(pub).toISOString() : new Date().toISOString(),
      matched: [],
    });
  }
  return out;
}

/** Keep only Shanghai/China/Asia-relevant alerts; tag matched keywords + guess region. */
export function filterRelevant(alerts: PromoAlert[]): PromoAlert[] {
  const out: PromoAlert[] = [];
  for (const a of alerts) {
    const hay = `${a.title} ${a.summary ?? ""}`.toLowerCase();
    const matched = PROMO_KEYWORDS.filter((k) => hay.includes(k));
    if (matched.length === 0) continue;
    let region: Region | undefined;
    if (hay.includes("shanghai") || hay.includes("pvg") || hay.includes("china")) region = "domestic";
    else if (hay.includes("asia")) region = "sea";
    out.push({ ...a, matched, region });
  }
  return out;
}

export interface PromoConfig {
  enabled?: boolean;
  feeds?: Array<{ name: string; url: string }>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function fetchPromoAlerts(cfg: PromoConfig = {}): Promise<PromoAlert[]> {
  if (cfg.enabled === false) return [];
  const feeds = cfg.feeds ?? PROMO_FEEDS;
  const doFetch = cfg.fetchImpl ?? fetch;
  const all: PromoAlert[] = [];
  for (const feed of feeds) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 10_000);
    try {
      const res = await doFetch(feed.url, { signal: controller.signal });
      if (!res.ok) continue; // degrade this feed
      all.push(...parseRss(await res.text(), feed.name));
    } catch {
      /* degrade this feed, keep others */
    } finally {
      clearTimeout(timer);
    }
  }
  return filterRelevant(all);
}