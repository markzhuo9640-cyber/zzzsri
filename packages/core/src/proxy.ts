/**
 * Proxy adapter layer.
 *
 * fast-flights-ts' RPC path calls global fetch() and ignores its `proxy` option
 * (that option only works through the optional native node-libcurl HTML fallback,
 * which we refuse to use). So we wrap globalThis.fetch and route ONLY Google
 * Flights hosts through an undici dispatcher:
 *   - http:// / https:// proxy  → undici ProxyAgent
 *   - socks5:// proxy           → undici Agent + pure-JS SOCKS5 tunnel (socks)
 * All other host traffic passes through untouched — the HanaAgent host process
 * is never globally re-dispatchered.
 *
 * Also injects Google cookie-consent bypass headers when absent.
 */
import * as tls from "node:tls";
import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from "undici";
import { SocksClient } from "socks";

export const GOOGLE_HOSTS: ReadonlySet<string> = new Set([
  "www.google.com",
  "google.com",
  "flights.google.com",
]);

export const CONSENT_COOKIE = "CONSENT=YES+cb.20210328-17-p0.en+FX+419; SOCS=CAI";

export function buildDispatcher(proxyUrl: string): Dispatcher {
  const u = new URL(proxyUrl);
  if (u.protocol === "http:" || u.protocol === "https:") {
    return new ProxyAgent(proxyUrl);
  }
  if (u.protocol === "socks5:" || u.protocol === "socks5h:" || u.protocol === "socks:") {
    const proxyHost = u.hostname;
    const proxyPort = Number(u.port || 1080);
    return new Agent({
      connect: (options: any, callback: any) => {
        const destPort = Number(options.port || (options.protocol === "https:" ? 443 : 80));
        SocksClient.createConnection({
          proxy: { host: proxyHost, port: proxyPort, type: 5 },
          command: "connect",
          destination: { host: options.hostname, port: destPort },
        })
          .then(({ socket }) => {
            if (options.protocol === "https:") {
              const tlsSocket = tls.connect(
                {
                  socket,
                  servername: options.servername ?? options.hostname,
                  ALPNProtocols: ["http/1.1"],
                },
                () => callback(null, tlsSocket),
              );
              tlsSocket.once("error", (err: Error) => callback(err, null));
            } else {
              callback(null, socket);
            }
          })
          .catch((err: unknown) =>
            callback(err instanceof Error ? err : new Error(String(err)), null),
          );
      },
    } as any);
  }
  throw new Error(`unsupported proxy protocol: ${u.protocol}`);
}

function requestUrl(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof (input as Request).url === "string") return (input as Request).url;
  return String(input);
}

/**
 * Install the scoped fetch wrapper. Returns a restore function.
 * When proxyUrl is empty, returns a no-op restore (direct connection).
 */
export function installScopedFetch(
  proxyUrl: string | null | undefined,
  hosts: ReadonlySet<string> = GOOGLE_HOSTS,
): () => void {
  if (!proxyUrl) return () => {};
  const dispatcher = buildDispatcher(proxyUrl);
  const original = globalThis.fetch;
  const wrapped = (async (input: any, init?: any) => {
    const url = requestUrl(input);
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      /* non-URL input falls through */
    }
    if (hosts.has(host)) {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      const cookie = headers.get("cookie") ?? "";
      if (!cookie.includes("CONSENT=")) {
        headers.set("cookie", cookie ? `${cookie}; ${CONSENT_COOKIE}` : CONSENT_COOKIE);
      }
      return undiciFetch(url, { ...(init ?? {}), headers, dispatcher } as any) as unknown as Response;
    }
    return original(input, init);
  }) as typeof fetch;
  globalThis.fetch = wrapped;
  return () => {
    globalThis.fetch = original;
    void (dispatcher as any).close?.();
  };
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Run `fn` with the scoped fetch installed, serialized against other proxied
 * searches so install/restore windows never overlap inside a shared host process.
 */
export function withScopedFetch<T>(
  proxyUrl: string | null | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const run = chain.then(async () => {
    const restore = installScopedFetch(proxyUrl);
    try {
      return await fn();
    } finally {
      restore();
    }
  });
  chain = run.catch(() => {});
  return run;
}