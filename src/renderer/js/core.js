(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // src/core/data/normalizer.js
  var normalizer_exports = {};
  __export(normalizer_exports, {
    bucket: () => bucket,
    bucketEnd: () => bucketEnd,
    fromKline: () => fromKline,
    isCandle: () => isCandle,
    isFinalAt: () => isFinalAt,
    isStale: () => isStale,
    makeCandle: () => makeCandle,
    normalizeSeries: () => normalizeSeries,
    num: () => num,
    tfSeconds: () => tfSeconds
  });
  var TF_SECONDS = {
    "1s": 1,
    "1m": 60,
    "3m": 180,
    "5m": 300,
    "10m": 600,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "2h": 7200,
    "3h": 10800,
    "4h": 14400,
    "6h": 21600,
    "8h": 28800,
    "12h": 43200,
    "1d": 86400,
    "1D": 86400,
    "3d": 259200,
    "1w": 604800,
    "1W": 604800,
    "1Wutc": 604800,
    "1M": 2592e3,
    "1Mutc": 2592e3
  };
  function tfSeconds(tf) {
    if (typeof tf === "number") return tf > 0 ? Math.floor(tf) : 0;
    return TF_SECONDS[String(tf)] || 0;
  }
  function num(v) {
    if (v === null || v === void 0 || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function makeCandle(input, opts = {}) {
    if (!input || typeof input !== "object") return null;
    const g = (...names) => {
      for (const n of names) if (input[n] !== void 0 && input[n] !== null) return input[n];
      return void 0;
    };
    const time = num(g("time", "t", "openTime", "timestamp", "startTime"));
    const open = num(g("open", "o"));
    const high = num(g("high", "h"));
    const low = num(g("low", "l"));
    const close = num(g("close", "c"));
    const volume = num(g("volume", "vol", "v")) ?? 0;
    if (time === null || open === null || high === null || low === null || close === null) return null;
    return {
      time,
      open,
      high,
      low,
      close,
      volume,
      source: opts.source != null ? String(opts.source) : input.source != null ? String(input.source) : "",
      final: opts.final !== void 0 ? !!opts.final : input.final !== void 0 ? !!input.final : true
    };
  }
  function isCandle(c) {
    return !!c && Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && Number.isFinite(c.volume) && typeof c.final === "boolean";
  }
  function normalizeSeries(list, opts = {}) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list) {
      const row = opts.final === void 0 && opts.source === void 0 ? makeCandle(raw) : makeCandle(raw, opts);
      if (row) out.push(row);
    }
    out.sort((a, b) => a.time - b.time);
    const deduped = [];
    for (let i = 0; i < out.length; i++) {
      if (i + 1 < out.length && out[i].time === out[i + 1].time) continue;
      deduped.push(out[i]);
    }
    return deduped;
  }
  function fromKline(row, opts = {}) {
    if (!Array.isArray(row) || row.length < 6) return null;
    const time = num(row[0]);
    const open = num(row[1]);
    const high = num(row[2]);
    const low = num(row[3]);
    const close = num(row[4]);
    const volume = num(row[5]) ?? 0;
    if (time === null || open === null || high === null || low === null || close === null) return null;
    const closeTime = row.length > 6 ? num(row[6]) : null;
    let final = true;
    if (closeTime !== null && opts.nowSec != null) final = closeTime <= opts.nowSec;
    return {
      time,
      open,
      high,
      low,
      close,
      volume,
      source: opts.source != null ? String(opts.source) : "",
      final
    };
  }
  function bucket(timeSec, tf) {
    const s = tfSeconds(tf);
    if (!s || timeSec == null || !Number.isFinite(timeSec)) return timeSec;
    return Math.floor(timeSec / s) * s;
  }
  function bucketEnd(timeSec, tf) {
    const s = tfSeconds(tf);
    return s ? bucket(timeSec, tf) + s : timeSec;
  }
  function isFinalAt(c, tf, nowSec) {
    if (!c || nowSec == null) return !!c.final;
    const s = tfSeconds(tf);
    return s ? bucketEnd(c.time, tf) <= nowSec : !!c.final;
  }
  function isStale(c, tf, nowSec, toleranceSec = 0) {
    if (!c || nowSec == null) return false;
    const s = tfSeconds(tf);
    if (!s) return false;
    return nowSec - c.time > s + toleranceSec;
  }

  // src/core/data/rateLimit.js
  var rateLimit_exports = {};
  __export(rateLimit_exports, {
    RateLimited: () => RateLimited,
    createFixedWindow: () => createFixedWindow,
    createRateLimiter: () => createRateLimiter
  });
  var RateLimited = class extends Error {
    constructor(retryAfterMs, provider) {
      super(`RATE_LIMITED${provider ? " " + provider : ""} retry in ${Math.ceil(retryAfterMs)}ms`);
      this.name = "RateLimited";
      this.retryAfterMs = Math.max(0, retryAfterMs);
      this.provider = provider || null;
    }
  };
  function createRateLimiter(opts = {}) {
    const capacity = Math.max(1, opts.capacity == null ? 1 : Number(opts.capacity));
    const refillPerSec = Math.max(1e-3, opts.refillPerSec == null ? 1 : Number(opts.refillPerSec));
    const provider = opts.provider || null;
    let tokens = capacity;
    let last = null;
    function refill(now) {
      if (last === null) {
        last = now;
        return;
      }
      if (now <= last) return;
      const elapsedSec = (now - last) / 1e3;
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
        return (1 - tokens) / refillPerSec * 1e3;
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
      }
    };
  }
  function createFixedWindow(opts = {}) {
    const limit = Math.max(1, Number(opts.limit) || 1);
    const windowMs = Math.max(1e3, Number(opts.windowMs) || 6e4);
    const provider = opts.provider || null;
    let count = 0;
    let windowStart = 0;
    return {
      limit,
      windowMs,
      available(now = Date.now()) {
        if (now - windowStart >= windowMs) {
          windowStart = now;
          count = 0;
        }
        return Math.max(0, limit - count);
      },
      tryTake(now = Date.now()) {
        if (now - windowStart >= windowMs) {
          windowStart = now;
          count = 0;
        }
        if (count >= limit) return false;
        count++;
        return true;
      },
      retryAfterMs(now = Date.now()) {
        if (now - windowStart >= windowMs) return 0;
        if (count < limit) return 0;
        return windowMs - (now - windowStart);
      },
      reset(now = Date.now()) {
        windowStart = now;
        count = 0;
      }
    };
  }

  // src/core/data/registry.js
  var registry_exports = {};
  __export(registry_exports, {
    HEALTH: () => HEALTH,
    createRegistry: () => createRegistry
  });
  var HEALTH = { OK: "ok", DEGRADED: "degraded", DOWN: "down" };
  var REQUIRED = ["id", "capabilities", "history"];
  function fail(msg) {
    throw new Error("PROVIDER_INVALID: " + msg);
  }
  function createRegistry(opts = {}) {
    const now = opts.now || (() => Date.now());
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const failureThreshold = opts.failureThreshold || 2;
    const downThreshold = opts.downThreshold || 5;
    const providers2 = /* @__PURE__ */ new Map();
    const status = /* @__PURE__ */ new Map();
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
      s.lastError = err ? String(err.message || err) : "unknown";
      s.lastErrorAt = now();
      recompute(s);
    }
    function validate(p) {
      if (!p || typeof p !== "object") fail("not an object");
      for (const k of REQUIRED) if (p[k] == null) fail(`missing "${k}"`);
      if (typeof p.id !== "string" || !p.id) fail("id must be a non-empty string");
      if (typeof p.history !== "function") fail("history() must be a function");
      if (typeof p.capabilities !== "object") fail("capabilities must be an object");
      if (p.subscribe != null && typeof p.subscribe !== "function") fail("subscribe() must be a function");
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
        if (providers2.has(id)) fail(`duplicate id "${id}"`);
        const rl = p.limits && p.limits.restPerSec > 0 ? createRateLimiter({ capacity: p.limits.restPerSec, refillPerSec: p.limits.restPerSec, provider: id }) : null;
        providers2.set(id, Object.assign(/* @__PURE__ */ Object.create(null), p, { id, _rl: rl }));
        statusOf(id);
        return id;
      },
      unregister(id) {
        const key = String(id).toUpperCase();
        status.delete(key);
        return providers2.delete(key);
      },
      has(id) {
        return providers2.has(String(id).toUpperCase());
      },
      get(id) {
        return providers2.get(String(id).toUpperCase()) || null;
      },
      list() {
        return [...providers2.values()];
      },
      /** Capability question, safe for unknown ids. */
      supports(id, capability) {
        const p = providers2.get(String(id).toUpperCase());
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
        const all = wanted.length ? wanted : [...providers2.keys()];
        const usable = all.filter((id) => {
          const p = providers2.get(id);
          if (!p) return false;
          if (tf && p.capabilities.timeframes && p.capabilities.timeframes.length && !p.capabilities.timeframes.includes(tf)) return false;
          const st = statusOf(id).state;
          if (st === HEALTH.DOWN) return allowDown;
          if (st === HEALTH.DEGRADED) return allowDegraded;
          return true;
        });
        const rank = { [HEALTH.OK]: 0, [HEALTH.DEGRADED]: 1, [HEALTH.DOWN]: 2 };
        return usable.map((id, i) => ({ id, i, ok: rank[statusOf(id).state] ?? 3 })).sort((a, b) => a.ok - b.ok || a.i - b.i).map((x) => x.id);
      },
      /** Public health snapshot for the UI (source badge: green/yellow/red). */
      health(id) {
        const key = String(id).toUpperCase();
        const p = providers2.get(key);
        if (!p) return { state: HEALTH.DOWN, detail: "unknown provider" };
        const s = statusOf(key);
        const own = typeof p.health === "function" ? safeHealth(p) : null;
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
          rateRemaining: p._rl ? p._rl.available(now()) : Infinity
        };
      },
      healthAll() {
        return [...providers2.keys()].map((id) => registry.health(id));
      },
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
        const p = providers2.get(key);
        if (!p) throw new Error("UNKNOWN_PROVIDER " + key);
        if (!q || !q.symbol) throw new Error("BAD_QUERY: symbol is required");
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
        if (!cands.length) throw new Error("NO_PROVIDER " + (q && q.symbol));
        const tried = [];
        let lastErr = null;
        for (const id of cands) {
          tried.push(id);
          try {
            const candles = await registry.history(id, q);
            return { candles, source: id, tried };
          } catch (e) {
            lastErr = e;
            if (e && /RATE_LIMITED/.test(e.message)) break;
          }
        }
        throw lastErr || new Error("ALL_PROVIDERS_FAILED");
      },
      /** Open a live stream; records health from onStatus/error callbacks. */
      subscribe(id, q) {
        const key = String(id).toUpperCase();
        const p = providers2.get(key);
        if (!p) throw new Error("UNKNOWN_PROVIDER " + key);
        if (typeof p.subscribe !== "function") throw new Error("NO_STREAM " + key);
        const handle = p.subscribe(Object.assign({}, q, {
          onStatus: (st, detail) => {
            if (typeof q.onStatus === "function") q.onStatus(st, detail);
            if (st === "ok") recordOk(key);
            else if (st === "error") recordError(key, detail || new Error("stream error"));
          },
          onCandle: (c) => q.onCandle && q.onCandle(c)
        }));
        return handle;
      },
      /** Reset failure counters (e.g. after the network comes back). */
      resetHealth(id) {
        if (id == null) {
          status.clear();
          return;
        }
        status.delete(String(id).toUpperCase());
      },
      /** Seconds per timeframe, re-exported so callers need one import. */
      tfSeconds,
      _recordOk: recordOk,
      _recordError: recordError
    };
    return registry;
  }
  function safeHealth(p) {
    try {
      return p.health();
    } catch (e) {
      return { state: HEALTH.DEGRADED, detail: String(e.message || e) };
    }
  }

  // src/core/data/candleStore.js
  var candleStore_exports = {};
  __export(candleStore_exports, {
    createCandleStore: () => createCandleStore,
    createMemoryBackend: () => createMemoryBackend
  });
  function createCandleStore(opts = {}) {
    const max = Math.max(100, Math.floor(opts.max == null ? 5e3 : opts.max));
    const backend = opts.backend || null;
    const id = opts.id || "default";
    let bars = [];
    let tf = null;
    let dirty = false;
    let saveChain = Promise.resolve();
    function trim() {
      if (bars.length > max) bars.splice(0, bars.length - max);
    }
    function put(c) {
      if (!c || !Number.isFinite(c.time)) return false;
      let lo = 0, hi = bars.length - 1, at = bars.length;
      while (lo <= hi) {
        const mid = lo + hi >> 1;
        if (bars[mid].time === c.time) {
          bars[mid] = c;
          return true;
        }
        if (bars[mid].time < c.time) lo = mid + 1;
        else {
          at = mid;
          hi = mid - 1;
        }
      }
      bars.splice(at, 0, c);
      return true;
    }
    function mergeMany(list) {
      if (!Array.isArray(list) || !list.length) return 0;
      let n = 0;
      for (const c of list) if (put(c)) n++;
      trim();
      return n;
    }
    function persist() {
      if (!backend || !backend.save) return Promise.resolve();
      saveChain = saveChain.catch(() => {
      }).then(() => backend.save(id, bars.slice()));
      return saveChain;
    }
    const store = {
      get max() {
        return max;
      },
      /**
       * Adopt a timeframe: changing to a *different* timeframe invalidates the
       * whole series, but the very first assignment merely records it — the
       * store starts empty, so there is nothing to discard yet.
       */
      setTimeframe(next) {
        if (next === tf) return tf;
        const adopting = tf === null || tf === void 0;
        tf = next;
        if (!adopting) {
          bars = [];
          dirty = true;
        }
        return tf;
      },
      getTimeframe() {
        return tf;
      },
      /** Replace the series wholesale (a fresh history fetch). */
      reset(list) {
        bars = Array.isArray(list) ? list.filter((c) => c && Number.isFinite(c.time)) : [];
        bars.sort((a, b) => a.time - b.time);
        const out = [];
        for (let i = 0; i < bars.length; i++) {
          if (i + 1 < bars.length && bars[i].time === bars[i + 1].time) continue;
          out.push(bars[i]);
        }
        bars = out;
        trim();
        dirty = true;
        return bars.length;
      },
      /** Merge a page of history without discarding what we already hold. */
      merge(list) {
        const n = mergeMany(list);
        if (n) dirty = true;
        return n;
      },
      /** Update/append the live bar (most frequent path). */
      update(c) {
        if (!put(c)) return false;
        trim();
        dirty = true;
        return true;
      },
      /** Replace the last bar when it is still forming — the common WS case. */
      upsert(c) {
        return store.update(c);
      },
      count() {
        return bars.length;
      },
      isEmpty() {
        return bars.length === 0;
      },
      /** Read-only view; callers must not mutate it. */
      all() {
        return bars;
      },
      at(i) {
        if (i < 0) i = bars.length + i;
        return bars[i] || null;
      },
      last() {
        return bars.length ? bars[bars.length - 1] : null;
      },
      first() {
        return bars.length ? bars[0] : null;
      },
      /** Inclusive [from, to] window by time; either bound may be null. */
      slice(from, to) {
        const n = bars.length;
        if (n === 0) return [];
        let start = 0;
        if (from != null) {
          let lo = 0, hi = n;
          while (lo < hi) {
            const m = lo + hi >> 1;
            if (bars[m].time < from) lo = m + 1;
            else hi = m;
          }
          start = lo;
        }
        let end = n;
        if (to != null) {
          let lo = start, hi = n;
          while (lo < hi) {
            const m = lo + hi >> 1;
            if (bars[m].time <= to) lo = m + 1;
            else hi = m;
          }
          end = lo;
        }
        return bars.slice(start, end);
      },
      /** Drop everything older than `keepFrom` (optional, in addition to max). */
      trimBefore(keepFrom) {
        if (keepFrom == null || !bars.length) return 0;
        let n = 0;
        while (n < bars.length && bars[n].time < keepFrom) n++;
        if (n) {
          bars.splice(0, n);
          dirty = true;
        }
        return n;
      },
      clear() {
        bars = [];
        dirty = true;
      },
      /** Load a persisted series (no-op when there is no backend). */
      async load() {
        if (!backend || !backend.load) return 0;
        try {
          const saved = await backend.load(id);
          if (Array.isArray(saved) && saved.length) {
            store.reset(saved);
            dirty = false;
            return bars.length;
          }
        } catch {
        }
        return 0;
      },
      /** Persist when something changed since the last save. */
      flush(force) {
        if (!dirty && !force) return Promise.resolve(false);
        dirty = false;
        return persist().then(() => true);
      },
      isDirty() {
        return dirty;
      }
    };
    return store;
  }
  function createMemoryBackend(seed = {}) {
    const map = new Map(Object.entries(seed));
    return {
      async save(id, candles) {
        map.set(id, candles);
      },
      async load(id) {
        return map.has(id) ? map.get(id) : null;
      },
      peek(id) {
        return map.get(id);
      }
    };
  }

  // src/core/data/quality.js
  var quality_exports = {};
  __export(quality_exports, {
    checkQuality: () => checkQuality
  });
  function checkQuality(candles, opts = {}) {
    if (!Array.isArray(candles) || candles.length === 0) {
      return {
        ok: false,
        health: "red",
        count: 0,
        issues: [{ type: "empty", message: "No candles" }],
        stats: { gaps: 0, duplicates: 0, outOfOrder: 0, flat: 0, spikes: 0 }
      };
    }
    const tfSec = tfSeconds(opts.tf || 0);
    const gapThreshold = tfSec > 0 ? tfSec * (opts.gapTolerance || 1.5) : 0;
    const atrPeriod = Math.max(2, opts.atrPeriod || 14);
    const atrMult = Math.max(1.5, opts.atrMultiplier || 5);
    const maxFlatRatio = opts.maxFlatRatio ?? 0.2;
    const issues = [];
    const stats = { gaps: 0, duplicates: 0, outOfOrder: 0, flat: 0, spikes: 0 };
    let trSum = 0;
    let atr = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (!c || !Number.isFinite(c.time) || !Number.isFinite(c.open) || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
        issues.push({ type: "invalid", index: i, time: c && c.time });
        continue;
      }
      if (c.open === c.high && c.high === c.low && c.low === c.close) {
        stats.flat++;
        issues.push({ type: "flat", index: i, time: c.time });
      }
      if (i > 0) {
        const prev = candles[i - 1];
        if (prev && Number.isFinite(prev.time)) {
          const dt = c.time - prev.time;
          if (dt === 0) {
            stats.duplicates++;
            issues.push({ type: "duplicate", index: i, time: c.time });
          } else if (dt < 0) {
            stats.outOfOrder++;
            issues.push({ type: "outOfOrder", index: i, time: c.time, prevTime: prev.time });
          } else if (gapThreshold > 0 && dt > gapThreshold) {
            stats.gaps++;
            issues.push({ type: "gap", index: i, time: c.time, gapSeconds: dt });
          }
          const tr = Math.max(
            c.high - c.low,
            Math.abs(c.high - prev.close),
            Math.abs(c.low - prev.close)
          );
          if (i <= atrPeriod) {
            trSum += tr;
            if (i === atrPeriod) atr = trSum / atrPeriod;
          } else {
            if (atr > 0 && tr > atr * atrMult) {
              stats.spikes++;
              issues.push({ type: "spike", index: i, time: c.time, tr, atr });
            }
            atr = (atr * (atrPeriod - 1) + tr) / atrPeriod;
          }
        }
      }
    }
    const flatRatio = stats.flat / candles.length;
    let health = "green";
    if (stats.outOfOrder > 0 || stats.duplicates > 0 || flatRatio >= maxFlatRatio || stats.spikes > 0) {
      health = stats.outOfOrder > 0 || flatRatio >= maxFlatRatio ? "red" : "yellow";
    } else if (stats.gaps > 0 || stats.flat > 0) {
      health = "yellow";
    }
    return {
      ok: health !== "red",
      health,
      count: candles.length,
      issues,
      stats
    };
  }

  // src/core/risk/riskEngine.js
  var riskEngine_exports = {};
  __export(riskEngine_exports, {
    createRiskEngine: () => createRiskEngine
  });
  var DEFAULT_LIMITS = {
    maxSize: 10,
    // max units / lots per order
    maxDailyLoss: 500,
    // max realized+unrealized daily loss (positive number)
    maxOpenTrades: 5,
    // max concurrent open positions
    maxSpreadPct: 0.5,
    // max bid-ask spread in % of mid price
    requireFinalCandle: true,
    // reject signals from unclosed bars (final !== true)
    maxAuditEntries: 500
  };
  function createRiskEngine(opts = {}) {
    const limits = { ...DEFAULT_LIMITS, ...opts };
    const now = typeof opts.now === "function" ? opts.now : () => Date.now();
    let killSwitch = !!opts.killSwitch;
    const auditLog = [];
    function record(allowed, reason, order) {
      const entry = {
        time: now(),
        allowed,
        reason: reason || "OK",
        symbol: order && order.symbol ? String(order.symbol) : "",
        side: order && order.side ? String(order.side) : "",
        size: order && Number.isFinite(Number(order.size)) ? Number(order.size) : 0,
        paper: !!(order && order.paper)
      };
      auditLog.push(entry);
      if (auditLog.length > limits.maxAuditEntries) {
        auditLog.splice(0, auditLog.length - limits.maxAuditEntries);
      }
      return entry;
    }
    function reject(reason, order) {
      const entry = record(false, reason, order);
      return { allowed: false, reason, entry };
    }
    return {
      getLimits() {
        return { ...limits };
      },
      isKilled() {
        return killSwitch;
      },
      setKillSwitch(active) {
        killSwitch = !!active;
        record(!killSwitch, killSwitch ? "KILL_SWITCH_ON" : "KILL_SWITCH_OFF", null);
        return killSwitch;
      },
      getAuditLog(limit = 100) {
        return auditLog.slice(-Math.max(1, limit));
      },
      clearAuditLog() {
        auditLog.length = 0;
      },
      /**
       * Evaluate whether an order may be sent.
       * @param {{ symbol:string, side:'buy'|'sell', size:number, reduceOnly?:boolean, paper?:boolean }} order
       * @param {{
       *   dailyLoss?: number,      // positive loss amount today
       *   openTrades?: number,
       *   stale?: boolean,
       *   spreadPct?: number,
       *   candle?: { final?: boolean },
       * }} [state]
       */
      evaluate(order, state = {}) {
        if (!order || !order.symbol) return reject("INVALID_ORDER", order);
        const size = Number(order.size);
        if (!Number.isFinite(size) || size <= 0) return reject("INVALID_SIZE", order);
        if (killSwitch && !order.reduceOnly) return reject("KILL_SWITCH_ACTIVE", order);
        if (state.stale === true) return reject("STALE_DATA", order);
        if (limits.requireFinalCandle && state.candle && state.candle.final !== true && !order.reduceOnly) {
          return reject("UNCLOSED_CANDLE", order);
        }
        if (Number.isFinite(state.spreadPct) && state.spreadPct > limits.maxSpreadPct && !order.reduceOnly) {
          return reject("SPREAD_TOO_HIGH", order);
        }
        if (size > limits.maxSize && !order.reduceOnly) {
          return reject("MAX_SIZE_EXCEEDED", order);
        }
        if (!order.reduceOnly) {
          const dailyLoss = Number(state.dailyLoss || 0);
          if (Number.isFinite(dailyLoss) && dailyLoss >= limits.maxDailyLoss) {
            return reject("DAILY_LOSS_LIMIT", order);
          }
          const openTrades = Number(state.openTrades || 0);
          if (Number.isFinite(openTrades) && openTrades >= limits.maxOpenTrades) {
            return reject("MAX_OPEN_TRADES", order);
          }
        }
        const entry = record(true, "OK", order);
        return { allowed: true, reason: "OK", entry };
      }
    };
  }

  // src/core/strategies/backtest.js
  var backtest_exports = {};
  __export(backtest_exports, {
    runBacktest: () => runBacktest
  });
  function runBacktest(bars, onBar, opts = {}) {
    if (!Array.isArray(bars) || typeof onBar !== "function") {
      throw new Error("BAD_BACKTEST_ARGS: bars array and onBar function are required");
    }
    const initialCapital = opts.initialCapital > 0 ? opts.initialCapital : 1e4;
    const size = opts.size > 0 ? opts.size : 1;
    const commRate = Math.max(0, opts.commissionPct || 0) / 100;
    const slipRate = Math.max(0, opts.slippageBps || 0) / 1e4;
    let equity = initialCapital;
    let peakEquity = initialCapital;
    let maxDrawdown = 0;
    let maxDrawdownPct = 0;
    let pos = null;
    let pendingSignal = null;
    const trades = [];
    const applySlip = (price, side, isEntry) => {
      const dir = side === "buy" === isEntry ? 1 : -1;
      return price * (1 + dir * slipRate);
    };
    const closePos = (exitBar, reason) => {
      if (!pos) return;
      const exitPrice = applySlip(exitBar.open, pos.side, false);
      const gross = pos.side === "buy" ? (exitPrice - pos.entryPrice) * pos.size : (pos.entryPrice - exitPrice) * pos.size;
      const fee = (pos.entryPrice + exitPrice) * pos.size * commRate;
      const pnl = gross - fee;
      equity += pnl;
      if (equity > peakEquity) peakEquity = equity;
      const dd = peakEquity - equity;
      if (dd > maxDrawdown) maxDrawdown = dd;
      const ddPct = peakEquity > 0 ? dd / peakEquity * 100 : 0;
      if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
      trades.push({
        side: pos.side,
        entryTime: pos.entryTime,
        exitTime: exitBar.time,
        entryPrice: pos.entryPrice,
        exitPrice,
        size: pos.size,
        pnl,
        reason
      });
      pos = null;
    };
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      if (!bar || bar.final === false) continue;
      if (pendingSignal) {
        if (pendingSignal === "close" && pos) {
          closePos(bar, "signal");
        } else if (pendingSignal === "buy" || pendingSignal === "sell") {
          if (pos && pos.side !== pendingSignal) closePos(bar, "reverse");
          if (!pos) {
            pos = {
              side: pendingSignal,
              entryPrice: applySlip(bar.open, pendingSignal, true),
              entryTime: bar.time,
              size
            };
          }
        }
        pendingSignal = null;
      }
      const sig = onBar(bar, i, bars);
      if (sig === "buy" || sig === "sell" || sig === "close") {
        pendingSignal = sig;
      }
    }
    const lastClosed = [...bars].reverse().find((b) => b && b.final !== false);
    if (pos && lastClosed) {
      closePos({ open: lastClosed.close, time: lastClosed.time }, "eod");
    }
    let wins = 0;
    let losses = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    for (const t of trades) {
      if (t.pnl >= 0) {
        wins++;
        grossProfit += t.pnl;
      } else {
        losses++;
        grossLoss += Math.abs(t.pnl);
      }
    }
    const totalTrades = trades.length;
    const netProfit = equity - initialCapital;
    const winRate = totalTrades > 0 ? wins / totalTrades : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
    const expectancy = totalTrades > 0 ? netProfit / totalTrades : 0;
    return {
      initialCapital,
      finalEquity: equity,
      netProfit,
      totalTrades,
      wins,
      losses,
      winRate,
      grossProfit,
      grossLoss,
      profitFactor,
      maxDrawdown,
      maxDrawdownPct,
      expectancy,
      trades
    };
  }

  // src/core/data/providers/binance.js
  var BINANCE_INTERVALS = [
    "1s",
    "1m",
    "3m",
    "5m",
    "15m",
    "30m",
    "1h",
    "2h",
    "4h",
    "6h",
    "8h",
    "12h",
    "1d",
    "3d",
    "1w",
    "1M"
  ];
  function toBinanceInterval(tf) {
    const map = { "1D": "1d", "1W": "1w", "1M": "1M", "1d": "1d", "1w": "1w" };
    return map[tf] || tf;
  }
  function createBinanceProvider(opts) {
    const {
      restUrl,
      wsUrls,
      fetchJson,
      createSocket
    } = opts;
    if (!restUrl) throw new Error("PROVIDER_INVALID: restUrl is required");
    if (typeof fetchJson !== "function") throw new Error("PROVIDER_INVALID: fetchJson is required");
    if (typeof createSocket !== "function") throw new Error("PROVIDER_INVALID: createSocket is required");
    const id = (opts.id || "BINANCE").toUpperCase();
    const label = opts.label || (id === "BINANCEF" ? "Binance Futures" : "Binance Spot");
    const maxPages = Math.max(1, opts.maxPages || 6);
    const pollMs = Math.max(250, opts.pollMs || 1500);
    const wsTimeoutMs = Math.max(500, opts.wsTimeoutMs || 6e3);
    const now = opts.now || (() => Date.now());
    const limit = opts.limits && opts.limits.maxCandles || 5e3;
    const restPerSec = opts.limits && opts.limits.restPerSec || 10;
    const hosts = (wsUrls && wsUrls.length ? wsUrls : []).slice();
    const klinesPath = opts.klinesPath || "/api/v3/klines";
    function restBase() {
      return String(restUrl).replace(/\/$/, "");
    }
    function klines(qs) {
      return `${restBase()}${klinesPath}?${qs}`;
    }
    function wsBase() {
      return hosts.length ? hosts[0] : "";
    }
    function rotateHost() {
      if (hosts.length > 1) hosts.push(hosts.shift());
    }
    function wsUrl(symbol, tf) {
      const interval = toBinanceInterval(tf);
      const stream = `${String(symbol).toLowerCase()}@kline_${interval}`;
      const base = wsBase().replace(/\/$/, "");
      return base.includes("/ws") ? `${base}/${stream}` : `${base}/ws/${stream}`;
    }
    const provider = {
      id,
      label,
      capabilities: {
        history: true,
        stream: hosts.length > 0,
        timeframes: BINANCE_INTERVALS,
        symbols: "exchange"
      },
      limits: { restPerSec, maxCandles: limit },
      /**
       * Backfill OHLCV, paging backwards from `to` (or now) while `from` allows.
       * @returns {Promise<Array>} canonical candles (sorted, deduped)
       */
      async history({ symbol, tf, from, to, limit: want }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        const interval = toBinanceInterval(tf);
        const endTime = to != null ? Math.floor(to) : void 0;
        const wantCount = Math.min(limit, Math.max(1, want || 500));
        const rows = [];
        let cursorEnd = endTime;
        let pages = 0;
        const effectiveFrom = from != null ? Math.floor(from) : null;
        while (pages < maxPages && rows.length < wantCount) {
          const pageLimit = Math.min(1e3, wantCount - rows.length);
          if (pageLimit <= 0) break;
          const qs = new URLSearchParams({ symbol: String(symbol).toUpperCase(), interval });
          if (cursorEnd != null) qs.set("endTime", String(cursorEnd));
          qs.set("limit", String(pageLimit));
          const page = await fetchJson(klines(qs));
          if (!Array.isArray(page) || page.length === 0) break;
          rows.unshift(...page);
          pages++;
          const oldestOpen = Number(page[0][0]);
          if (effectiveFrom != null && oldestOpen <= effectiveFrom) break;
          if (page.length < pageLimit) break;
          cursorEnd = oldestOpen - 1;
        }
        const t = now();
        return rows.map((r) => ({
          time: Math.floor(Number(r[0]) / 1e3),
          // Binance uses ms
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]) || 0,
          source: id,
          // row[6] is closeTime in ms: only the newest bar can still be forming
          final: r[6] == null ? true : Number(r[6]) <= t
        })).sort((a, b) => a.time - b.time);
      },
      /**
       * Subscribe to the kline stream with reconnect + host rotation, plus a
       * REST poll fallback for networks where the WebSocket is blocked.
       *
       * @returns {{close:() => void, url:string, polling:boolean}}
       */
      subscribe({ symbol, tf, onCandle, onStatus }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        if (!hosts.length) throw new Error("NO_STREAM " + id);
        let closed = false;
        let ws = null;
        let pollTimer = null;
        let wsTimer = null;
        let reconnectTimer = null;
        let attempts = 0;
        let gotMessage = false;
        let polling = false;
        const status = (s, d) => {
          if (typeof onStatus === "function") onStatus(s, d);
        };
        async function pollOnce() {
          if (closed || gotMessage) {
            stopPoll();
            return;
          }
          const interval = toBinanceInterval(tf);
          const qs = new URLSearchParams({
            symbol: String(symbol).toUpperCase(),
            interval,
            limit: "2"
          });
          try {
            const page = await fetchJson(klines(qs));
            if (!Array.isArray(page) || closed || gotMessage) return;
            const r = page[page.length - 1];
            if (!r) return;
            const bar = {
              time: Math.floor(Number(r[0]) / 1e3),
              open: Number(r[1]),
              high: Number(r[2]),
              low: Number(r[3]),
              close: Number(r[4]),
              volume: Number(r[5]) || 0,
              source: id,
              final: Number(r[6]) != null && Number(r[6]) <= now()
              // closeTime (ms)
            };
            if (typeof onCandle === "function") onCandle(bar);
            status("ok", "rest-poll");
          } catch (e) {
            status("error", String(e && e.message || e));
          }
        }
        function startPoll() {
          if (polling || closed) return;
          polling = true;
          pollOnce();
          pollTimer = setInterval(pollOnce, pollMs);
        }
        function stopPoll() {
          polling = false;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
        }
        function connect() {
          if (closed) return;
          const url = wsUrl(symbol, tf);
          try {
            ws = createSocket(url);
          } catch (e) {
            status("error", String(e && e.message || e));
            scheduleReconnect();
            return;
          }
          wsTimer = setTimeout(() => {
            if (gotMessage || closed) return;
            startPoll();
            try {
              if (ws && ws.readyState !== 3) ws.close();
            } catch {
            }
          }, wsTimeoutMs);
          ws.onopen = () => {
            attempts = 0;
            status("ok", "ws-open");
          };
          ws.onerror = (e) => {
            status("error", String(e && e.message || e || "ws error"));
          };
          ws.onclose = () => {
            if (wsTimer) {
              clearTimeout(wsTimer);
              wsTimer = null;
            }
            if (closed) return;
            gotMessage = false;
            startPoll();
            scheduleReconnect();
          };
          ws.onmessage = (ev) => {
            if (closed) return;
            let msg;
            try {
              msg = JSON.parse(ev.data);
            } catch {
              return;
            }
            if (!msg || !msg.k) return;
            if (!gotMessage) {
              gotMessage = true;
              stopPoll();
              attempts = 0;
              status("ok", "ws-stream");
            }
            const k = msg.k;
            if (typeof onCandle === "function") {
              onCandle({
                time: Math.floor(Number(k.t) / 1e3),
                open: Number(k.o),
                high: Number(k.h),
                low: Number(k.l),
                close: Number(k.c),
                volume: Number(k.v) || 0,
                source: id,
                final: !!k.x
                // k.x = this candle is closed
              });
            }
          };
        }
        function scheduleReconnect() {
          if (closed || reconnectTimer) return;
          attempts++;
          const wait = Math.min(3e5, 1e3 * 2 ** Math.min(attempts - 1, 9));
          if (attempts >= 3) rotateHost();
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, wait);
        }
        startPoll();
        connect();
        return {
          get polling() {
            return polling;
          },
          get attempts() {
            return attempts;
          },
          close() {
            closed = true;
            stopPoll();
            if (wsTimer) {
              clearTimeout(wsTimer);
              wsTimer = null;
            }
            if (reconnectTimer) {
              clearTimeout(reconnectTimer);
              reconnectTimer = null;
            }
            try {
              if (ws && ws.readyState !== 3) ws.close();
            } catch {
            }
            ws = null;
          }
        };
      }
    };
    return provider;
  }

  // src/core/data/providers/okx.js
  var OKX_MAP = {
    "1m": "1m",
    "3m": "3m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "1H",
    "2h": "2H",
    "4h": "4H",
    "6h": "6Hutc",
    "12h": "12Hutc",
    "1d": "1Dutc",
    "1D": "1Dutc",
    "1w": "1Wutc",
    "1W": "1Wutc",
    "1M": "1Mutc"
  };
  var OKX_INTERVALS = Object.keys(OKX_MAP);
  function toOkxInterval(tf) {
    return OKX_MAP[tf] || tf;
  }
  function toOkxInstId(symbol) {
    const s = String(symbol).toUpperCase().trim();
    if (s.includes("-")) return s;
    const m = s.match(/^([A-Z0-9]+?)(USDT|USDC|BTC|ETH|USD)$/);
    return m ? `${m[1]}-${m[2]}` : s;
  }
  function createOkxProvider(opts) {
    const { fetchJson, createSocket } = opts;
    if (typeof fetchJson !== "function") throw new Error("PROVIDER_INVALID: fetchJson is required");
    if (typeof createSocket !== "function") throw new Error("PROVIDER_INVALID: createSocket is required");
    const id = (opts.id || "OKX").toUpperCase();
    const label = opts.label || "OKX";
    const restUrl = String(opts.restUrl || "https://www.okx.com").replace(/\/$/, "");
    const hosts = (opts.wsUrls && opts.wsUrls.length ? opts.wsUrls : ["wss://ws.okx.com:8443/ws/v5/business"]).slice();
    const maxPages = Math.max(1, opts.maxPages || 6);
    const pollMs = Math.max(250, opts.pollMs || 1500);
    const wsTimeoutMs = Math.max(500, opts.wsTimeoutMs || 6e3);
    const now = opts.now || (() => Date.now());
    const limit = opts.limits && opts.limits.maxCandles || 3e3;
    const restPerSec = opts.limits && opts.limits.restPerSec || 10;
    const rotateHost = () => {
      if (hosts.length > 1) hosts.push(hosts.shift());
    };
    function parseRow(r, tf) {
      const c = fromKline(r, { source: id });
      if (!c) return null;
      c.time = Math.floor(c.time / 1e3);
      if (r[8] === "0" || r[8] === "1") c.final = r[8] === "1";
      else c.final = isFinalAt(c.time, tf, now());
      return c;
    }
    return {
      id,
      label,
      capabilities: {
        history: true,
        stream: hosts.length > 0,
        timeframes: OKX_INTERVALS,
        symbols: "exchange"
      },
      limits: { restPerSec, maxCandles: limit },
      async history({ symbol, tf, from, to, limit: want }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        const instId = toOkxInstId(symbol);
        const bar = toOkxInterval(tf);
        const wantCount = Math.min(limit, Math.max(1, want || 300));
        const effectiveFrom = from != null ? Math.floor(from) : null;
        let after = to != null ? Math.floor(to) : null;
        let pages = 0;
        const rows = [];
        while (pages < maxPages && rows.length < wantCount) {
          const ep = pages === 0 && to == null ? "candles" : "history-candles";
          const pageCap = ep === "candles" ? 300 : 100;
          const pageLimit = Math.min(pageCap, wantCount - rows.length);
          const qs = new URLSearchParams({ instId, bar, limit: String(pageLimit) });
          if (after != null) qs.set("after", String(after));
          const res = await fetchJson(`${restUrl}/api/v5/market/${ep}?${qs}`);
          const data = res && Array.isArray(res.data) ? res.data : [];
          if (!data.length) break;
          for (const r of data) {
            const c = parseRow(r, tf);
            if (c) rows.push(c);
          }
          pages++;
          const oldestMs = Number(data[data.length - 1][0]);
          if (!Number.isFinite(oldestMs)) break;
          if (effectiveFrom != null && oldestMs <= effectiveFrom) break;
          if (data.length < pageLimit) break;
          after = oldestMs;
        }
        rows.sort((a, b) => a.time - b.time);
        const fromSec = effectiveFrom != null ? Math.floor(effectiveFrom / 1e3) : null;
        const toSec = to != null ? Math.floor(to / 1e3) : null;
        const filtered = rows.filter((c) => (fromSec == null || c.time >= fromSec) && (toSec == null || c.time <= toSec));
        return filtered.slice(-wantCount);
      },
      subscribe({ symbol, tf, onCandle, onStatus }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        if (!hosts.length) throw new Error("PROVIDER_UNSUPPORTED: no WebSocket hosts");
        const instId = toOkxInstId(symbol);
        const bar = toOkxInterval(tf);
        const channel = `candle${bar}`;
        const status = (s, detail) => {
          if (typeof onStatus === "function") onStatus(s, detail);
        };
        let closed = false;
        let ws = null;
        let pollTimer = null;
        let wsTimer = null;
        let reconnectTimer = null;
        let liveWs = false;
        let retry = 0;
        const stopPoll = () => {
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
        };
        const pollOnce = async () => {
          if (closed) return;
          try {
            const qs = new URLSearchParams({ instId, bar, limit: "2" });
            const res = await fetchJson(`${restUrl}/api/v5/market/candles?${qs}`);
            const data = res && Array.isArray(res.data) ? res.data : [];
            for (let i = data.length - 1; i >= 0; i--) {
              const c = parseRow(data[i], tf);
              if (c) onCandle(c);
            }
            if (!liveWs) status("polling");
          } catch (err) {
            status("error", err && err.message ? err.message : "poll failed");
          }
        };
        const startPoll = () => {
          if (closed || pollTimer) return;
          status("polling");
          pollOnce();
          pollTimer = setInterval(pollOnce, pollMs);
        };
        const connect = () => {
          if (closed) return;
          liveWs = false;
          const url = hosts[0];
          status("connecting", url);
          try {
            ws = createSocket(url);
          } catch {
            rotateHost();
            startPoll();
            return;
          }
          wsTimer = setTimeout(() => {
            if (!liveWs && !closed) startPoll();
          }, wsTimeoutMs);
          ws.onopen = () => {
            if (closed) return;
            retry = 0;
            try {
              ws.send(JSON.stringify({ op: "subscribe", args: [{ channel, instId }] }));
            } catch {
            }
          };
          ws.onmessage = (ev) => {
            if (closed) return;
            let msg;
            try {
              msg = JSON.parse(ev.data);
            } catch {
              return;
            }
            if (!msg || !Array.isArray(msg.data)) return;
            if (!liveWs) {
              liveWs = true;
              if (wsTimer) {
                clearTimeout(wsTimer);
                wsTimer = null;
              }
              stopPoll();
              status("live");
            }
            for (const r of msg.data) {
              const c = parseRow(r, tf);
              if (c) onCandle(c);
            }
          };
          ws.onerror = () => {
            if (closed) return;
            liveWs = false;
            startPoll();
          };
          ws.onclose = () => {
            if (closed) return;
            liveWs = false;
            if (wsTimer) {
              clearTimeout(wsTimer);
              wsTimer = null;
            }
            rotateHost();
            startPoll();
            const wait = Math.min(3e4, 1e3 * Math.pow(2, retry++));
            reconnectTimer = setTimeout(connect, wait);
          };
        };
        connect();
        return {
          close() {
            closed = true;
            stopPoll();
            if (wsTimer) {
              clearTimeout(wsTimer);
              wsTimer = null;
            }
            if (reconnectTimer) {
              clearTimeout(reconnectTimer);
              reconnectTimer = null;
            }
            if (ws) {
              try {
                ws.close();
              } catch {
              }
              ws = null;
            }
            status("closed");
          }
        };
      }
    };
  }

  // src/core/data/providers/yahoo.js
  var YAHOO_MAP = {
    XAUUSD: ["GC=F"],
    XAGUSD: ["SI=F"],
    US30: ["^DJI"],
    NAS100: ["^NDX"],
    SPX500: ["^GSPC"],
    US500: ["^GSPC"],
    GER40: ["^GDAXI"],
    UK100: ["^FTSE"],
    JPN225: ["^N225"],
    USOIL: ["CL=F"],
    WTIUSD: ["CL=F"],
    UKOIL: ["BZ=F"],
    BCOUSD: ["BZ=F"],
    DXY: ["DX-Y.NYB"],
    BTCUSD: ["BTC-USD"],
    ETHUSD: ["ETH-USD"]
  };
  var YAHOO_TF = {
    "1m": "1m",
    "2m": "2m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "60m",
    "1d": "1d",
    "1D": "1d",
    "1w": "1wk",
    "1W": "1wk",
    "1M": "1mo"
  };
  var YAHOO_MAXDAYS = {
    "1m": 7,
    "2m": 59,
    "5m": 59,
    "15m": 59,
    "30m": 59,
    "1h": 720,
    "1d": 2e4,
    "1D": 2e4,
    "1w": 2e4,
    "1W": 2e4,
    "1M": 2e4
  };
  var YAHOO_INTERVALS = Object.keys(YAHOO_TF);
  function yahooTickers(kind, sym) {
    const s = String(sym).toUpperCase().trim();
    if (YAHOO_MAP[s]) return YAHOO_MAP[s];
    if (kind === "FX" && /^[A-Z]{6}$/.test(s)) return [`${s}=X`];
    return [s];
  }
  function createYahooProvider(opts) {
    const { fetchJson } = opts;
    if (typeof fetchJson !== "function") throw new Error("PROVIDER_INVALID: fetchJson is required");
    const now = opts.now || (() => Date.now());
    const maxCandles = opts.limits && opts.limits.maxCandles || 5e3;
    const restPerSec = opts.limits && opts.limits.restPerSec || 4;
    const goodTicker = /* @__PURE__ */ new Map();
    return {
      id: "YAHOO",
      label: "Yahoo Finance",
      capabilities: {
        history: true,
        stream: false,
        timeframes: YAHOO_INTERVALS,
        symbols: "any"
      },
      limits: { restPerSec, maxCandles },
      async history({ symbol, tf, from, to, limit: want, kind }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        const iv = YAHOO_TF[tf];
        if (!iv) throw new Error(`BAD_QUERY: unsupported timeframe ${tf}`);
        const sec = tfSeconds(tf);
        const wantCount = Math.min(maxCandles, Math.max(1, want || 300));
        const endSec = to != null ? Math.floor(to / 1e3) : Math.floor(now() / 1e3) + 60;
        const maxSpan = (YAHOO_MAXDAYS[tf] || 720) * 86400;
        const minSpan = sec < 86400 ? 6 * 86400 : 0;
        const span = from != null ? Math.min(Math.max(1, endSec - Math.floor(from / 1e3)), maxSpan) : Math.min(Math.max(wantCount * sec * (tf === "1D" || tf === "1d" ? 1.5 : 1.7), minSpan), maxSpan);
        const startSec = Math.max(0, Math.floor(endSec - span));
        const sym = String(symbol).toUpperCase().trim();
        const tickers = goodTicker.has(sym) ? [goodTicker.get(sym)] : yahooTickers(kind, sym);
        let lastErr;
        for (const tk of tickers) {
          for (const host of ["query1", "query2"]) {
            try {
              const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(tk)}?interval=${iv}&period1=${startSec}&period2=${endSec}&includePrePost=false&events=`;
              const j = await fetchJson(url);
              const r = j && j.chart && j.chart.result && j.chart.result[0];
              if (!r || !Array.isArray(r.timestamp)) {
                const msg = j && j.chart && j.chart.error && j.chart.error.description || "NO_DATA";
                lastErr = new Error(msg);
                continue;
              }
              const q = r.indicators && r.indicators.quote && r.indicators.quote[0];
              if (!q) continue;
              const out = [];
              for (let i = 0; i < r.timestamp.length; i++) {
                if (q.open[i] == null || q.close[i] == null || q.high[i] == null || q.low[i] == null) continue;
                const vol = q.volume ? q.volume[i] || 0 : 0;
                if (iv !== "1d" && iv !== "1wk" && iv !== "1mo" && !vol && q.open[i] === q.close[i] && q.high[i] === q.low[i] && !/=X$/.test(tk)) {
                  continue;
                }
                const c = makeCandle({
                  time: r.timestamp[i],
                  open: q.open[i],
                  high: q.high[i],
                  low: q.low[i],
                  close: q.close[i],
                  volume: vol
                }, { source: "YAHOO", final: isFinalAt(r.timestamp[i], tf, now()) });
                if (c) out.push(c);
              }
              goodTicker.set(sym, tk);
              return out.slice(-wantCount);
            } catch (err) {
              lastErr = err;
            }
          }
        }
        throw lastErr || new Error("NO_DATA");
      }
    };
  }

  // src/core/data/providers/stooq.js
  var STOOQ_INTERVALS = ["1d", "1D", "1w", "1W", "1M"];
  function toStooqSymbol(kind, sym) {
    const s = String(sym).toLowerCase().trim();
    if (kind === "FX") return s;
    if (s.includes(".") || s.startsWith("^")) return s.replace("^gspc", "^spx");
    return `${s}.us`;
  }
  function createStooqProvider(opts) {
    const { fetchText } = opts;
    if (typeof fetchText !== "function") throw new Error("PROVIDER_INVALID: fetchText is required");
    const now = opts.now || (() => Date.now());
    const maxCandles = opts.limits && opts.limits.maxCandles || 5e3;
    const restPerSec = opts.limits && opts.limits.restPerSec || 2;
    return {
      id: "STOOQ",
      label: "Stooq",
      capabilities: {
        history: true,
        stream: false,
        timeframes: STOOQ_INTERVALS,
        symbols: "any"
      },
      limits: { restPerSec, maxCandles },
      async history({ symbol, tf, from, to, limit: want, kind }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        if (!STOOQ_INTERVALS.includes(tf)) throw new Error(`BAD_QUERY: unsupported timeframe ${tf}`);
        const iv = /w/i.test(tf) ? "w" : /M/.test(tf) ? "m" : "d";
        const stq = toStooqSymbol(kind, symbol);
        const csv = await fetchText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(stq)}&i=${iv}`);
        const lines = String(csv).trim().split(/\r?\n/).slice(1);
        const fromSec = from != null ? Math.floor(from / 1e3) : null;
        const toSec = to != null ? Math.floor(to / 1e3) : null;
        const wantCount = Math.min(maxCandles, Math.max(1, want || 300));
        const out = [];
        for (const line of lines) {
          const r = line.split(",");
          if (r.length < 5) continue;
          const ms = Date.parse(`${r[0]}T00:00:00Z`);
          if (!Number.isFinite(ms)) continue;
          const t = Math.floor(ms / 1e3);
          if (fromSec != null && t < fromSec) continue;
          if (toSec != null && t > toSec) continue;
          const c = makeCandle({
            time: t,
            open: r[1],
            high: r[2],
            low: r[3],
            close: r[4],
            volume: r[5] || 0
          }, { source: "STOOQ", final: isFinalAt(t, tf, now()) });
          if (c) out.push(c);
        }
        if (!out.length) throw new Error("NO_DATA");
        out.sort((a, b) => a.time - b.time);
        return out.slice(-wantCount);
      }
    };
  }

  // src/core/data/providers/ipcProvider.js
  var PRESETS = {
    MT5: {
      label: "MetaTrader 5",
      timeframes: ["1s", "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1D", "1w", "1W", "1M"],
      limits: { restPerSec: 10, maxCandles: 5e3 }
    },
    OANDA: {
      label: "OANDA",
      timeframes: ["5s", "10s", "15s", "30s", "1m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1D", "1w", "1W", "1M"],
      limits: { restPerSec: 10, maxCandles: 5e3 }
    },
    TD: {
      label: "Twelve Data",
      timeframes: ["1m", "5m", "15m", "30m", "1h", "2h", "4h", "1d", "1D", "1w", "1W", "1M"],
      limits: { restPerSec: 0.13, maxCandles: 5e3 }
    },
    CCXT: {
      label: "CCXT Exchange",
      timeframes: ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1D", "1w", "1W"],
      limits: { restPerSec: 4, maxCandles: 1e3 }
    }
  };
  function createIpcProvider(opts) {
    const id = String(opts.id || "").toUpperCase().trim();
    if (!id) throw new Error("PROVIDER_INVALID: id is required");
    if (typeof opts.fetchHistory !== "function") throw new Error("PROVIDER_INVALID: fetchHistory is required");
    const preset = PRESETS[id] || PRESETS.CCXT;
    const now = opts.now || (() => Date.now());
    const limits = { ...preset.limits, ...opts.limits || {} };
    const hasStream = typeof opts.pollTick === "function";
    const pollMs = Math.max(250, opts.pollMs || 2e3);
    return {
      id,
      label: opts.label || preset.label,
      capabilities: {
        history: true,
        stream: hasStream,
        timeframes: opts.timeframes || preset.timeframes,
        symbols: "account"
      },
      limits,
      async history({ symbol, tf, from, to, limit: want }) {
        if (!symbol) throw new Error("BAD_QUERY: symbol is required");
        const wantCount = Math.min(limits.maxCandles, Math.max(1, want || 300));
        const rows = await opts.fetchHistory({ symbol, tf, from, to, limit: wantCount });
        if (!Array.isArray(rows)) return [];
        const out = [];
        for (const r of rows) {
          const c = makeCandle(r, { source: id });
          if (!c) continue;
          if (r.final === void 0) c.final = isFinalAt(c.time, tf, now());
          out.push(c);
        }
        out.sort((a, b) => a.time - b.time);
        return out.slice(-wantCount);
      },
      ...hasStream ? {
        subscribe({ symbol, tf, onCandle, onStatus }) {
          if (!symbol) throw new Error("BAD_QUERY: symbol is required");
          let closed = false;
          const status = (s, d) => {
            if (typeof onStatus === "function") onStatus(s, d);
          };
          const tick = async () => {
            if (closed) return;
            try {
              const raw = await opts.pollTick({ symbol, tf });
              if (closed || !raw) return;
              const c = makeCandle(raw, { source: id });
              if (c) {
                if (raw.final === void 0) c.final = isFinalAt(c.time, tf, now());
                onCandle(c);
                status("live");
              }
            } catch (err) {
              status("error", err && err.message ? err.message : "poll failed");
            }
          };
          status("polling");
          tick();
          const timer = setInterval(tick, pollMs);
          return {
            close() {
              closed = true;
              clearInterval(timer);
              status("closed");
            }
          };
        }
      } : {}
    };
  }

  // src/core/index.js
  var providers = {
    createBinanceProvider,
    createOkxProvider,
    createYahooProvider,
    createStooqProvider,
    createIpcProvider
  };
  var root = typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : null;
  if (root) {
    root.TDS = root.TDS || {};
    root.TDS.core = root.TDS.core || {};
    Object.assign(root.TDS.core, {
      candles: normalizer_exports,
      rateLimit: rateLimit_exports,
      registry: registry_exports,
      candleStore: candleStore_exports,
      quality: quality_exports,
      riskEngine: riskEngine_exports,
      backtest: backtest_exports,
      providers
    });
  }
})();
