/** Card badge derivation (pure). Colors: green=zero-PTO, blue=normal PTO, orange-red=god PTO. */
import type { Deal } from "@flight-hunter/core";

export type BadgeColor = "green" | "blue" | "orange" | "red" | "brand" | "muted";
export interface Badge {
  kind: string;
  text: string;
  color: BadgeColor;
}

export function dealBadges(deal: Deal): Badge[] {
  const out: Badge[] = [];
  const delta = deal.price_delta_24h ?? null;
  if (delta !== null && delta < 0) out.push({ kind: "drop", text: `↓ ¥${Math.abs(delta)}`, color: "green" });
  if (deal.is_30d_low) out.push({ kind: "low30d", text: "近30天史低", color: "red" });
  if (deal.baseline.isGodPrice) out.push({ kind: "god", text: "破格神价", color: "red" });
  if (deal.multi_source_low && (deal.sources ?? []).length > 1) out.push({ kind: "multilow", text: "多源最低", color: "brand" });

  const days = deal.pto.days;
  if (days === 0) {
    out.push({ kind: "pto", text: "零请假", color: "green" });
  } else if (deal.window.kind === "god-exception" || (deal.baseline.isGodPrice && days >= 4)) {
    out.push({ kind: "pto", text: `${deal.pto.label}·破格神价`, color: "orange" });
  } else {
    out.push({ kind: "pto", text: deal.pto.label, color: "blue" });
  }
  return out;
}