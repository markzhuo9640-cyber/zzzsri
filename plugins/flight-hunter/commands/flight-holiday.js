const { runHoliday } = await import("../lib/command-lib.js?v=mxhbyfn7");

export const name = "flight-holiday";
export const description = "法定节假日拼假好价（默认请≤3天；加「破格」看请4-5天神价）";
export const usage = "/flight-holiday [破格]";
export const permission = "owner";
export const scope = "session";

export async function execute(args, cmdCtx) {
  return runHoliday(args, cmdCtx);
}

export async function handler(ctx) {
  return { reply: await runHoliday(ctx.args ?? "", ctx) };
}