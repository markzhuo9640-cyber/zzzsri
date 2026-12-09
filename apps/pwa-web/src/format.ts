/** Pure formatting helpers (unit-testable). */

export function agoText(generatedAt: string, now: Date = new Date()): string {
  const t = Date.parse(generatedAt);
  if (Number.isNaN(t)) return "更新时间未知";
  const min = Math.floor((now.getTime() - t) / 60000);
  if (min < 1) return "云端更新于 刚刚";
  if (min < 60) return `云端更新于 ${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `云端更新于 ${h} 小时前`;
  return `云端更新于 ${Math.floor(h / 24)} 天前`;
}

export function mdDate(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function weekday(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "";
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function fmtPrice(total: number, currency: string): string {
  const symbol = currency === "CNY" ? "¥" : `${currency} `;
  return `${symbol}${Math.round(total).toLocaleString("zh-CN")}`;
}