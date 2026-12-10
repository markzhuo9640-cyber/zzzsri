/**
 * Hono routes — auto-mounted at /api/plugins/flight-hunter/*
 * Factory style (写法 A): ctx is directly available.
 */
const { createService, formatDeals } = await import("../lib/service.js?v=mxhbyfn7");

export default function (app, ctx) {
  const svc = createService(ctx);

  app.get("/latest", async (c) => {
    try {
      const force = c.req.query("force") === "1";
      const { snapshot, cache, error } = await svc.getLatest({ force });
      c.header("X-Flight-Cache", cache);
      return c.json({ ...snapshot, _cache: cache, _cacheError: error ?? null });
    } catch (err) {
      return c.json({ error: String(err?.message ?? err), hint: "请在插件设置中配置 pagesBaseUrl 指向你的 GitHub Pages" }, 502);
    }
  });

  app.post("/search", async (c) => {
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid JSON body" }, 400);
    }
    const { tripType, legs, passengers, currency, maxStops } = body ?? {};
    if (!Array.isArray(legs) || legs.length === 0 || legs.some((l) => !l?.date || !l?.from || !l?.to)) {
      return c.json({ error: "legs 必填：[{date:'YYYY-MM-DD', from:'PVG', to:'NRT'}]" }, 400);
    }
    try {
      const result = await svc.search({ tripType: tripType ?? (legs.length > 1 ? "round-trip" : "one-way"), legs, passengers, currency, maxStops });
      return c.json(result);
    } catch (err) {
      const status = err?.code === "RATE_LIMITED" ? 429 : 502;
      return c.json({ error: String(err?.message ?? err), code: err?.code ?? "SEARCH_FAILED" }, status);
    }
  });

  app.post("/verify", async (c) => {
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid JSON body" }, 400);
    }
    try {
      const result = await svc.verify(body ?? {});
      return c.json(result);
    } catch (err) {
      const status = err?.code === "NOT_FOUND" ? 404 : err?.code === "BAD_REQUEST" ? 400 : err?.code === "RATE_LIMITED" ? 429 : 502;
      return c.json({ error: String(err?.message ?? err), code: err?.code ?? "VERIFY_FAILED" }, status);
    }
  });

  app.post("/cleanup", async (c) => {
    const stats = svc.cleanup();
    return c.json({ ok: true, ...stats, usage: svc.cache.usage() });
  });

  app.get("/health", async (c) => {
    return c.json({ ok: true, plugin: ctx.pluginId, usage: svc.cache.usage() });
  });

  // convenience text endpoints used by the lightweight panel
  app.get("/weekend", async (c) => {
    const deals = await svc.weekendDeals();
    return c.json({ deals, markdown: formatDeals(deals) });
  });

  app.get("/holiday", async (c) => {
    const maxPto = Number(c.req.query("maxPto") ?? 3);
    const deals = await svc.holidayDeals({ maxPto });
    return c.json({ deals, markdown: formatDeals(deals) });
  });
}