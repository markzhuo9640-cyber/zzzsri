/** Tiny 30-day price sparkline (pure SVG, no axes). */
import { sortPoints } from "./chart.js";

export function sparklineSvg(days: Record<string, number> | undefined, width = 120, height = 30): string {
  const pts = sortPoints(days ?? {});
  if (pts.length < 2) return "";
  const prices = pts.map((p) => p.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 1;
  const pad = 3;
  const x = (i: number) => pad + (i / (pts.length - 1)) * (width - pad * 2);
  const y = (p: number) => pad + (height - pad * 2) - ((p - min) / span) * (height - pad * 2);
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1]!;
  const trend = last.price <= pts[0]!.price ? "var(--ok)" : "var(--warn)";
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><path d="${path}" fill="none" stroke="${trend}" stroke-width="1.5"/><circle cx="${x(pts.length - 1).toFixed(1)}" cy="${y(last.price).toFixed(1)}" r="2" fill="${trend}"/></svg>`;
}