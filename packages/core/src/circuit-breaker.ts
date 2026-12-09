/**
 * 429 / 403 / CAPTCHA circuit breaker.
 * On a risk-control response the route is tripped IMMEDIATELY — no retry loop.
 * The caller keeps the last-good snapshot (marked stale) so the digest never blanks.
 * State is serializable so a run can persist/resume it.
 */
import { CaptchaError, HttpError } from "fast-flights-ts";
import type { Clock } from "./rate-limiter.js";
import { systemClock } from "./rate-limiter.js";

export const DEFAULT_COOLDOWN_MS = 30 * 60_000;

export interface BreakerEntry {
  trippedAt: number;
  reason: string;
}

export interface BreakerJson {
  entries: Record<string, BreakerEntry>;
  cooldownMs: number;
}

export class CircuitOpenError extends Error {
  constructor(readonly route: string) {
    super(`circuit open for ${route} (risk-control cooldown)`);
    this.name = "CircuitOpenError";
  }
}

export class CircuitBreaker {
  private entries = new Map<string, BreakerEntry>();
  constructor(
    private readonly cooldownMs: number = DEFAULT_COOLDOWN_MS,
    private readonly clock: Clock = systemClock,
  ) {}

  isOpen(key: string): boolean {
    const e = this.entries.get(key);
    if (!e) return false;
    if (this.clock.now() - e.trippedAt >= this.cooldownMs) {
      this.entries.delete(key);
      return false;
    }
    return true;
  }

  /** Returns true when this failure tripped (or refreshed) the breaker. */
  recordFailure(key: string, err: unknown): boolean {
    const reason = riskReason(err);
    if (!reason) return false;
    this.entries.set(key, { trippedAt: this.clock.now(), reason });
    return true;
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  trippedRoutes(): string[] {
    return [...this.entries.keys()].filter((k) => this.isOpen(k));
  }

  get tripped(): boolean {
    return this.trippedRoutes().length > 0;
  }

  toJSON(): BreakerJson {
    return { entries: Object.fromEntries(this.entries), cooldownMs: this.cooldownMs };
  }

  static fromJSON(json: BreakerJson, clock: Clock = systemClock): CircuitBreaker {
    const b = new CircuitBreaker(json.cooldownMs, clock);
    for (const [k, v] of Object.entries(json.entries ?? {})) b.entries.set(k, v);
    return b;
  }
}

/** Only risk-control signals trip the breaker; ordinary 5xx/timeouts do not. */
export function riskReason(err: unknown): string | null {
  if (err instanceof CaptchaError) return "captcha";
  if (err instanceof HttpError) {
    if (err.status === 429) return "http-429";
    if (err.status === 403) return "http-403";
    return null;
  }
  // structural fallback (duck-typed errors from wrappers / tests)
  const anyErr = err as { status?: number; name?: string } | null;
  if (anyErr && typeof anyErr === "object") {
    if (anyErr.name === "CaptchaError") return "captcha";
    if (anyErr.status === 429) return "http-429";
    if (anyErr.status === 403) return "http-403";
  }
  return null;
}