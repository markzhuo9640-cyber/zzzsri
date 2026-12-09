import { describe, expect, it } from "vitest";
import {
  estimateBytes,
  mergeHistoryDay,
  pruneDigestFiles,
  pruneExpiredDeals,
  trimHistory,
} from "../src/storage.js";
import type { HistoryFile } from "../src/types.js";
import { makeDeal, makeLeg } from "./helpers.js";

describe("expired deal pruning", () => {
  it("hard-deletes departures before today, keeps today and future", () => {
    const past = makeDeal({ legs: [makeLeg({ date: "2026-11-18", from: "PVG", to: "NRT" })] });
    const today = makeDeal({ legs: [makeLeg({ date: "2026-11-19", from: "PVG", to: "NRT" })] });
    const future = makeDeal({ legs: [makeLeg({ date: "2026-12-18", from: "PVG", to: "NRT" })] });
    const kept = pruneExpiredDeals([past, today, future], "2026-11-19");
    expect(kept).toHaveLength(2);
    expect(kept.map((d) => d.legs[0]!.date)).toEqual(["2026-11-19", "2026-12-18"]);
  });
});

describe("30-day history compression", () => {
  const history: HistoryFile = {
    schemaVersion: 1,
    updatedAt: "2026-11-19",
    routes: {
      "PVG-NRT": {
        region: "jp_kr_hk_mo_tw",
        days: {
          "2026-10-01": 1000, // outside 30d window
          "2026-10-21": 1800, // cutoff (30 days incl today)
          "2026-11-19": 1500,
          "2026-11-20": 1400, // future entry dropped
        },
      },
      "PVG-XXX": { region: "domestic", days: { "2026-09-01": 900 } }, // all stale → route removed
    },
  };
  it("keeps only the trailing 30 days and drops empty routes", () => {
    const trimmed = trimHistory(history, "2026-11-19", 30);
    expect(Object.keys(trimmed.routes)).toEqual(["PVG-NRT"]);
    expect(Object.keys(trimmed.routes["PVG-NRT"]!.days).sort()).toEqual(["2026-10-21", "2026-11-19"]);
  });
  it("mergeHistoryDay keeps the daily minimum", () => {
    let h = mergeHistoryDay(history, "PVG-NRT", "jp_kr_hk_mo_tw", "2026-11-19", 1600);
    expect(h.routes["PVG-NRT"]!.days["2026-11-19"]).toBe(1500);
    h = mergeHistoryDay(h, "PVG-NRT", "jp_kr_hk_mo_tw", "2026-11-19", 1200);
    expect(h.routes["PVG-NRT"]!.days["2026-11-19"]).toBe(1200);
    h = mergeHistoryDay(h, "SHA-CAN", "domestic", "2026-11-19", 400);
    expect(h.routes["SHA-CAN"]!.days["2026-11-19"]).toBe(400);
  });
});

describe("digest retention (7 days)", () => {
  it("keeps the newest 7 dated digests", () => {
    const names = Array.from({ length: 10 }, (_, i) => `digest_2026-11-${String(i + 1).padStart(2, "0")}.json`);
    const toDelete = pruneDigestFiles([...names, "digest_latest.json", "latest.json"], 7);
    expect(toDelete).toEqual(["digest_2026-11-01.json", "digest_2026-11-02.json", "digest_2026-11-03.json"]);
  });
});

describe("size accounting", () => {
  it("estimates UTF-8 JSON bytes", () => {
    expect(estimateBytes({ a: "中文" })).toBe(Buffer.byteLength(JSON.stringify({ a: "中文" }), "utf8"));
  });
});