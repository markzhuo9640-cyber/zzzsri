import { describe, expect, it } from "vitest";
import {
  buildDingtalkPayload,
  buildFeishuPayload,
  buildPushplusPayload,
  buildResendPayload,
  buildWecomPayload,
  dingtalkSign,
  feishuSign,
  markdownToHtml,
  pushDigest,
  truncateBytes,
} from "../src/push.js";
import type { DigestFile } from "@flight-hunter/core";

const MD = "## ✈️ 特价机票日报 2026-11-20\n### 1️⃣ 周末\n- **PVG→东京(NRT)** ¥1280\n  [携程](https://flights.ctrip.com/x)";

const digest: DigestFile = {
  schemaVersion: 1,
  date: "2026-11-20",
  generatedAt: "2026-11-19T22:00:00Z",
  pwaUrl: "https://x.github.io/flight-hunter/",
  sections: { weekend: [], holiday3: [], godPrice: [], multiCity: [] },
  markdown: MD,
  footer: { staleRoutes: [], breakerNote: "" },
};

describe("payload builders", () => {
  it("wecom markdown truncates at byte budget without splitting UTF-8", () => {
    const long = "中".repeat(3000); // 9000 bytes
    const p = buildWecomPayload(long);
    expect(Buffer.byteLength(p.markdown.content, "utf8")).toBeLessThanOrEqual(4100);
    expect(p.markdown.content).toContain("截断");
    expect(p.msgtype).toBe("markdown");
    const short = buildWecomPayload(MD);
    expect(short.markdown.content).toBe(MD);
  });
  it("truncateBytes keeps valid UTF-8", () => {
    const t = truncateBytes("中文abc", 4); // cuts inside 中文字
    expect(() => Buffer.from(t, "utf8").toString("utf8")).not.toThrow();
    expect(t.startsWith("中")).toBe(true);
  });
  it("feishu card with optional sign", () => {
    const unsigned = buildFeishuPayload(MD) as any;
    expect(unsigned.msg_type).toBe("interactive");
    expect(unsigned.card.elements[0].tag).toBe("markdown");
    expect(unsigned.sign).toBeUndefined();
    const signed = buildFeishuPayload(MD, "1700000000", "sec") as any;
    expect(signed.timestamp).toBe("1700000000");
    expect(signed.sign).toBe(feishuSign("1700000000", "sec"));
    expect(signed.sign).toMatch(/^[A-Za-z0-9+/=]+$/);
  });
  it("dingtalk markdown + url-encoded sign", () => {
    const p = buildDingtalkPayload("标题", MD);
    expect(p.msgtype).toBe("markdown");
    expect(p.markdown.title).toBe("标题");
    const sign = dingtalkSign("1700000000000", "sec");
    expect(sign).toBe(encodeURIComponent(decodeURIComponent(sign)));
    expect(sign.length).toBeGreaterThan(10);
  });
  it("pushplus uses markdown template", () => {
    const p = buildPushplusPayload("tok", "标题", MD);
    expect(p).toEqual({ token: "tok", title: "标题", content: MD, template: "markdown" });
  });
  it("resend converts markdown to HTML with links and bold", () => {
    const p = buildResendPayload({ from: "f@x", to: "t@x", subject: "s", markdown: MD });
    expect(p.to).toEqual(["t@x"]);
    expect(p.html).toContain("<strong>PVG→东京(NRT)</strong>");
    expect(p.html).toContain('<a href="https://flights.ctrip.com/x">携程</a>');
    expect(p.html).toContain("<h2>");
    expect(p.html).toContain("<h3>");
    expect(p.html).toContain("<li>");
  });
  it("markdownToHtml escapes raw HTML", () => {
    const html = markdownToHtml("<script>alert(1)</script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("pushDigest dispatch", () => {
  it("dry-run sends nothing and reports configured channels", async () => {
    const results = await pushDigest(
      digest,
      { WECOM_WEBHOOK: "https://qyapi.weixin.qq.com/x", FEISHU_WEBHOOK: "https://open.feishu.cn/x", PUSHPLUS_TOKEN: "t" },
      true,
    );
    expect(results.map((r) => r.channel)).toEqual(["wecom", "feishu", "pushplus"]);
    expect(results.every((r) => r.ok)).toBe(true);
  });
  it("no secrets → no channels, graceful skip", async () => {
    const results = await pushDigest(digest, {}, true);
    expect(results).toEqual([]);
  });
});