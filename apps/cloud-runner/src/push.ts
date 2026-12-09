/**
 * Multi-channel daily digest push (all secrets from GitHub Secrets / env).
 * Channels: 企业微信 / 飞书 / 钉钉 / PushPlus / Resend / SMTP — each enabled only
 * when its env secret exists. Zero runtime dependencies (SMTP is a minimal
 * protocol client over node:net/tls).
 *
 *   node dist/push.js [--digest output/digest_latest.json] [--dry-run]
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as tls from "node:tls";
import { pathToFileURL } from "node:url";
import type { DigestFile } from "@flight-hunter/core";
import { parseCliArgs, readJson } from "./io.js";

// ---------- payload builders (pure, unit-testable) ----------

export function truncateBytes(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--; // don't split UTF-8 chars
  return buf.subarray(0, end).toString("utf8") + "\n…（内容过长已截断，完整榜单见 PWA）";
}

export function buildWecomPayload(markdown: string) {
  return { msgtype: "markdown", markdown: { content: truncateBytes(markdown, 4000) } };
}

export function feishuSign(timestamp: string, secret: string): string {
  return crypto.createHmac("sha256", `${timestamp}\n${secret}`).update("").digest("base64");
}

export function buildFeishuPayload(markdown: string, timestamp?: string, secret?: string) {
  const base = {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: { title: { tag: "plain_text", content: "✈️ 特价机票日报" }, template: "blue" },
      elements: [{ tag: "markdown", content: truncateBytes(markdown, 28000) }],
    },
  };
  if (timestamp && secret) {
    return { timestamp, sign: feishuSign(timestamp, secret), ...base };
  }
  return base;
}

export function dingtalkSign(timestamp: string, secret: string): string {
  const raw = crypto.createHmac("sha256", secret).update(`${timestamp}\n${secret}`).digest("base64");
  return encodeURIComponent(raw);
}

export function buildDingtalkPayload(title: string, markdown: string) {
  return { msgtype: "markdown", markdown: { title, text: truncateBytes(markdown, 18000) } };
}

export function buildPushplusPayload(token: string, title: string, markdown: string) {
  return { token, title, content: markdown, template: "markdown" };
}

/** Minimal markdown → HTML for email channels (headings/lists/bold/links/quotes). */
export function markdownToHtml(md: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const lines = md.split("\n");
  const out: string[] = [];
  let inList = false;
  for (const line of lines) {
    if (/^- /.test(line)) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(line.slice(2))}</li>`);
      continue;
    }
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
    if (line.startsWith("### ")) out.push(`<h3>${inline(line.slice(4))}</h3>`);
    else if (line.startsWith("## ")) out.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line.startsWith("> ")) out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    else if (line.trim() === "") out.push("");
    else out.push(`<p>${inline(line)}</p>`);
  }
  if (inList) out.push("</ul>");
  return `<div style="font-family:system-ui,sans-serif;max-width:640px;margin:0 auto">${out.join("\n")}</div>`;
}

export function buildResendPayload(opts: { from: string; to: string; subject: string; markdown: string }) {
  return {
    from: opts.from,
    to: [opts.to],
    subject: opts.subject,
    html: markdownToHtml(opts.markdown),
  };
}

// ---------- channel dispatch ----------

export interface PushResult {
  channel: string;
  ok: boolean;
  error?: string;
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    // webhook APIs return 200 with errcode in body
    try {
      const json = JSON.parse(text) as { errcode?: number; code?: number; errmsg?: string };
      if ((json.errcode !== undefined && json.errcode !== 0) || (json.code !== undefined && json.code !== 0 && json.code !== 200)) {
        throw new Error(`API error: ${text.slice(0, 200)}`);
      }
    } catch (e) {
      if (e instanceof SyntaxError) {
        /* non-JSON 200 body is fine */
      } else throw e;
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Minimal SMTP client (implicit TLS 465 / STARTTLS 587, AUTH LOGIN). Zero deps. */
export async function sendSmtp(opts: {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  to: string;
  subject: string;
  html: string;
}): Promise<void> {
  const implicitTls = opts.port === 465;
  let socket: net.Socket = implicitTls
    ? tls.connect({ host: opts.host, port: opts.port, servername: opts.host })
    : net.connect({ host: opts.host, port: opts.port });

  let buffer = "";
  const waiters: Array<(line: string) => void> = [];
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let idx: number;
    while ((idx = buffer.indexOf("\r\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      waiters.shift()?.(line);
    }
  });
  const readReply = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("SMTP timeout")), 15_000);
      const collect = (first: string) => {
        // multi-line replies: "250-..." continues, "250 ..." ends
        if (/^\d{3}-/.test(first)) {
          waiters.push(collect);
        } else {
          clearTimeout(timer);
          resolve(first);
        }
      };
      waiters.push(collect);
    });
  const cmd = async (c: string, expect = 250): Promise<string> => {
    socket.write(c + "\r\n");
    const reply = await readReply();
    if (!reply.startsWith(String(expect))) throw new Error(`SMTP ${c.split(" ")[0]} → ${reply}`);
    return reply;
  };

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.once("connect", () => resolve());
      if (implicitTls) socket.once("secureConnect", () => resolve());
    });
    await readReply(); // greeting 220
    await cmd(`EHLO flight-hunter`, 250);
    if (!implicitTls) {
      await cmd("STARTTLS", 220);
      socket = tls.connect({ socket, servername: opts.host });
      await new Promise<void>((resolve, reject) => {
        socket.once("secureConnect", () => resolve());
        socket.once("error", reject);
      });
      await cmd(`EHLO flight-hunter`, 250);
    }
    await cmd("AUTH LOGIN", 334);
    await cmd(Buffer.from(opts.user).toString("base64"), 334);
    await cmd(Buffer.from(opts.pass).toString("base64"), 235);
    await cmd(`MAIL FROM:<${opts.from}>`, 250);
    await cmd(`RCPT TO:<${opts.to}>`, 250);
    await cmd("DATA", 354);
    const message = [
      `From: ${opts.from}`,
      `To: ${opts.to}`,
      `Subject: =?UTF-8?B?${Buffer.from(opts.subject).toString("base64")}?=`,
      "MIME-Version: 1.0",
      'Content-Type: text/html; charset="utf-8"',
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(opts.html).toString("base64").replace(/(.{76})/g, "$1\r\n"),
      ".",
    ].join("\r\n");
    socket.write(message + "\r\n");
    const done = await readReply();
    if (!done.startsWith("250")) throw new Error(`SMTP DATA → ${done}`);
    socket.write("QUIT\r\n");
  } finally {
    socket.destroy();
  }
}

export interface ChannelEnv {
  WECOM_WEBHOOK?: string;
  FEISHU_WEBHOOK?: string;
  FEISHU_SECRET?: string;
  DINGTALK_WEBHOOK?: string;
  DINGTALK_SECRET?: string;
  PUSHPLUS_TOKEN?: string;
  RESEND_API_KEY?: string;
  MAIL_TO?: string;
  MAIL_FROM?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_FROM?: string;
}

export async function pushDigest(
  digest: DigestFile,
  env: ChannelEnv,
  dryRun = false,
): Promise<PushResult[]> {
  const results: PushResult[] = [];
  const md = digest.markdown;
  const title = `✈️ 特价机票日报 ${digest.date}`;
  const send = async (channel: string, fn: () => Promise<void>, payload?: unknown) => {
    if (dryRun) {
      console.log(`[dry-run] ${channel}:\n${JSON.stringify(payload ?? {}, null, 2).slice(0, 1200)}`);
      results.push({ channel, ok: true });
      return;
    }
    try {
      await fn();
      results.push({ channel, ok: true });
      console.log(`[push] ${channel} OK`);
    } catch (err) {
      results.push({ channel, ok: false, error: (err as Error).message });
      console.error(`[push] ${channel} FAILED: ${(err as Error).message}`);
    }
  };

  if (env.WECOM_WEBHOOK) {
    const payload = buildWecomPayload(md);
    await send("wecom", () => postJson(env.WECOM_WEBHOOK!, payload), payload);
  }
  if (env.FEISHU_WEBHOOK) {
    const ts = Math.floor(Date.now() / 1000).toString();
    const payload = buildFeishuPayload(md, env.FEISHU_SECRET ? ts : undefined, env.FEISHU_SECRET);
    await send("feishu", () => postJson(env.FEISHU_WEBHOOK!, payload), payload);
  }
  if (env.DINGTALK_WEBHOOK) {
    let url = env.DINGTALK_WEBHOOK;
    if (env.DINGTALK_SECRET) {
      const ts = Date.now().toString();
      url += `&timestamp=${ts}&sign=${dingtalkSign(ts, env.DINGTALK_SECRET)}`;
    }
    const payload = buildDingtalkPayload(title, md);
    await send("dingtalk", () => postJson(url, payload), payload);
  }
  if (env.PUSHPLUS_TOKEN) {
    const payload = buildPushplusPayload(env.PUSHPLUS_TOKEN, title, md);
    await send("pushplus", () => postJson("http://www.pushplus.plus/send", payload), { ...payload, token: "***" });
  }
  if (env.RESEND_API_KEY && env.MAIL_TO) {
    const payload = buildResendPayload({
      from: env.MAIL_FROM ?? "Flight Hunter <onboarding@resend.dev>",
      to: env.MAIL_TO,
      subject: title,
      markdown: md,
    });
    await send(
      "resend",
      () => postJson("https://api.resend.com/emails", payload, { Authorization: `Bearer ${env.RESEND_API_KEY}` }),
      { ...payload, html: "(html)" },
    );
  }
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_TO) {
    await send("smtp", () =>
      sendSmtp({
        host: env.SMTP_HOST!,
        port: Number(env.SMTP_PORT ?? 465),
        user: env.SMTP_USER!,
        pass: env.SMTP_PASS!,
        from: env.SMTP_FROM ?? env.SMTP_USER!,
        to: env.MAIL_TO!,
        subject: title,
        html: markdownToHtml(md),
      }),
    );
  }
  if (results.length === 0) console.log("[push] no channel configured — skipped (set webhook secrets to enable)");
  return results;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const candidates = [args.digest, "output/digest_latest.json", ".prev/digest_latest.json"].filter(Boolean) as string[];
  let digest: DigestFile | null = null;
  for (const file of candidates) {
    digest = readJson<DigestFile>(file);
    if (digest) {
      console.log(`[push] using ${file}`);
      break;
    }
  }
  if (!digest) {
    console.error("[push] no digest found — daily report never blanks: run the full job first");
    process.exit(1);
  }
  pushDigest(digest, process.env as ChannelEnv, args["dry-run"] === "true").then((results) => {
    const failed = results.filter((r) => !r.ok);
    if (results.length > 0 && failed.length === results.length) process.exit(1);
  });
}