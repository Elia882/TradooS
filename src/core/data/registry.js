/**
 * Provider registry — the single contract every market-data source must satisfy.
 *
 * Why: src/renderer/js/data.js currently grows one `if` branch per exchange
 * inside `fetchBase()`/`subscribe()`, so adding a provider means editing the
 * hot path of a shared file. The registry inverts that: a provider implements
 * a small interface and registers itself; the chart only ever talks to the
 * registry.
 *
 * Provider interface (all methods may be async):
 *
 *   {
 *     id: 'BINANCEF',                       // unique, uppercase
 *     label: 'Binance Futures',             // shown in the source picker
 *     capabilities: {
 *       history:   boolean,                 // can backfill OHLCV
 *       stream:    boolean,                 // can push live candles
 *       timeframes: string[],               // native intervals, e.g. ['1m','5m','1h']
 *       symbols:   'exchange' | 'list'      // symbols come from the exchange vs a fixed list
 *     },
 *     limits: { restPerSec?: number, maxCandles?: number },
 *     history({ symbol, tf, from, to, limit }) -> Promise<Candle[]>,   // canonical candles
 *     subscribe?({ symbol, tf, onCandle, onStatus }) -> { close() },
 *     health?() -> { state, detail }
 *   }
 *
 * The registry owns the cross-cutting concerns providers should not each
 * reimplement: rate limiting, health/failure tracking, candidate ordering and
 * failover.
 *
 * Pure module: time and sleeping are injected so tests stay deterministic.
 */
import { createRateLimiter } from './rateLimit.js';
import { normalizeSeries, tfSeconds } from './normalizer.js';

export const HEALTH = { OK: 'ok', DEGRADED: 'degraded', DOWN: 'down' };

const REQUIRED = ['id', 'capabilities', 'history'];

function fail(msg) { throw new Error('PROVIDER_INVALID: ' + msg); }

/**
 * @param {{now?:()=>number, sleep?:(ms:number)=>Promise<void>, failureThreshold?:number, downThreshold?:number}} [opts]
 *
 * failureThreshold — consecutive failures before the provider is `degraded`
 * downThreshold    — consecutive failures before it is `down`
 */
export function createRegistry(opts = {}) {
  const now = opts.now || (() => Date.now());
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const failureThreshold = opts.failureThreshold || 2;
  const downThreshold = opts.downThreshold || 5;

  const providers = new Map();
  const status = new Map(); // id -> { state, consecutive, lastOk, lastError, lastErrorAt, calls, okCalls }

  function statusOf(id) {
    let s = status.get(id);
    if (!s) {
      s = { state: HEALTH.OK, consecutive: 0, lastOk: 0, lastError: null, lastErrorAt: 0, calls: 0, okCalls: 0 };
      status.set(id, s);
    }
    return s;
  }

  function recompute(s) {
    if (s.consecutive >= downThreshold) s.state = HEALTH.DOWN;
    else if (s.consecutive >= failureThreshold) s.state = HEALTH.DEGRADED;
    else s.state = HEALTH.OK;
  }

  function recordOk(id) {
    const s = statusOf(id);
    s.consecutive = 0;
    s.calls++;
    s.okCalls++;
    s.lastOk = now();
    s.state = HEALTH.OK;
  }

  function recordError(id, err) {
    const s = statusOf(id);
    s.calls++;
    s.consecutive++;
    s.lastError = err ? String(err.message || err) : 'unknown';
    s.lastErrorAt = now();
    recompute(s);
  }

  function validate(p) {
    if (!p || typeof p !== 'object') fail('not an object');
    for (const k of REQUIRED) if (p[k] == null) fail(`missing "${k}"`);
    if (typeof p.id !== 'string' || !p.id) fail('id must be a non-empty string');
    if (typeof p.history !== 'function') fail('history() must be a function');
    if (typeof p.capabilities !== 'object') fail('capabilities must be an object');
    if (p.subscribe != null && typeof p.subscribe !== 'function') fail('subscribe() must be a function');
    return true;
  }

  const registry = {
    /**
     * Register a provider. Throws on a contract violation so a bad provider
     * fails at startup rather than silently producing no candles later.
     */
    register(p) {
      validate(p);
      const id = p.id.toUpperCase();
      if (providers.has(id)) fail(`duplicate id "${id}"`);
      const rl = p.limits && p.limits.restPerSec > 0
        ? createRateLimiter({ capacity: p.limits.restPerSec, refillPerSec: p.limits.restPerSec, provider: id })
        : null;
      providers.set(id, Object.assign(Object.create(null), p, { id, _rl: rl }));
      statusOf(id);
      return id;
    },

    unregister(id) {
      const key = String(id).toUpperCase();
      status.delete(key);
      return providers.delete(key);
    },

    has(id) { return providers.has(String(id).toUpperCase()); },
    get(id) { return providers.get(String(id).toUpperCase()) || null; },
    list() { return [...providers.values()]; },

    /** Capability question, safe for unknown ids. */
    supports(id, capability) {
      const p = providers.get(String(id).toUpperCase());
      return !!(p && p.capabilities && p.capabilities[capability]);
    },

    /**
     * Provider ids that can serve this symbol/timeframe, preserving the
     * caller's preferred order and dropping anything that is `down`.
     * `allowDegraded` (default true) keeps `degraded` providers in the list —
     * a slow provider still beats no data.
     */
    candidates(symbol, tf, order, o = {}) {
      const allowDegraded = o.allowDegraded !== false;
      const allowDown = !!o.allowDown;
      const wanted = Array.isArray(order) && order.length ? order.map((x) => String(x).toUpperCase()) : [];
      const all = wanted.length ? wanted : [...providers.keys()];
      const usable = all.filter((id) => {
        const p = providers.get(id);
        if (!p) return false;
        if (tf && p.capabilities.timeframes && p.capabilities.timeframes.length
          && !p.capabilities.timeframes.includes(tf)) return false;
        const st = statusOf(id).state;
        if (st === HEALTH.DOWN) return allowDown;
        if (st === HEALTH.DEGRADED) return allowDegraded;
        return true;
      });
      // Prefer healthy, then degraded, then (only when explicitly allowed)
      // down providers — while preserving the caller's original order inside
      // each health tier.
      const rank = { [HEALTH.OK]: 0, [HEALTH.DEGRADED]: 1, [HEALTH.DOWN]: 2 };
      return usable
        .map((id, i) => ({ id, i, ok: rank[statusOf(id).state] ?? 3 }))
        .sort((a, b) => a.ok - b.ok || a.i - b.i)
        .map((x) => x.id);
    },

    /** Public health snapshot for the UI (source badge: green/yellow/red). */
    health(id) {
      const key = String(id).toUpperCase();
      const p = providers.get(key);
      if (!p) return { state: HEALTH.DOWN, detail: 'unknown provider' };
      const s = statusOf(key);
      const own = typeof p.health === 'function' ? safeHealth(p) : null;
      return {
        id: key,
        label: p.label || key,
        state: own && own.state ? own.state : s.state,
        detail: own && own.detail ? own.detail : s.lastError,
        consecutive: s.consecutive,
        lastOk: s.lastOk,
        lastErrorAt: s.lastErrorAt,
        calls: s.calls,
        okCalls: s.okCalls,
        rateRemaining: p._rl ? p._rl.available(now()) : Infinity,
      };
    },

    healthAll() { return [...providers.keys()].map((id) => registry.health(id)); },

    /**
     * Fetch candles through a provider: enforces its rate limit, records
     * health, and returns normalized candles sorted and de-duplicated.
     *
     * @param {string} id
     * @param {{symbol:string, tf:string, from?:number, to?:number, limit?:number}} q
     * @returns {Promise<Array>} canonical candles
     */
    async history(id, q) {
      const key = String(id).toUpperCase();
      const p = providers.get(key);
      if (!p) throw new Error('UNKNOWN_PROVIDER ' + key);
      if (!q || !q.symbol) throw new Error('BAD_QUERY: symbol is required');

      if (p._rl) {
        const t = now();
        if (!p._rl.tryTake(t)) {
          const wait = p._rl.retryAfterMs(t);
          const err = new Error(`RATE_LIMITED ${key} retry in ${Math.ceil(wait)}ms`);
          err.retryAfterMs = wait;
          recordError(key, err);
          throw err;
        }
      }

      try {
        const raw = await p.history(q);
        const candles = normalizeSeries(Array.isArray(raw) ? raw : [], { source: key });
        if (q.limit > 0 && candles.length > q.limit) candles.splice(0, candles.length - q.limit);
        recordOk(key);
        return candles;
      } catch (e) {
        recordError(key, e);
        throw e;
      }
    },

    /**
     * Walk the candidate list until one succeeds — the failover loop that
     * `data.js:history()` implements today, lifted and made observable.
     *
     * @returns {Promise<{candles:Array, source:string, tried:string[]}>}
     */
    async historyWithFailover(q, order, o = {}) {
      const cands = registry.candidates(q && q.symbol, q && q.tf, order, o);
      if (!cands.length) throw new Error('NO_PROVIDER ' + (q && q.symbol));
      const tried = [];
      let lastErr = null;
      for (const id of cands) {
        tried.push(id);
        try {
          const candles = await registry.history(id, q);
          return { candles, source: id, tried };
        } catch (e) {
          lastErr = e;
          // Rate limiting is per-provider policy, not a reason to burn the
          // next candidate's quota — stop and let the caller back off.
          if (e && /RATE_LIMITED/.test(e.message)) break;
        }
      }
      throw lastErr || new Error('ALL_PROVIDERS_FAILED');
    },

    /** Open a live stream; records health from onStatus/error callbacks. */
    subscribe(id, q) {
      const key = String(id).toUpperCase();
      const p = providers.get(key);
      if (!p) throw new Error('UNKNOWN_PROVIDER ' + key);
      if (typeof p.subscribe !== 'function') throw new Error('NO_STREAM ' + key);
      const handle = p.subscribe(Object.assign({}, q, {
        onStatus: (st, detail) => {
          if (typeof q.onStatus === 'function') q.onStatus(st, detail);
          if (st === 'ok') recordOk(key);
          else if (st === 'error') recordError(key, detail || new Error('stream error'));
        },
        onCandle: (c) => q.onCandle && q.onCandle(c),
      }));
      return handle;
    },

    /** Reset failure counters (e.g. after the network comes back). */
    resetHealth(id) {
      if (id == null) { status.clear(); return; }
      status.delete(String(id).toUpperCase());
    },

    /** Seconds per timeframe, re-exported so callers need one import. */
    tfSeconds,
    _recordOk: recordOk,
    _recordError: recordError,
  };

  return registry;
}

function safeHealth(p) {
  try { return p.health(); } catch (e) { return { state: HEALTH.DEGRADED, detail: String(e.message || e) }; }
}
