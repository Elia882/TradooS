/**
 * Stooq daily CSV market data provider (free stocks, FX, indices).
 */
import { makeCandle, isFinalAt } from '../normalizer.js';

export const STOOQ_INTERVALS = ['1d', '1D', '1w', '1W', '1M'];

export function toStooqSymbol(kind, sym) {
  const s = String(sym).toLowerCase().trim();
  if (kind === 'FX') return s;
  if (s.includes('.') || s.startsWith('^')) return s.replace('^gspc', '^spx');
  return `${s}.us`;
}

/**
 * @param {{
 *   fetchText: (url:string, opts?:object) => Promise<string>,
 *   now?: () => number,
 *   limits?: { restPerSec?: number, maxCandles?: number },
 * }} opts
 */
export function createStooqProvider(opts) {
  const { fetchText } = opts;
  if (typeof fetchText !== 'function') throw new Error('PROVIDER_INVALID: fetchText is required');

  const now = opts.now || (() => Date.now());
  const maxCandles = (opts.limits && opts.limits.maxCandles) || 5000;
  const restPerSec = (opts.limits && opts.limits.restPerSec) || 2;

  return {
    id: 'STOOQ',
    label: 'Stooq',
    capabilities: {
      history: true,
      stream: false,
      timeframes: STOOQ_INTERVALS,
      symbols: 'any',
    },
    limits: { restPerSec, maxCandles },

    async history({ symbol, tf, from, to, limit: want, kind }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      if (!STOOQ_INTERVALS.includes(tf)) throw new Error(`BAD_QUERY: unsupported timeframe ${tf}`);

      const iv = /w/i.test(tf) ? 'w' : /M/.test(tf) ? 'm' : 'd';
      const stq = toStooqSymbol(kind, symbol);
      const csv = await fetchText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(stq)}&i=${iv}`);
      const lines = String(csv).trim().split(/\r?\n/).slice(1);
      const fromSec = from != null ? Math.floor(from / 1000) : null;
      const toSec = to != null ? Math.floor(to / 1000) : null;
      const wantCount = Math.min(maxCandles, Math.max(1, want || 300));

      const out = [];
      for (const line of lines) {
        const r = line.split(',');
        if (r.length < 5) continue;
        const ms = Date.parse(`${r[0]}T00:00:00Z`);
        if (!Number.isFinite(ms)) continue;
        const t = Math.floor(ms / 1000);
        if (fromSec != null && t < fromSec) continue;
        if (toSec != null && t > toSec) continue;
        const c = makeCandle({
          time: t,
          open: r[1],
          high: r[2],
          low: r[3],
          close: r[4],
          volume: r[5] || 0,
        }, { source: 'STOOQ', final: isFinalAt(t, tf, now()) });
        if (c) out.push(c);
      }

      if (!out.length) throw new Error('NO_DATA');
      out.sort((a, b) => a.time - b.time);
      return out.slice(-wantCount);
    },
  };
}
