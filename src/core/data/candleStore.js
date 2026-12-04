/**
 * Candle store — the in-memory series the chart and indicators read.
 *
 * Responsibilities:
 *   1. Keep candles ordered and de-duplicated across three arrival patterns:
 *        - backfill:   a page of historical bars from REST
 *        - live tick:  the still-forming bar is re-sent on every update
 *        - timeframes: switching TF replaces the whole series
 *   2. Enforce a hard memory cap so an hours-long session on 1-second bars
 *      cannot grow without bound.
 *   3. Optionally persist to a pluggable backend (IndexedDB in the renderer,
 *      any stub in tests) — the store itself never touches a global.
 *
 * Persistence is injected rather than hard-wired so this module stays
 * importable from Node with no browser APIs.
 */

/**
 * @param {{
 *   max?: number,            // hard cap on retained bars (default 5000)
 *   backend?: { save:(id, candles)=>Promise<void>|void, load:(id)=>Promise<Array>|Array },
 *   id?: string,             // persistence key, default 'default'
 * }} [opts]
 */
export function createCandleStore(opts = {}) {
  const max = Math.max(100, Math.floor(opts.max == null ? 5000 : opts.max));
  const backend = opts.backend || null;
  const id = opts.id || 'default';

  /** @type {Array<{time,open,high,low,close,volume,source,final}>} sorted asc by time */
  let bars = [];
  let tf = null;
  let dirty = false;
  let saveChain = Promise.resolve();

  function trim() {
    if (bars.length > max) bars.splice(0, bars.length - max);
  }

  /** Insert one candle: replaces an existing bar at the same time. */
  function put(c) {
    if (!c || !Number.isFinite(c.time)) return false;
    let lo = 0, hi = bars.length - 1, at = bars.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time === c.time) { bars[mid] = c; return true; }
      if (bars[mid].time < c.time) lo = mid + 1;
      else { at = mid; hi = mid - 1; }
    }
    bars.splice(at, 0, c);
    return true;
  }

  /** Merge a run of candles (backfill), preserving order. */
  function mergeMany(list) {
    if (!Array.isArray(list) || !list.length) return 0;
    let n = 0;
    for (const c of list) if (put(c)) n++;
    trim();
    return n;
  }

  function persist() {
    if (!backend || !backend.save) return Promise.resolve();
    // serialize writes so rapid live updates never interleave
    saveChain = saveChain
      .catch(() => {})
      .then(() => backend.save(id, bars.slice()));
    return saveChain;
  }

  const store = {
    get max() { return max; },

    /**
     * Adopt a timeframe: changing to a *different* timeframe invalidates the
     * whole series, but the very first assignment merely records it — the
     * store starts empty, so there is nothing to discard yet.
     */
    setTimeframe(next) {
      if (next === tf) return tf;
      const adopting = tf === null || tf === undefined;
      tf = next;
      if (!adopting) { bars = []; dirty = true; }
      return tf;
    },
    getTimeframe() { return tf; },

    /** Replace the series wholesale (a fresh history fetch). */
    reset(list) {
      bars = Array.isArray(list) ? list.filter((c) => c && Number.isFinite(c.time)) : [];
      bars.sort((a, b) => a.time - b.time);
      // collapse duplicates, last wins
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
      trim();            // the live path must honour the cap too
      dirty = true;
      return true;
    },

    /** Replace the last bar when it is still forming — the common WS case. */
    upsert(c) { return store.update(c); },

    count() { return bars.length; },
    isEmpty() { return bars.length === 0; },

    /** Read-only view; callers must not mutate it. */
    all() { return bars; },

    at(i) {
      if (i < 0) i = bars.length + i;
      return bars[i] || null;
    },
    last() { return bars.length ? bars[bars.length - 1] : null; },
    first() { return bars.length ? bars[0] : null; },

    /** Inclusive [from, to] window by time; either bound may be null. */
    slice(from, to) {
      const n = bars.length;
      if (n === 0) return [];
      // first index with time >= from
      let start = 0;
      if (from != null) {
        let lo = 0, hi = n;
        while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].time < from) lo = m + 1; else hi = m; }
        start = lo;
      }
      // first index with time > to  (search starts at `start`: the array is sorted)
      let end = n;
      if (to != null) {
        let lo = start, hi = n;
        while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].time <= to) lo = m + 1; else hi = m; }
        end = lo;
      }
      return bars.slice(start, end);
    },

    /** Drop everything older than `keepFrom` (optional, in addition to max). */
    trimBefore(keepFrom) {
      if (keepFrom == null || !bars.length) return 0;
      let n = 0;
      while (n < bars.length && bars[n].time < keepFrom) n++;
      if (n) { bars.splice(0, n); dirty = true; }
      return n;
    },

    clear() { bars = []; dirty = true; },

    /** Load a persisted series (no-op when there is no backend). */
    async load() {
      if (!backend || !backend.load) return 0;
      try {
        const saved = await backend.load(id);
        if (Array.isArray(saved) && saved.length) {
          store.reset(saved);
          // We just read what is already persisted, so we are in sync —
          // otherwise every session would immediately re-write the whole series.
          dirty = false;
          return bars.length;
        }
      } catch { /* corrupted/absent store: start empty */ }
      return 0;
    },

    /** Persist when something changed since the last save. */
    flush(force) {
      if (!dirty && !force) return Promise.resolve(false);
      dirty = false;
      return persist().then(() => true);
    },

    isDirty() { return dirty; },
  };

  return store;
}

/**
 * In-memory backend for tests and for running without IndexedDB.
 */
export function createMemoryBackend(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    async save(id, candles) { map.set(id, candles); },
    async load(id) { return map.has(id) ? map.get(id) : null; },
    peek(id) { return map.get(id); },
  };
}
