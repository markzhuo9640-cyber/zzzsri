const { createService } = await import("../lib/service.js?v=mxhbyfn7");

export const name = "search";
export const description =
  "实时查询上海(PVG/SHA)出发的特价机票（Google Flights RPC，含税价+精确起降时刻+请假方案）。支持单程/往返/多程/开口程。legs 示例：[{date:'2026-12-18',from:'PVG',to:'NRT'},{date:'2026-12-21',from:'NRT',to:'PVG'}]";
export const parameters = {
  type: "object",
  properties: {
    tripType: { type: "string", enum: ["one-way", "round-trip", "multi-city", "open-jaw"], description: "行程类型，默认按 legs 数量推断" },
    legs: {
      type: "array",
      description: "航段列表，日期 YYYY-MM-DD，机场为 IATA 三字码",
      items: {
        type: "object",
        properties: {
          date: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
        },
        required: ["date", "from", "to"],
      },
    },
    currency: { type: "string", description: "货币，默认 CNY" },
    maxStops: { type: "number", description: "最大中转次数，0=仅直飞" },
  },
  required: ["legs"],
};
export const sessionPermission = { kind: "external_side_effect" };

export async function execute(input, toolCtx) {
  const svc = createService(toolCtx);
  const legs = input?.legs;
  if (!Array.isArray(legs) || legs.length === 0) return "参数错误：legs 必填";
  const tripType = input.tripType ?? (legs.length === 1 ? "one-way" : legs[0].from === legs[legs.length - 1].to && legs.length === 2 ? "round-trip" : "multi-city");
  try {
    const result = await svc.search({ tripType, legs, currency: input.currency, maxStops: input.maxStops ?? null });
    return JSON.stringify({ rpcUsed: result.rpcUsed, deals: result.deals.slice(0, 8) }, null, 1);
  } catch (err) {
    return `查询失败：${err?.message ?? err}`;
  }
}