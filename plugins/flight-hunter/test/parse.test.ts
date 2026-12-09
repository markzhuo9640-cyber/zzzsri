import { describe, expect, it } from "vitest";
import { normalizeDate, parseFlightArgs, nextFriday } from "../lib/parse.js";

const TODAY = "2026-12-09"; // Wednesday

describe("date normalization", () => {
  it("M/D uses current year, rolls to next year when past", () => {
    expect(normalizeDate("12/18", TODAY)).toBe("2026-12-18");
    expect(normalizeDate("1/5", TODAY)).toBe("2027-01-05");
    expect(normalizeDate("2027-01-01", TODAY)).toBe("2027-01-01");
    expect(normalizeDate("garbage", TODAY)).toBeNull();
  });
  it("nextFriday skips today when it is Friday", () => {
    expect(nextFriday("2026-12-09")).toBe("2026-12-11");
    expect(nextFriday("2026-12-11")).toBe("2026-12-18");
  });
});

describe("route parsing", () => {
  it("Chinese city names + M/D range → round-trip", () => {
    const r = parseFlightArgs("上海-东京 12/18-12/21", TODAY);
    expect(r.ok).toBe(true);
    expect(r.request).toEqual({
      tripType: "round-trip",
      legs: [
        { date: "2026-12-18", from: "PVG", to: "NRT" },
        { date: "2026-12-21", from: "NRT", to: "PVG" },
      ],
    });
  });
  it("IATA codes + ISO dates", () => {
    const r = parseFlightArgs("SHA-CAN 2026-12-18 2026-12-21", TODAY);
    expect(r.ok).toBe(true);
    expect(r.request.legs[0]).toEqual({ date: "2026-12-18", from: "SHA", to: "CAN" });
  });
  it("single date → one-way", () => {
    const r = parseFlightArgs("PVG-NRT 12/18", TODAY);
    expect(r.ok).toBe(true);
    expect(r.request.tripType).toBe("one-way");
    expect(r.request.legs).toHaveLength(1);
  });
  it("no date → nearest Friday one-way", () => {
    const r = parseFlightArgs("上海-广州", TODAY);
    expect(r.ok).toBe(true);
    expect(r.request.legs[0].date).toBe("2026-12-11");
  });
  it("multi-city chain 上海-悉尼-墨尔本-上海", () => {
    const r = parseFlightArgs("上海-悉尼-墨尔本-上海 12/18 12/24 12/30", TODAY);
    expect(r.ok).toBe(true);
    expect(r.request.tripType).toBe("multi-city");
    expect(r.request.legs).toEqual([
      { date: "2026-12-18", from: "PVG", to: "SYD" },
      { date: "2026-12-24", from: "SYD", to: "MEL" },
      { date: "2026-12-30", from: "MEL", to: "PVG" },
    ]);
  });
  it("open-jaw chain (different return city)", () => {
    const r = parseFlightArgs("上海-东京-大阪-上海 12/18 12/20 12/21", TODAY);
    // 4 nodes / 3 dates: PVG→NRT→KIX→PVG is multi-city (closed loop)
    expect(r.ok).toBe(true);
    const oj = parseFlightArgs("上海-东京-大阪 12/18 12/21", TODAY);
    expect(oj.ok).toBe(true);
    expect(oj.request.tripType).toBe("open-jaw");
  });
  it("helpful errors", () => {
    expect(parseFlightArgs("", TODAY).ok).toBe(false);
    expect(parseFlightArgs("上海-火星 12/18", TODAY).error).toContain("火星");
    expect(parseFlightArgs("上海-东京 13/45", TODAY).ok).toBe(false);
    expect(parseFlightArgs("上海-悉尼-墨尔本 12/18", TODAY).error).toContain("不匹配");
  });
});