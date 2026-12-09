/** Shared command implementations (slash handler + palette execute both delegate here). */
const { createService, formatDeals } = await import("./service.js?v=mxgb7vz4");
import { getHostContext } from "./host-context.js";
const { parseFlightArgs } = await import("./parse.js?v=mxgb7vz4");

function service(cmdCtx) {
  const ctx = getHostContext() ?? (cmdCtx?.dataDir ? cmdCtx : null);
  if (!ctx) throw new Error("插件尚未激活，请重启 HanaAgent 或先调用一次 flight-hunter 工具");
  return createService(ctx);
}

export async function runFlight(args, cmdCtx) {
  const parsed = parseFlightArgs(args);
  if (!parsed.ok) return parsed.error;
  const svc = service(cmdCtx);
  try {
    const result = await svc.search(parsed.request);
    const header = `实时查询 ${parsed.request.legs.map((l) => `${l.from}→${l.to} ${l.date}`).join(" · ")}（RPC ${result.rpcUsed} 次）`;
    return `${header}\n${formatDeals(result.deals)}`;
  } catch (err) {
    return `查询失败：${err?.message ?? err}`;
  }
}

export async function runWeekend(_args, cmdCtx) {
  const svc = service(cmdCtx);
  try {
    const deals = await svc.weekendDeals();
    return `🎒 周末特种兵（周五18:00后出发 · 周日14:00后/周一07:30前落地上海）\n${formatDeals(deals, 8)}`;
  } catch (err) {
    return `读取云端快照失败：${err?.message ?? err}\n请在插件设置配置 pagesBaseUrl。`;
  }
}

export async function runHoliday(args, cmdCtx) {
  const svc = service(cmdCtx);
  const godMode = /4-5|破格|神价/.test(args ?? "");
  try {
    const deals = await svc.holidayDeals({ maxPto: godMode ? 5 : 3, includeGod: true });
    const title = godMode ? "🔥 节假日好价 + 破格神价（请4-5天也超值）" : "📅 法定节假日好价（请假 ≤ 3 天）";
    return `${title}\n${formatDeals(deals, 8)}`;
  } catch (err) {
    return `读取云端快照失败：${err?.message ?? err}`;
  }
}

export async function runDigest(_args, cmdCtx) {
  const svc = service(cmdCtx);
  try {
    const d = await svc.digest();
    return d.markdown + (d._stale ? "\n\n⚠️ 云端不可达，以上为本地缓存日报。" : "");
  } catch (err) {
    return `日报拉取失败：${err?.message ?? err}\n请确认 pagesBaseUrl 配置与云端已发布。`;
  }
}