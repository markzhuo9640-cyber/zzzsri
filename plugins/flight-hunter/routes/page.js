/**
 * Dashboard page shell — serves HTML that loads compiled assets from the
 * official /api/plugins/flight-hunter/assets/ root (no custom static routes).
 * Reads hana-theme / hana-css query params for host theme consistency.
 */
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export default function (app, ctx) {
  app.get("/dashboard", (c) => {
    const css = c.req.query("hana-css");
    const theme = c.req.query("hana-theme") ?? "";
    const base = `/api/plugins/${ctx.pluginId}/assets`;
    const themeLink = css ? `<link rel="stylesheet" href="${esc(css)}">` : "";
    return c.html(`<!doctype html>
<html lang="zh-CN" data-hana-theme="${esc(theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>特价机票 · Flight Hunter</title>
${themeLink}
<link rel="stylesheet" href="${base}/panel.css">
</head>
<body>
<div id="app">
  <header>
    <h1>✈️ 特价机票</h1>
    <span id="updated">加载中…</span>
    <button id="refresh" title="刷新">⟳</button>
  </header>
  <nav id="chips">
    <button class="chip active" data-window="all">全部</button>
    <button class="chip" data-window="weekend">🎒 本周末可飞</button>
    <button class="chip" data-window="holiday3">📅 请≤3天</button>
    <button class="chip" data-window="god">🔥 破格神价</button>
  </nav>
  <main id="deals"></main>
  <footer>数据来自云端 GitHub Pages · 实时查询走 /search · 验价走 /verify</footer>
</div>
<script type="module" src="${base}/panel.js"></script>
</body>
</html>`);
  });
}