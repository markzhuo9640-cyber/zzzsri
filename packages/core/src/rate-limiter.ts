/**
 * Anti-ban request budget: token bucket + concurrency gate + random jitter.
 * Cloud full run: <= 60 RPC calls, concurrency <= 2, jitter 1.5–3.5s between requests.
 * All timing is injectable for deterministic tests.
 */

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export const JITTER_MIN_MS = 1500;
export const JITTER_MAX_MS = 3500;

export function jitterMs(rng: () => number = Math.random, min = JITTER_MIN_MS, max = JITTER_MAX_MS): number {
  return Math.floor(min + rng() * (max - min));
}

export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly capacity: number,
    private readonly refillPerMinute: number,
    private readonly clock: Clock = systemClock,
  ) {
    this.tokens = capacity;
    this.last = clock.now();
  }

  private refill(): void {
    const now = this.clock.now();
    const elapsedMin = (now - this.last) / 60_000;
    if (elapsedMin > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedMin * this.refillPerMinute);
      this.last = now;
    }
  }

  tryAcquire(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  async acquire(): Promise<void> {
    while (!this.tryAcquire()) {
      await this.clock.sleep(200);
    }
  }

  get available(): number {
    this.refill();
    return this.tokens;
  }
}

export class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }

  get inFlight(): number {
    return this.active;
  }
}

export interface GateOptions {
  /** sustained requests per minute */
  perMinute?: number;
  /** burst capacity */
  burst?: number;
  /** max concurrent requests (hard rule: <= 2 for cloud RPC) */
  concurrency?: number;
  jitter?: [number, number];
  rng?: () => number;
  clock?: Clock;
}

/**
 * RequestGate serializes budget enforcement: token → jitter sleep → semaphore → fn.
 * Used for Google RPC in both cloud-runner and the local plugin.
 */
export class RequestGate {
  private readonly bucket: TokenBucket;
  private readonly semaphore: Semaphore;
  private readonly jitterRange: [number, number];
  private readonly rng: () => number;
  private readonly clock: Clock;
  private issued = 0;

  constructor(opts: GateOptions = {}) {
    this.bucket = new TokenBucket(opts.burst ?? 4, opts.perMinute ?? 20, opts.clock ?? systemClock);
    this.semaphore = new Semaphore(Math.min(opts.concurrency ?? 2, 2));
    this.jitterRange = opts.jitter ?? [JITTER_MIN_MS, JITTER_MAX_MS];
    this.rng = opts.rng ?? Math.random;
    this.clock = opts.clock ?? systemClock;
  }

  async schedule<T>(fn: () => Promise<T>): Promise<T> {
    await this.bucket.acquire();
    await this.clock.sleep(jitterMs(this.rng, this.jitterRange[0], this.jitterRange[1]));
    return this.semaphore.run(async () => {
      this.issued++;
      return fn();
    });
  }

  /** total requests actually dispatched (for quota accounting) */
  get dispatched(): number {
    return this.issued;
  }
}

/** Hard per-run quota counter (cloud: 60 full / 20 incremental). */
export class Quota {
  used = 0;
  constructor(readonly budget: number) {}
  tryConsume(): boolean {
    if (this.used >= this.budget) return false;
    this.used++;
    return true;
  }
  get remaining(): number {
    return Math.max(0, this.budget - this.used);
  }
}