/** Pure filter logic for the dashboard chips (unit-testable). */
import type { Deal, Region } from "@flight-hunter/core";

export type WindowFilter = "all" | "weekend" | "holiday3" | "god";
export type RegionFilter = "all" | Region;

export function matchWindow(deal: Deal, filter: WindowFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "weekend":
      return deal.window.kind === "weekend";
    case "holiday3":
      return deal.window.kind === "holiday" && deal.pto.days <= 3;
    case "god":
      return deal.baseline.isGodPrice;
  }
}

export function matchRegion(deal: Deal, filter: RegionFilter): boolean {
  return filter === "all" || deal.region === filter;
}

export function applyFilters(
  deals: Deal[],
  windowFilter: WindowFilter,
  regionFilter: RegionFilter,
): Deal[] {
  return deals
    .filter((d) => matchWindow(d, windowFilter) && matchRegion(d, regionFilter))
    .sort((a, b) => b.score - a.score || a.price.total - b.price.total);
}

// ---- v2 combined filter state ----
import { matchCapsule } from "./capsules.js";

export type PtoTier = "all" | "zero" | "le3" | "god45";
export interface FilterStateV2 {
  capsule: string;
  region: RegionFilter;
  ptoTier: PtoTier;
  directOnly: boolean;
  noRedeye: boolean;
  origin: "all" | "PVG" | "SHA";
  budget: number | null;
  query: string;
  favOnly: boolean;
  favorites: Set<string>;
}

function isDirect(d: Deal): boolean {
  return d.direct ?? d.legs.every((l) => l.stops === 0);
}
function isRedeye(d: Deal): boolean {
  if (d.red_eye !== undefined) return d.red_eye;
  const red = (t: string) => {
    const m = /^(\d{1,2}):/.exec(t);
    return m ? Number(m[1]) < 6 : false;
  };
  return d.legs.some((l) => red(l.depart) || red(l.arrive));
}

export function matchPtoTier(d: Deal, tier: PtoTier): boolean {
  const n = d.pto.days;
  switch (tier) {
    case "all": return true;
    case "zero": return n === 0;
    case "le3": return n >= 1 && n <= 3;
    case "god45": return n >= 4 && n <= 5;
  }
}

export function applyFiltersV2(deals: Deal[], f: FilterStateV2, now: Date): Deal[] {
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
  const q = f.query.trim().toLowerCase();
  return deals.filter((d) => {
    if ((d.legs[0]?.date ?? "") < today) return false; // anti-expired
    if (!matchCapsule(d, f.capsule, now)) return false;
    if (!matchRegion(d, f.region)) return false;
    if (!matchPtoTier(d, f.ptoTier)) return false;
    if (f.directOnly && !isDirect(d)) return false;
    if (f.noRedeye && isRedeye(d)) return false;
    if (f.origin !== "all" && d.origin !== f.origin) return false;
    if (f.budget !== null && d.price.total > f.budget) return false;
    if (f.favOnly && !f.favorites.has(d.id)) return false;
    if (q) {
      const hay = `${d.destinationCity} ${d.destination} ${d.origin} ${d.region}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}