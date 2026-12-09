# Flight Hunter 部署与安装指南（傻瓜式）

> 100% 免费开源 · 纯 TypeScript/Node.js · 零本地后台常驻
> 云端 GitHub Actions 自动抓取推送 + 本地 OpenHanako 即时查票
> 本指南分两部分：**A. 云端部署**（GitHub）与 **B. 本地插件安装**（HanaAgent）。两部分独立，可只做其一。

---

## 0. 你会得到什么

| 组件 | 作用 | 运行位置 |
|---|---|---|
| 云端抓取器 | 每天 06:00 / 17:30（北京时间）自动抓特价机票，算请假方案 | GitHub Actions（免费） |
| 静态 PWA 看板 | 手机随时打开看榜单、筛选、30 天趋势图，可加到主屏幕 | GitHub Pages（免费 HTTPS） |
| 每日日报推送 | 每天 08:00 前推到企业微信/飞书/钉钉/PushPlus/邮件 | GitHub Actions |
| 本地插件 | 在 HanaAgent 里 `/flight` 即时查票、验价、看日报 | 你的电脑（零后台） |

**个性化默认配置**：上海出发（PVG 浦东 + SHA 虹桥）→ 全国 + 全球（5 大区）；周末去程周五 18:00 后、返程周日 14:00 后或周一 07:30 前落地上海；节假日常规请假 ≤3 天，神价自动解锁 4–5 天。

---

## A. 云端部署（GitHub）

### A1. 创建仓库并推送代码

1. 在 GitHub 新建一个仓库，名字建议 `flight-hunter`（公开或私有均可；**私有仓库的 GitHub Pages 需 Pro**，免费用户请用公开仓库）。
2. 把本项目代码推上去（在本机 `flight-hunter` 目录）：
   ```bash
   git init
   git add .
   git commit -m "flight-hunter init"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/flight-hunter.git
   git push -u origin main
   ```
   > 本机没有 git 时，可用 HanaAgent 内置 git：`%LOCALAPPDATA%\Programs\HanaAgent\resources\git\cmd\git.exe`。

### A2. 配置 Secrets（仓库 → Settings → Secrets and variables → Actions）

**全部可选**——不填的渠道自动跳过，不填 token 则降级为优先城市池轮巡。至少建议填一个推送渠道。

| Secret 名 | 必填? | 说明 / 获取方式 |
|---|---|---|
| `TRAVELPAYOUTS_TOKEN` | 可选 | 缓存低价矩阵粗筛。免费注册 travelpayouts.com → 后台拿 API token。不填也能跑（降级） |
| `WECOM_WEBHOOK` | 可选 | 企业微信群机器人 Webhook 完整 URL |
| `FEISHU_WEBHOOK` | 可选 | 飞书自定义机器人 Webhook URL |
| `FEISHU_SECRET` | 可选 | 飞书机器人「加签」密钥（开了加签才填） |
| `DINGTALK_WEBHOOK` | 可选 | 钉钉自定义机器人 Webhook URL |
| `DINGTALK_SECRET` | 可选 | 钉钉机器人「加签」密钥 |
| `PUSHPLUS_TOKEN` | 可选 | pushplus.plus 微信扫码拿 token（推到微信） |
| `RESEND_API_KEY` | 可选 | resend.com 免费 API Key（发邮件） |
| `MAIL_TO` | 可选 | 收件邮箱（Resend/SMTP 共用） |
| `MAIL_FROM` | 可选 | Resend 发件人，默认 `Flight Hunter <onboarding@resend.dev>` |
| `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM` | 可选 | 自建 SMTP 发邮件（端口 465  implicit TLS / 587 STARTTLS） |
| `PROXY_URL` | 可选 | 云端一般直连即可；若 Actions 访问 Google 受限可填代理 |

> `GITHUB_TOKEN` 由 Actions 自动注入，**无需手动配置**（用于发布 gh-pages）。

### A3. 启用 GitHub Pages

仓库 → Settings → Pages → Build and deployment → Source 选 **Deploy from a branch** → Branch 选 `gh-pages` / `(root)` → Save。
> 首次没有 `gh-pages` 分支没关系：先手动跑一次工作流（A4），它会自动创建该分支，然后回来这里选中它。

### A4. 首次运行

仓库 → Actions → 左侧 `flight-hunter` → 右侧 **Run workflow** → mode 选 `full` → Run。
- 约 3–5 分钟跑完（60 次 RPC 配额，含 1.5–3.5s 抖动防封）。
- 成功后 `gh-pages` 分支被创建，PWA 地址即 `https://<你的用户名>.github.io/flight-hunter/`。
- 回到 A3 把 Pages 分支指到 `gh-pages`。

### A5. 自动节奏（无需干预）

| 北京时间 | UTC cron | 动作 |
|---|---|---|
| 06:00 | `0 22 * * *` | 全量抓取（≤60 RPC）→ 清理 → 发布 gh-pages |
| 07:30 | `30 23 * * *` | 读日报 → 推送（08:00 前送达） |
| 17:30 | `30 9 * * *` | 轻量增量（≤20 RPC，本周末+临近节假日） |

> GitHub 定时 cron 可能有几分钟抖动，已预留余量。仓库体积永久 <5MB（orphan 单提交强覆盖 + 过期硬删 + 30 天历史 + 7 天日报）。

### A6. 手机使用

浏览器打开 PWA 地址 → 「添加到主屏幕」。首屏直读 `latest.json`，顶部显示「云端更新于 X 分钟前」，支持离线看上次榜单。

---

## B. 本地插件安装（HanaAgent / OpenHanako）

### B1. 打包插件（在本机 flight-hunter 目录）

```bash
node scripts/build-plugin.mjs      # 生成 core bundle + SDK + 面板
node scripts/package-plugin.mjs    # 生成 dist-plugin/flight-hunter-1.0.0.zip
```
> 需要 Node 22。本机便携版在 `D:\cindy-program\tools\node-22\`。

### B2. 安装

1. 打开 HanaAgent → **设置 → 插件**。
2. 开启 **「允许全权插件」** 开关（本插件需 full-access 挂载路由与面板，**不开则完全不加载**）。
3. 把 `dist-plugin/flight-hunter-1.0.0.zip` 拖进安装区（或解压后拖文件夹）。
4. 安装后即时生效，无需重启。顶部出现「特价机票」Tab。

### B3. 配置（设置 → 插件 → Flight Hunter）

| 配置项 | 必填? | 说明 |
|---|---|---|
| `pagesBaseUrl` | **建议** | 你的 PWA 地址 `https://<用户名>.github.io/flight-hunter`。填了才能读云端榜单/日报 |
| `proxyUrl` | 视网络 | 本地直连 Google 失败时填，如 `http://127.0.0.1:7890`（支持 http/https/socks5）。**仅 Google 请求走代理**，其余流量不受影响 |
| `travelpayoutsToken` | 可选 | 同云端 token |
| `weekendRelaxedSaturday` | 可选 | 周末去程放宽到周六 08:00 前 |

> `proxyUrl`/`travelpayoutsToken`/`webhookUrl` 标记为 sensitive，设置页显示为 `********`，不会进 assets。

### B4. 使用

**斜杠命令**（聊天框输入）：
- `/flight 上海-东京 12/18-12/21` — 实时查往返（也支持 `PVG-NRT 2026-12-18 2026-12-21`、单程、多程 `上海-悉尼-墨尔本-上海 12/18 12/24 12/30`）
- `/flight-weekend` — 周末特种兵榜单
- `/flight-holiday` — 节假日请≤3天；加「破格」看请4-5天神价
- `/flight-digest` — 云端每日日报

**自然语言**（Agent 自动调用工具，得益于内置 SKILL）：
- 「下个月找个请假不超过3天去日本的便宜票」
- 「查上海-悉尼-墨尔本-上海多程」
- 「这周末去广州最便宜的」

**面板**：顶部「特价机票」Tab → 筛选芯片（全部/本周末/请≤3天/破格神价）→ 卡片含精确时刻、含税价、请假方案、一键比价深链。

### B5. 零负担与防堆积

- **无任何后台定时任务**：开关机、休眠唤醒零补跑。所有清理都是「查询时顺手做」。
- 缓存只在 `plugin-data/flight-hunter/`，**硬上限 5MB**，超 24h 的查询缓存与过期航班自动删，超限按 LRU 裁剪。
- 手动清理：`POST /api/plugins/flight-hunter/cleanup` 返回清理前后字节数。
- 实时查询本地限流 6 次/分钟；同航线验价 5 分钟内合并去重（防刷防封）。

---

## C. 常见问题

**Q：实时查票报错 / 超时？**
A：本地直连 Google 受限。在插件设置填 `proxyUrl`（如 Clash 的 `http://127.0.0.1:7890`）。云端 Actions 一般直连正常。

**Q：榜单里某些价格标「⚠️缓存价」？**
A：该航线触发了 Google 风控（429/403），系统立即熔断并沿用上一次有效快照，保证日报绝不开天窗。30 分钟冷却后自动恢复。

**Q：往返价格看起来是两段相加？**
A：少数航线 Google 往返 RPC 不返回票价，系统自动降级为「双单程拼票」（诚实求和价），卡片会标 `拼票`。

**Q：返程时刻标「参考时刻」？**
A：Google RPC 往返只返回去程精确时刻+全程总价；返程取当日最便宜单程作参考。**下单前以携程/Google 比价页实际票面为准**。

**Q：2027 节假日准吗？**
A：预置为预估版（官方调休尚未公布）。公布后编辑 `packages/core/src/data/holidays-2027.override.json`（参考 `.example`）覆盖，重新构建即可。

**Q：仓库会不会越来越大？**
A：不会。gh-pages 用 orphan 单提交强覆盖，每次构建硬删过期航班、历史只留 30 天、日报只留 7 天，代码内置 5MB 超限报错守卫。

**Q：国内廉航（春秋/九元）价格抓不到？**
A：Google 可能漏国内廉航/OTA 补贴价。系统对国内热门目的地用「高频城市池监控 + 一键直达比价深链（携程/去哪儿/春秋/Skyscanner）」组合，卡片附深链供复核。**不做国内 OTA 暴力爬虫**（避免滑块封控）。

---

## D. 开发者验证

```bash
npm install
npm run typecheck        # 三包严格类型检查
npm test                 # 147 个单元测试
node scripts/smoke-core.mjs [proxyUrl]   # 真实 RPC 冒烟
node apps/cloud-runner/dist/run-full.js --offline   # 离线管线演练
node apps/cloud-runner/dist/push.js --dry-run       # 推送载荷预览
node apps/cloud-runner/dist/publish.js --dry-run    # 发布计划预览
```

测试覆盖：周末卡点边界、请3/请5 拼假、150min 中转过滤、429 熔断零重试、软重试配额、5MB LRU 清理、SWR 去重、神价 44.9% 不误触发、零价降级、中文航线解析等。