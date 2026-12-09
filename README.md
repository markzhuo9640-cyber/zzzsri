# ✈️ Flight Hunter — 特价机票平台

**100% 免费开源 · 纯 TypeScript/Node.js 单栈 · 零本地后台常驻**

上海出发（PVG 浦东 / SHA 虹桥）→ 中国大陆全国 + 全球（国内 / 日韩港澳台 / 东南亚 / 澳新 / 欧美 5 大区）。
云端 GitHub Actions 定时抓取推送 + 本地 OpenHanako 插件即时查票，覆盖单程 / 往返 / 多程 / 开口程 / 亚洲枢纽分段拼票。

## 两大场景

- **🎒 零请假周末特种兵**：去程周五 18:00–23:59 起飞（可放宽周六 08:00 前）；返程周日 14:00 后或周一 07:30 前落地上海，不影响周一上班。
- **📅 法定节假日拼假**：内置 2027 节假日日历（预估版 + JSON 扩展）。常规请假 ≤3 天；含税价低于近 30 天均价 45%+ 或跌破大区神价线时，自动解锁请 4–5 天破格方案，标注「请X休Y」。

## 架构

```
packages/core        共享引擎：Google Flights RPC(fast-flights-ts) + Aviasales 缓存矩阵
                     + 代理适配 + 令牌桶限流 + 429 熔断 + 周末卡点 + 拼假引擎 + 多程组合 + 评分/日报/清理
apps/cloud-runner    三级漏斗抓取(≤60 RPC) + 30天压缩 + 4板块日报 + 6渠道推送 + orphan 发布
apps/pwa-web         零框架静态 PWA 看板（GitHub Pages 免费 HTTPS，可加主屏幕）
plugins/flight-hunter OpenHanako 本地插件（full-access，零后台，5MB 惰性缓存）
```

## 防封控硬约束

三级漏斗 + 每日 RPC 硬配额（全量 ≤60 / 增量 ≤20），并发 ≤2，请求间 1.5–3.5s 随机抖动；
429/403/CAPTCHA 立即熔断零重试，保留上次快照保证日报绝不开天窗。

## 快速开始

详见 **[docs/SETUP.md](docs/SETUP.md)**（傻瓜式部署指南）与 **[docs/DESIGN.md](docs/DESIGN.md)**（架构与数据契约）。

```bash
npm install
npm test                              # 147 个单元测试
node scripts/build-plugin.mjs         # 构建插件
node scripts/package-plugin.mjs       # 打包插件 zip
```

- 云端：推代码到 GitHub → 配 Secrets → 启用 Pages → 跑一次 workflow。每天 06:00/17:30 自动抓取，08:00 前推送日报。
- 本地：HanaAgent 装插件 zip → 开「允许全权插件」→ 填 `pagesBaseUrl` → `/flight 上海-东京 12/18-12/21`。

## 技术栈

Node 22 · TypeScript · Hono · Vite · Vitest · esbuild · undici · fast-flights-ts · socks
**严禁** Python / 无头浏览器 / 已关停的 Amadeus Self-Service / 国内 OTA 暴力爬虫。

## License

MIT