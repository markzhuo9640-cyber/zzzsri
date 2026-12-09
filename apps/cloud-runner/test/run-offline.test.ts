import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { run } from "../src/run-full.js";
import { readJson } from "../src/io.js";
import type { LatestSnapshot } from "@flight-hunter/core";

const tmpDirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fh-run-"));
  tmpDirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function seedPrev(prevDir: string) {
  fs.mkdirSync(prevDir, { recursive: true });
  const snapshot: LatestSnapshot = {
    schemaVersion: 1,
    generatedAt: "2026-11-18T22:00:00Z",
    run: { mode: "full", runId: "prev", rpcUsed: 60, rpcBudget: 60, breaker: { tripped: false, trippedRoutes: [], note: "" } },
    origins: ["PVG", "SHA"],
    deals: [
      {
        id: "PVG-NRT-2026-11-10-2026-11-13-rt",
        region: "jp_kr_hk_mo_tw",
        tripType: "round-trip",
        origin: "PVG",
        destination: "NRT",
        destinationCity: "东京",
        legs: [
          { date: "2026-11-10", from: "PVG", to: "NRT", depart: "18:25", arrive: "22:10", arriveDate: "2026-11-10", airline: "MU", stops: 0, durationMin: 165 },
          { date: "2026-11-13", from: "NRT", to: "PVG", depart: "05:00", arrive: "07:10", arriveDate: "2026-11-13", airline: "MU", stops: 0, durationMin: 190 },
        ],
        price: { total: 1500, currency: "CNY", taxIncluded: true },
        baseline: { avg30d: 2000, discountPct: 25, isGodPrice: false, godLine: 1200, godTrigger: null },
        window: { kind: "any", holidayId: null },
        pto: { days: 0, totalDaysOff: 4, label: "请0休4" },
        score: 40,
        source: "google-rpc",
        verifiedAt: "2026-11-18T22:00:00Z",
        stale: false,
        links: { google: "https://g/", ctrip: "https://c/", qunar: "https://q/", skyscanner: "https://s/" },
      },
      {
        id: "PVG-CAN-2026-12-18-2026-12-21-rt",
        region: "domestic",
        tripType: "round-trip",
        origin: "PVG",
        destination: "CAN",
        destinationCity: "广州",
        legs: [
          { date: "2026-12-18", from: "PVG", to: "CAN", depart: "18:25", arrive: "21:00", arriveDate: "2026-12-18", airline: "9C", stops: 0, durationMin: 155 },
          { date: "2026-12-21", from: "CAN", to: "PVG", depart: "05:00", arrive: "07:10", arriveDate: "2026-12-21", airline: "9C", stops: 0, durationMin: 140 },
        ],
        price: { total: 700, currency: "CNY", taxIncluded: true },
        baseline: { avg30d: 1200, discountPct: 42, isGodPrice: true, godLine: 800, godTrigger: "below-line" },
        window: { kind: "weekend", holidayId: null },
        pto: { days: 0, totalDaysOff: 4, label: "请0休4" },
        score: 80,
        source: "google-rpc",
        verifiedAt: "2026-11-18T22:00:00Z",
        stale: false,
        links: { google: "https://g/", ctrip: "https://c/", qunar: "https://q/", skyscanner: "https://s/", spring: "https://www.ch.com/" },
      },
    ],
    summary: { total: 2, byRegion: { domestic: 1, jp_kr_hk_mo_tw: 1, sea: 0, anz: 0, eu_us: 0 }, godPriceCount: 1 },
  };
  fs.writeFileSync(path.join(prevDir, "latest.json"), JSON.stringify(snapshot));
  fs.writeFileSync(
    path.join(prevDir, "history_30d.json"),
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: "2026-11-18",
      routes: {
        "PVG-NRT": { region: "jp_kr_hk_mo_tw", days: { "2026-09-01": 999, "2026-11-18": 1500 } },
      },
    }),
  );
  for (let i = 1; i <= 9; i++) {
    const name = `digest_2026-11-${String(i).padStart(2, "0")}.json`;
    fs.writeFileSync(path.join(prevDir, name), JSON.stringify({ schemaVersion: 1, date: `2026-11-${String(i).padStart(2, "0")}`, markdown: "x" }));
  }
}

describe("offline pipeline run (zero-bloat rules)", () => {
  it("prunes expired deals, trims history to 30d, keeps 7 digests, writes all outputs", async () => {
    const prevDir = tmp();
    const outDir = tmp();
    seedPrev(prevDir);
    const snapshot = await run({
      mode: "full",
      prevDir,
      outDir,
      offline: true,
      now: new Date("2026-11-19T22:00:00Z"), // Beijing 11/20
      pwaUrl: "https://x.github.io/flight-hunter/",
    });
    // expired NRT deal removed, future CAN deal kept (stale in offline mode)
    expect(snapshot.deals).toHaveLength(1);
    expect(snapshot.deals[0]!.destination).toBe("CAN");
    expect(snapshot.deals[0]!.stale).toBe(true);

    const latest = readJson<LatestSnapshot>(path.join(outDir, "latest.json"))!;
    expect(latest.summary.total).toBe(1);

    const history = readJson<any>(path.join(outDir, "history_30d.json"))!;
    // 2026-09-01 trimmed; offline stale prices do not pollute history
    expect(history.routes["PVG-NRT"].days["2026-09-01"]).toBeUndefined();
    expect(history.routes["PVG-NRT"].days["2026-11-18"]).toBe(1500);

    const files = fs.readdirSync(outDir);
    expect(files).toContain("digest_latest.json");
    expect(files).toContain("digest_2026-11-20.json");
    const dated = files.filter((f) => /^digest_\d{4}-\d{2}-\d{2}\.json$/.test(f));
    expect(dated).toHaveLength(7); // 6 retained old + today
    expect(dated).not.toContain("digest_2026-11-01.json");
    expect(dated).not.toContain("digest_2026-11-02.json");
    expect(dated).not.toContain("digest_2026-11-03.json");

    const digest = readJson<any>(path.join(outDir, "digest_latest.json"))!;
    expect(digest.markdown).toContain("https://x.github.io/flight-hunter/");
    expect(digest.markdown).toContain("周末");
  });
});