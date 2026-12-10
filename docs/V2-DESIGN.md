# Flight Hunter v2 升级设计（第 1 步：现状诊断 + Schema 升级）

> 基准：现有 v1 仓库（`packages/core` + `apps/cloud-runner` + `apps/pwa-web` + `plugins/flight-hunter`）。
> 目标：4 大升级方向（多源比价 / 捡漏排序 / 时间轴决策 / 数据健康），4 步推进。
> 本文件为 v2 唯一设计基准；schemaVersion 1 → 2。

---

## 1. 现状诊断（v1 已有什么 / 缺什么）

### 1.1 现有结构
```
packages/core/src/      types.ts(契约v1) google-flights.ts(RPC) aviasales.ts(缓存矩阵)
                        scoring.ts(评分v1) weekend-filter.ts holiday-pto.ts multi-city.ts
                        deeplinks.ts digest.ts storage.ts cities.ts proxy.ts rate-limiter.ts circuit-breaker.ts
apps/cloud-runner/src/  funnel.ts(3层漏斗) run-full/run-incremental push.ts publish.ts io.ts
apps/pwa-web/src/       main.ts filters.ts chart.ts(30天趋势) format.ts style.css
plugins/flight-hunter/  manifest routes commands tools skills lib assets
.github/workflows/      flight-hunter.yml（3 cron；Secrets: TRAVELPAYOUTS/PROXY/推送渠道）
```

### 1.2 缺口对照表（v2 需求 → v1 现状）
| # | v2 需求 | v1 现状 | 缺口 |
|---|---|---|---|
| 1a | SerpApi Google Travel Explore 广域源（<=8次/天） | 无 | 新增 Adapter + 月度配额守卫 + 无 Key 平滑跳过 |
| 1b | fast-flights-ts 精确验价（<=60/并发2/抖动） | ✅ 已有 | 保留，改为仅对 Top 候选验价 |
| 1c | 国内/廉航补全源（参考 ticket-monitoring / flight-monitor） | 仅城市池 RPC + 深链 | 新增国内低价日历 Adapter（温和限速+缓存+零余票诱饵剔除+风控退避） |
| 1d | 突发大促/Bug 价 RSS（SecretFlying/Fly4Free） | 无 | 新增 RSS Adapter → `promo_alerts` |
| 1e | 同航线多源合并 + 各源报价标签 + 多源最低 | 单源 `source` 字段 | 新增 `quotes[]`/`sources[]`/`multi_source_low` + 聚合层 |
| 1f | 深链含飞猪 | google/ctrip/qunar/skyscanner/spring | 增加 `fliggy` |
| 2a | deal_score 权重 50/30/20 | scoreDeal v1（50折扣+20神价+15窗口+15效率） | 新评分 v2 |
| 2b | 5 档排序 + 记住偏好 | 固定 score 降序 | 前端排序引擎 + localStorage |
| 2c | price_delta_24h / 30天史低 / 多源最低 徽章 + Sparkline | 无 delta/史低字段；趋势图仅独立面板 | 新增字段 + 卡片 Sparkline |
| 3a | 时间胶囊（全部/本周末/下周末/30天周末/7节假日）+ 数量徽标 | 仅 4 窗口芯片无计数 | 重构胶囊 + 计数 |
| 3b | 星期+精确起降+PVG/SHA 高亮 | 有时刻但星期/机场高亮弱 | 卡片信息层级重构 |
| 3c | 请假徽章三色（零请假绿/请X休Y蓝/破格橙红） | 单一 pto 徽章 | 分色徽章 |
| 3d | 组合筛选（大区/请假档/直飞/剔红眼/出发机场/预算滑块/搜索） | 仅大区+窗口 | 新增筛选维度 |
| 3e | 防过期 + 收藏(localStorage) + 仅看收藏 | 服务端防过期✅；无收藏 | 前端收藏 |
| 4a | meta.sources 各源状态面板 | run.breaker 仅 RPC | 新增 meta.sources + 健康面板 |
| 4b | 零膨胀（清过期/30天/orphan/<5MB） | ✅ 已有 | 保持 |

---

## 2. 升级后 `latest.json` Schema（schemaVersion 2）

```ts
type DealSource = "google-rpc" | "aviasales-cache" | "serpapi-explore" | "domestic-lowfare";

interface SourceQuote {          // 多源报价对比
  source: DealSource;
  price: number;
  currency: string;
  fetchedAt: string;
  deepLink?: string;
}

interface Deal {
  // ...v1 全部字段保留（id/region/tripType/origin/destination/destinationCity/legs/price/baseline/window/pto/verifiedAt/stale/links）
  schema: 2;
  deal_score: number;            // 0-100，v2 权重 50/30/20
  score: number;                 // = deal_score（兼容 v1 消费方）
  sources: DealSource[];         // 命中来源
  quotes: SourceQuote[];         // 各源报价（含全网最低）
  multi_source_low: boolean;     // 本条为多源合并后的全网最低
  price_delta_24h: number | null;// 今日最低 - 昨日最低（负=降价）
  is_30d_low: boolean;           // <= 近30天历史最低
  total_duration_min: number;    // 总耗时（排序用）
  direct: boolean;               // 全直飞
  red_eye: boolean;              // 红眼（起/降 00:00-06:00）
  links: DealLinks & { fliggy: string };
}

interface SourceStatus {         // meta.sources
  id: DealSource | "promo-rss";
  name: string;
  last_fetch_at: string | null;
  hits: number;
  tripped: boolean;              // 熔断
  degraded: boolean;             // 降级/跳过（无 Key/失败）
  quota_used?: number; quota_budget?: number;
  note?: string;
}

interface PromoAlert {           // 突发大促/Bug 价
  id: string; title: string; url: string;
  source: string;                // SecretFlying / Fly4Free ...
  published_at: string;
  matched: string[];             // Shanghai/PVG/China/Asia
  region?: Region; summary?: string;
}

interface LatestSnapshot {
  schemaVersion: 2;
  generatedAt: string;
  run: RunInfo;                  // 保留 rpcUsed/rpcBudget/breaker
  meta: { sources: SourceStatus[] };
  promo_alerts: PromoAlert[];
  origins: string[];
  deals: Deal[];
  summary: { total; byRegion; godPriceCount; multiSourceCount; low30dCount };
}
```
- `history_30d.json` 保持 v1（days 映射），前端 Sparkline 与 `price_delta_24h`/`is_30d_low` 均由它派生（服务端算 delta/史低，前端画 Sparkline），不重复存 30 天数组进 latest.json，控制体积。
- 收藏存前端 localStorage，不进 schema。

## 3. v2 评分公式（deal_score）
```
discount_component = clamp(discountPct,0,60)/60 * 50        // 历史折扣 50%
godline_component  = belowGodLine ? 30 : (isGodPrice? 15:0) // 低于大区神价线 30%
friend_component   = (direct?10:0) + (timeFriendly?10:0)    // 直飞/时段友好 20%
   timeFriendly = 去程周五18:00后或节假日首日且非红眼
deal_score = round(clamp(sum,0,100))
```

## 4. 新增 Adapter（core/src/sources/）与聚合
- `serpapi-explore.ts`：engine=google_travel_explore，按 5 大区扫 PVG/SHA 未来周末/节假日全局低价；月度配额守卫（<=250/月、<=8/天，计数持久化）；无 SERPAPI_KEY → degraded 跳过。
- `domestic-lowfare.ts`：国内低价日历（参考 ticket-monitoring 携程日历思路 + flight-monitor 起降过滤/零余票诱饵剔除）；温和限速（<=20 请求/轮、抖动、6h 缓存、风控退避、异常隔离）；可配置开关。
- `promo-rss.ts`：SecretFlying/Fly4Free 公开 RSS，零依赖解析，过滤 Shanghai/PVG/China/Asia → promo_alerts；失败降级。
- `aggregate.ts`：按 (origin,destination,departDate,returnDate) 合并多源 → 单 Deal + quotes[] + 全网最低 + multi_source_low；深链补飞猪。
- 单一源失败/429 → 该源 degraded/tripped，**绝不中断整体构建**（沿用 circuit-breaker）。

## 5. 前端 v2 功能映射（apps/pwa-web）
- 排序引擎 5 档 + localStorage 记忆；时间胶囊+计数徽标；三色请假徽章；组合筛选（大区/请假档/直飞/剔红眼/出发机场/预算滑块/即时搜索）；收藏+仅看收藏；卡片 Sparkline+↓¥/史低/神价/多源最低徽章；顶部 promo_alerts 横幅；meta.sources 健康面板（点击展开）；加载过滤过期。
- 新增纯函数模块便于单测：`sort.ts` `capsules.ts` `badges.ts` `favorites.ts` `sparkline.ts`。

## 6. Workflow / Secrets（非强制）
- 新增可选：`SERPAPI_KEY`、`DOMESTIC_LOWFARE_ENABLE`、`PROMO_RSS_ENABLE`。不配 → 对应源 degraded 跳过，零报错。
- 保留现有推送/代理 Secrets；orphan 发布与 <5MB 守卫不变。

## 7. 四步执行计划
1. ✅ 现状诊断 + Schema（本文件）。
2. 多源抓取与聚合层（4 Adapter + aggregate + 深链）。
3. 前端排序/时间轴/交互重构。
4. 单测（多源合并/神价打分/时段过滤）+ workflow 联调（零 Key 零报错）。