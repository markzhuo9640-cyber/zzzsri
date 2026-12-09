import { describe, expect, it } from "vitest";
import {
  computePto,
  conservativePto,
  dayType,
  holidayWindows,
  loadCalendar,
  overlappingFestival,
  ptoLimitFor,
  NORMAL_PTO_LIMIT,
  GOD_PTO_LIMIT,
} from "../src/holiday-pto.js";
import { PRESET_CALENDAR_2027 } from "../src/index.js";
import { computeBaseline } from "../src/scoring.js";

const cal = PRESET_CALENDAR_2027;

describe("PTO accounting", () => {
  it("Fri 18:00 → Sun 20:00 costs 0 PTO, 3 days off (请0休3)", () => {
    const r = computePto(cal, { departDate: "2026-12-18", departTime: "18:00", returnDate: "2026-12-20", arriveTime: "20:00" });
    expect(r).toEqual({ days: 0, totalDaysOff: 3, label: "请0休3" });
  });
  it("Fri 17:00 departure consumes Friday", () => {
    const r = computePto(cal, { departDate: "2026-12-18", departTime: "17:00", returnDate: "2026-12-20", arriveTime: "20:00" });
    expect(r.days).toBe(1);
  });
  it("Mon 07:30 arrival does not consume Monday; 10:00 does", () => {
    const early = computePto(cal, { departDate: "2026-12-18", departTime: "18:00", returnDate: "2026-12-21", arriveTime: "07:30" });
    const late = computePto(cal, { departDate: "2026-12-18", departTime: "18:00", returnDate: "2026-12-21", arriveTime: "10:00" });
    expect(early.days).toBe(0);
    expect(late.days).toBe(1);
  });
  it("国庆: Wed 9/29 → Tue 10/5 costs 4 PTO (god tier only)", () => {
    const r = computePto(cal, { departDate: "2027-09-29", departTime: "08:00", returnDate: "2027-10-05", arriveTime: "22:00" });
    expect(r.days).toBe(4); // 9/29, 9/30, 10/4, 10/5
    expect(r.totalDaysOff).toBe(7);
    expect(r.label).toBe("请4休7");
  });
  it("国庆: Thu 9/30 → Tue 10/5 costs 3 PTO (normal tier)", () => {
    const r = computePto(cal, { departDate: "2027-09-30", departTime: "08:00", returnDate: "2027-10-05", arriveTime: "22:00" });
    expect(r.days).toBe(3);
    expect(r.label).toBe("请3休6");
  });
  it("workday-adjusted (调休补班) consumes PTO like a workday", () => {
    const override = {
      estimated: false,
      days: { "2027-02-14": { type: "workday-adjusted" as const, name: "春节补班" } },
    };
    const merged = loadCalendar(cal, override);
    expect(dayType(merged, "2027-02-14")).toBe("workday-adjusted"); // Sunday but 补班
    // 春节 Fri2/5–Mon2/8 holiday; travel 2/4(Thu) → 2/14(Sun,补班): workdays 2/4, 2/9–2/12(4), 2/14 = 6
    const pto = conservativePto(merged, "2027-02-04", "2027-02-14");
    expect(pto).toBe(6);
    expect(merged.estimated).toBe(false);
  });
  it("default day types: weekend vs workday vs explicit holiday", () => {
    expect(dayType(cal, "2026-12-19")).toBe("weekend"); // Saturday
    expect(dayType(cal, "2026-12-18")).toBe("workday"); // Friday
    expect(dayType(cal, "2027-10-01")).toBe("holiday");
  });
});

describe("holiday windows", () => {
  it("清明 windows all cost <= 3 PTO and overlap the festival", () => {
    const fest = cal.festivals.find((f) => f.id === "qingming-2027")!;
    const windows = holidayWindows(cal, fest, NORMAL_PTO_LIMIT);
    expect(windows.length).toBeGreaterThan(0);
    for (const w of windows) {
      expect(w.ptoDays).toBeLessThanOrEqual(3);
      expect(w.departDate <= fest.end && w.returnDate >= fest.start).toBe(true);
    }
    // sorted by pto asc
    const ptos = windows.map((w) => w.ptoDays);
    expect([...ptos].sort((a, b) => a - b)).toEqual(ptos);
  });
  it("god tier (5 PTO) yields strictly more windows than normal tier", () => {
    const fest = cal.festivals.find((f) => f.id === "national-2027")!;
    const normal = holidayWindows(cal, fest, NORMAL_PTO_LIMIT);
    const god = holidayWindows(cal, fest, GOD_PTO_LIMIT);
    expect(god.length).toBeGreaterThan(normal.length);
    expect(god.some((w) => w.ptoDays === 4 || w.ptoDays === 5)).toBe(true);
  });
  it("overlappingFestival finds 国庆 for a 9/30–10/5 trip", () => {
    expect(overlappingFestival(cal, "2027-09-30", "2027-10-05")?.id).toBe("national-2027");
    expect(overlappingFestival(cal, "2027-11-01", "2027-11-03")).toBeNull();
  });
});

describe("PTO tiers", () => {
  it("normal baseline → 3, god price → 5", () => {
    const normal = computeBaseline(1500, 2000, 1200);
    const god = computeBaseline(1000, 2000, 1200); // 50% off
    expect(ptoLimitFor(normal)).toBe(3);
    expect(ptoLimitFor(god)).toBe(5);
    expect(ptoLimitFor(null)).toBe(3);
  });
});