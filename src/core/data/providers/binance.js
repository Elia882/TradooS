/**
 * Binance market data — spot and USDT-M futures.
 *
 * Split out of src/renderer/js/data.js (fetchBase / subscribe, lines ~373-401)
 * into a provider that satisfies the registry contract. Two things that used to
 * be inline concerns are now explicit here:
 *
 *   - Network dependencies are injected (`fetchJson`, `createSocket`), so the
 *     unit tests drive a stub instead of the live exchange.
 *   - The futures WebSocket gets the WS-first / REST-polling fallback the app
 *     already relies on, but as a self-contained strategy with a single
 *     `close()` that tears down both paths.
 *
 * The module is transport-agnostic: it works in the renderer (WebSocket and
 * IPC-backed fetch) and in Node (undici + ws) with the same code.
 */

/** Binance native intervals -> the app's canonical timeframe labels. */
export const BINANCE_INTERVALS = [
  '1s', '1m', '3m', '5m', '15m', '30m',
  '1h', '2h', '4h', '6h', '8h', '12h',
  '1d', '3d', '1w', '1M',
];

/** Map the app's timeframe (e.g. '1D', '1W') to a Binance interval. */
export function toBinanceInterval(tf) {
  const map = { '1D': '1d', '1W': '1w', '1M': '1M', '1d': '1d', '1w': '1w' };
  return map[tf] || tf;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{
 *   id?: string,                      // 'BINANCE' | 'BINANCEF'
 *   label?: string,
 *   restUrl: string,                  // e.g. https://api.binance.com
 *   wsUrls: string[],                 // e.g. wss://stream.binance.com:9443/ws
 *   fetchJson: (url:string, opts?:object) => Promise<any>,
 *   createSocket: (url:string) => any,     // WebSocket-compatible
 *   limits?: { restPerSec?: number, maxCandles?: number },
 *   maxPages?: number,                // history paging guard (default 6)
 *   pollMs?: number,                  // REST fallback interval (default 1500)
 *   wsTimeoutMs?: number,             // give up on WS and poll after (default 6000)
 *   now?: () => number,
 * }} opts
 */
export function createBinanceProvider(opts) {
  const {
    restUrl, wsUrls, fetchJson, createSocket,
  } = opts;
  if (!restUrl) throw new Error('PROVIDER_INVALID: restUrl is required');
  if (typeof fetchJson !== 'function') throw new Error('PROVIDER_INVALID: fetchJson is required');
  if (typeof createSocket !== 'function') throw new Error('PROVIDER_INVALID: createSocket is required');

  const id = (opts.id || 'BINANCE').toUpperCase();
  const label = opts.label || (id === 'BINANCEF' ? 'Binance Futures' : 'Binance Spot');
  const maxPages = Math.max(1, opts.maxPages || 6);
  const pollMs = Math.max(250, opts.pollMs || 1500);
  const wsTimeoutMs = Math.max(500, opts.wsTimeoutMs || 6000);
  const now = opts.now || (() => Date.now());
  const limit = (opts.limits && opts.limits.maxCandles) || 5000;
  const restPerSec = (opts.limits && opts.limits.restPerSec) || 10;
  const hosts = (wsUrls && wsUrls.length ? wsUrls : []).slice();
  // Spot: /api/v3/klines   Futures: /fapi/v1/klines
  const klinesPath = opts.klinesPath || '/api/v3/klines';

  function restBase() { return String(restUrl).replace(/\/$/, ''); }
  function klines(qs) { return `${restBase()}${klinesPath}?${qs}`; }

  function wsBase() { return hosts.length ? hosts[0] : ''; }
  function rotateHost() { if (hosts.length > 1) hosts.push(hosts.shift()); }

  function wsUrl(symbol, tf) {
    const interval = toBinanceInterval(tf);
    const stream = `${String(symbol).toLowerCase()}@kline_${interval}`;
    const base = wsBase().replace(/\/$/, '');
    return base.includes('/ws') ? `${base}/${stream}` : `${base}/ws/${stream}`;
  }

  const provider = {
    id,
    label,
    capabilities: {
      history: true,
      stream: hosts.length > 0,
      timeframes: BINANCE_INTERVALS,
      symbols: 'exchange',
    },
    limits: { restPerSec, maxCandles: limit },

    /**
     * Backfill OHLCV, paging backwards from `to` (or now) while `from` allows.
     * @returns {Promise<Array>} canonical candles (sorted, deduped)
     */
    async history({ symbol, tf, from, to, limit: want }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      const interval = toBinanceInterval(tf);
      const endTime = to != null ? Math.floor(to) : undefined;
      const wantCount = Math.min(limit, Math.max(1, want || 500));

      const rows = [];
      let cursorEnd = endTime;          // undefined = "latest"
      let pages = 0;
      const effectiveFrom = from != null ? Math.floor(from) : null;

      while (pages < maxPages && rows.length < wantCount) {
        const pageLimit = Math.min(1000, wantCount - rows.length);
        if (pageLimit <= 0) break;
        const qs = new URLSearchParams({ symbol: String(symbol).toUpperCase(), interval });
        if (cursorEnd != null) qs.set('endTime', String(cursorEnd));
        qs.set('limit', String(pageLimit));

        const page = await fetchJson(klines(qs));
        if (!Array.isArray(page) || page.length === 0) break;
        rows.unshift(...page);         // pages arrive newest-first as we walk back
        pages++;

        const oldestOpen = Number(page[0][0]);
        if (effectiveFrom != null && oldestOpen <= effectiveFrom) break;
        if (page.length < pageLimit) break;      // exchange has no more history
        cursorEnd = oldestOpen - 1;
      }

      const t = now();
      return rows
        .map((r) => ({
          time: Math.floor(Number(r[0]) / 1000),   // Binance uses ms
          open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]),
          volume: Number(r[5]) || 0,
          source: id,
          // row[6] is closeTime in ms: only the newest bar can still be forming
          final: r[6] == null ? true : Number(r[6]) <= t,
        }))
        // Pages are unshifted in front as we walk backwards, which is only
        // ascending if every page the exchange returns is itself ascending.
        // Sorting here keeps the provider's own contract (the registry would
        // re-sort anyway, but a provider must not hand back an unordered run).
        .sort((a, b) => a.time - b.time);
    },

    /**
     * Subscribe to the kline stream with reconnect + host rotation, plus a
     * REST poll fallback for networks where the WebSocket is blocked.
     *
     * @returns {{close:() => void, url:string, polling:boolean}}
     */
    subscribe({ symbol, tf, onCandle, onStatus }) {
      if (!symbol) throw new Error('BAD_QUERY: symbol is required');
      if (!hosts.length) throw new Error('NO_STREAM ' + id);

      let closed = false;
      let ws = null;
      let pollTimer = null;
      let wsTimer = null;
      let reconnectTimer = null;
      let attempts = 0;
      let gotMessage = false;
      let polling = false;

      const status = (s, d) => { if (typeof onStatus === 'function') onStatus(s, d); };

      // ---- REST fallback: used immediately, stopped once WS delivers ----
      async function pollOnce() {
        if (closed || gotMessage) { stopPoll(); return; }
        const interval = toBinanceInterval(tf);
        const qs = new URLSearchParams({
          symbol: String(symbol).toUpperCase(), interval, limit: '2',
        });
        try {
          const page = await fetchJson(klines(qs));
          if (!Array.isArray(page) || closed || gotMessage) return;
          const r = page[page.length - 1];
          if (!r) return;
          const bar = {
            time: Math.floor(Number(r[0]) / 1000),
            open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]),
            volume: Number(r[5]) || 0,
            source: id,
            final: Number(r[6]) != null && Number(r[6]) <= now(),   // closeTime (ms)
          };
          if (typeof onCandle === 'function') onCandle(bar);
          status('ok', 'rest-poll');
        } catch (e) {
          status('error', String((e && e.message) || e));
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
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      }

      // ---- WebSocket ----
      function connect() {
        if (closed) return;
        const url = wsUrl(symbol, tf);
        try {
          ws = createSocket(url);
        } catch (e) {
          status('error', String((e && e.message) || e));
          scheduleReconnect();
          return;
        }

        // If the stream does not open in time, fall back to polling and retry.
        wsTimer = setTimeout(() => {
          if (gotMessage || closed) return;
          startPoll();
          try { if (ws && ws.readyState !== 3) ws.close(); } catch {}
        }, wsTimeoutMs);

        ws.onopen = () => { attempts = 0; status('ok', 'ws-open'); };
        ws.onerror = (e) => { status('error', String((e && e.message) || e || 'ws error')); };
        ws.onclose = () => {
          if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
          if (closed) return;
          // We are no longer receiving stream data, so the REST fallback must
          // resume — `gotMessage` means "receiving right now", not "ever did".
          gotMessage = false;
          startPoll();
          scheduleReconnect();
        };
        ws.onmessage = (ev) => {
          if (closed) return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (!msg || !msg.k) return;
          if (!gotMessage) { gotMessage = true; stopPoll(); attempts = 0; status('ok', 'ws-stream'); }
          const k = msg.k;
          if (typeof onCandle === 'function') {
            onCandle({
              time: Math.floor(Number(k.t) / 1000),
              open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c),
              volume: Number(k.v) || 0,
              source: id,
              final: !!k.x,          // k.x = this candle is closed
            });
          }
        };
      }

      function scheduleReconnect() {
        if (closed || reconnectTimer) return;
        attempts++;
        // 1s, 2s, 4s ... capped at 5 minutes (matches the app's existing policy)
        const wait = Math.min(300000, 1000 * 2 ** Math.min(attempts - 1, 9));
        if (attempts >= 3) rotateHost();
        reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, wait);
      }

      startPoll();
      connect();

      return {
        get polling() { return polling; },
        get attempts() { return attempts; },
        close() {
          closed = true;
          stopPoll();
          if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          try { if (ws && ws.readyState !== 3) ws.close(); } catch {}
          ws = null;
        },
      };
    },
  };

  return provider;
}
