/**
 * SWR verify dedup: same route within 5 minutes merges into one RPC call.
 * In-flight Map prevents concurrent duplicate requests (anti-ban).
 */
export const VERIFY_WINDOW_MS = 5 * 60_000;

export function createSwr(opts = {}) {
  const windowMs = opts.windowMs ?? VERIFY_WINDOW_MS;
  const inFlight = new Map();
  const results = new Map(); // key -> { at, value }

  /**
   * @param key stable route key
   * @param fetcher async () => value (the actual RPC)
   * @returns { value, cached, merged }
   */
  async function get(key, fetcher) {
    const hit = results.get(key);
    if (hit && Date.now() - hit.at < windowMs) {
      return { value: hit.value, cached: true, merged: false };
    }
    if (inFlight.has(key)) {
      const value = await inFlight.get(key);
      return { value, cached: false, merged: true };
    }
    const p = (async () => {
      try {
        const value = await fetcher();
        results.set(key, { at: Date.now(), value });
        return value;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, p);
    const value = await p;
    return { value, cached: false, merged: false };
  }

  function invalidate(key) {
    results.delete(key);
  }

  return { get, invalidate, size: () => results.size };
}