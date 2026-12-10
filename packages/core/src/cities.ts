import type { CityInfo, Region } from "./types.js";

/**
 * Priority city pool: 20 domestic + 30 international, scanned every full run.
 * Long-tail cities rotate by day of week to spread request budget.
 */
export const CITY_POOL: CityInfo[] = [
  // ---- domestic (20, priority) ----
  { code: "PEK", city: "北京", region: "domestic", altCodes: ["PKX"], priority: true },
  { code: "CAN", city: "广州", region: "domestic", priority: true },
  { code: "SZX", city: "深圳", region: "domestic", priority: true },
  { code: "TFU", city: "成都", region: "domestic", altCodes: ["CTU"], priority: true },
  { code: "CKG", city: "重庆", region: "domestic", priority: true },
  { code: "HGH", city: "杭州", region: "domestic", priority: true },
  { code: "XIY", city: "西安", region: "domestic", priority: true },
  { code: "KMG", city: "昆明", region: "domestic", priority: true },
  { code: "XMN", city: "厦门", region: "domestic", priority: true },
  { code: "SYX", city: "三亚", region: "domestic", priority: true },
  { code: "HAK", city: "海口", region: "domestic", priority: true },
  { code: "CSX", city: "长沙", region: "domestic", priority: true },
  { code: "WUH", city: "武汉", region: "domestic", priority: true },
  { code: "CGO", city: "郑州", region: "domestic", priority: true },
  { code: "TAO", city: "青岛", region: "domestic", priority: true },
  { code: "DLC", city: "大连", region: "domestic", priority: true },
  { code: "HRB", city: "哈尔滨", region: "domestic", priority: true },
  { code: "URC", city: "乌鲁木齐", region: "domestic", priority: true },
  { code: "LXA", city: "拉萨", region: "domestic", priority: true },
  { code: "KWE", city: "贵阳", region: "domestic", priority: true },
  // ---- jp_kr_hk_mo_tw (9, priority) ----
  { code: "NRT", city: "东京", region: "jp_kr_hk_mo_tw", altCodes: ["HND"], priority: true },
  { code: "KIX", city: "大阪", region: "jp_kr_hk_mo_tw", priority: true },
  { code: "ICN", city: "首尔", region: "jp_kr_hk_mo_tw", altCodes: ["GMP"], priority: true },
  { code: "PUS", city: "釜山", region: "jp_kr_hk_mo_tw", priority: true },
  { code: "CJU", city: "济州", region: "jp_kr_hk_mo_tw", priority: true },
  { code: "TPE", city: "台北", region: "jp_kr_hk_mo_tw", priority: true },
  { code: "KHH", city: "高雄", region: "jp_kr_hk_mo_tw", priority: true },
  { code: "HKG", city: "香港", region: "jp_kr_hk_mo_tw", priority: true },
  { code: "MFM", city: "澳门", region: "jp_kr_hk_mo_tw", priority: true },
  // ---- sea (11, priority) ----
  { code: "BKK", city: "曼谷", region: "sea", altCodes: ["DMK"], priority: true },
  { code: "HKT", city: "普吉", region: "sea", priority: true },
  { code: "CNX", city: "清迈", region: "sea", priority: true },
  { code: "SIN", city: "新加坡", region: "sea", priority: true },
  { code: "KUL", city: "吉隆坡", region: "sea", priority: true },
  { code: "PEN", city: "槟城", region: "sea", priority: true },
  { code: "CGK", city: "雅加达", region: "sea", priority: true },
  { code: "DPS", city: "巴厘岛", region: "sea", priority: true },
  { code: "MNL", city: "马尼拉", region: "sea", priority: true },
  { code: "HAN", city: "河内", region: "sea", priority: true },
  { code: "SGN", city: "胡志明市", region: "sea", priority: true },
  // ---- anz (3, priority) ----
  { code: "SYD", city: "悉尼", region: "anz", priority: true },
  { code: "MEL", city: "墨尔本", region: "anz", priority: true },
  { code: "AKL", city: "奥克兰", region: "anz", priority: true },
  // ---- eu_us (7, priority) ----
  { code: "LHR", city: "伦敦", region: "eu_us", priority: true },
  { code: "CDG", city: "巴黎", region: "eu_us", priority: true },
  { code: "FRA", city: "法兰克福", region: "eu_us", priority: true },
  { code: "FCO", city: "罗马", region: "eu_us", priority: true },
  { code: "MXP", city: "米兰", region: "eu_us", priority: true },
  { code: "VCE", city: "威尼斯", region: "eu_us", priority: true },
  { code: "LAX", city: "洛杉矶", region: "eu_us", priority: true },
  { code: "JFK", city: "纽约", region: "eu_us", priority: true },
  { code: "SFO", city: "旧金山", region: "eu_us", priority: true },
  // ---- long-tail rotation (not in daily priority pool) ----
  { code: "NKG", city: "南京", region: "domestic", priority: false, rotateDay: 1 },
  { code: "TNA", city: "济南", region: "domestic", priority: false, rotateDay: 1 },
  { code: "TSN", city: "天津", region: "domestic", priority: false, rotateDay: 2 },
  { code: "SHE", city: "沈阳", region: "domestic", priority: false, rotateDay: 2 },
  { code: "NNG", city: "南宁", region: "domestic", priority: false, rotateDay: 3 },
  { code: "KWL", city: "桂林", region: "domestic", priority: false, rotateDay: 3 },
  { code: "LJG", city: "丽江", region: "domestic", priority: false, rotateDay: 4 },
  { code: "JHG", city: "西双版纳", region: "domestic", priority: false, rotateDay: 4 },
  { code: "INC", city: "银川", region: "domestic", priority: false, rotateDay: 5 },
  { code: "XNN", city: "西宁", region: "domestic", priority: false, rotateDay: 5 },
  { code: "HET", city: "呼和浩特", region: "domestic", priority: false, rotateDay: 6 },
  { code: "TYN", city: "太原", region: "domestic", priority: false, rotateDay: 6 },
  { code: "FOC", city: "福州", region: "domestic", priority: false, rotateDay: 0 },
  { code: "NGB", city: "宁波", region: "domestic", priority: false, rotateDay: 0 },
  { code: "OKA", city: "冲绳", region: "jp_kr_hk_mo_tw", priority: false, rotateDay: 1 },
  { code: "FUK", city: "福冈", region: "jp_kr_hk_mo_tw", priority: false, rotateDay: 2 },
  { code: "CTS", city: "札幌", region: "jp_kr_hk_mo_tw", priority: false, rotateDay: 3 },
  { code: "NGO", city: "名古屋", region: "jp_kr_hk_mo_tw", priority: false, rotateDay: 4 },
  { code: "REP", city: "暹粒", region: "sea", priority: false, rotateDay: 5 },
  { code: "PNH", city: "金边", region: "sea", priority: false, rotateDay: 5 },
  { code: "RGN", city: "仰光", region: "sea", priority: false, rotateDay: 6 },
  { code: "BNE", city: "布里斯班", region: "anz", priority: false, rotateDay: 0 },
  { code: "PER", city: "珀斯", region: "anz", priority: false, rotateDay: 1 },
  { code: "CHC", city: "基督城", region: "anz", priority: false, rotateDay: 2 },
  { code: "AMS", city: "阿姆斯特丹", region: "eu_us", priority: false, rotateDay: 3 },
  { code: "BCN", city: "巴塞罗那", region: "eu_us", priority: false, rotateDay: 3 },
  { code: "LIS", city: "里斯本", region: "eu_us", priority: false, rotateDay: 4 },
  { code: "ATH", city: "雅典", region: "eu_us", priority: false, rotateDay: 4 },
  { code: "ZRH", city: "苏黎世", region: "eu_us", priority: false, rotateDay: 5 },
  { code: "VIE", city: "维也纳", region: "eu_us", priority: false, rotateDay: 5 },
  { code: "MAD", city: "马德里", region: "eu_us", priority: false, rotateDay: 4 },
  { code: "MUC", city: "慕尼黑", region: "eu_us", priority: false, rotateDay: 5 },
  { code: "IST", city: "伊斯坦布尔", region: "eu_us", priority: false, rotateDay: 6 },
  { code: "SEA", city: "西雅图", region: "eu_us", priority: false, rotateDay: 0 },
  { code: "ORD", city: "芝加哥", region: "eu_us", priority: false, rotateDay: 1 },
  { code: "YVR", city: "温哥华", region: "eu_us", priority: false, rotateDay: 2 },
  { code: "YYZ", city: "多伦多", region: "eu_us", priority: false, rotateDay: 3 },
];

const BY_CODE = new Map<string, CityInfo>();
for (const c of CITY_POOL) {
  BY_CODE.set(c.code, c);
  for (const alt of c.altCodes ?? []) BY_CODE.set(alt, c);
}

export function cityByCode(code: string): CityInfo | undefined {
  return BY_CODE.get(code.toUpperCase());
}

export function regionOf(code: string): Region {
  return cityByCode(code)?.region ?? "eu_us";
}

export function cityName(code: string): string {
  return cityByCode(code)?.city ?? code;
}

/** Cities to scan on a given day: full priority pool + long-tail cities rotating on that weekday. */
export function poolForDay(dayOfWeek: number): CityInfo[] {
  return CITY_POOL.filter((c) => c.priority || c.rotateDay === dayOfWeek);
}

export const ASIAN_HUBS = ["HKG", "ICN", "NRT", "SIN", "BKK"] as const;