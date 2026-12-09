import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEEKEND_RULES,
  dayOfWeek,
  filterWeekendDeals,
  fitsWeekendWindow,
  isWeekendOutbound,
  isWeekendReturn,
  upcomingWeekends,
} from "../src/weekend-filter.js";
import { makeDeal, makeLeg } from "./helpers.js";

const RELAXED = { relaxSaturdayMorning: true };

describe("weekend outbound gate (Friday 18:00–23:59)", () => {
  const fri = "2026-12-18"; // Friday
  it("accepts Friday 18:00 sharp", () => {
    expect(isWeekendOutbound(makeLeg({ date: fri, from: "PVG", to: "NRT", depart: "18:00" }))).toBe(true);
  });
  it("rejects Friday 17:59", () => {
    expect(isWeekendOutbound(makeLeg({ date: fri, from: "PVG", to: "NRT", depart: "17:59" }))).toBe(false);
  });
  it("accepts Friday 23:59", () => {
    expect(isWeekendOutbound(makeLeg({ date: fri, from: "PVG", to: "NRT", depart: "23:59" }))).toBe(true);
  });
  it("rejects Saturday 07:59 by default, accepts when relaxed", () => {
    const sat = makeLeg({ date: "2026-12-19", from: "PVG", to: "NRT", depart: "07:59" });
    expect(isWeekendOutbound(sat, DEFAULT_WEEKEND_RULES)).toBe(false);
    expect(isWeekendOutbound(sat, RELAXED)).toBe(true);
  });
  it("rejects Saturday 08:00 even when relaxed", () => {
    expect(
      isWeekendOutbound(makeLeg({ date: "2026-12-19", from: "PVG", to: "NRT", depart: "08:00" }), RELAXED),
    ).toBe(false);
  });
  it("rejects Sunday departure", () => {
    expect(isWeekendOutbound(makeLeg({ date: "2026-12-20", from: "PVG", to: "NRT", depart: "19:00" }), RELAXED)).toBe(false);
  });
});

describe("weekend return gate (Sun >=14:00 / Mon <=07:30, land PVG/SHA)", () => {
  it("rejects Sunday 13:59 arrival", () => {
    expect(isWeekendReturn(makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "10:00", arrive: "13:59", arriveDate: "2026-12-20" }))).toBe(false);
  });
  it("accepts Sunday 14:00 arrival", () => {
    expect(isWeekendReturn(makeLeg({ date: "2026-12-20", from: "NRT", to: "SHA", depart: "10:00", arrive: "14:00", arriveDate: "2026-12-20" }))).toBe(true);
  });
  it("accepts Monday 07:30 arrival (red-eye)", () => {
    expect(isWeekendReturn(makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "23:00", arrive: "07:30", arriveDate: "2026-12-21" }))).toBe(true);
  });
  it("rejects Monday 07:31 arrival", () => {
    expect(isWeekendReturn(makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "23:00", arrive: "07:31", arriveDate: "2026-12-21" }))).toBe(false);
  });
  it("rejects landing at a non-Shanghai airport", () => {
    expect(isWeekendReturn(makeLeg({ date: "2026-12-20", from: "NRT", to: "HGH", depart: "10:00", arrive: "16:00", arriveDate: "2026-12-20" }))).toBe(false);
  });
  it("rejects Tuesday arrival", () => {
    expect(isWeekendReturn(makeLeg({ date: "2026-12-21", from: "NRT", to: "PVG", depart: "10:00", arrive: "12:00", arriveDate: "2026-12-22" }))).toBe(false);
  });
});

describe("deal-level weekend window", () => {
  it("fits: Fri 18:25 out, Mon 07:10 back to PVG", () => {
    const deal = makeDeal({
      legs: [
        makeLeg({ date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10" }),
        makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "23:30", arrive: "07:10", arriveDate: "2026-12-21" }),
      ],
    });
    expect(fitsWeekendWindow(deal)).toBe(true);
    expect(filterWeekendDeals([deal])).toHaveLength(1);
  });
  it("rejects one-way deals", () => {
    const deal = makeDeal({
      tripType: "one-way",
      legs: [makeLeg({ date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10" })],
    });
    expect(fitsWeekendWindow(deal)).toBe(false);
  });
  it("rejects Sunday 13:00 return", () => {
    const deal = makeDeal({
      legs: [
        makeLeg({ date: "2026-12-18", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10" }),
        makeLeg({ date: "2026-12-20", from: "NRT", to: "PVG", depart: "09:00", arrive: "13:00" }),
      ],
    });
    expect(fitsWeekendWindow(deal)).toBe(false);
  });
});

describe("calendar helpers", () => {
  it("dayOfWeek is TZ-independent", () => {
    expect(dayOfWeek("2026-12-18")).toBe(5); // Friday
    expect(dayOfWeek("2026-12-21")).toBe(1); // Monday
  });
  it("upcomingWeekends from Thursday finds next Friday", () => {
    const now = new Date("2026-11-19T00:00:00Z"); // Thursday
    const [w1, w2] = upcomingWeekends(now, 2);
    expect(w1!.friday).toBe("2026-11-20");
    expect(w1!.monday).toBe("2026-11-23");
    expect(w2!.friday).toBe("2026-11-27");
  });
});