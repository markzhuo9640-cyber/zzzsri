/**
 * Command argument parser: turns "/flight 上海-东京 12/18-12/21" style text
 * into a structured SearchRequest. Also accepts IATA codes and multi-city
 * chains like "上海-悉尼-墨尔本-上海 12/18 12/24 12/30".
 */
const { CITY_POOL } = await import("./core.bundle.mjs?v=mxhbyfn7");

const NAME_TO_CODE = new Map();
for (const c of CITY_POOL) {
  NAME_TO_CODE.set(c.city, c.code);
  NAME_TO_CODE.set(c.code, c.code);
  for (const alt of c.altCodes ?? []) NAME_TO_CODE.set(alt, c.code);
}
NAME_TO_CODE.set("上海", "PVG");
NAME_TO_CODE.set("浦东", "PVG");
NAME_TO_CODE.set("虹桥", "SHA");

export function resolveCode(token) {
  const t = token.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(t)) return t;
  return NAME_TO_CODE.get(token.trim()) ?? null;
}

function beijingToday() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** "12/18" or "2026-12-18" → ISO; bare M/D rolls to next year when already past. */
export function normalizeDate(token, today = beijingToday()) {
  const t = token.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (m) {
    const mo = Number(m[1]);
    const day = Number(m[2]);
    if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
    const year = Number(today.slice(0, 4));
    const iso = `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    return iso < today ? `${year + 1}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : iso;
  }
  return null;
}

/**
 * @returns {{ ok: true, request: object } | { ok: false, error: string }}
 */
export function parseFlightArgs(text, today = beijingToday()) {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return { ok: false, error: "用法：/flight 上海-东京 12/18-12/21（或 PVG-NRT 2026-12-18 2026-12-21）" };

  const tokens = trimmed.split(/\s+/);
  const routeToken = tokens[0];
  const nodes = routeToken.split(/[-→到]/).map((s) => s.trim()).filter(Boolean);
  if (nodes.length < 2) return { ok: false, error: `无法识别航线「${routeToken}」，示例：上海-东京 或 PVG-NRT` };
  const codes = nodes.map(resolveCode);
  const bad = nodes.find((_, i) => !codes[i]);
  if (bad) return { ok: false, error: `无法识别城市/机场「${bad}」` };

  const dateTokens = tokens.slice(1).flatMap((t) =>
    /^\d{4}-\d{1,2}-\d{1,2}$/.test(t) ? [t] : t.split(/[-~至]/).filter(Boolean),
  );
  const dates = dateTokens.map((t) => normalizeDate(t, today));
  if (dates.some((d) => !d)) return { ok: false, error: `无法识别日期「${dateTokens.find((_, i) => !dates[i])}」，示例：12/18-12/21` };

  // round-trip shorthand: 2 nodes + 2 dates
  if (codes.length === 2 && dates.length === 2) {
    return {
      ok: true,
      request: {
        tripType: "round-trip",
        legs: [
          { date: dates[0], from: codes[0], to: codes[1] },
          { date: dates[1], from: codes[1], to: codes[0] },
        ],
      },
    };
  }
  // one-way: 2 nodes + 1 date (or none → nearest Friday)
  if (codes.length === 2 && dates.length <= 1) {
    const date = dates[0] ?? nextFriday(today);
    return { ok: true, request: { tripType: "one-way", legs: [{ date, from: codes[0], to: codes[1] }] } };
  }
  // multi-city / open-jaw chain: N nodes need N-1 dates
  if (codes.length >= 3 && dates.length === codes.length - 1) {
    const legs = [];
    for (let i = 0; i < codes.length - 1; i++) {
      legs.push({ date: dates[i], from: codes[i], to: codes[i + 1] });
    }
    const isRound = codes[0] === codes[codes.length - 1];
    return { ok: true, request: { tripType: isRound ? "multi-city" : "open-jaw", legs } };
  }
  return {
    ok: false,
    error: `航线段数(${codes.length - 1})与日期数(${dates.length})不匹配。多程示例：上海-悉尼-墨尔本-上海 12/18 12/24 12/30`,
  };
}

export function nextFriday(today = beijingToday()) {
  const d = new Date(`${today}T00:00:00Z`);
  const add = (5 - d.getUTCDay() + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}