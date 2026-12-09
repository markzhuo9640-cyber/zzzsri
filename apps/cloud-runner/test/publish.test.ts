import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPublishPlan, publishGhPages } from "../src/publish.js";

const tmpDirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fh-test-"));
  tmpDirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("publish plan", () => {
  it("collects data + PWA files with sizes", () => {
    const dir = tmp();
    const pwa = tmp();
    fs.writeFileSync(path.join(dir, "latest.json"), JSON.stringify({ a: 1 }));
    fs.writeFileSync(path.join(dir, "history_30d.json"), "{}");
    fs.mkdirSync(path.join(pwa, "assets"));
    fs.writeFileSync(path.join(pwa, "index.html"), "<html></html>");
    fs.writeFileSync(path.join(pwa, "assets", "app.js"), "console.log(1)");
    const plan = buildPublishPlan({ dir, pwaDir: pwa });
    expect(plan.files.map((f) => f.name).sort()).toEqual([
      "assets/app.js",
      "history_30d.json",
      "index.html",
      "latest.json",
    ]);
    expect(plan.totalBytes).toBeGreaterThan(0);
    expect(plan.branch).toBe("gh-pages");
  });
  it("dry-run publishes nothing but returns the plan", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "latest.json"), "{}");
    const plan = await publishGhPages({ dir, dryRun: true, log: () => {} });
    expect(plan.files).toHaveLength(1);
  });
  it("rejects empty payload and >5MB payload", async () => {
    const empty = tmp();
    await expect(publishGhPages({ dir: empty, dryRun: true })).rejects.toThrow(/nothing to publish/);
    const big = tmp();
    fs.writeFileSync(path.join(big, "blob.bin"), Buffer.alloc(6 * 1024 * 1024));
    await expect(publishGhPages({ dir: big, dryRun: true })).rejects.toThrow(/5 MB/);
  });
});