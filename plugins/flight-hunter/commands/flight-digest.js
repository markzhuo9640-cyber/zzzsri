const { runDigest } = await import("../lib/command-lib.js?v=mxhbyfn7");

export const name = "flight-digest";
export const description = "读取云端每日机票日报（4 板块 + PWA 直达链接）";
export const usage = "/flight-digest";
export const permission = "owner";
export const scope = "session";

export async function execute(args, cmdCtx) {
  return runDigest(args, cmdCtx);
}

export async function handler(ctx) {
  return { reply: await runDigest(ctx.args ?? "", ctx) };
}