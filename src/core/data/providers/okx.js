/**
 * OKX market data — Spot & Swap (REST paging + WS with REST fallback).
 */
import { fromKline, isFinalAt, tfSeconds } from '../normalizer.js';

const OKX_MAP = {
  '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
  '1h': '1H', '2h': '2H', '4h': '4H', '6h': '6Hutc', '12h': '12Hutc',
  '1d': '1Dutc', '1D': '1Dutc', '1w': '1Wutc', '1W': '1Wutc', '1M': '1Mutc',
};

export const OKX_INTERVALS = Object.keys(OKX_MAP);

export function toOkxInterval(tf) {
  return OKX_MAP[tf] || tf;
}

export function toOkxInstId(symbol) {
  const s = String(symbol).toUpperCase().trim();
  if (s.includes('-')) return s;
  const m = s.match(/^([A-Z0-9]+?)(USDT|USDC|BTC|ETH|USD)$/);
  return m ? `${m[1]}-${m[2]}` : s;
}

/**
 * @param {{
 *   id?: string,
 *   label?: string,
 *   restUrl?: string,
 *   wsUrls?: string[],
 *   fetchJson: (url:string, opts?:object) => Promise<any>,
 *   createSocket: (url:string) => any,
 *   limits?: { restPerSec?: number, maxCandles?: number },
 *   maxPages?: number,
 *   pollMs?: number,
 *   wsTimeoutMs?: number,
 *   now?: () => number,
 * }} opts
 */
export function createOkxProvider(opts) {
  const { fetchJson, createSocket } = opts;
  if (typeof fetchJson !== 'function') throw new Error('PROVIDER_INVALID: fetchJson is required');
  if (typeof createSocket !== 'function') throw new Error('PROVIDER_INVALID: createSocket is required');

  const id = (opts.id || 'OKX').toUpperCase();
  const label = opts.label || 'OKX';
  const restUrl = String(opts.restUrl || 'https://www.okx.com').replace(/\/$/, '');
  const hosts = (opts.wsUrls && opts.wsUrls.length ? opts.wsUrls : ['wss://ws.okx.com:8443/ws/v5/business']).slice();
  const maxPages = Math.max(1, opts.maxPages || 6);
  const pollMs = Math.max(250, opts.pollMs || 1500);
  const wsTimeoutMs = Math.max(500, opts.wsTimeoutMs || 6000);
  const now = opts.now || (() => Date.now());
  const limit = (opts.limits && opts.limits.maxCandles) || 3000;
  const restPerSec = (opts.limits && opts.limits.restPerSec) || 10;

  const rotateHost = () => { if (hosts.length > 1) hosts.push(hosts.shift()); };

  function parseRow(r, tf) {
    const c = fromKline(r, { source: id });
    if (!c) return null;
    c.time = Math.floor(c.time / 1000);
    // OKX confirm flag at index 8 ('1' = closed, '0' = live) when present
    if (r[8] === '0' || r[8] === '1') c.final = r[8] === '1';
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
      symbols: 'exchange',
    },
    limits: { restPerSec, maxCandles: limit },

    async history({ symbol, tf, from, to, limit: want }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      const instId = toOkxInstId(symbol);
      const bar = toOkxInterval(tf);
      const wantCount = Math.min(limit, Math.max(1, want || 300));
      const effectiveFrom = from != null ? Math.floor(from) : null;

      let after = to != null ? Math.floor(to) : null;
      let pages = 0;
      const rows = [];

      while (pages < maxPages && rows.length < wantCount) {
        const ep = pages === 0 && to == null ? 'candles' : 'history-candles';
        const pageCap = ep === 'candles' ? 300 : 100;
        const pageLimit = Math.min(pageCap, wantCount - rows.length);
        const qs = new URLSearchParams({ instId, bar, limit: String(pageLimit) });
        if (after != null) qs.set('after', String(after));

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
      const fromSec = effectiveFrom != null ? Math.floor(effectiveFrom / 1000) : null;
      const toSec = to != null ? Math.floor(to / 1000) : null;
      const filtered = rows.filter((c) => (fromSec == null || c.time >= fromSec) && (toSec == null || c.time <= toSec));
      return filtered.slice(-wantCount);
    },

    subscribe({ symbol, tf, onCandle, onStatus }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      if (!hosts.length) throw new Error('PROVIDER_UNSUPPORTED: no WebSocket hosts');

      const instId = toOkxInstId(symbol);
      const bar = toOkxInterval(tf);
      const channel = `candle${bar}`;
      const status = (s, detail) => { if (typeof onStatus === 'function') onStatus(s, detail); };

      let closed = false;
      let ws = null;
      let pollTimer = null;
      let wsTimer = null;
      let reconnectTimer = null;
      let liveWs = false;
      let retry = 0;

      const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };

      const pollOnce = async () => {
        if (closed) return;
        try {
          const qs = new URLSearchParams({ instId, bar, limit: '2' });
          const res = await fetchJson(`${restUrl}/api/v5/market/candles?${qs}`);
          const data = res && Array.isArray(res.data) ? res.data : [];
          for (let i = data.length - 1; i >= 0; i--) {
            const c = parseRow(data[i], tf);
            if (c) onCandle(c);
          }
          if (!liveWs) status('polling');
        } catch (err) {
          status('error', err && err.message ? err.message : 'poll failed');
        }
      };

      const startPoll = () => {
        if (closed || pollTimer) return;
        status('polling');
        pollOnce();
        pollTimer = setInterval(pollOnce, pollMs);
      };

      const connect = () => {
        if (closed) return;
        liveWs = false;
        const url = hosts[0];
        status('connecting', url);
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
            ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel, instId }] }));
          } catch { /* ignore */ }
        };

        ws.onmessage = (ev) => {
          if (closed) return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (!msg || !Array.isArray(msg.data)) return;
          if (!liveWs) {
            liveWs = true;
            if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
            stopPoll();
            status('live');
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
          if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
          rotateHost();
          startPoll();
          const wait = Math.min(30000, 1000 * Math.pow(2, retry++));
          reconnectTimer = setTimeout(connect, wait);
        };
      };

      connect();

      return {
        close() {
          closed = true;
          stopPoll();
          if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          if (ws) { try { ws.close(); } catch { /* ignore */ } ws = null; }
          status('closed');
        },
      };
    },
  };
}
