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