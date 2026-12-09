import { describe, expect, it } from "vitest";
import { renderTrendSvg, sortPoints, trendGeometry } from "../src/chart.js";
import { agoText, escapeHtml, fmtPrice, mdDate, weekday } from "../src/format.js";

describe("trend chart", () => {
  const days = { "2026-12-01": 1850, "2026-11-10": 2300, "2026-11-20": 2100, "bad": 1, "2026-12-05": 0 };
  it("sortPoints drops invalid keys and non-positive prices", () => {
    const pts = sortPoints(days);
    expect(pts.map((p) => p.date)).toEqual(["2026-11-10", "2026-11-20", "2026-12-01"]);
  });
  it("geometry scales min/max into the padded viewBox", () => {
    const pts = sortPoints(days);
    const g = trendGeometry(pts, { width: 640, height: 200, pad: 34 });
    expect(g.min).toBe(1850);
    expect(g.max).toBe(2300);
    expect(g.dots).toHaveLength(3);
    expect(g.dots[0]!.y).toBe(34); // max at top
    expect(g.dots[2]!.y).toBe(166); // min at bottom
    expect(g.path).toMatch(/^M[\d.]+,[\d.]+ L/);
  });
  it("single point renders centered without NaN", () => {
    const g = trendGeometry([{ date: "2026-12-01", price: 100 }]);
    expect(g.dots[0]!.x).toBe(320);
    expect(Number.isNaN(g.dots[0]!.y)).toBe(false);
  });
  it("empty data renders a hint, not a broken svg", () => {
    const svg = renderTrendSvg([]);
    expect(svg).toContain("暂无该航线历史价格");
    expect(svg).not.toContain("NaN");
  });
  it("full svg contains path, dots and labels", () => {
    const svg = renderTrendSvg(sortPoints(days));
    expect(svg).toContain("<path");
    expect(svg).toContain("<circle");
    expect(svg).toContain("最高 ¥2300");
    expect(svg).toContain("最低 ¥1850");
    expect(svg).not.toContain("NaN");
  });
});

describe("format helpers", () => {
  const now = new Date("2026-12-09T08:00:00Z");
  it("agoText buckets", () => {
    expect(agoText("2026-12-09T07:59:30Z", now)).toBe("云端更新于 刚刚");
    expect(agoText("2026-12-09T07:30:00Z", now)).toBe("云端更新于 30 分钟前");
    expect(agoText("2026-12-09T05:00:00Z", now)).toBe("云端更新于 3 小时前");
    expect(agoText("2026-12-07T08:00:00Z", now)).toBe("云端更新于 2 天前");
    expect(agoText("garbage", now)).toBe("更新时间未知");
  });
  it("mdDate / weekday", () => {
    expect(mdDate("2026-12-18")).toBe("12/18");
    expect(weekday("2026-12-18")).toBe("周五");
    expect(weekday("2026-12-21")).toBe("周一");
  });
  it("escapeHtml neutralizes markup", () => {
    expect(escapeHtml('<img src=x onerror="1">')).toBe("&lt;img src=x onerror=&quot;1&quot;&gt;");
  });
  it("fmtPrice", () => {
    expect(fmtPrice(1280, "CNY")).toBe("¥1,280");
    expect(fmtPrice(99.6, "USD")).toBe("USD 100");
  });
});