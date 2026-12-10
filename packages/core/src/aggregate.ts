/**
 * Multi-source aggregation: merge same (origin,destination,departDate,returnDate,tripType)
 * into one record with per-source quotes, network-lowest price and multi_source_low flag.
 */
import type { CoarseCandidate, Deal, SourceQuote } from "./types.js";

export function dealMergeKey(d: {
  origin: string; destination: string; tripType: string; legs: Array<{ date: string }>;
}): string {
  const depart = d.legs[0]?.date ?? "";
  const ret = d.legs.length > 1 ? d.legs[d.legs.length - 1]!.date : "";
  return `${d.origin}|${d.destination}|${depart}|${ret}|${d.tripType}`;
}

function quoteOf(d: Deal): SourceQuote {
  return { source: d.source, price: d.price.total, currency: d.price.currency, fetchedAt: d.verifiedAt };
}

/** Merge a list of deals (possibly from different sources) into unique multi-source records. */
export function aggregateDeals(deals: Deal[]): Deal[] {
  const groups = new Map<string, Deal[]>();
  for (const d of deals) {
    const k = dealMergeKey(d);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(d);
  }
  const out: Deal[] = [];
  for (const group of groups.values()) {
    // base = prefer google-rpc (authoritative times), else cheapest
    const base =
      group.find((d) => d.source === "google-rpc") ??
      [...group].sort((a, b) => a.price.total - b.price.total)[0]!;
    // per-source lowest quote
    const bySource = new Map<string, Deal>();
    for (const d of group) {
      const cur = bySource.get(d.source);
      if (!cur || d.price.total < cur.price.total) bySource.set(d.source, d);
    }
    const quotes = [...bySource.values()].map(quoteOf).sort((a, b) => a.price - b.price);
    const sources = quotes.map((q) => q.source);
    const lowest = quotes[0]!.price;
    out.push({
      ...base,
      price: { ...base.price, total: lowest },
      sources,
      quotes,
      // merged record carries the network-lowest price across its sources
      multi_source_low: sources.length > 1,
    });
  }
  return out;
}

/** Attach coarse-source quotes (serpapi/domestic/aviasales) to a verified RPC deal by route+date. */
export function attachCoarseQuotes(deal: Deal, coarse: CoarseCandidate[]): Deal {
  const depart = deal.legs[0]?.date ?? "";
  const ret = deal.legs.length > 1 ? deal.legs[deal.legs.length - 1]!.date : "";
  const existing = new Set((deal.quotes ?? []).map((q) => q.source));
  const quotes = [...(deal.quotes ?? [])];
  for (const c of coarse) {
    if (c.origin !== deal.origin || c.destination !== deal.destination) continue;
    if (c.departDate && c.departDate !== depart) continue;
    if (c.returnDate && ret && c.returnDate !== ret) continue;
    if (existing.has(c.source)) continue;
    existing.add(c.source);
    quotes.push({ source: c.source, price: c.price, currency: c.currency, fetchedAt: new Date().toISOString() });
  }
  if (quotes.length === (deal.quotes ?? []).length) return deal;
  quotes.sort((a, b) => a.price - b.price);
  const othersMin = Math.min(...quotes.filter((q) => q.source !== deal.source).map((q) => q.price));
  return {
    ...deal,
    quotes,
    sources: [...new Set([...(deal.sources ?? [deal.source]), ...quotes.map((q) => q.source)])],
    multi_source_low: deal.price.total <= othersMin,
  };
}