const { runFlight } = await import("../lib/command-lib.js?v=mxhbyfn7");

export const name = "flight";
export const description = "实时查询特价机票：/flight 上海-东京 12/18-12/21（支持单程/往返/多程/开口程）";
export const usage = "/flight 上海-东京 12/18-12/21 | /flight PVG-NRT 2026-12-18 | /flight 上海-悉尼-墨尔本-上海 12/18 12/24 12/30";
export const permission = "owner";
export const scope = "session";

/** palette path (spec: execute(args, cmdCtx)) */
export async function execute(args, cmdCtx) {
  return runFlight(args, cmdCtx);
}

/** slash path on current host (handler takes precedence) */
export async function handler(ctx) {
  const reply = await runFlight(ctx.args ?? "", ctx);
  return { reply };
}