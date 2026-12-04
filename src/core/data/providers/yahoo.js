/**
 * Yahoo Finance market data provider (stocks, FX, indices, futures).
 */
import { makeCandle, isFinalAt, tfSeconds } from '../normalizer.js';

const YAHOO_MAP = {
  XAUUSD: ['GC=F'], XAGUSD: ['SI=F'], US30: ['^DJI'], NAS100: ['^NDX'],
  SPX500: ['^GSPC'], US500: ['^GSPC'], GER40: ['^GDAXI'], UK100: ['^FTSE'],
  JPN225: ['^N225'], USOIL: ['CL=F'], WTIUSD: ['CL=F'], UKOIL: ['BZ=F'],
  BCOUSD: ['BZ=F'], DXY: ['DX-Y.NYB'], BTCUSD: ['BTC-USD'], ETHUSD: ['ETH-USD'],
};

const YAHOO_TF = {
  '1m': '1m', '2m': '2m', '5m': '5m', '15m': '15m', '30m': '30m',
  '1h': '60m', '1d': '1d', '1D': '1d', '1w': '1wk', '1W': '1wk', '1M': '1mo',
};

const YAHOO_MAXDAYS = {
  '1m': 7, '2m': 59, '5m': 59, '15m': 59, '30m': 59,
  '1h': 720, '1d': 20000, '1D': 20000, '1w': 20000, '1W': 20000, '1M': 20000,
};

export const YAHOO_INTERVALS = Object.keys(YAHOO_TF);

export function yahooTickers(kind, sym) {
  const s = String(sym).toUpperCase().trim();
  if (YAHOO_MAP[s]) return YAHOO_MAP[s];
  if (kind === 'FX' && /^[A-Z]{6}$/.test(s)) return [`${s}=X`];
  return [s];
}

/**
 * @param {{
 *   fetchJson: (url:string, opts?:object) => Promise<any>,
 *   now?: () => number,
 *   limits?: { restPerSec?: number, maxCandles?: number },
 * }} opts
 */
export function createYahooProvider(opts) {
  const { fetchJson } = opts;
  if (typeof fetchJson !== 'function') throw new Error('PROVIDER_INVALID: fetchJson is required');

  const now = opts.now || (() => Date.now());
  const maxCandles = (opts.limits && opts.limits.maxCandles) || 5000;
  const restPerSec = (opts.limits && opts.limits.restPerSec) || 4;
  const goodTicker = new Map();

  return {
    id: 'YAHOO',
    label: 'Yahoo Finance',
    capabilities: {
      history: true,
      stream: false,
      timeframes: YAHOO_INTERVALS,
      symbols: 'any',
    },
    limits: { restPerSec, maxCandles },

    async history({ symbol, tf, from, to, limit: want, kind }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      const iv = YAHOO_TF[tf];
      if (!iv) throw new Error(`BAD_QUERY: unsupported timeframe ${tf}`);

      const sec = tfSeconds(tf);
      const wantCount = Math.min(maxCandles, Math.max(1, want || 300));
      const endSec = to != null ? Math.floor(to / 1000) : Math.floor(now() / 1000) + 60;
      const maxSpan = (YAHOO_MAXDAYS[tf] || 720) * 86400;
      const minSpan = sec < 86400 ? 6 * 86400 : 0;
      const span = from != null
        ? Math.min(Math.max(1, endSec - Math.floor(from / 1000)), maxSpan)
        : Math.min(Math.max(wantCount * sec * (tf === '1D' || tf === '1d' ? 1.5 : 1.7), minSpan), maxSpan);
      const startSec = Math.max(0, Math.floor(endSec - span));

      const sym = String(symbol).toUpperCase().trim();
      const tickers = goodTicker.has(sym) ? [goodTicker.get(sym)] : yahooTickers(kind, sym);
      let lastErr;

      for (const tk of tickers) {
        for (const host of ['query1', 'query2']) {
          try {
            const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(tk)}?interval=${iv}&period1=${startSec}&period2=${endSec}&includePrePost=false&events=`;
            const j = await fetchJson(url);
            const r = j && j.chart && j.chart.result && j.chart.result[0];
            if (!r || !Array.isArray(r.timestamp)) {
              const msg = (j && j.chart && j.chart.error && j.chart.error.description) || 'NO_DATA';
              lastErr = new Error(msg);
              continue;
            }
            const q = r.indicators && r.indicators.quote && r.indicators.quote[0];
            if (!q) continue;

            const out = [];
            for (let i = 0; i < r.timestamp.length; i++) {
              if (q.open[i] == null || q.close[i] == null || q.high[i] == null || q.low[i] == null) continue;
              const vol = q.volume ? (q.volume[i] || 0) : 0;
              // Skip flat placeholder bars Yahoo appends on intraday stock charts
              if (iv !== '1d' && iv !== '1wk' && iv !== '1mo' && !vol
                && q.open[i] === q.close[i] && q.high[i] === q.low[i] && !/=X$/.test(tk)) {
                continue;
              }
              const c = makeCandle({
                time: r.timestamp[i],
                open: q.open[i],
                high: q.high[i],
                low: q.low[i],
                close: q.close[i],
                volume: vol,
              }, { source: 'YAHOO', final: isFinalAt(r.timestamp[i], tf, now()) });
              if (c) out.push(c);
            }
            goodTicker.set(sym, tk);
            return out.slice(-wantCount);
          } catch (err) {
            lastErr = err;
          }
        }
      }
      throw lastErr || new Error('NO_DATA');
    },
  };
}
