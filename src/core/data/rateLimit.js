/**
 * Token-bucket rate limiter — one instance per provider.
 *
 * Why this matters: exchange REST endpoints and especially the broker APIs
 * (Twelve Data, cTrader: 5 history req/s, 50 live) return HTTP 429 or silently
 * throttle when exceeded, and a throttled provider looks exactly like bad data
 * unless it is modelled. A token bucket lets a provider burst up to `capacity`
 * and then refill continuously at `refillPerSec`, which matches how these
 * limits are actually enforced.
 *
 * Pure logic: no timers of its own — time is always passed in as a monotonic
 * millisecond clock, so behaviour is deterministic and testable.
 *
 *   const rl = createRateLimiter({ capacity: 5, refillPerSec: 5 });
 *   if (!rl.tryTake(now)) throw new RateLimited(retryAfterMs);
 *   await rl.take(now);            // promise-based, resolves when a token is free
 */

export class RateLimited extends Error {
  constructor(retryAfterMs, provider) {
    super(`RATE_LIMITED${provider ? ' ' + provider : ''} retry in ${Math.ceil(retryAfterMs)}ms`);
    this.name = 'RateLimited';
    this.retryAfterMs = Math.max(0, retryAfterMs);
    this.provider = provider || null;
  }
}

/**
 * @param {{capacity:number, refillPerSec:number, provider?:string}} opts
 *        capacity      — maximum tokens (burst size), > 0
 *        refillPerSec  — tokens added per second, > 0
 */
export function createRateLimiter(opts = {}) {
  const capacity = Math.max(1, opts.capacity == null ? 1 : Number(opts.capacity));
  const refillPerSec = Math.max(0.001, opts.refillPerSec == null ? 1 : Number(opts.refillPerSec));
  const provider = opts.provider || null;

  let tokens = capacity;
  let last = null; // ms clock of the last refill accounting (null = never seen a clock reading)

  function refill(now) {
    if (last === null) { last = now; return; }
    if (now <= last) return;
    const elapsedSec = (now - last) / 1000;
    last = now;
    tokens = Math.min(capacity, tokens + elapsedSec * refillPerSec);
  }

  return {
    capacity,
    refillPerSec,
    provider,

    /** Current token count (for health/UI display). */
    available(now = Date.now()) {
      refill(now);
      return tokens;
    },

    /** Try to consume one token now. Returns false when none are available. */
    tryTake(now = Date.now()) {
      refill(now);
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },

    /** Milliseconds until the next token is available (0 when one is free). */
    retryAfterMs(now = Date.now()) {
      refill(now);
      if (tokens >= 1) return 0;
      return ((1 - tokens) / refillPerSec) * 1000;
    },

    /**
     * Consume a token, waiting (polling the clock) until one is free.
     * @param {(ms:number)=>Promise<void>} [sleep] injectable sleeper for tests
     */
    async take(now = Date.now(), sleep) {
      let t = now;
      if (this.tryTake(t)) return true;
      const wait = this.retryAfterMs(t);
      if (sleep) await sleep(wait);
      else await new Promise((r) => setTimeout(r, wait));
      return this.tryTake(Date.now());
    },

    /** Give a token back (used when a request fails before being sent). */
    refund(n = 1) {
      tokens = Math.min(capacity, tokens + n);
    },

    /** Reset to a full bucket (used when a provider is reconnected). */
    reset(now = Date.now()) {
      tokens = capacity;
      last = now;
    },
  };
}

/**
 * Fixed-window limiter — simpler, for APIs that document a per-minute window
 * ("N requests per minute") rather than a continuous rate.
 *
 * @param {{limit:number, windowMs?:number, provider?:string}} opts
 */
export function createFixedWindow(opts = {}) {
  const limit = Math.max(1, Number(opts.limit) || 1);
  const windowMs = Math.max(1000, Number(opts.windowMs) || 60000);
  const provider = opts.provider || null;
  let count = 0;
  let windowStart = 0;

  return {
    limit,
    windowMs,
    available(now = Date.now()) {
      if (now - windowStart >= windowMs) { windowStart = now; count = 0; }
      return Math.max(0, limit - count);
    },
    tryTake(now = Date.now()) {
      if (now - windowStart >= windowMs) { windowStart = now; count = 0; }
      if (count >= limit) return false;
      count++;
      return true;
    },
    retryAfterMs(now = Date.now()) {
      if (now - windowStart >= windowMs) return 0;
      if (count < limit) return 0;
      return windowMs - (now - windowStart);
    },
    reset(now = Date.now()) { windowStart = now; count = 0; },
  };
}
