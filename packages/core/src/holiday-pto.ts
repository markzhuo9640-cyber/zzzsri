/**
 * Holiday + PTO (拼假) engine.
 *
 * Calendar model: explicit day entries (holiday / weekend / workday / workday-adjusted)
 * override the default (Sat/Sun = weekend, otherwise workday).
 *
 * PTO accounting for a trip [departDate, returnDate]:
 *  - every workday / workday-adjusted day inside the interval consumes 1 annual leave day,
 *    EXCEPT the departure day when departure is >= 18:00 (already after work),
 *    and EXCEPT the return day when arrival is <= 09:00 (can still make it to work).
 *  - totalDaysOff = inclusive calendar days of the trip.
 *
 * Tiers: normal <= 3 PTO days; god-price deals (>=45% below 30d average OR below the
 * region absolute god line) unlock 4–5 PTO days ("请X休Y" labeled).
 */
import type { Baseline, DayType, Festival, HolidayCalendar, PtoInfo } from "./types.js";
import { dayOfWeek, hhmmToMinutes } from "./weekend-filter.js";

export const NORMAL_PTO_LIMIT = 3;
export const GOD_PTO_LIMIT = 5;

export function isoAddDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(a: string, b: string): number {
  return Math.round(
    (new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400_000,
  );
}

export function dateRange(from: string, to: string): string[] {
  const n = diffDays(from, to);
  if (n < 0) return [];
  return Array.from({ length: n + 1 }, (_, i) => isoAddDays(from, i));
}

/** Merge an override calendar (official 调休 once published) over the preset. */
export function loadCalendar(
  preset: HolidayCalendar,
  override?: Partial<HolidayCalendar> | null,
): HolidayCalendar {
  if (!override) return preset;
  return {
    year: override.year ?? preset.year,
    estimated: override.estimated ?? false,
    days: { ...preset.days, ...(override.days ?? {}) },
    festivals:
      override.festivals && override.festivals.length > 0 ? override.festivals : preset.festivals,
  };
}

export function dayType(cal: HolidayCalendar, date: string): DayType {
  const explicit = cal.days[date];
  if (explicit) return explicit.type;
  const dow = dayOfWeek(date);
  return dow === 0 || dow === 6 ? "weekend" : "workday";
}

export function isWorkday(cal: HolidayCalendar, date: string): boolean {
  const t = dayType(cal, date);
  return t === "workday" || t === "workday-adjusted";
}

export interface PtoInput {
  departDate: string;
  departTime: string; // HH:mm
  returnDate: string;
  arriveTime: string; // HH:mm
}

export function computePto(cal: HolidayCalendar, input: PtoInput): PtoInfo {
  const { departDate, departTime, returnDate, arriveTime } = input;
  const days = dateRange(departDate, returnDate);
  let pto = 0;
  for (const d of days) {
    if (!isWorkday(cal, d)) continue;
    if (d === departDate && hhmmToMinutes(departTime) >= 18 * 60) continue;
    if (d === returnDate && hhmmToMinutes(arriveTime) <= 9 * 60) continue;
    pto += 1;
  }
  const totalDaysOff = days.length;
  return { days: pto, totalDaysOff, label: `请${pto}休${totalDaysOff}` };
}

/** Conservative PTO count (all workdays in interval), used for window generation before times are known. */
export function conservativePto(cal: HolidayCalendar, departDate: string, returnDate: string): number {
  return dateRange(departDate, returnDate).filter((d) => isWorkday(cal, d)).length;
}

export interface HolidayWindow {
  holidayId: string;
  holidayName: string;
  departDate: string;
  returnDate: string;
  ptoDays: number;
  totalDaysOff: number;
}

/**
 * Generate 拼假 windows around a festival: extend up to `maxExtend` days on each side,
 * keep combinations whose conservative PTO cost <= maxPto and that overlap the festival.
 * Sorted by PTO cost asc, then total days off desc.
 */
export function holidayWindows(
  cal: HolidayCalendar,
  festival: Festival,
  maxPto: number = NORMAL_PTO_LIMIT,
  maxExtend = 6,
): HolidayWindow[] {
  const out: HolidayWindow[] = [];
  const seen = new Set<string>();
  const depStart = isoAddDays(festival.start, -maxExtend);
  const retEnd = isoAddDays(festival.end, maxExtend);
  for (const dep of dateRange(depStart, festival.end)) {
    for (const ret of dateRange(festival.start, retEnd)) {
      if (diffDays(dep, ret) < 0) continue;
      // must overlap the festival
      if (diffDays(dep, festival.end) < 0 || diffDays(festival.start, ret) < 0) continue;
      const pto = conservativePto(cal, dep, ret);
      if (pto > maxPto) continue;
      const key = `${dep}_${ret}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        holidayId: festival.id,
        holidayName: festival.name,
        departDate: dep,
        returnDate: ret,
        ptoDays: pto,
        totalDaysOff: diffDays(dep, ret) + 1,
      });
    }
  }
  out.sort((a, b) => a.ptoDays - b.ptoDays || b.totalDaysOff - a.totalDaysOff);
  return out;
}

/** Festival whose [start,end] overlaps the trip, if any. */
export function overlappingFestival(
  cal: HolidayCalendar,
  departDate: string,
  returnDate: string,
): Festival | null {
  for (const f of cal.festivals) {
    if (diffDays(departDate, f.end) >= 0 && diffDays(f.start, returnDate) >= 0) return f;
  }
  return null;
}

/** PTO tier unlocked by the deal's baseline: god price → 5, otherwise 3. */
export function ptoLimitFor(baseline: Baseline | null | undefined): number {
  return baseline?.isGodPrice ? GOD_PTO_LIMIT : NORMAL_PTO_LIMIT;
}