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
  now?: Date;
}

function beijingToday(now: Date): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

export function isDirect(deal: Deal): boolean {
  return deal.legs.length > 0 && deal.legs.every((l) => l.stops === 0);
}

export function isRedEye(deal: Deal): boolean {
  const inRed = (hhmm: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
    if (!m) return false;
    const h = Number(m[1]);
    return h >= 0 && h < 6;
  };
  return deal.legs.some((l) => inRed(l.depart) || inRed(l.arrive));
}

export function totalDurationMin(deal: Deal): number {
  return deal.legs.reduce((a, l) => a + (l.durationMin || 0), 0);
}

export function priceDelta24h(
  history: HistoryFile | null | undefined,
  key: string,
  today: string,
): number | null {
  const days = history?.routes[key]?.days;
  if (!days) return null;
  const y = new Date(`${today}T00:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  const yesterday = y.toISOString().slice(0, 10);
  const t = days[today];
  const yv = days[yesterday];
  if (t === undefined || yv === undefined) return null;
  return t - yv;
}

export function is30dLow(
  history: HistoryFile | null | undefined,
  key: string,
  total: number,
): boolean {
  const days = history?.routes[key]?.days;
  if (!days) return false;
  const vals = Object.values(days).filter((v) => typeof v === "number" && v > 0);
  if (vals.length === 0) return false;
  return total <= Math.min(...vals);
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
  const festival =
    first && last ? overlappingFestival(ctx.calendar, first.date, last.arriveDate) : null;
  const holidayId = festival?.id ?? null;
  if (fitsWeekendWindow(deal, ctx.weekendRules ?? DEFAULT_WEEKEND_RULES)) {
    window = { kind: "weekend", holidayId };
  } else if (festival && pto.days <= NORMAL_PTO_LIMIT) {
    window = { kind: "holiday", holidayId };
  } else if (baseline.isGodPrice && pto.days <= GOD_PTO_LIMIT) {
    window = { kind: "god-exception", holidayId };
  }

  const enriched: Deal = { ...deal, baseline, pto, window };
  const now = ctx.now ?? new Date();
  const today = beijingToday(now);
  const key = routeKey(deal.origin, deal.destination);
  enriched.direct = isDirect(deal);
  enriched.red_eye = isRedEye(deal);
  enriched.total_duration_min = totalDurationMin(deal);
  enriched.price_delta_24h = priceDelta24h(ctx.history, key, today);
  enriched.is_30d_low = is30dLow(ctx.history, key, deal.price.total);
  enriched.sources = deal.sources ?? [deal.source];
  enriched.quotes = deal.quotes ?? [{ source: deal.source, price: deal.price.total, currency: deal.price.currency, fetchedAt: deal.verifiedAt }];
  enriched.multi_source_low = deal.multi_source_low ?? false;
  enriched.deal_score = scoreDeal(enriched);
  enriched.score = enriched.deal_score;
  return enriched;
}

/**
 * v2 deal_score 0..100 (weights 50/30/20):
 *  - 30d discount: up to 50
 *  - below region god line: 30 (other god trigger: 15)
 *  - direct + time-friendly: up to 20
 */
export function scoreDeal(deal: Deal): number {
  const discount = deal.baseline.discountPct ?? 0;
  let score = (Math.max(0, Math.min(discount, 60)) / 60) * 50;
  const belowLine = deal.baseline.godLine > 0 && deal.price.total < deal.baseline.godLine;
  score += belowLine ? 30 : deal.baseline.isGodPrice ? 15 : 0;
  const direct = deal.direct ?? isDirect(deal);
  const redEye = deal.red_eye ?? isRedEye(deal);
  const timeFriendly =
    !redEye &&
    (deal.window.kind === "weekend" || deal.window.kind === "holiday" || deal.window.holidayId !== null);
  score += (direct ? 10 : 0) + (timeFriendly ? 10 : 0);
  return Math.round(Math.max(0, Math.min(100, score)));
}

export function sortDeals(deals: Deal[]): Deal[] {
  return [...deals].sort((a, b) => b.score - a.score || a.price.total - b.price.total);
}