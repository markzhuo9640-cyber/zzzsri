/** 5-way sort engine (pure, unit-testable). Preference persisted by caller. */
import type { Deal } from "@flight-hunter/core";

export type SortMode = "score" | "price" | "delta" | "depart" | "duration";

export const SORT_LABELS: Record<SortMode, string> = {
  score: "神价折扣优先",
  price: "总价最低",
  delta: "昨日降幅最大",
  depart: "出发时间最近",
  duration: "飞行时长最短",
};

export const SORT_MODES: SortMode[] = ["score", "price", "delta", "depart", "duration"];

const departKey = (d: Deal) => `${d.legs[0]?.date ?? "9999"}T${d.legs[0]?.depart ?? "99:99"}`;

export function sortDealsBy(deals: Deal[], mode: SortMode): Deal[] {
  const arr = [...deals];
  switch (mode) {
    case "score":
      return arr.sort((a, b) => (b.deal_score ?? b.score) - (a.deal_score ?? a.score) || a.price.total - b.price.total);
    case "price":
      return arr.sort((a, b) => a.price.total - b.price.total);
    case "delta":
      return arr.sort((a, b) => {
        const da = a.price_delta_24h ?? Number.POSITIVE_INFINITY;
        const db = b.price_delta_24h ?? Number.POSITIVE_INFINITY;
        return da - db || a.price.total - b.price.total;
      });
    case "depart":
      return arr.sort((a, b) => (departKey(a) < departKey(b) ? -1 : 1));
    case "duration":
      return arr.sort((a, b) => (a.total_duration_min ?? 0) - (b.total_duration_min ?? 0));
  }
}