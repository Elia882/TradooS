/**
 * Canonical candle shape and normalization helpers.
 *
 * Every provider in the registry must hand back candles in exactly this shape
 * so the chart, indicators, backtester and quality checks only ever see one
 * format:
 *
 *   {
 *     time:   number,   // unix SECONDS (UTC) — the candle's OPEN time
 *     open:   number, high: number, low: number, close: number,
 *     volume: number,
 *     source: string,   // provider id that produced it, e.g. 'BINANCEF'
 *     final:  boolean   // false while the bar is still forming
 *   }
 *
 * Pure functions only: no network, no DOM, no Electron — importable from Node
 * tests and bundleable into the renderer by esbuild.
 */

/** Timeframes used across the app -> seconds. '1M' is approximated to 30 days. */
const TF_SECONDS = {
  '1s': 1,
  '1m': 60, '3m': 180, '5m': 300, '10m': 600, '15m': 900, '30m': 1800,
  '1h': 3600, '2h': 7200, '3h': 10800, '4h': 14400, '6h': 21600,
  '8h': 28800, '12h': 43200,
  '1d': 86400, '1D': 86400,
  '3d': 259200,
  '1w': 604800, '1W': 604800, '1Wutc': 604800,
  '1M': 2592000, '1Mutc': 2592000,
};

/** Seconds per timeframe, or 0 when the timeframe is unknown. */
export function tfSeconds(tf) {
  if (typeof tf === 'number') return tf > 0 ? Math.floor(tf) : 0;
  return TF_SECONDS[String(tf)] || 0;
}

/** Coerce anything to a finite number, or null when it is not usable. */
export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Build a canonical candle from a loose object.
 * Accepts camelCase or lowercase keys and both numeric and numeric-string
 * values (REST APIs commonly return numbers as strings).
 *
 * @returns {object|null} null when the input cannot produce a valid candle.
 */
export function makeCandle(input, opts = {}) {
  if (!input || typeof input !== 'object') return null;
  const g = (...names) => {
    for (const n of names) if (input[n] !== undefined && input[n] !== null) return input[n];
    return undefined;
  };
  const time = num(g('time', 't', 'openTime', 'timestamp', 'startTime'));
  const open = num(g('open', 'o'));
  const high = num(g('high', 'h'));
  const low = num(g('low', 'l'));
  const close = num(g('close', 'c'));
  const volume = num(g('volume', 'vol', 'v')) ?? 0;
  if (time === null || open === null || high === null || low === null || close === null) return null;
  return {
    time,
    open, high, low, close,
    volume,
    source: opts.source != null ? String(opts.source) : (input.source != null ? String(input.source) : ''),
    final: opts.final !== undefined ? !!opts.final : (input.final !== undefined ? !!input.final : true),
  };
}

/** Structural validation for an already-canonical candle. */
export function isCandle(c) {
  return !!c
    && Number.isFinite(c.time)
    && Number.isFinite(c.open) && Number.isFinite(c.high)
    && Number.isFinite(c.low) && Number.isFinite(c.close)
    && Number.isFinite(c.volume)
    && typeof c.final === 'boolean';
}

/**
 * Normalize a loose array of candles: coerce, drop invalid rows, sort ascending
 * by time and de-duplicate (the later row wins — live updates arrive as a
 * re-sent, still-forming bar for a time we already have).
 *
 * @param {Array} list
 * @param {{source?:string, final?:boolean}} [opts] defaults applied per row
 * @returns {Array<{time,open,high,low,close,volume,source,final}>}
 */
export function normalizeSeries(list, opts = {}) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    const row = opts.final === undefined && opts.source === undefined
      ? makeCandle(raw)
      : makeCandle(raw, opts);
    if (row) out.push(row);
  }
  out.sort((a, b) => a.time - b.time);
  // de-duplicate: keep the last occurrence of each timestamp
  const deduped = [];
  for (let i = 0; i < out.length; i++) {
    if (i + 1 < out.length && out[i].time === out[i + 1].time) continue;
    deduped.push(out[i]);
  }
  return deduped;
}

/**
 * Parse a raw exchange kline row in array form:
 *   [openTime, open, high, low, close, volume, closeTime, ...]
 * The closeTime lets us derive `final` honestly instead of assuming it.
 *
 * @param {Array} row
 * @param {{source?:string, nowSec?:number}} [opts]
 */
export function fromKline(row, opts = {}) {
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
    time, open, high, low, close, volume,
    source: opts.source != null ? String(opts.source) : '',
    final,
  };
}

/** Start of the timeframe bucket containing `timeSec`, as unix seconds. */
export function bucket(timeSec, tf) {
  const s = tfSeconds(tf);
  if (!s || timeSec == null || !Number.isFinite(timeSec)) return timeSec;
  return Math.floor(timeSec / s) * s;
}

/** Exclusive end time of the bucket that starts at `timeSec`. */
export function bucketEnd(timeSec, tf) {
  const s = tfSeconds(tf);
  return s ? bucket(timeSec, tf) + s : timeSec;
}

/** True when a candle's bar has already closed relative to `nowSec`. */
export function isFinalAt(c, tf, nowSec) {
  if (!c || nowSec == null) return !!c.final;
  const s = tfSeconds(tf);
  return s ? bucketEnd(c.time, tf) <= nowSec : !!c.final;
}

/** True when the candle is older than one full timeframe + tolerance. */
export function isStale(c, tf, nowSec, toleranceSec = 0) {
  if (!c || nowSec == null) return false;
  const s = tfSeconds(tf);
  if (!s) return false;
  return nowSec - c.time > s + toleranceSec;
}
