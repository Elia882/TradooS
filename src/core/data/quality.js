/**
 * Market data quality checks (pure ESM, no network/DOM).
 *
 * Detects:
 *  - outOfOrder / duplicate timestamps
 *  - time gaps (> expected tfSeconds)
 *  - flat candles (open === high === low === close)
 *  - ATR spikes (true range > atrMultiplier * rolling ATR)
 */
import { tfSeconds } from './normalizer.js';

/**
 * Inspect a candle series and return structured issues + overall health ('green'|'yellow'|'red').
 * @param {Array<object>} candles
 * @param {{
 *   tf?: string|number,
 *   gapTolerance?: number,      // allow up to N missing bars before flagging (default 1.5x tf)
 *   atrPeriod?: number,         // default 14
 *   atrMultiplier?: number,     // spike threshold (default 5)
 *   maxFlatRatio?: number,      // ratio of flat bars for red/yellow (default 0.2)
 * }} [opts]
 */
export function checkQuality(candles, opts = {}) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      ok: false,
      health: 'red',
      count: 0,
      issues: [{ type: 'empty', message: 'No candles' }],
      stats: { gaps: 0, duplicates: 0, outOfOrder: 0, flat: 0, spikes: 0 },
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
    if (!c || !Number.isFinite(c.time) || !Number.isFinite(c.open)
      || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
      issues.push({ type: 'invalid', index: i, time: c && c.time });
      continue;
    }

    if (c.open === c.high && c.high === c.low && c.low === c.close) {
      stats.flat++;
      issues.push({ type: 'flat', index: i, time: c.time });
    }

    if (i > 0) {
      const prev = candles[i - 1];
      if (prev && Number.isFinite(prev.time)) {
        const dt = c.time - prev.time;
        if (dt === 0) {
          stats.duplicates++;
          issues.push({ type: 'duplicate', index: i, time: c.time });
        } else if (dt < 0) {
          stats.outOfOrder++;
          issues.push({ type: 'outOfOrder', index: i, time: c.time, prevTime: prev.time });
        } else if (gapThreshold > 0 && dt > gapThreshold) {
          stats.gaps++;
          issues.push({ type: 'gap', index: i, time: c.time, gapSeconds: dt });
        }

        const tr = Math.max(
          c.high - c.low,
          Math.abs(c.high - prev.close),
          Math.abs(c.low - prev.close),
        );
        if (i <= atrPeriod) {
          trSum += tr;
          if (i === atrPeriod) atr = trSum / atrPeriod;
        } else {
          if (atr > 0 && tr > atr * atrMult) {
            stats.spikes++;
            issues.push({ type: 'spike', index: i, time: c.time, tr, atr });
          }
          atr = ((atr * (atrPeriod - 1)) + tr) / atrPeriod;
        }
      }
    }
  }

  const flatRatio = stats.flat / candles.length;
  let health = 'green';
  if (stats.outOfOrder > 0 || stats.duplicates > 0 || flatRatio >= maxFlatRatio || stats.spikes > 0) {
    health = stats.outOfOrder > 0 || flatRatio >= maxFlatRatio ? 'red' : 'yellow';
  } else if (stats.gaps > 0 || stats.flat > 0) {
    health = 'yellow';
  }

  return {
    ok: health !== 'red',
    health,
    count: candles.length,
    issues,
    stats,
  };
}
