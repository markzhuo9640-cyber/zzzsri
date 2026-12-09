---
name: flight-hunter
description: 上海出发特价机票查询与验价。当用户想找便宜机票、周末短途旅行、节假日拼假出行、多程/开口程行程，或提到"机票/航班/特价/神价/请假旅行/周末飞"时使用。教会 Agent 把自然语言转成 flight-hunter 工具的结构化调用。
---

# Flight Hunter 查票技能

上海（PVG 浦东 / SHA 虹桥）出发，覆盖国内 / 日韩港澳台 / 东南亚 / 澳新 / 欧美。
数据双通道：**云端快照**（每日 06:00 / 17:30 GitHub Actions 抓取，`latest`/`digest` 工具秒读）与**本地实时 RPC**（`search`/`verify` 工具，按需直查 Google Flights）。

## 工具选择决策

| 用户意图 | 首选工具 | 说明 |
|---|---|---|
| "今天有什么便宜票" / "看看日报" | `flight-hunter_digest` 或 `flight-hunter_latest` | 读云端快照，零 RPC 消耗 |
| "本周末能去哪" | `flight-hunter_latest` + `window:"weekend"` | 周五18:00后出发、周日14:00后/周一07:30前落地上海 |
| "节假日请假≤3天" | `flight-hunter_latest` + `window:"holiday3"` | 神价自动解锁请4-5天（`window:"god"`） |
| 指定航线/日期实时查 | `flight-hunter_search` | 实时 RPC，返回含税价+精确时刻+请假方案 |
| "这个价还准吗" / 下单前确认 | `flight-hunter_verify` | SWR 验价，同航线 5 分钟内合并去重 |

## 自然语言 → 结构化调用

**例 1**："下个月找个请假不超过3天去日本的便宜票"
1. 先 `flight-hunter_latest` `{window:"holiday3", region:"jp_kr_hk_mo_tw"}` 看云端候选；
2. 若无合适候选，取最近节假日窗口（2027 元旦 1/1–1/3 等），构造 `flight-hunter_search`：
   `{tripType:"round-trip", legs:[{date:"2027-01-01",from:"PVG",to:"NRT"},{date:"2027-01-04",from:"NRT",to:"PVG"}]}`
3. 结果中 `pto.days <= 3` 才符合；`pto.label` 形如"请2休5"直接转述给用户。

**例 2**："查上海-悉尼-墨尔本-上海多程"
`flight-hunter_search` `{tripType:"multi-city", legs:[{date:"2026-12-18",from:"PVG",to:"SYD"},{date:"2026-12-24",from:"SYD",to:"MEL"},{date:"2026-12-30",from:"MEL",to:"PVG"}]}`
日期未指定时先问用户或给出最近周末/节假日建议。开口程（东京进大阪出）用 `tripType:"open-jaw"`。

**例 3**："这周末去广州最便宜的"
`flight-hunter_latest` `{window:"weekend", region:"domestic"}`，按 `price.total` 排序转述前 3 条。

## 结果转述规范

- 每条必报：**出发机场（PVG/SHA）、目的地、精准起降时间、含税总价、请假方案（请X休Y）**。
- `baseline.discountPct` = 低于近30天均价百分比；`baseline.isGodPrice` = 神价（🔥标注）。
- `legs[].timesReference: true` 表示返程为当日最便宜参考时刻，**提醒用户以比价页实际票面为准**。
- `stale: true` 表示风控熔断后的缓存价，需提示"价格可能已变动"。
- 附 `links.ctrip` / `links.google` 深链供用户一键比价下单（国内廉航补贴价可能更低，春秋/九元建议点携程或春秋链接复核）。

## 边界与防封

- 实时查询本地限流 6 次/分钟；单次查询 RPC ≤ 6 次。被限流时改用云端快照或稍后再试。
- 429/403 会熔断该航线 30 分钟，期间用快照缓存价，不要循环重试。
- 不要编造价格/时刻；工具无结果时如实说明并建议换日期或目的地。
- 用户配置了 `proxyUrl` 时实时查询自动走代理；未配置且直连失败会报错，提示用户在插件设置填代理。