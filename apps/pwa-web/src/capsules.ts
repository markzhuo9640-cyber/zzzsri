/** Time capsules with live count badges (pure, unit-testable). */
import type { Deal } from "@flight-hunter/core";

export const FESTIVAL_CAPSULES = [
  { id: "newyear-2027", label: "元旦" },
  { id: "spring-festival-2027", label: "春节" },
  { id: "qingming-2027", label: "清明" },
  { id: "labor-2027", label: "五一" },
  { id: "dragonboat-2027", label: "端午" },
  { id: "midautumn-2027", label: "中秋" },
  { id: "national-2027", label: "国庆" },
];

export interface Capsule {
  id: string;
  label: string;
  count: number;
}

function bjDate(now: Date): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Friday of the current/upcoming weekend (Beijing). */
export function weekendFriday(now: Date): string {
  const today = bjDate(now);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (dow === 6 || dow === 0 || dow === 1) return addDays(today, -((dow - 5 + 7) % 7));
  return addDays(today, (5 - dow + 7) % 7);
}

export function matchCapsule(deal: Deal, id: string, now: Date): boolean {
  const depart = deal.legs[0]?.date ?? "";
  if (id === "all") return true;
  if (id.startsWith("fest:")) return deal.window.holidayId === id.slice(5);
  const isWeekend = deal.window.kind === "weekend";
  const fri = weekendFriday(now);
  if (id === "this-weekend") return isWeekend && depart >= fri && depart <= addDays(fri, 3);
  if (id === "next-weekend") {
    const nf = addDays(fri, 7);
    return isWeekend && depart >= nf && depart <= addDays(nf, 3);
  }
  if (id === "month-weekends") return isWeekend && depart <= addDays(bjDate(now), 30);
  return true;
}

export function buildCapsules(deals: Deal[], now: Date): Capsule[] {
  const base: Array<{ id: string; label: string }> = [
    { id: "all", label: "全部" },
    { id: "this-weekend", label: "本周末" },
    { id: "next-weekend", label: "下周末" },
    { id: "month-weekends", label: "未来30天周末" },
    ...FESTIVAL_CAPSULES.map((f) => ({ id: `fest:${f.id}`, label: f.label })),
  ];
  return base.map((c) => ({ ...c, count: deals.filter((d) => matchCapsule(d, c.id, now)).length }));
}