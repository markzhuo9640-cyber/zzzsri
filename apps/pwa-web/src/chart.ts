/** Inline-SVG 30-day price trend (zero chart library, unit-testable). */

export interface TrendPoint {
  date: string;
  price: number;
}

export interface TrendOptions {
  width?: number;
  height?: number;
  pad?: number;
}

export function sortPoints(days: Record<string, number>): TrendPoint[] {
  return Object.entries(days)
    .filter(([d, p]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && typeof p === "number" && p > 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, price]) => ({ date, price }));
}

/** Build the polyline path + dot coordinates in viewBox space. */
export function trendGeometry(points: TrendPoint[], opts: TrendOptions = {}) {
  const width = opts.width ?? 640;
  const height = opts.height ?? 200;
  const pad = opts.pad ?? 34;
  if (points.length === 0) return { path: "", dots: [], min: 0, max: 0, width, height, pad };
  const prices = points.map((p) => p.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 1;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const x = (i: number) =>
    pad + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (p: number) => pad + innerH - ((p - min) / span) * innerH;
  const dots = points.map((p, i) => ({ x: x(i), y: y(p.price), ...p }));
  const path = dots.map((d, i) => `${i === 0 ? "M" : "L"}${d.x.toFixed(1)},${d.y.toFixed(1)}`).join(" ");
  return { path, dots, min, max, width, height, pad };
}

export function renderTrendSvg(points: TrendPoint[], opts: TrendOptions = {}): string {
  const g = trendGeometry(points, opts);
  if (points.length === 0) {
    return `<svg viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="暂无历史价格"><text x="50%" y="50%" text-anchor="middle" fill="currentColor" font-size="13">暂无该航线历史价格</text></svg>`;
  }
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const areaPath = `${g.path} L${g.dots[g.dots.length - 1]!.x.toFixed(1)},${g.height - g.pad} L${g.dots[0]!.x.toFixed(1)},${g.height - g.pad} Z`;
  const dots = g.dots
    .map(
      (d) =>
        `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="2.6" fill="var(--brand)"><title>${d.date} ¥${d.price}</title></circle>`,
    )
    .join("");
  return `<svg viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="${first.date} 至 ${last.date} 价格趋势" style="width:100%;height:auto;color:var(--muted)">
  <line x1="${g.pad}" y1="${g.height - g.pad}" x2="${g.width - g.pad}" y2="${g.height - g.pad}" stroke="var(--line)" stroke-width="1"/>
  <line x1="${g.pad}" y1="${g.pad}" x2="${g.width - g.pad}" y2="${g.pad}" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 3"/>
  <text x="${g.pad}" y="${g.pad - 8}" font-size="11" fill="currentColor">最高 ¥${g.max}</text>
  <text x="${g.pad}" y="${g.height - g.pad + 16}" font-size="11" fill="currentColor">最低 ¥${g.min}</text>
  <text x="${g.width - g.pad}" y="${g.height - g.pad + 16}" font-size="11" fill="currentColor" text-anchor="end">${last.date.slice(5)}</text>
  <text x="${g.pad}" y="${g.height - g.pad + 28}" font-size="11" fill="currentColor">${first.date.slice(5)} 起 · ${points.length} 天</text>
  <path d="${areaPath}" fill="var(--brand)" opacity="0.08"/>
  <path d="${g.path}" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round"/>
  ${dots}
</svg>`;
}