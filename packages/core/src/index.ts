export * from "./types.js";
export * from "./cities.js";
export * from "./weekend-filter.js";
export * from "./holiday-pto.js";
export * from "./multi-city.js";
export * from "./rate-limiter.js";
export * from "./circuit-breaker.js";
export * from "./proxy.js";
export * from "./google-flights.js";
export * from "./aviasales.js";
export * from "./scoring.js";
export * from "./deeplinks.js";
export * from "./digest.js";
export * from "./storage.js";
export * from "./aggregate.js";
export * from "./sources/serpapi-explore.js";
export * from "./sources/domestic-lowfare.js";
export * from "./sources/promo-rss.js";

import presetCalendarJson from "./data/holidays-2027.json" with { type: "json" };
import godLinesJson from "./data/god-price-lines.json" with { type: "json" };
import type { HolidayCalendar, Region } from "./types.js";

/** Preset 2027 calendar (estimated until official 调休 is published). */
export const PRESET_CALENDAR_2027 = presetCalendarJson as unknown as HolidayCalendar;

export const DEFAULT_GOD_LINES: Record<Region, number> = {
  domestic: godLinesJson.domestic,
  jp_kr_hk_mo_tw: godLinesJson.jp_kr_hk_mo_tw,
  sea: godLinesJson.sea,
  anz: godLinesJson.anz,
  eu_us: godLinesJson.eu_us,
};