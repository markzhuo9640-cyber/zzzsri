const { runWeekend } = await import("../lib/command-lib.js?v=mxhbyfn7");

export const name = "flight-weekend";
export const description = "周末特种兵榜单：周五18:00后出发，周日14:00后/周一07:30前落地上海";
export const usage = "/flight-weekend";
export const permission = "owner";
export const scope = "session";

export async function execute(args, cmdCtx) {
  return runWeekend(args, cmdCtx);
}

export async function handler(ctx) {
  return { reply: await runWeekend(ctx.args ?? "", ctx) };
}