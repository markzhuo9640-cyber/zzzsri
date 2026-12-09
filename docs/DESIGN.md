# flight-hunter 架构设计（阶段 1 交付）

> 勘察基准：`D:/cindy-program/openhanako`（github.com/liliMozi/openhanako，HEAD `9a6cabf`，2026-10-11，repo 版本 0.450.0）
> 本机已安装 HanaAgent 1.6.60-beta（`%LOCALAPPDATA%\Programs\HanaAgent`，HANA_HOME = `C:\Users\hai.zhuo\.hanako`）
> 已通读：`PLUGINS.md`（全文）、`skills2set/hana-plugin-creator/SKILL.md`（全文）、`examples/plugins/sdk-showcase`、`plugins/jimeng-cli`

---

## 0. 勘察结论与事实核验

### 0.1 openhanako 插件规范要点（直接影响本项目设计）

| 规范事实 | 对 flight-hunter 的约束 |
|---|---|
| 插件目录：`manifest.json` + `tools/` `skills/` `commands/` `routes/` `assets/` `index.js` | 采用标准目录；`routes/`、`assets/` 面板需 `trust: "full-access"` |
| full-access 需用户在 设置→插件 开启"允许全权插件"开关，否则**完全不加载** | 安装指南必须包含此步骤 |
| routes 自动挂载 `/api/plugins/flight-hunter/*`，三种写法（工厂函数 / 静态 Hono / register） | 采用写法 A 工厂函数 `export default function (app, ctx)` |
| 外部数据新规范：`ctx.network.fetch()` + manifest `capabilities: ["network.fetch"]` + `network.allowedHosts`（默认仅 GET、仅 HTTPS） | GitHub Pages / Travelpayouts 走 `ctx.network.fetch`；POST 方法需显式声明 |
| `fast-flights-ts` 这类第三方库内部自带 fetch，无法注入 `ctx.network.fetch` | Google RPC 走库自身 fetch + 我们 core 的**定向 fetch 包装**（见 0.3），域名仍在 allowedHosts 声明 |
| 密钥必须放 configuration schema（`sensitive: true`），严禁进 `assets/` | `proxyUrl` / `travelpayoutsToken` / `webhookUrl` 全部 sensitive |
| 插件私有数据目录 `ctx.dataDir` = `${HANA_HOME}/plugin-data/flight-hunter/`，可用 raw fs | 本地缓存唯一落盘点；5 MB LRU 惰性清理 |
| `activationEvents` 支持 `onToolCall` / `onPageOpen` 等按需激活 | 声明 `["onToolCall", "onPageOpen"]`，**不写 index.js 定时任务**，零后台常驻 |
| commands：`export name/description/execute(args, cmdCtx)`，一个文件一个命令 | `/flight` `/flight-weekend` `/flight-holiday` `/flight-digest` = 4 个文件共享 lib |
| tools：`execute(input, toolCtx)`，需声明 `sessionPermission` | 查票工具 `kind: "external_side_effect"`（外网实时查询），读缓存 `readOnly: true` |
| 面板：`contributes.page` + `assets/` 静态资源，浏览器端用 `hana.api.fetch()` / `hana.assets.url()`，禁止硬编码 `/api/plugins/...` | 面板为编译后轻量静态资源；深链跳转声明 `ui.hostCapabilities: ["external.open"]` |
| dev loop：`plugin.dev.install / reload / invokeTool / diagnostics`（需用户开启 Agent 插件开发工具） | 阶段 5/6 用 dev loop 调试，不污染正式插件目录 |
| 宿主 Node engines `>=24.12 <25`，插件代码为 ESM | 插件产物用纯 ESM JS；core 以 Node 22 为目标编译，兼容 24 |

### 0.2 依赖真实性核验（2026-11-19 实测）

| 依赖 | 结论 |
|---|---|
| `fast-flights-ts`（decocms） | ✅ npm 最新 **4.1.0**，MIT，**零运行时依赖**（`node-libcurl` 仅 optional），ESM+CJS 双输出，~21KB。API：`createQuery({flights, trip, seat, passengers, currency, max_stops})` + `getFlights(query, {timeout, maxRetries, retryDelay, signal, proxy})`；错误类 `HttpError(status)` / `CaptchaError` / `TimeoutError` / `ParseError`。原生支持 one-way / round-trip / multi-city，返回精确起降时刻（`SimpleDatetime`）与分钟级 duration |
| ⚠️ 其 `proxy` 选项 | **仅 HTML 回退路径经 optional `node-libcurl`（原生库）生效**；默认 RPC 路径用全局 `fetch()`，不吃 proxy 参数 → 必须由我们 core 实现代理层（见 0.3），不引入 node-libcurl |
| `min-prices.aviasales.ru/calendar_preload` | ❌ 实测返回 HTML 页面（非 JSON），**弃用** |
| `api.travelpayouts.com/aviasales/v3/prices_for_dates` | ✅ 可达，无 token 返回 401（预期）。免费注册 Travelpayouts 获取 token 后可用，返回 JSON 低价矩阵。**修正**：该接口按 origin-destination 对查询，"1 次请求扫多目的地"不成立；粗筛改为 N 次轻量缓存 API 调用（HTTP 缓存接口，**不计入 60 次 Google RPC 配额**） |
| Amadeus Self-Service | 已永久关停，按需求**不集成** |
| 2027 法定节假日调休 | ⚠️ 国务院 2027 年安排尚未公布（惯例上年底公布）。预置数据 = 法定节日日期 + 周末拼合的**预估版**，JSON 中标记 `"estimated": true`，支持 `holidays-2027.override.json` 一键覆盖 |
| ⚠️ 修正 4：RPC 只回首段行程（阶段 2 实测） | `GetShoppingResults` 对往返/多程仅返回**第一段行程的精确时刻 + 全程总价**（后续段需 Google 网页交互式选择）。方案：`searchWithCompleteTimes()` 保留权威全程总价，对缺失段各补一次单程 RPC 取当日最便宜航班时刻作**参考时刻**（`timesReference: true`，真实票面时刻以比价深链为准）；每个唯一缺失段计 1 次配额，跨 deal 缓存复用 |
| ⚠️ 修正 5：间歇性 ErrorResponse（阶段 2 实测） | Google 会概率性返回 HTTP 200 + `ErrorResponse`（表现为 ParseError），重试即愈。方案：**有限软重试**（默认 3 次，参考时刻查询 4 次且停顿加倍），每次 HTTP 尝试都计配额；429/403/Captcha 仍**零重试立即熔断** |
| ⚠️ 修正 6：部分往返航线 RPC 无票价（阶段 3 实测） | 某些航线（如 PVG-PEK）往返查询返回 price=0 的行程。方案：引擎层**过滤零价行程**；神价判定对 total<=0 免疫；漏斗层往返无价时自动降级为**双单程拼票**（split-ticket，诚实求和价，额外 2 次配额） |
| ⚠️ 修正 7：宿主插件加载器特性（阶段 5 实测） | ① esbuild ESM bundle 内 CJS 依赖需 `createRequire` banner；② 宿主 `freshImport` 只对顶层文件加缓存破坏 query，**静态依赖图仍走模块缓存** → 所有 lib 引用改为带 `?v=<buildId>` 的动态 import（构建时盖章，同构建内稳定不泄漏）；③ 当前宿主 slash 命令走 `handler(fullCtx)→{reply}` 契约（30s 超时），`execute` 为 palette 兼容路径，两者同时导出；④ `contributes.page` 在新宿主标记为 legacy（仍可加载），未来可迁 `contributes.cards` |

### 0.3 代理层设计（关键修正）

`fast-flights-ts` RPC 内部调用全局 `fetch()`。为不污染 HanaAgent 宿主进程的全局网络：

- **不做** `setGlobalDispatcher` 全局替换（宿主其他请求会被误代理）。
- core 实现 `installScopedFetch(proxyUrl)`：**包装** `globalThis.fetch`，仅当 URL 主机命中 Google Flights 域名（`www.google.com` 等）时改用 `undici.fetch(url, { dispatcher })`，其余请求原样透传原 fetch。卸载时还原。
  - `http://` / `https://` 代理 → `undici.ProxyAgent`
  - `socks5://` 代理 → `undici.Agent` + 自定义 `connect`（`socks` 库纯 JS 隧道，无原生依赖）
- 云端 GitHub Actions 直连（无代理）；本地插件按 `proxyUrl` 配置启用。
- 防 Consent 拦截：包装层对 Google 请求补 `Cookie: CONSENT=YES+cb.20210328-17-p0.en+FX+419; SOCS=CAI` 与常规浏览器 UA/Referer（库已带部分头，包装层兜底）。
- 云端与插件复用同一 core 实现；插件内以 esbuild 将 core + fast-flights-ts + undici + socks 打成单文件 ESM bundle（安装时零 npm install）。

### 0.4 本机环境缺口（阶段 2 前置）

- 本机 PATH 无 `node` / `npm` / `git`。
- Git 可用 HanaAgent 内置：`%LOCALAPPDATA%\Programs\HanaAgent\resources\git\cmd\git.exe`（2.55.0，已用其克隆 openhanako）。
- 阶段 2 开始时下载 **Node 22 LTS 便携版 zip**（nodejs.org 官方 dist，免安装免管理员）解压到 `D:\cindy-program\tools\node-22\`，仅本项目使用，不改动系统。

---

## 1. Monorepo 目录树

位置：`D:/cindy-program/flight-hunter`（与 openhanako 克隆并列；插件安装时复制/dev-loop 到 HANA_HOME）

```text
flight-hunter/
├── package.json                      # npm workspaces: packages/*, apps/*；Node 22；type: module
├── tsconfig.base.json
├── vitest.config.ts
├── .github/
│   └── workflows/
│       └── flight-hunter.yml         # 3 个 cron + workflow_dispatch；gh-pages orphan 发布
├── docs/
│   ├── DESIGN.md                     # 本文档
│   └── SETUP.md                      # 阶段 6：Secrets 配置 + 插件安装傻瓜指南
├── packages/
│   └── core/                         # 共享核心（云端与插件复用，纯 TS，无框架依赖）
│       ├── package.json              # deps: fast-flights-ts, undici, socks（均纯 JS）
│       └── src/
│           ├── index.ts
│           ├── types.ts              # §2 数据契约的 TS 类型（单一事实来源）
│           ├── cities.ts             # 国内 20 城 + 国际 30 城优先池 + 长尾星期轮巡表 + 5 大区映射
│           ├── proxy.ts              # installScopedFetch：ProxyAgent / SOCKS5 隧道 / Consent 头
│           ├── rate-limiter.ts       # 令牌桶 + 1.5–3.5s 随机 jitter + 并发闸（<=2）
│           ├── circuit-breaker.ts    # 429/403/Captcha 立即熔断；保留上次快照；熔断状态持久化
│           ├── google-flights.ts     # fast-flights-ts 封装：createQuery/getFlights → 统一 Deal 结构
│           ├── aviasales.ts          # Travelpayouts prices_for_dates/cheap 适配器（token 可空→降级）
│           ├── weekend-filter.ts     # 周五 18:00–23:59（可放宽周六 08:00 前）去程；周日 14:00 后/周一 07:30 前落地 PVG/SHA
│           ├── holiday-pto.ts        # 拼假引擎：pto_days/总连休/请X休Y/节省金额；常规<=3 与破格 4–5 两档
│           ├── multi-city.ts         # 开口程 + 亚洲枢纽分段拼票（HKG/ICN/NRT/SIN/BKK），中转>=150min 硬过滤
│           ├── scoring.ts            # 30 天均价折扣率、大区神价线、综合评分排序
│           ├── deeplinks.ts          # 携程/去哪儿/春秋/Skyscanner/Google Flights 一键比价深链
│           ├── digest.ts             # 4 板块 Markdown 日报生成（云端推送与本地 /flight-digest 复用）
│           ├── storage.ts            # 过期航班硬删除、history_30d 压缩、日报 7 天保留（云端用）
│           └── data/
│               ├── holidays-2027.json        # 预置（estimated 标记）
│               ├── holidays-2027.override.json.example
│               └── god-price-lines.json      # 5 大区绝对神价线（可配置覆盖）
├── apps/
│   ├── cloud-runner/                 # GitHub Actions 内运行，非常驻
│   │   ├── package.json
│   │   └── src/
│   │       ├── funnel.ts             # 三级漏斗：缓存粗筛 → 本地窗口/基线过滤 → RPC 精查（<=60 次）
│   │       ├── run-full.ts           # 每日 22:00 UTC 全量
│   │       ├── run-incremental.ts    # 每日 09:30 UTC 轻量（本周末 + 临近节假日）
│   │       ├── push.ts               # 企业微信/飞书/钉钉/PushPlus/Resend/SMTP，Secrets 按需启用
│   │       └── publish.ts            # gh-pages orphan 单提交强制覆盖（force_orphan）
│   └── pwa-web/                      # 静态 PWA，GitHub Pages 托管
│       ├── package.json              # vite 构建，零运行时框架（原生 TS + 内联 SVG 折线图）
│       ├── index.html
│       ├── public/
│       │   ├── manifest.webmanifest
│       │   ├── sw.js                 # latest.json network-first + 静态 cache-first
│       │   └── icons/
│       └── src/
│           ├── main.ts               # 首屏直读 latest.json；"云端更新于 X 分钟前"
│           ├── filters.ts            # 本周末可飞 / 请<=3天 / 请4-5天破格 / 5 大区
│           └── chart.ts              # 30 天趋势折线（读 history_30d.json，内联 SVG）
└── plugins/
    └── flight-hunter/                # OpenHanako 插件（安装产物 = 本目录，零 npm install）
        ├── manifest.json             # trust: full-access；network.allowedHosts；sensitive 配置
        ├── routes/
        │   ├── api.js                # GET /latest · POST /search · POST /verify · POST /cleanup
        │   └── page.js               # GET /dashboard 面板 shell（引用 assets/）
        ├── commands/
        │   ├── flight.js             # /flight
        │   ├── flight-weekend.js     # /flight-weekend
        │   ├── flight-holiday.js     # /flight-holiday
        │   └── flight-digest.js      # /flight-digest
        ├── tools/
        │   ├── search.js             # Agent 结构化实时查票（external_side_effect）
        │   ├── latest.js             # 读云端快照（readOnly）
        │   ├── verify.js             # SWR 验价（external_side_effect）
        │   └── digest.js             # 日报（readOnly）
        ├── skills/
        │   └── flight-hunter/
        │       └── SKILL.md          # 自然语言 → 结构化调用教学
        ├── lib/
        │   ├── core.bundle.mjs       # esbuild 产物：core + fast-flights-ts + undici + socks
        │   ├── cache.js              # dataDir 内 5MB LRU + 24h TTL 惰性清理（无定时器）
        │   └── swr.js                # verify 5 分钟合并去重（in-flight Map + 时间戳）
        ├── assets/                   # 编译后面板静态资源（无密钥、无运行时数据）
        └── README.md
```

---

## 2. JSON 数据契约（schemaVersion: 1）

### 2.1 `latest.json`（gh-pages 根，PWA 首屏 + 插件 /latest）

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": "2026-11-20T06:12:33+08:00",
  "run": {
    "mode": "full",                       // full | incremental
    "runId": "github-actions-1234567890",
    "rpcUsed": 57, "rpcBudget": 60,
    "breaker": { "tripped": false, "trippedRoutes": [], "note": "" }
  },
  "origins": ["PVG", "SHA"],
  "deals": [
    {
      "id": "PVG-NRT-20261218-20261221-rt",   // 稳定键：origin-dest-去程日-返程日-类型
      "region": "jp_kr_hk_mo_tw",             // domestic | jp_kr_hk_mo_tw | sea | anz | eu_us
      "tripType": "round-trip",               // one-way | round-trip | multi-city | open-jaw | split-ticket
      "origin": "PVG",
      "destination": "NRT",
      "destinationCity": "东京",
      "legs": [
        {
          "date": "2026-12-18", "from": "PVG", "to": "NRT",
          "depart": "18:25", "arrive": "22:10",
          "airline": "9C", "flightNo": "9C8515", "stops": 0,
          "durationMin": 165
        }
      ],
      "price": { "total": 1280, "currency": "CNY", "taxIncluded": true },
      "baseline": {
        "avg30d": 2100, "discountPct": 39,      // (avg30d-total)/avg30d*100
        "isGodPrice": false, "godLine": 1500,   // 大区绝对神价线
        "godTrigger": null                      // "discount>=45" | "below-line" | null
      },
      "window": { "kind": "weekend", "holidayId": null },  // weekend | holiday | god-exception
      "pto": { "days": 0, "totalDaysOff": 3, "label": "请0休3" },
      "score": 87,
      "source": "google-rpc",                   // google-rpc | aviasales-cache
      "verifiedAt": "2026-11-20T06:10:00+08:00",
      "stale": false,                           // 熔断时沿用旧快照 → true，日报页脚标注
      "links": {
        "google": "https://www.google.com/travel/flights?q=...",
        "ctrip": "https://flights.ctrip.com/online/list/oneway-sha-nrt?depdate=...",
        "qunar": "https://flight.qunar.com/site/oneway_list.htm?...",
        "skyscanner": "https://www.skyscanner.net/transport/flights/sha/nrt/...",
        "spring": "https://www.ch.com/..."      // 仅国内廉航候选时出现
      }
    }
  ],
  "summary": { "total": 132, "byRegion": { "domestic": 40, "...": 0 }, "godPriceCount": 3 }
}
```

体积控制：deals 上限 ~300 条（评分截断），单文件 < 400 KB。

### 2.2 `history_30d.json`（每航线每日最低价摘要，仅保留 30 天）

```jsonc
{
  "schemaVersion": 1,
  "updatedAt": "2026-11-20T06:12:33+08:00",
  "routes": {
    "PVG-NRT": {
      "region": "jp_kr_hk_mo_tw",
      "days": { "2026-10-22": 1850, "2026-10-23": 1820 }   // <=30 个键，滚动裁剪
    }
  }
}
```

~100 航线 × 30 天 ≈ 100–200 KB。`avg30d` 由 `days` 均值现算，不冗余存储。

### 2.3 `digest_latest.json`（每日 07:30 UTC 推送读取；历史仅留 7 天 `digest_YYYY-MM-DD.json`）

```jsonc
{
  "schemaVersion": 1,
  "date": "2026-11-20",
  "generatedAt": "2026-11-20T06:12:33+08:00",
  "pwaUrl": "https://<owner>.github.io/flight-hunter/",
  "sections": {
    "weekend":    [ /* 精简 deal（同 2.1 字段子集） */ ],
    "holiday3":   [ ],
    "godPrice":   [ ],
    "multiCity":  [ ]
  },
  "markdown": "## ✈️ 特价机票日报 2026-11-20\n...",   // core/digest.ts 渲染，推送模块直接取用
  "footer": { "staleRoutes": [], "breakerNote": "" }
}
```

### 2.4 `holidays-2027.json`（core 内置，可 override）

```jsonc
{
  "year": 2027,
  "estimated": true,                     // 官方调休公布后经 override 置 false
  "days": {
    "2027-01-01": { "type": "holiday", "name": "元旦" },
    "2027-01-02": { "type": "weekend" },
    "2027-02-06": { "type": "holiday", "name": "春节" },
    "2027-02-07": { "type": "workday-adjusted", "name": "春节调休补班" }
    // type: holiday | weekend | workday | workday-adjusted
  },
  "festivals": [
    { "id": "newyear-2027", "name": "元旦", "start": "2027-01-01", "end": "2027-01-03" }
  ]
}
```

拼假算法：对每个候选 (出发日, 返程日)，统计区间内 `workday | workday-adjusted` 天数 = `pto_days`；
总连休 = 区间自然日数；`label = 请{pto_days}休{totalDaysOff}`。
常规档 `pto_days <= 3`；神价触发（折扣 >= 45% 或低于大区神价线）时放宽至 `pto_days <= 5`，窗口 kind = `god-exception`。

### 2.5 插件配置 schema（manifest `contributes.configuration`）

| key | 类型 | 默认 | sensitive |
|---|---|---|---|
| `pagesBaseUrl` | string | `https://<owner>.github.io/flight-hunter` | 否 |
| `proxyUrl` | string | `""`（直连） | ✅ |
| `travelpayoutsToken` | string | `""` | ✅ |
| `webhookUrl` | string | `""`（本地测试推送用） | ✅ |
| `weekendRelaxedSaturday` | boolean | `false`（放宽至周六 08:00 前） | 否 |
| `godPriceLines` | object | 5 大区默认神价线 | 否 |
| `cacheMaxMB` | number | `5` | 否 |
| `cacheTtlHours` | number | `24` | 否 |

---

## 3. 插件接口设计（挂载于 `/api/plugins/flight-hunter/*`）

### 3.1 routes/api.js（工厂函数写法）

| 接口 | 行为 | 防刷/缓存 |
|---|---|---|
| `GET /latest` | `ctx.network.fetch(pagesBaseUrl + "/latest.json", { cacheTtlMs })` → 写 `dataDir/cache/latest.json`；失败回退本地缓存并标 `stale` | ETag/If-None-Match 条件请求；本地短时缓存 60s，秒开 |
| `POST /search` | body: `{ tripType, legs: [{date, from, to}], passengers?, currency?, maxStops? }` → core bundle 直调 fast-flights-ts（按配置走代理）→ 统一 Deal[] + 周末/拼假标注 | 令牌桶（本地 6 次/分钟）+ 并发 <=2 + jitter；结果写查询缓存（24h TTL） |
| `POST /verify` | body: `{ dealId }` 或 `{ legs }` → SWR：5 分钟内命中缓存直接返回 `cached:true`；否则 RPC 验价更新 | in-flight Map 合并同航线并发请求；5 分钟去重窗 |
| `POST /cleanup` | 立即执行惰性清理（>24h 缓存、过期航班、LRU 裁剪至 5MB） | 返回 `{ bytesBefore, bytesAfter, removedFiles, limitBytes }` |
| `GET /dashboard` | 面板 shell HTML（读 `hana-theme`/`hana-css` 参数，引用官方 assets 路径） | 页面内用 `hana.api.fetch('latest')` 等取数 |

所有 route 入口先触发 `cache.lazyCleanup()`（无定时器，纯惰性）。

### 3.2 commands（4 文件共享 lib）

| 命令 | 参数示例 | 行为 |
|---|---|---|
| `/flight` | `上海-东京 12/18-12/21 往返` | 解析 → /search 同逻辑 → 文本表格 + 深链 |
| `/flight-weekend` | `[下周末]` | 读 latest.json 过滤 weekend 窗口 |
| `/flight-holiday` | `[春节] [<=3]` | 过滤 holiday/god-exception，展示请X休Y |
| `/flight-digest` | | 拉 digest_latest.json，输出 4 板块 Markdown + PWA 链接 |

### 3.3 tools（Agent 调用，自动前缀 `flight-hunter_`）

- `search`（`sessionPermission: { kind: "external_side_effect" }`）— SKILL.md 教 Agent 把自然语言转 legs 结构
- `latest` / `digest`（`readOnly: true`）
- `verify`（`external_side_effect`）

### 3.4 manifest.json 要点

```jsonc
{
  "manifestVersion": 1,
  "id": "flight-hunter",
  "name": "Flight Hunter 特价机票",
  "version": "1.0.0",
  "minAppVersion": "0.450.0",
  "trust": "full-access",
  "activationEvents": ["onToolCall", "onPageOpen"],
  "capabilities": ["network.fetch"],
  "network": {
    "allowedHosts": [
      "<owner>.github.io",          // 云端快照（部署时替换）
      "www.google.com",             // Google Flights RPC（库内 fetch，声明兜底）
      "api.travelpayouts.com"       // 缓存矩阵
    ],
    "methods": ["GET", "POST"],
    "defaultTimeoutMs": 15000,
    "maxResponseBytes": 4194304
  },
  "ui": { "hostCapabilities": ["external.open"] },
  "contributes": {
    "configuration": { /* §2.5 */ },
    "page": { "title": { "zh": "特价机票", "en": "Flight Hunter" }, "route": "/dashboard", "icon": "<svg .../>" }
  }
}
```

### 3.5 本地零负担保证

- 无 `index.js`、无 `task:schedule`、无 setInterval → 开关机/休眠零补跑。
- 全部缓存仅落 `plugin-data/flight-hunter/`；每次加载/查询惰性清理：删 >24h 查询缓存与 `departure_date < 今天` 的过期航班；总量 >5MB 按 LRU（atime/mtime 索引文件）裁剪。

---

## 4. 云端流水线设计

### 4.1 三级漏斗（run-full，每日 22:00 UTC ≈ 北京 06:00）

1. **粗筛**：Travelpayouts 缓存矩阵（优先池 50 城 + 长尾星期轮巡；轻量 HTTP，不计 RPC 配额）；无 token 时降级为纯优先池轮巡。
2. **本地过滤**：周末窗 / 节假日拼假窗（holiday-pto）+ 30 天基线评分 → Top 候选（<=60）。
3. **RPC 精查**：fast-flights-ts，硬配额 **<=60 次/运行**，并发 **<=2**，请求间 **1.5–3.5s jitter**；多程/开口程组合器对枢纽拼票候选做分段精查（同样计入配额）。
4. **熔断**：429/403/CaptchaError → 该航线立即熔断、不重试（maxRetries: 0），保留上次快照标 `stale`，日报页脚注明"部分航线使用缓存"。

### 4.2 清理与发布（仓库永久 <5MB）

- 每次构建硬删 `departure_date < 今天` 的 deals；history 只留 30 天；digest 只留 7 天。
- `gh-pages` 用 **orphan 单提交强制覆盖**（`git checkout --orphan` → 单 commit → `push --force`），无历史累积。
- PWA 静态资源与数据同分支发布；`Cache-Control` 由 SW 策略兜底。

### 4.3 workflows/flight-hunter.yml

| cron (UTC) | 北京时间 | 任务 |
|---|---|---|
| `0 22 * * *` | 06:00 | run-full → 清理 → orphan 发布 gh-pages |
| `30 23 * * *` | 07:30 | 读 digest_latest.json → 多渠道推送（08:00 前送达） |
| `30 9 * * *` | 17:30 | run-incremental（本周末 + 临近节假日，RPC <=20 次） |

Secrets（全部按需，缺省跳过）：`TRAVELPAYOUTS_TOKEN`、`WECOM_WEBHOOK`、`FEISHU_WEBHOOK`、`DINGTALK_WEBHOOK`（+`DINGTALK_SECRET`）、`PUSHPLUS_TOKEN`、`RESEND_API_KEY`/`MAIL_TO`、`SMTP_*`、`PAGES_OWNER`。
推送模块统一 Markdown → 各渠道格式适配（飞书/钉钉富文本、企微 markdown、PushPlus/邮件 HTML）。

---

## 5. 阶段计划与验证口径

| 阶段 | 交付 | 验证 |
|---|---|---|
| 1 ✅ | 本设计 + openhanako 勘察 | PLUGINS.md/SKILL.md 通读；依赖实测 |
| 2 ✅ | packages/core（16 个源文件 + 数据） | **92 个 Vitest 单测全过**；tsc 严格模式通过；真实 RPC 冒烟 PVG→NRT 往返 15 条 deal ~800ms（含返程参考时刻） |
| 3 ✅ | cloud-runner（funnel/run-full/run-incremental/push/publish）+ workflow | **114 单测全过**；离线流水线演练（重建→4板块日报→3渠道推送载荷→orphan 发布计划）；真实 RPC 漏斗演练（1140 候选→配额内精选→真实含税价 deal）；YAML 语法验证 |
| 4 ✅ | pwa-web（零框架 Vite + 原生 TS + 内联 SVG） | **129 单测全过**；构建产物 JS gzip 4.1KB；preview/dev 双模式 HTTP 验证全 200；合并发布计划 12 文件 38.8KB；图标纯 Node 生成 |
| 5 ✅ | plugins/flight-hunter（manifest/routes/commands/tools/skills/lib/assets） | **147 单测全过**；真实宿主安装验证：loaded+activated、4 工具 + 4 slash 命令注册、/health /cleanup /search /dashboard/assets 全通、宿主内真实 RPC 查票 12 条 deal |
| 6 ✅ | Vitest 全量 + SETUP.md + README + 插件 zip | **147 单测全过**；真实 60/60 配额全量漏斗（57 deal）；云端→静态托管→插件闭环实测（/latest 57、/weekend 5、/verify 真实 RPC、/cleanup 160KB/5MB）；6 渠道推送 + orphan 发布演练 |

每阶段完成后汇报并等待确认再进入下一阶段。