/**
 * Price baseline, god-price detection, window classification and scoring.
 * God price = >= 45% below the trailing-30-day average OR below the region
 * absolute god line. God price unlocks the 4–5 PTO-day exception tier.
 */
import type {
  Baseline,
  Deal,
  GodTrigger,
  HistoryFile,
  HolidayCalendar,
  Region,
} from "./types.js";
import { routeKey } from "./types.js";
import { computePto, overlappingFestival, NORMAL_PTO_LIMIT, GOD_PTO_LIMIT } from "./holiday-pto.js";
import { fitsWeekendWindow, type WeekendRules, DEFAULT_WEEKEND_RULES } from "./weekend-filter.js";

export const GOD_DISCOUNT_PCT = 45;

export function avg30d(history: HistoryFile | null | undefined, key: string): number | null {
  const days = history?.routes[key]?.days;
  if (!days) return null;
  const values = Object.values(days).filter((v) => typeof v === "number" && v > 0);
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

export function computeBaseline(
  total: number,
  avg: number | null,
  godLine: number,
): Baseline {
  const rawDiscount = avg && avg > 0 ? ((avg - total) / avg) * 100 : null;
  const discountPct = rawDiscount === null ? null : Math.round(rawDiscount);
  let godTrigger: GodTrigger = null;
  if (total > 0 && rawDiscount !== null && rawDiscount >= GOD_DISCOUNT_PCT) godTrigger = "discount>=45";
  else if (total > 0 && godLine > 0 && total < godLine) godTrigger = "below-line";
  return {
    avg30d: avg,
    discountPct,
    isGodPrice: godTrigger !== null,
    godLine,
    godTrigger,
  };
}

export interface EnrichContext {
  calendar: HolidayCalendar;
  history?: HistoryFile | null;
  godLines: Record<Region, number>;
  weekendRules?: WeekendRules;
}

/** Fill baseline / pto / window / score on a raw engine deal. */
export function enrichDeal(deal: Deal, ctx: EnrichContext): Deal {
  const first = deal.legs[0];
  const last = deal.legs[deal.legs.length - 1];
  const baseline = computeBaseline(
    deal.price.total,
    avg30d(ctx.history, routeKey(deal.origin, deal.destination)),
    ctx.godLines[deal.region] ?? 0,
  );

  const pto =
    first && last
      ? computePto(ctx.calendar, {
          departDate: first.date,
          // incomplete legs have no times → conservative full-workday accounting
          departTime: first.incomplete ? "08:00" : first.depart,
          returnDate: last.arriveDate,
          arriveTime: last.incomplete ? "22:00" : last.arrive,
        })
      : { days: 0, totalDaysOff: 0, label: "请0休0" };

  let window: Deal["window"] = { kind: "any", holidayId: null };
  if (fitsWeekendWindow(deal, ctx.weekendRules ?? DEFAULT_WEEKEND_RULES)) {
    window = { kind: "weekend", holidayId: null };
  } else {
    const festival =
      first && last ? overlappingFestival(ctx.calendar, first.date, last.arriveDate) : null;
    if (festival && pto.days <= NORMAL_PTO_LIMIT) {
      window = { kind: "holiday", holidayId: festival.id };
    } else if (baseline.isGodPrice && pto.days <= GOD_PTO_LIMIT) {
      window = { kind: "god-exception", holidayId: festival?.id ?? null };
    }
  }

  const enriched: Deal = { ...deal, baseline, pto, window };
  enriched.score = scoreDeal(enriched);
  return enriched;
}

/**
 * Score 0..100:
 *  - discount vs 30d average: up to 50
 *  - god-price bonus: 20
 *  - window fit (weekend/holiday 15, god-exception 10)
 *  - leave efficiency (days off per PTO day): up to 15
 */
export function scoreDeal(deal: Deal): number {
  const discount = deal.baseline.discountPct ?? 0;
  let score = (Math.max(0, Math.min(discount, 60)) / 60) * 50;
  if (deal.baseline.isGodPrice) score += 20;
  if (deal.window.kind === "weekend" || deal.window.kind === "holiday") score += 15;
  else if (deal.window.kind === "god-exception") score += 10;
  const efficiency = Math.min(deal.pto.totalDaysOff / (deal.pto.days + 1), 6);
  score += (efficiency / 6) * 15;
  return Math.round(Math.max(0, Math.min(100, score)));
}

export function sortDeals(deals: Deal[]): Deal[] {
  return [...deals].sort((a, b) => b.score - a.score || a.price.total - b.price.total);
}