const { createService } = await import("../lib/service.js?v=mxgb7vz4");

export const name = "digest";
export const description = "读取云端每日机票日报（本周末说走就走 / 节假日请≤3天 / 破格神价 / 多程开口程捡漏 + PWA 链接）";
export const parameters = { type: "object", properties: {} };
export const sessionPermission = { readOnly: true };

export async function execute(_input, toolCtx) {
  const svc = createService(toolCtx);
  try {
    const d = await svc.digest();
    return d.markdown + (d._stale ? "\n\n⚠️ 云端不可达，以上为本地缓存日报。" : "");
  } catch (err) {
    return `日报拉取失败：${err?.message ?? err}`;
  }
}