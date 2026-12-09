/**
 * Weekend commando filter (零请假周末特种兵).
 *
 * Outbound: Friday 18:00–23:59 local departure (optionally relaxed to Saturday before 08:00).
 * Return:   land at PVG/SHA Sunday >= 14:00, or Monday 00:00–07:30 local.
 *
 * All times are airport-local wall clock; weekday is derived from the local date.
 */
import type { Deal, Leg } from "./types.js";
import { SHANGHAI_ORIGINS } from "./types.js";

export interface WeekendRules {
  /** allow Saturday departures before 08:00 as outbound */
  relaxSaturdayMorning: boolean;
}

export const DEFAULT_WEEKEND_RULES: WeekendRules = { relaxSaturdayMorning: false };

export function hhmmToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return NaN; // empty/invalid times never satisfy a window comparison
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 0=Sunday .. 6=Saturday, from a YYYY-MM-DD string (TZ-independent). */
export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function isWeekendOutbound(leg: Leg, rules: WeekendRules = DEFAULT_WEEKEND_RULES): boolean {
  const dow = dayOfWeek(leg.date);
  const dep = hhmmToMinutes(leg.depart);
  if (dow === 5) return dep >= 18 * 60 && dep <= 23 * 60 + 59;
  if (dow === 6 && rules.relaxSaturdayMorning) return dep < 8 * 60;
  return false;
}

export function isWeekendReturn(
  leg: Leg,
  homeAirports: readonly string[] = SHANGHAI_ORIGINS,
): boolean {
  if (!homeAirports.includes(leg.to)) return false;
  const dow = dayOfWeek(leg.arriveDate);
  const arr = hhmmToMinutes(leg.arrive);
  if (dow === 0) return arr >= 14 * 60;
  if (dow === 1) return arr <= 7 * 60 + 30;
  return false;
}

/** A deal fits the weekend window when its first leg departs and its last leg returns in-window. */
export function fitsWeekendWindow(
  deal: Deal,
  rules: WeekendRules = DEFAULT_WEEKEND_RULES,
): boolean {
  if (deal.tripType === "one-way" || deal.legs.length < 2) return false;
  const outbound = deal.legs[0]!;
  const inbound = deal.legs[deal.legs.length - 1]!;
  if (outbound.incomplete || inbound.incomplete) return false;
  return isWeekendOutbound(outbound, rules) && isWeekendReturn(inbound);
}

export function filterWeekendDeals(
  deals: Deal[],
  rules: WeekendRules = DEFAULT_WEEKEND_RULES,
): Deal[] {
  return deals.filter((d) => fitsWeekendWindow(d, rules));
}

export interface WeekendDates {
  friday: string;
  saturday: string;
  sunday: string;
  monday: string;
}

function isoAddDays(date: Date, days: number): string {
  const d = new Date(date.getTime() + days * 86400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Upcoming weekends relative to `now` (Beijing time recommended).
 * weeksAhead=1 → the nearest Friday..Monday window (this weekend if today <= Friday,
 * otherwise next weekend). The current week's window is included even mid-week.
 */
export function upcomingWeekends(now: Date, weeksAhead = 2): WeekendDates[] {
  const dow = now.getUTCDay(); // caller passes a date already shifted to Beijing wall clock
  const daysToFriday = (5 - dow + 7) % 7;
  const firstFriday = new Date(now.getTime() + daysToFriday * 86400_000);
  const out: WeekendDates[] = [];
  for (let w = 0; w < weeksAhead; w++) {
    const friday = new Date(firstFriday.getTime() + w * 7 * 86400_000);
    out.push({
      friday: isoAddDays(friday, 0),
      saturday: isoAddDays(friday, 1),
      sunday: isoAddDays(friday, 2),
      monday: isoAddDays(friday, 3),
    });
  }
  return out;
}