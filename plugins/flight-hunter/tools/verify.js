const { createService } = await import("../lib/service.js?v=mxhbyfn7");

export const name = "verify";
export const description =
  "对单条航线做 SWR 实时验价（同一航线 5 分钟内合并重复请求，防刷防封）。传 dealId（来自 latest 快照）或 legs 航段列表。";
export const parameters = {
  type: "object",
  properties: {
    dealId: { type: "string", description: "快照中的 deal id，如 PVG-NRT-2026-12-18-2026-12-21-rt" },
    legs: {
      type: "array",
      items: {
        type: "object",
        properties: { date: { type: "string" }, from: { type: "string" }, to: { type: "string" } },
        required: ["date", "from", "to"],
      },
    },
  },
};
export const sessionPermission = { kind: "external_side_effect" };

export async function execute(input, toolCtx) {
  const svc = createService(toolCtx);
  try {
    const result = await svc.verify({ dealId: input?.dealId, legs: input?.legs });
    return JSON.stringify({ cached: result.cached, merged: result.merged, verifiedAt: result.verifiedAt, rpcUsed: result.rpcUsed, deals: result.deals.slice(0, 5) }, null, 1);
  } catch (err) {
    return `验价失败：${err?.message ?? err}`;
  }
}