/**
 * flight-hunter core data contracts (schemaVersion 1).
 * Single source of truth shared by cloud-runner, PWA and the OpenHanako plugin.
 */

export type Region = "domestic" | "jp_kr_hk_mo_tw" | "sea" | "anz" | "eu_us";

export const REGIONS: Region[] = ["domestic", "jp_kr_hk_mo_tw", "sea", "anz", "eu_us"];

export const REGION_LABELS: Record<Region, string> = {
  domestic: "国内",
  jp_kr_hk_mo_tw: "日韩港澳台",
  sea: "东南亚",
  anz: "澳新",
  eu_us: "欧美",
};

export type TripType = "one-way" | "round-trip" | "multi-city" | "open-jaw" | "split-ticket";

export type WindowKind = "weekend" | "holiday" | "god-exception" | "any";

export type DealSource = "google-rpc" | "aviasales-cache" | "serpapi-explore" | "domestic-lowfare";

/** One source's quote for a merged multi-source deal. */
export interface SourceQuote {
  source: DealSource;
  price: number;
  currency: string;
  fetchedAt: string;
  deepLink?: string;
}

/** Per-source health for meta.sources panel. */
export interface SourceStatus {
  id: DealSource | "promo-rss";
  name: string;
  last_fetch_at: string | null;
  hits: number;
  tripped: boolean;
  degraded: boolean;
  quota_used?: number;
  quota_budget?: number;
  note?: string;
}

/** Flash-sale / bug-fare intel from public RSS. */
export interface PromoAlert {
  id: string;
  title: string;
  url: string;
  source: string;
  published_at: string;
  matched: string[];
  region?: Region;
  summary?: string;
}

/** One flown segment (airport pair). Times are LOCAL to the respective airport. */
export interface Segment {
  date: string; // YYYY-MM-DD departure date (local)
  from: string; // IATA airport
  to: string;
  depart: string; // HH:mm local
  arrive: string; // HH:mm local
  arriveDate: string; // YYYY-MM-DD arrival date (local)
  airline: string;
  durationMin: number;
  planeType?: string;
}

/** One itinerary leg (outbound / return / multi-city leg). May contain multiple segments. */
export interface Leg {
  date: string;
  from: string;
  to: string;
  depart: string;
  arrive: string;
  arriveDate: string;
  airline: string;
  flightNo?: string;
  stops: number;
  durationMin: number;
  segments?: Segment[];
  /** times come from the cheapest one-way reference on that date, not the actual ticketed leg */
  timesReference?: boolean;
  /** RPC returned no segments for this query leg yet; times unknown */
  incomplete?: boolean;
}

export interface Price {
  total: number;
  currency: string; // ISO 4217, default CNY
  taxIncluded: boolean;
}

export type GodTrigger = "discount>=45" | "below-line" | null;

export interface Baseline {
  avg30d: number | null;
  discountPct: number | null; // (avg30d - total) / avg30d * 100, rounded
  isGodPrice: boolean;
  godLine: number; // region absolute god-price line (CNY)
  godTrigger: GodTrigger;
}

export interface PtoInfo {
  days: number; // annual leave consumed
  totalDaysOff: number; // consecutive days off
  label: string; // 请X休Y
}

export interface WindowInfo {
  kind: WindowKind;
  holidayId: string | null;
}

export interface DealLinks {
  google: string;
  ctrip: string;
  qunar: string;
  skyscanner: string;
  spring?: string;
  fliggy?: string;
}

export interface Deal {
  id: string;
  region: Region;
  tripType: TripType;
  origin: string; // PVG / SHA
  destination: string; // final destination airport
  destinationCity: string;
  legs: Leg[];
  price: Price;
  baseline: Baseline;
  window: WindowInfo;
  pto: PtoInfo;
  score: number; // 0..100 (= deal_score, kept for v1 consumers)
  deal_score?: number; // v2 weighted 50/30/20
  sources?: DealSource[];
  quotes?: SourceQuote[];
  multi_source_low?: boolean;
  price_delta_24h?: number | null;
  is_30d_low?: boolean;
  total_duration_min?: number;
  direct?: boolean;
  red_eye?: boolean;
  source: DealSource;
  verifiedAt: string; // ISO datetime
  stale: boolean; // served from last-good snapshot after circuit break
  links: DealLinks;
}

export interface BreakerReport {
  tripped: boolean;
  trippedRoutes: string[];
  note: string;
}

export interface RunInfo {
  mode: "full" | "incremental";
  runId: string;
  rpcUsed: number;
  rpcBudget: number;
  breaker: BreakerReport;
}

export interface LatestSnapshot {
  schemaVersion: 1 | 2;
  generatedAt: string;
  run: RunInfo;
  meta?: { sources: SourceStatus[] };
  promo_alerts?: PromoAlert[];
  origins: string[];
  deals: Deal[];
  summary: {
    total: number;
    byRegion: Record<Region, number>;
    godPriceCount: number;
    multiSourceCount?: number;
    low30dCount?: number;
  };
}

export interface HistoryRoute {
  region: Region;
  days: Record<string, number>; // YYYY-MM-DD -> lowest tax-included price seen that day
}

export interface HistoryFile {
  schemaVersion: 1;
  updatedAt: string;
  routes: Record<string, HistoryRoute>; // routeKey: "PVG-NRT"
}

export interface DigestSections {
  weekend: Deal[];
  holiday3: Deal[];
  godPrice: Deal[];
  multiCity: Deal[];
}

export interface DigestFile {
  schemaVersion: 1;
  date: string; // YYYY-MM-DD (Beijing)
  generatedAt: string;
  pwaUrl: string;
  sections: DigestSections;
  markdown: string;
  footer: { staleRoutes: string[]; breakerNote: string };
}

export type DayType = "holiday" | "weekend" | "workday" | "workday-adjusted";

export interface CalendarDay {
  type: DayType;
  name?: string;
}

export interface Festival {
  id: string;
  name: string;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

export interface HolidayCalendar {
  year: number;
  /** true = preset estimate; official 调休 not yet published. Override file sets false. */
  estimated: boolean;
  days: Record<string, CalendarDay>;
  festivals: Festival[];
}

export interface SearchLegInput {
  date: string;
  from: string;
  to: string;
}

export interface SearchRequest {
  tripType: TripType;
  legs: SearchLegInput[];
  passengers?: { adults?: number; children?: number; infantsOnLap?: number };
  currency?: string;
  maxStops?: number | null;
}

/** Layer-1 coarse candidate from the Aviasales/Travelpayouts cache matrix. */
export interface CoarseCandidate {
  origin: string;
  destination: string;
  region: Region;
  departDate: string;
  returnDate?: string;
  price: number;
  currency: string;
  airline?: string;
  source: DealSource;
}

export interface CityInfo {
  code: string; // primary IATA airport code
  city: string; // Chinese name
  region: Region;
  /** extra airports for the same city (searched as alternatives) */
  altCodes?: string[];
  /** true = in the daily priority pool (20 domestic + 30 international) */
  priority: boolean;
  /** long-tail cities rotate by day of week (0=Sun..6=Sat) */
  rotateDay?: number;
}

export const SHANGHAI_ORIGINS = ["PVG", "SHA"] as const;

export function routeKey(origin: string, destination: string): string {
  return `${origin}-${destination}`;
}

export function dealId(
  origin: string,
  destination: string,
  departDate: string,
  returnDate: string | null,
  tripType: TripType,
): string {
  const abbrev: Record<TripType, string> = {
    "one-way": "ow",
    "round-trip": "rt",
    "multi-city": "mc",
    "open-jaw": "oj",
    "split-ticket": "st",
  };
  return `${origin}-${destination}-${departDate}-${returnDate ?? "ow"}-${abbrev[tripType]}`;
}