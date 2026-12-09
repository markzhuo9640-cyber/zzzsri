/**
 * Live smoke test for the core engine (disposable diagnostic, kept for reuse).
 * Usage: node scripts/smoke-core.mjs [proxyUrl]
 *   e.g. node scripts/smoke-core.mjs http://127.0.0.1:7890
 */
import { searchWithCompleteTimes } from "../packages/core/dist/index.js";

const proxyUrl = process.argv[2] || process.env.HTTPS_PROXY || null;
const req = {
  tripType: "round-trip",
  legs: [
    { date: "2026-12-18", from: "PVG", to: "NRT" },
    { date: "2026-12-21", from: "NRT", to: "PVG" },
  ],
};

console.log(`proxy: ${proxyUrl ?? "(direct)"}`);
const t0 = Date.now();
try {
  const deals = await searchWithCompleteTimes(req, { proxyUrl, timeoutMs: 15000 });
  console.log(`OK in ${Date.now() - t0}ms — ${deals.length} deals`);
  for (const d of deals.slice(0, 3)) {
    const out = d.legs[0];
    const back = d.legs[d.legs.length - 1];
    console.log(
      `  ${d.id} ¥${d.price.total} ${out.airline} | 去 ${out.date} ${out.depart}→${out.arrive} | 返 ${back.date} ${back.depart}→${back.arrive}${back.timesReference ? "(参考时刻)" : ""}`,
    );
  }
} catch (err) {
  console.log(`FAILED in ${Date.now() - t0}ms — ${err?.name}: ${err?.message}`);
  if (err?.status) console.log(`  http status: ${err.status}`);
  process.exitCode = 1;
}