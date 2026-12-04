/**
 * Registry adapter for IPC-backed market data providers (MT5, OANDA, Twelve Data, CCXT).
 * Keeps transport injected so every provider is unit-testable in Node without Electron.
 */
import { makeCandle, isFinalAt } from '../normalizer.js';

const PRESETS = {
  MT5: {
    label: 'MetaTrader 5',
    timeframes: ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1D', '1w', '1W', '1M'],
    limits: { restPerSec: 10, maxCandles: 5000 },
  },
  OANDA: {
    label: 'OANDA',
    timeframes: ['5s', '10s', '15s', '30s', '1m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1D', '1w', '1W', '1M'],
    limits: { restPerSec: 10, maxCandles: 5000 },
  },
  TD: {
    label: 'Twelve Data',
    timeframes: ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '1d', '1D', '1w', '1W', '1M'],
    limits: { restPerSec: 0.13, maxCandles: 5000 },
  },
  CCXT: {
    label: 'CCXT Exchange',
    timeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1D', '1w', '1W'],
    limits: { restPerSec: 4, maxCandles: 1000 },
  },
};

/**
 * @param {{
 *   id: string,
 *   label?: string,
 *   fetchHistory: (query:{symbol:string, tf:string, from?:number, to?:number, limit:number}) => Promise<Array>,
 *   pollTick?: (query:{symbol:string, tf:string}) => Promise<object|null>,
 *   pollMs?: number,
 *   now?: () => number,
 *   limits?: { restPerSec?: number, maxCandles?: number },
 * }} opts
 */
export function createIpcProvider(opts) {
  const id = String(opts.id || '').toUpperCase().trim();
  if (!id) throw new Error('PROVIDER_INVALID: id is required');
  if (typeof opts.fetchHistory !== 'function') throw new Error('PROVIDER_INVALID: fetchHistory is required');

  const preset = PRESETS[id] || PRESETS.CCXT;
  const now = opts.now || (() => Date.now());
  const limits = { ...preset.limits, ...(opts.limits || {}) };
  const hasStream = typeof opts.pollTick === 'function';
  const pollMs = Math.max(250, opts.pollMs || 2000);

  return {
    id,
    label: opts.label || preset.label,
    capabilities: {
      history: true,
      stream: hasStream,
      timeframes: opts.timeframes || preset.timeframes,
      symbols: 'account',
    },
    limits,

    async history({ symbol, tf, from, to, limit: want }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      const wantCount = Math.min(limits.maxCandles, Math.max(1, want || 300));
      const rows = await opts.fetchHistory({ symbol, tf, from, to, limit: wantCount });
      if (!Array.isArray(rows)) return [];
      const out = [];
      for (const r of rows) {
        const c = makeCandle(r, { source: id });
        if (!c) continue;
        if (r.final === undefined) c.final = isFinalAt(c.time, tf, now());
        out.push(c);
      }
      out.sort((a, b) => a.time - b.time);
      return out.slice(-wantCount);
    },

    ...(hasStream ? {
      subscribe({ symbol, tf, onCandle, onStatus }) {
        if (!symbol) throw new Error('BAD_QUERY: symbol is required');
        let closed = false;
        const status = (s, d) => { if (typeof onStatus === 'function') onStatus(s, d); };
        const tick = async () => {
          if (closed) return;
          try {
            const raw = await opts.pollTick({ symbol, tf });
            if (closed || !raw) return;
            const c = makeCandle(raw, { source: id });
            if (c) {
              if (raw.final === undefined) c.final = isFinalAt(c.time, tf, now());
              onCandle(c);
              status('live');
            }
          } catch (err) {
            status('error', err && err.message ? err.message : 'poll failed');
          }
        };
        status('polling');
        tick();
        const timer = setInterval(tick, pollMs);
        return {
          close() {
            closed = true;
            clearInterval(timer);
            status('closed');
          },
        };
      },
    } : {}),
  };
}
