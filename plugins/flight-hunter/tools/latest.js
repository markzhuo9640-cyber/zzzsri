const { createService } = await import("../lib/service.js?v=mxgb7vz4");

export const name = "latest";
export const description =
  "读取云端最新特价机票快照（GitHub Pages，秒开缓存）。可按窗口过滤：weekend=周末特种兵 / holiday3=节假日请≤3天 / god=破格神价；可按大区过滤：domestic/jp_kr_hk_mo_tw/sea/anz/eu_us";
export const parameters = {
  type: "object",
  properties: {
    window: { type: "string", enum: ["all", "weekend", "holiday3", "god"], description: "窗口筛选，默认 all" },
    region: { type: "string", enum: ["all", "domestic", "jp_kr_hk_mo_tw", "sea", "anz", "eu_us"], description: "大区筛选，默认 all" },
    limit: { type: "number", description: "返回条数上限，默认 10" },
  },
};
export const sessionPermission = { readOnly: true };

export async function execute(input, toolCtx) {
  const svc = createService(toolCtx);
  try {
    const { snapshot, cache } = await svc.getLatest();
    let deals = snapshot.deals ?? [];
    const w = input?.window ?? "all";
    if (w === "weekend") deals = deals.filter((d) => d.window.kind === "weekend");
    if (w === "holiday3") deals = deals.filter((d) => d.window.kind === "holiday" && d.pto.days <= 3);
    if (w === "god") deals = deals.filter((d) => d.baseline.isGodPrice);
    const r = input?.region ?? "all";
    if (r !== "all") deals = deals.filter((d) => d.region === r);
    deals = deals.sort((a, b) => b.score - a.score).slice(0, input?.limit ?? 10);
    return JSON.stringify({ generatedAt: snapshot.generatedAt, cache, total: snapshot.summary?.total, deals }, null, 1);
  } catch (err) {
    return `快照读取失败：${err?.message ?? err}（请配置 pagesBaseUrl）`;
  }
}