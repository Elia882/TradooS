'use strict';
/* Market data layer.
   Symbols are "EXCHANGE:SYMBOL". Crypto: BINANCE / OKX / other exchanges.
   Multi-source markets:
     FX:EURUSD    forex, metals, indices  -> MT5 brokers, OANDA, Twelve Data, Yahoo (free), Stooq (free)
     STOCK:AAPL   stocks & ETFs (Yahoo tickers: AAPL, TSLA, 2222.SR, ^GSPC)  -> Yahoo, Twelve Data, MT5, Stooq
     MT5:XAUUSD / OANDA:XAUUSD  -> pinned to that provider (any MT5 account can be chosen as source)
   Every multi-source chart can pick its source or use "Auto" (priority order + automatic failover). */
(function () {
  const { ipc, tfSeconds } = TDS;
  const api = window.tds;

  const BINANCE_REST = 'https://api.binance.com';
  const OKX_REST = 'https://www.okx.com';
  // Binance USDⓈ-M futures: gold/silver perpetuals (XAUUSDT / XAGUSDT) trade 24/7 with hundreds of trades per minute -> clean 1m candles
  const FUT_REST = 'https://fapi.binance.com';
  const FUT_WS_HOSTS = ['wss://fstream.binance.com/ws'];
  const BINANCE_WS_HOSTS = ['wss://stream.binance.com:9443/ws', 'wss://stream.binance.com:443/ws', 'wss://data-stream.binance.vision/ws'];
  const OKX_WS_HOSTS = ['wss://ws.okx.com:8443/ws/v5/business', 'wss://wsaws.okx.com:8443/ws/v5/business', 'wss://wseea.okx.com:8443/ws/v5/business'];
  const wsIdx = { b: 0, o: 0 };
  const BWS = () => BINANCE_WS_HOSTS[wsIdx.b % BINANCE_WS_HOSTS.length];
  const OWS = () => OKX_WS_HOSTS[wsIdx.o % OKX_WS_HOSTS.length];

  const http = (url) => ipc(api.data.http(url));
  const httpText = (url) => ipc(api.data.http(url, true));

  // ---------- symbol registry ----------
  const registry = { BINANCE: null, OKX: null };
  const okxIdBySym = {};
  const symLoading = {}, symFailedAt = {};
  const symEmitter = new TDS.Emitter();
  /** never blocks the UI on a blocked exchange: one shared request, failures cooled down for 2 minutes */
  function loadSymbols(ex) {
    if (registry[ex]) return Promise.resolve(registry[ex]);
    if (symLoading[ex]) return symLoading[ex];
    if (symFailedAt[ex] && Date.now() - symFailedAt[ex] < 120000) return Promise.reject(new Error('blocked'));
    symLoading[ex] = loadSymbols0(ex).then((l) => { delete symLoading[ex]; symEmitter.emit('loaded', ex); return l; }, (e) => { delete symLoading[ex]; symFailedAt[ex] = Date.now(); throw e; });
    return symLoading[ex];
  }
  async function loadSymbols0(ex) {
    if (registry[ex]) return registry[ex];
    const cacheKey = 'symcache.' + ex;
    const cached = TDS.store.get(cacheKey);
    if (cached && Date.now() - cached.at < 6 * 3600e3) {
      registry[ex] = cached.list;
      if (ex === 'OKX') cached.list.forEach((s) => (okxIdBySym[s.sym] = s.id));
      return registry[ex];
    }
    let list = [];
    if (ex === 'BINANCE') {
      const j = await http(BINANCE_REST + '/api/v3/exchangeInfo?permissions=SPOT&symbolStatus=TRADING');
      list = j.symbols.map((s) => ({ ex, sym: s.symbol, id: s.symbol, base: s.baseAsset, quote: s.quoteAsset }));
    } else if (ex === 'OKX') {
      const j = await http(OKX_REST + '/api/v5/public/instruments?instType=SPOT');
      list = j.data.filter((s) => s.state === 'live').map((s) => ({ ex, sym: s.baseCcy + s.quoteCcy, id: s.instId, base: s.baseCcy, quote: s.quoteCcy }));
    }
    registry[ex] = list;
    if (ex === 'OKX') list.forEach((s) => (okxIdBySym[s.sym] = s.id));
    TDS.store.set(cacheKey, { at: Date.now(), list });
    return list;
  }

  function parse(full) {
    const s = String(full || '').trim().toUpperCase();
    const i = s.indexOf(':');
    if (i < 0) return { ex: 'BINANCE', sym: s.replace(/[^A-Z0-9._^=\-]/g, '') };
    return { ex: s.slice(0, i), sym: s.slice(i + 1).replace(/[^A-Z0-9._\-#^=!]/g, '') };
  }
  const OTHER = ['BYBIT', 'BITGET', 'KUCOIN', 'GATE', 'MEXC', 'HTX', 'KRAKEN', 'COINBASE', 'BINGX', 'BITFINEX', 'CRYPTOCOM'];
  function providerOf(ex) {
    if (['BINANCE', 'BINANCEF', 'OKX', 'MT5', 'OANDA', 'FX', 'STOCK'].includes(ex)) return ex;
    if (OTHER.includes(ex)) return 'CCXT';
    return null;
  }
  async function okxId(sym) {
    if (sym.includes('-')) return sym;
    if (!okxIdBySym[sym]) await loadSymbols('OKX');
    if (okxIdBySym[sym]) return okxIdBySym[sym];
    const m = sym.match(/^(.+?)(USDT|USDC|USD|BTC|ETH|EUR|OKB)$/);
    return m ? m[1] + '-' + m[2] : sym;
  }

  // ---------- open sources: Yahoo Finance & Stooq (no account) ----------
  const YAHOO_MAP = { XAUUSD: ['GC=F'], XAGUSD: ['SI=F'], US30: ['^DJI'], NAS100: ['^NDX'], SPX500: ['^GSPC'], US500: ['^GSPC'], GER40: ['^GDAXI'], UK100: ['^FTSE'], JPN225: ['^N225'], USOIL: ['CL=F'], WTIUSD: ['CL=F'], UKOIL: ['BZ=F'], BCOUSD: ['BZ=F'], DXY: ['DX-Y.NYB'], BTCUSD: ['BTC-USD'], ETHUSD: ['ETH-USD'] };
  function yahooTickers(kind, sym) {
    if (YAHOO_MAP[sym]) return YAHOO_MAP[sym];
    if (kind === 'FX' && /^[A-Z]{6}$/.test(sym)) return [sym + '=X'];
    return [sym];
  }
  const YAHOO_TF = { '1m': '1m', '2m': '2m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '1D': '1d', '1W': '1wk', '1M': '1mo' };
  const YAHOO_MAXDAYS = { '1m': 7, '2m': 59, '5m': 59, '15m': 59, '30m': 59, '1h': 720, '1D': 20000, '1W': 20000, '1M': 20000 };
  const yahooGood = {};
  async function yahooChart(kind, sym, base, endTime, limit, opts = {}) {
    const iv = YAHOO_TF[base]; if (!iv) throw new Error('TF_UNSUPPORTED');
    const sec = tfSeconds(base);
    const end = endTime || Math.floor(Date.now() / 1000) + 60;
    // weekends/holidays: markets are closed, so always look back far enough to find trading days
    const minSpan = opts.minSpan != null ? opts.minSpan : (sec < 86400 ? 6 * 86400 : 0);
    let span = Math.min(Math.max(limit * sec * (base === '1D' ? 1.5 : 1.7), minSpan), YAHOO_MAXDAYS[base] * 86400);
    const start = Math.max(0, Math.floor(end - span));
    const list = yahooGood[sym] ? [yahooGood[sym]] : yahooTickers(kind, sym);
    let lastErr;
    for (const tk of list) {
      for (const host of ['query1', 'query2']) {
        try {
          const j = await http(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(tk)}?interval=${iv}&period1=${start}&period2=${end}&includePrePost=false&events=`);
          const r = j.chart && j.chart.result && j.chart.result[0];
          if (r && !r.timestamp && r.meta && !opts.minSpan && opts.minSpan !== 0 && endTime == null && span < YAHOO_MAXDAYS[base] * 86400) {
            // nothing in the window (long holiday) — retry once with the maximum range Yahoo allows
            return yahooChart(kind, sym, base, endTime, limit, { minSpan: YAHOO_MAXDAYS[base] * 86400 });
          }
          if (!r || !r.timestamp) { const e = new Error((j.chart && j.chart.error && j.chart.error.description) || 'NO_DATA'); e.closed = !!(r && r.meta); lastErr = e; if (e.closed) throw e; continue; }
          const q = r.indicators.quote[0];
          const ph = Number.isInteger(r.meta.priceHint) ? r.meta.priceHint : (kind === 'FX' && /JPY/.test(sym) ? 3 : kind === 'FX' && !/^X|US|NAS|SPX|GER|UK|JPN|DXY/.test(sym) ? 5 : 2);
          const R = (x) => +(+x).toFixed(ph);
          const out = [];
          for (let i = 0; i < r.timestamp.length; i++) {
            if (q.close[i] == null || q.open[i] == null) continue;
            // Yahoo pads the newest minutes with placeholder points (no trades: open=high=low=close, volume 0) → they draw as flat dashes
            if (iv !== '1d' && iv !== '1wk' && iv !== '1mo' && q.volume && !q.volume[i] && q.open[i] === q.close[i] && q.high[i] === q.low[i] && !/=X$/.test(tk)) continue;
            out.push({ time: r.timestamp[i], open: R(q.open[i]), high: R(q.high[i]), low: R(q.low[i]), close: R(q.close[i]), volume: q.volume ? q.volume[i] || 0 : 0 });
          }
          yahooGood[sym] = tk;
          out.meta = r.meta; out.priceHint = ph;
          return out;
        } catch (e) { lastErr = e; }
      }
    }
    throw lastErr || new Error('NO_DATA');
  }
  function stooqSym(kind, sym) {
    if (kind === 'FX') return sym.toLowerCase();
    if (/\./.test(sym) || /^\^/.test(sym)) return sym.toLowerCase().replace('^gspc', '^spx');
    return sym.toLowerCase() + '.us';
  }
  async function stooqDaily(kind, sym, endTime, limit) {
    const csv = await httpText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSym(kind, sym))}&i=d`);
    const rows = String(csv).trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
    const out = [];
    for (const r of rows) {
      if (r.length < 5 || isNaN(+r[4])) continue;
      const t = Math.floor(Date.parse(r[0] + 'T00:00:00Z') / 1000);
      if (endTime && t >= endTime) continue;
      out.push({ time: t, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] || 0 });
    }
    if (!out.length) throw new Error('NO_DATA');
    return out.slice(-limit);
  }
  async function stooqQuote(kind, sym) {
    const csv = await httpText(`https://stooq.com/q/l/?s=${encodeURIComponent(stooqSym(kind, sym))}&f=sd2t2ohlcv&h&e=csv`);
    const r = String(csv).trim().split(/\r?\n/)[1].split(',');
    if (!(+r[6] > 0)) throw new Error('NO_DATA');
    return { price: +r[6] };
  }

  // ---------- sources ----------
  const GOLD_PROXIES = {
    XAUUSD: [
      { key: 'px:binancef:XAUUSDT', prov: 'BINANCEF', sym: 'XAUUSDT', label: 'Binance Gold perp XAUUSDT (live 24/7, best 1m)' },
      { key: 'px:binance:PAXGUSDT', prov: 'BINANCE', sym: 'PAXGUSDT', label: 'Binance PAXG ≈ Gold (live, 24/7)' },
      { key: 'bybit', prov: 'CCXT', sym: 'XAUTUSDT', label: 'Bybit XAUT ≈ Gold (live)' },
      { key: 'px:okx:XAUTUSDT', prov: 'OKX', sym: 'XAUTUSDT', label: 'OKX XAUT ≈ Gold (live)' },
    ],
  };
  GOLD_PROXIES.GOLD = GOLD_PROXIES.XAUUSD;
  GOLD_PROXIES.XAGUSD = [{ key: 'px:binancef:XAGUSDT', prov: 'BINANCEF', sym: 'XAGUSDT', label: 'Binance Silver perp XAGUSDT (live 24/7)' }];
  GOLD_PROXIES.SILVER = GOLD_PROXIES.XAGUSD;
  const SRC_LABEL = { yahoo: 'Yahoo (free)', stooq: 'Stooq (free)' };
  function accounts() { return (TDS.trading && TDS.trading.accounts && TDS.trading.accounts()) || []; }
  /** All sources able to serve this symbol, in default priority order. */
  function listSources(full) {
    const { ex } = parse(full);
    const accs = accounts();
    const mt5 = accs.filter((a) => a.type === 'mt5').map((a) => ({ key: 'mt5:' + a.id, prov: 'MT5', id: a.id, label: 'MT5 · ' + a.label }));
    const oanda = accs.filter((a) => a.type === 'oanda').map((a) => ({ key: 'oanda:' + a.id, prov: 'OANDA', id: a.id, label: 'OANDA · ' + a.label }));
    const td = accs.filter((a) => a.type === 'data').map((a) => ({ key: 'td:' + a.id, prov: 'TD', id: a.id, label: 'Twelve Data · ' + a.label }));
    const free = [{ key: 'yahoo', prov: 'YAHOO', label: SRC_LABEL.yahoo }, { key: 'stooq', prov: 'STOOQ', label: SRC_LABEL.stooq }];
    const sym0 = parse(full).sym;
    // tokenized gold trades 24/7 on crypto exchanges and tracks spot gold closely: free, live, every timeframe (even seconds on Binance)
    const proxies = (GOLD_PROXIES[sym0] || []);
    // gold: live tokenized gold (true 1m OHLC, no delay) before Yahoo's COMEX futures (≈10 min delayed, different price than spot)
    if (ex === 'FX') return proxies.length ? [...mt5, ...oanda, ...td, ...proxies, free[0], free[1]] : [...mt5, ...oanda, ...td, free[0], ...proxies, free[1]];
    if (ex === 'OANDA' && !oanda.length) return proxies.length ? [...mt5, ...td, ...proxies, free[0], free[1]] : [...mt5, ...td, free[0], ...proxies, free[1]];
    if (ex === 'STOCK') return [free[0], ...td, ...mt5, free[1]];
    if (ex === 'MT5') return mt5;
    if (ex === 'OANDA') return oanda;
    return [{ key: ex.toLowerCase(), prov: providerOf(ex) || ex, label: ex }];
  }
  function candidates(full, pref) {
    const all = listSources(full);
    if (pref && pref !== 'auto') { const s = all.find((x) => x.key === pref); if (s) return [s]; }
    const order = TDS.store.get('sourceOrder.' + parse(full).ex, null);
    if (order) all.sort((a, b) => ((order.indexOf(a.key) + 1) || 99) - ((order.indexOf(b.key) + 1) || 99));
    return all;
  }

  // ---------- native intervals & aggregation ----------
  const NATIVE = {
    BINANCE: { '1s': '1s', '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '8h': '8h', '12h': '12h', '1D': '1d', '3D': '3d', '1W': '1w', '1M': '1M' },
    BINANCEF: { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '8h': '8h', '12h': '12h', '1D': '1d', '3D': '3d', '1W': '1w', '1M': '1M' },
    OKX: { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '2h': '2H', '4h': '4H', '6h': '6Hutc', '12h': '12Hutc', '1D': '1Dutc', '1W': '1Wutc', '1M': '1Mutc' },
    MT5: { '1s': 1, '1m': 1, '3m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '2h': 1, '4h': 1, '6h': 1, '12h': 1, '1D': 1, '1W': 1, '1M': 1 },
    OANDA: { '5s': 1, '10s': 1, '15s': 1, '30s': 1, '1m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '2h': 1, '4h': 1, '6h': 1, '12h': 1, '1D': 1, '1W': 1, '1M': 1 },
    TD: { '1m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '2h': 1, '4h': 1, '1D': 1, '1W': 1, '1M': 1 },
    YAHOO: { '1m': 1, '2m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '1D': 1, '1W': 1, '1M': 1 },
    STOOQ: { '1D': 1, '1W': 1, '1M': 1 },
    CCXT: { '1m': 1, '5m': 1, '15m': 1, '30m': 1, '1h': 1, '4h': 1, '1D': 1, '1W': 1 },
  };
  /** { base, factor } so that requested tf = base × factor, or null when the source cannot build it */
  function plan(prov, tf) {
    const nat = NATIVE[prov] || NATIVE.CCXT;
    if (nat[tf]) return { base: tf, factor: 1 };
    if (/M$/.test(tf)) return nat['1M'] ? { base: '1M', factor: 1 } : null;
    const sec = tfSeconds(tf);
    const cands = Object.keys(nat).filter((k) => !/M$/.test(k)).sort((a, b) => tfSeconds(b) - tfSeconds(a));
    for (const c of cands) { const cs = tfSeconds(c); if (cs <= sec && sec % cs === 0) return { base: c, factor: sec / cs }; }
    return null;
  }
  function bucket(time, tf) {
    const sec = tfSeconds(tf);
    if (/W$/.test(tf)) { const mon = 345600; return Math.floor((time - mon) / sec) * sec + mon; }
    if (/M$/.test(tf)) { const d = new Date(time * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; }
    return Math.floor(time / sec) * sec;
  }
  function aggregate(bars, tf) {
    const out = []; let cur = null;
    for (const b of bars) {
      const t = bucket(b.time, tf);
      if (!cur || cur.time !== t) { if (cur) out.push(cur); cur = { time: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 }; }
      else { cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur.volume += b.volume || 0; }
    }
    if (cur) out.push(cur);
    return out;
  }

  // ---------- history ----------
  async function fetchBase(src, kind, sym, base, endTime, limit) {
    const prov = src.prov;
    if (src.sym) sym = src.sym; // proxy source trades under its own ticker
    if (prov === 'BINANCE' || prov === 'BINANCEF') {
      let out = []; let end = endTime; let need = limit; let guard = 0;
      while (need > 0 && guard++ < 6) {
        let url = prov === 'BINANCE' ? `${BINANCE_REST}/api/v3/klines?symbol=${sym}&interval=${NATIVE.BINANCE[base]}&limit=${Math.min(need, 1000)}`
          : `${FUT_REST}/fapi/v1/klines?symbol=${sym}&interval=${NATIVE.BINANCEF[base]}&limit=${Math.min(need, 1000)}`;
        if (end) url += `&endTime=${end * 1000 - 1}`;
        const rows = await http(url);
        if (!rows.length) break;
        out = rows.map((r) => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] })).concat(out);
        need -= rows.length; end = rows[0][0] / 1000;
        if (rows.length < 1000) break;
      }
      return out;
    }
    if (prov === 'OKX') {
      const id = await okxId(sym);
      const bar = NATIVE.OKX[base];
      const out = [];
      let after = endTime ? endTime * 1000 : null;
      let need = limit, first = true;
      while (need > 0) {
        const ep = first && !endTime ? 'candles' : 'history-candles';
        let url = `${OKX_REST}/api/v5/market/${ep}?instId=${id}&bar=${bar}&limit=${ep === 'candles' ? 300 : 100}`;
        if (after) url += `&after=${after}`;
        const j = await http(url);
        const rows = j.data || [];
        if (!rows.length) break;
        for (const r of rows) out.push({ time: +r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] });
        after = +rows[rows.length - 1][0]; need -= rows.length; first = false;
        if (rows.length < 100) break;
      }
      return out.sort((a, b) => a.time - b.time);
    }
    if (prov === 'MT5') {
      if (base === '1s') return ipc(api.data.mt5Ticks(src.id, sym, Math.min(limit, 6 * 3600), endTime));
      return ipc(api.data.mt5Rates(src.id, sym, base, limit, endTime));
    }
    if (prov === 'OANDA') return ipc(api.data.oandaCandles(src.id, sym, base, Math.min(limit, 5000), endTime));
    if (prov === 'TD') return ipc(api.data.tdCandles(src.id, sym, base, Math.min(limit, 5000), endTime));
    if (prov === 'YAHOO') { const bars = await yahooChart(kind, sym, base, endTime, limit); const keep = bars.slice(-limit); keep.meta = bars.meta; keep.priceHint = bars.priceHint; return keep; }
    if (prov === 'STOOQ') return stooqDaily(kind, sym, endTime, limit);
    if (prov === 'CCXT') {
      const since = endTime ? (endTime - limit * tfSeconds(base)) * 1000 : undefined;
      let bars = await ipc(api.data.publicOHLCV(src.key, sym, base, Math.min(limit, 1000), since));
      if (endTime) bars = bars.filter((b) => b.time < endTime);
      return bars;
    }
    return [];
  }

  function clean(bars) {
    bars = bars.filter((b) => isFinite(b.open) && isFinite(b.close)).sort((a, b) => a.time - b.time);
    const ded = [];
    for (const b of bars) { if (!ded.length || ded[ded.length - 1].time !== b.time) ded.push(b); else ded[ded.length - 1] = b; }
    return ded;
  }

  /** Returns bars; bars.source = the source key actually used (after failover). */
  async function history(full, tf, { endTime, count = 600, source } = {}) {
    const { ex, sym } = parse(full);
    const prov = providerOf(ex);
    if (!prov) throw new Error('Unknown exchange ' + ex);
    let cands;
    if (prov === 'CCXT') cands = [{ key: ex.toLowerCase(), prov: 'CCXT' }];
    else if (prov === 'BINANCE' || prov === 'BINANCEF' || prov === 'OKX') cands = [{ key: ex.toLowerCase(), prov }];
    else cands = candidates(full, source);
    if (!cands.length) {
      if (prov === 'MT5') throw new Error(TDS.t('needMt5Account'));
      if (prov === 'OANDA') throw new Error(TDS.t('needOandaAccount'));
      throw new Error('NO_SOURCE');
    }
    let lastErr; let tfErr = 0;
    for (const src of cands) {
      const p = plan(src.prov, tf);
      if (!p) { tfErr++; lastErr = new Error(TDS.t('tfUnsupported', { tf, src: src.label || src.prov })); continue; }
      try {
        if ((src.prov === 'MT5' || src.prov === 'OANDA' || src.prov === 'TD') && !(TDS.trading && TDS.trading.state().unlocked)) throw new Error(TDS.t('needVault'));
        const need = Math.min(count * p.factor, src.prov === 'OKX' ? 1500 : src.prov === 'MT5' && p.base === '1s' ? 6 * 3600 : 5000);
        const raw = await fetchBase(src, ex, sym, p.base, endTime, need);
        let bars = raw; bars.priceHint = raw.priceHint; bars.meta = raw.meta;
        if (!bars.length) throw new Error(TDS.t('noData'));
        const hint = bars.priceHint, meta = bars.meta;
        bars = clean(bars);
        if (p.factor > 1) bars = aggregate(bars, tf);
        bars.source = src.key; bars.sourceLabel = src.label || src.prov; bars.priceHint = hint; bars.meta = meta;
        return bars;
      } catch (e) { lastErr = e; }
    }
    if (tfErr === cands.length && /s$/.test(tf)) throw new Error(TDS.t('secondsNeedMt5'));
    throw lastErr || new Error('NO_DATA');
  }

  // ---------- live streams ----------
  function sourceByKey(full, key) {
    const { ex } = parse(full);
    if (['BINANCE', 'BINANCEF', 'OKX'].includes(ex)) return { key: ex.toLowerCase(), prov: ex };
    if (OTHER.includes(ex)) return { key: ex.toLowerCase(), prov: 'CCXT' };
    return listSources(full).find((s) => s.key === key) || candidates(full)[0];
  }
  /** subscribe(full, tf, onBar(bar), onStatus, sourceKey) -> unsubscribe */
  function subscribe(full, tf, onBar, onStatus, sourceKey) {
    const { ex } = parse(full); let { sym } = parse(full);
    const src = sourceByKey(full, sourceKey);
    if (!src) return () => {};
    if (src.sym) sym = src.sym;
    const prov = src.prov;
    const p = plan(prov, tf) || { base: tf, factor: 1 };
    const { base, factor } = p;
    let cur = null; let closed = false;
    const emit = (b) => {
      if (factor === 1) { onBar(b); return; }
      const t = bucket(b.time, tf);
      if (!cur || t > cur.time) cur = { time: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0, _parts: { [b.time]: b.volume || 0 } };
      else { cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur._parts[b.time] = b.volume || 0; cur.volume = Object.values(cur._parts).reduce((s, v) => s + v, 0); }
      if (t < cur.time) return;
      onBar({ time: cur.time, open: cur.open, high: cur.high, low: cur.low, close: cur.close, volume: cur.volume });
    };
    const status = (s) => onStatus && onStatus(s);

    if (prov === 'BINANCE') {
      let ws, retry = 0, timer;
      const open = () => {
        if (closed) return;
        ws = new WebSocket(`${BWS()}/${sym.toLowerCase()}@kline_${NATIVE.BINANCE[base]}`);
        let opened = false;
        ws.onopen = () => { opened = true; retry = 0; status('live'); };
        ws.onmessage = (m) => { const k = JSON.parse(m.data).k; if (k) emit({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v }); };
        ws.onclose = () => { if (!opened) wsIdx.b++; status('reconnecting'); if (!closed) timer = setTimeout(open, Math.min(30000, 1000 * 2 ** retry++)); };
        ws.onerror = () => ws.close();
      };
      open();
      return () => { closed = true; clearTimeout(timer); if (ws) ws.close(); };
    }
    if (prov === 'BINANCEF') {
      // WebSocket first; if the futures stream is blocked on this network, poll REST every 1.5 s (same candles, ~1 s later)
      let ws, retry = 0, timer, poll, wsFails = 0;
      const k2b = (k) => ({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
      const startPoll = () => {
        if (poll || closed) return;
        const run = async () => { if (closed) return; try { const rows = await http(`${FUT_REST}/fapi/v1/klines?symbol=${sym}&interval=${NATIVE.BINANCEF[base]}&limit=2`); for (const r of rows) emit(k2b(r)); status('live'); } catch { status('reconnecting'); } };
        run(); poll = setInterval(run, 1500);
      };
      // REST polling runs from the start and stops only once the stream actually delivers data;
      // a blocked network often makes the socket hang instead of failing, so connects time out after 6 s.
      const open = () => {
        if (closed) return;
        let opened = false, got = false;
        ws = new WebSocket(`${FUT_WS_HOSTS[0]}/${sym.toLowerCase()}@kline_${NATIVE.BINANCEF[base]}`);
        const to = setTimeout(() => { if (!opened) try { ws.close(); } catch {} }, 6000);
        ws.onopen = () => { opened = true; clearTimeout(to); };
        ws.onmessage = (m) => {
          const k = JSON.parse(m.data).k; if (!k) return;
          if (!got) { got = true; retry = 0; wsFails = 0; if (poll) { clearInterval(poll); poll = null; } status('live'); }
          emit({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v });
        };
        ws.onclose = () => { clearTimeout(to); if (!got) wsFails++; startPoll(); if (!closed) timer = setTimeout(open, wsFails > 3 ? 300000 : Math.min(60000, 2000 * 2 ** retry++)); };
        ws.onerror = () => { try { ws.close(); } catch {} };
      };
      startPoll();
      open();
      return () => { closed = true; clearTimeout(timer); clearInterval(poll); if (ws) ws.close(); };
    }
    if (prov === 'OKX') {
      let ws, retry = 0, timer, ping;
      const open = async () => {
        if (closed) return;
        const id = await okxId(sym);
        ws = new WebSocket(OWS());
        let opened = false;
        ws.onopen = () => { opened = true; retry = 0; status('live'); ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'candle' + NATIVE.OKX[base], instId: id }] })); ping = setInterval(() => { try { ws.send('ping'); } catch {} }, 20000); };
        ws.onmessage = (m) => { if (m.data === 'pong') return; const j = JSON.parse(m.data); if (j.data) for (const r of j.data) emit({ time: +r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }); };
        ws.onclose = () => { if (!opened) wsIdx.o++; clearInterval(ping); status('reconnecting'); if (!closed) timer = setTimeout(open, Math.min(30000, 1000 * 2 ** retry++)); };
        ws.onerror = () => ws.close();
      };
      open();
      return () => { closed = true; clearTimeout(timer); clearInterval(ping); if (ws) ws.close(); };
    }
    // polling sources
    let last = null; let iv, iv2;
    const sec = tfSeconds(base);
    const tickOnce = async () => {
      try {
        let price, time = Math.floor(Date.now() / 1000);
        if (prov === 'MT5') { const t = await ipc(api.data.mt5Tick(src.id, sym)); price = t.bid; time = t.time; TDS.bus.emit('quote', full, t); }
        else if (prov === 'OANDA') { const t = await ipc(api.data.oandaPrice(src.id, sym)); price = (t.bid + t.ask) / 2; time = t.time; TDS.bus.emit('quote', full, t); }
        else if (prov === 'TD') { const t = await ipc(api.data.tdPrice(src.id, sym)); price = t.bid; }
        else if (prov === 'STOOQ') { price = (await stooqQuote(ex, sym)).price; }
        else return;
        if (!isFinite(price)) return;
        const bt = Math.floor(time / sec) * sec;
        if (!last || bt > last.time) last = { time: bt, open: last ? last.close : price, high: price, low: price, close: price, volume: 0 };
        else { last.high = Math.max(last.high, price); last.low = Math.min(last.low, price); last.close = price; }
        emit({ ...last }); status('live');
      } catch (e) { status('error'); }
    };
    const refresh = async () => {
      try {
        const raw = prov === 'YAHOO' ? await yahooChart(ex, sym, base, null, 30, { minSpan: 0 }) : await fetchBase(src, ex, sym, base, null, 3);
        const bars = clean(raw);
        for (const b of bars.slice(-3)) { if (!last || b.time >= last.time) { emit(b); last = { ...b }; } }
        status(raw.meta && raw.meta.regularMarketTime && Date.now() / 1000 - raw.meta.regularMarketTime > Math.max(900, tfSeconds(base) * 3) ? 'closed' : 'live');
      } catch (e) { status(e.closed || /no data|NO_DATA/i.test(e.message) ? 'closed' : 'error'); }
    };
    refresh();
    if (prov === 'CCXT') iv = setInterval(refresh, 3000);
    else if (prov === 'YAHOO') iv = setInterval(refresh, 6000);
    else if (prov === 'TD') { iv = setInterval(tickOnce, 9000); iv2 = setInterval(refresh, 60000); }
    else if (prov === 'STOOQ') iv = setInterval(tickOnce, 20000);
    else { iv = setInterval(tickOnce, 1000); iv2 = setInterval(refresh, 15000); }
    return () => { closed = true; clearInterval(iv); clearInterval(iv2); };
  }

  // ---------- watchlist tickers ----------
  const tickers = new Map();
  const tickerEmitter = new TDS.Emitter();
  let binTickerWs = null, okxTimer = null, pollTimer = null;
  const wanted = new Set();
  const lastPoll = {};

  function startTickers() {
    if (!binTickerWs) {
      let retry = 0;
      const open = () => {
        binTickerWs = new WebSocket(`${BWS()}/!miniTicker@arr`);
        let opened = false;
        binTickerWs.onmessage = (m) => {
          const arr = JSON.parse(m.data); const changed = [];
          for (const t of arr) { const key = 'BINANCE:' + t.s; const last = +t.c, open = +t.o; tickers.set(key, { last, chg: last - open, chgp: open ? ((last - open) / open) * 100 : 0, vol: +t.q, high: +t.h, low: +t.l }); changed.push(key); }
          tickerEmitter.emit('update', changed);
        };
        binTickerWs.onopen = () => { opened = true; retry = 0; };
        binTickerWs.onclose = () => { if (!opened) wsIdx.b++; setTimeout(open, Math.min(30000, 1000 * 2 ** retry++)); };
        binTickerWs.onerror = () => binTickerWs.close();
      };
      open();
      http(BINANCE_REST + '/api/v3/ticker/24hr?type=MINI').then((arr) => {
        for (const t of arr) { const last = +t.lastPrice, open = +t.openPrice; tickers.set('BINANCE:' + t.symbol, { last, chg: last - open, chgp: open ? ((last - open) / open) * 100 : 0, vol: +t.quoteVolume, high: +t.highPrice, low: +t.lowPrice }); }
        tickerEmitter.emit('update', null);
      }).catch(() => {});
    }
    if (!okxTimer) {
      let okxFails = 0;
      const poll = async () => {
        try {
          const j = await http(OKX_REST + '/api/v5/market/tickers?instType=SPOT');
          for (const t of j.data) { const [b, q] = t.instId.split('-'); const last = +t.last, open = +t.sodUtc0 || +t.open24h; tickers.set('OKX:' + b + q, { last, chg: last - open, chgp: open ? ((last - open) / open) * 100 : 0, vol: +t.volCcy24h, high: +t.high24h, low: +t.low24h }); }
          okxFails = 0; tickerEmitter.emit('update', null);
        } catch { okxFails++; }
      };
      poll();
      okxTimer = setInterval(() => { if (okxFails < 3 || Date.now() % 60000 < 4000) poll(); }, 4000);
    }
    if (!pollTimer) {
      pollTimer = setInterval(async () => {
        for (const full of wanted) {
          const { ex } = parse(full);
          const prov = providerOf(ex);
          if (prov === 'BINANCE' || prov === 'OKX' || !prov) continue; // BINANCEF falls through: polled via history(1D)
          const src = prov === 'CCXT' ? null : candidates(full, TDS.store.get('src.' + full, 'auto'))[0];
          const every = !src ? 5000 : src.prov === 'TD' ? 180000 : src.prov === 'YAHOO' ? 20000 : src.prov === 'STOOQ' ? 60000 : 5000;
          if (lastPoll[full] && Date.now() - lastPoll[full] < every) continue;
          lastPoll[full] = Date.now();
          try {
            const bars = await history(full, '1D', { count: 2, source: TDS.store.get('src.' + full, 'auto') });
            if (bars.length) {
              const l = bars[bars.length - 1]; const prev = bars.length > 1 ? bars[bars.length - 2].close : l.open;
              const lastPx = bars.meta && bars.meta.regularMarketPrice ? bars.meta.regularMarketPrice : l.close;
              tickers.set(full, { last: lastPx, chg: lastPx - prev, chgp: prev ? ((lastPx - prev) / prev) * 100 : 0, vol: l.volume, src: bars.sourceLabel });
            }
          } catch {}
        }
        tickerEmitter.emit('update', null);
      }, 2500);
    }
  }
  function watch(list) { wanted.clear(); list.forEach((s) => wanted.add(s)); }

  // ---------- search lists ----------
  const FX_LIST = [
    ['EURUSD', 'Euro / US Dollar'], ['GBPUSD', 'British Pound / US Dollar'], ['USDJPY', 'US Dollar / Japanese Yen'], ['USDCHF', 'US Dollar / Swiss Franc'], ['AUDUSD', 'Australian Dollar / US Dollar'], ['USDCAD', 'US Dollar / Canadian Dollar'], ['NZDUSD', 'New Zealand Dollar / US Dollar'],
    ['EURGBP', 'Euro / Pound'], ['EURJPY', 'Euro / Yen'], ['GBPJPY', 'Pound / Yen'], ['EURCHF', 'Euro / Franc'], ['EURAUD', 'Euro / Aussie'], ['EURCAD', 'Euro / Loonie'], ['AUDJPY', 'Aussie / Yen'], ['CADJPY', 'Loonie / Yen'], ['CHFJPY', 'Franc / Yen'], ['GBPCHF', 'Pound / Franc'], ['GBPAUD', 'Pound / Aussie'], ['AUDCAD', 'Aussie / Loonie'], ['AUDNZD', 'Aussie / Kiwi'], ['NZDJPY', 'Kiwi / Yen'],
    ['USDTRY', 'US Dollar / Turkish Lira'], ['USDZAR', 'US Dollar / Rand'], ['USDMXN', 'US Dollar / Peso'], ['USDSGD', 'US Dollar / Singapore Dollar'], ['USDHKD', 'US Dollar / HK Dollar'], ['USDSAR', 'US Dollar / Saudi Riyal'], ['USDAED', 'US Dollar / UAE Dirham'], ['USDEGP', 'US Dollar / Egyptian Pound'],
    ['XAUUSD', 'Gold / US Dollar'], ['XAGUSD', 'Silver / US Dollar'], ['USOIL', 'WTI Crude Oil'], ['UKOIL', 'Brent Crude Oil'],
    ['US30', 'Dow Jones 30'], ['NAS100', 'Nasdaq 100'], ['SPX500', 'S&P 500'], ['GER40', 'DAX 40'], ['UK100', 'FTSE 100'], ['JPN225', 'Nikkei 225'], ['DXY', 'US Dollar Index'],
  ];
  const STOCK_LIST = [
    ['AAPL', 'Apple'], ['MSFT', 'Microsoft'], ['NVDA', 'NVIDIA'], ['AMZN', 'Amazon'], ['GOOGL', 'Alphabet'], ['META', 'Meta'], ['TSLA', 'Tesla'], ['AMD', 'AMD'], ['NFLX', 'Netflix'], ['COIN', 'Coinbase'], ['MSTR', 'MicroStrategy'], ['JPM', 'JPMorgan'], ['V', 'Visa'], ['BABA', 'Alibaba'],
    ['SPY', 'S&P 500 ETF'], ['QQQ', 'Nasdaq 100 ETF'], ['GLD', 'Gold ETF'], ['^GSPC', 'S&P 500 Index'], ['^IXIC', 'Nasdaq Composite'], ['^DJI', 'Dow Jones'],
    ['2222.SR', 'Saudi Aramco (Tadawul)'], ['1120.SR', 'Al Rajhi Bank (Tadawul)'], ['2010.SR', 'SABIC (Tadawul)'], ['7010.SR', 'STC (Tadawul)'], ['^TASI.SR', 'Tadawul All Share'], ['EMAAR.AE', 'Emaar (DFM)'], ['COMI.CA', 'CIB Egypt'],
  ];

  // the same instrument from different feeds, listed separately like TradingView (each one = its own chart)
  const MULTI_SOURCE = {
    GOLD: { match: /^(XAU|GOLD|ذهب|XAUT|PAXG|GC)/, rows: [
      ['FX:XAUUSD', 'XAUUSD', 'Gold · Auto (best live source)', 'AUTO'],
      ['BINANCEF:XAUUSDT', 'XAUUSDT', 'Gold perpetual · Binance Futures 24/7 (clean 1m candles)', 'BINANCE'],
      ['STOCK:GC=F', 'GC1!', 'Gold futures · COMEX (CME) via Yahoo', 'COMEX'],
      ['STOCK:MGC=F', 'MGC1!', 'Micro gold futures · COMEX via Yahoo', 'COMEX'],
      ['OANDA:XAUUSD', 'XAUUSD', 'Gold spot · OANDA', 'OANDA'],
      ['MT5:XAUUSD', 'XAUUSD', 'Gold · your MT5 broker', 'MT5'],
      ['BINANCE:PAXGUSDT', 'PAXGUSDT', 'PAX Gold (1 token = 1 oz) · Binance 24/7', 'BINANCE'],
      ['OKX:XAUTUSDT', 'XAUTUSDT', 'Tether Gold (1 token = 1 oz) · OKX 24/7', 'OKX'],
      ['BYBIT:XAUTUSDT', 'XAUTUSDT', 'Tether Gold (1 token = 1 oz) · Bybit 24/7', 'BYBIT'],
      ['STOCK:GLD', 'GLD', 'SPDR Gold ETF · NYSE', 'ETF'],
    ] },
    SILVER: { match: /^(XAG|SILVER|فضة|SI=F|SI1)/, rows: [
      ['FX:XAGUSD', 'XAGUSD', 'Silver spot · Auto', 'AUTO'],
      ['BINANCEF:XAGUSDT', 'XAGUSDT', 'Silver perpetual · Binance Futures 24/7', 'BINANCE'],
      ['STOCK:SI=F', 'SI1!', 'Silver futures · COMEX via Yahoo', 'COMEX'],
      ['OANDA:XAGUSD', 'XAGUSD', 'Silver spot · OANDA', 'OANDA'],
      ['MT5:XAGUSD', 'XAGUSD', 'Silver · your MT5 broker', 'MT5'],
    ] },
  };

  TDS.data = {
    MULTI_SOURCE,
    BINANCE_WS_HOSTS, OKX_WS_HOSTS, FX_LIST, STOCK_LIST,
    parse, providerOf, loadSymbols, history, subscribe, aggregate, bucket, plan, listSources, candidates,
    tickers, onTickers: (f) => tickerEmitter.on('update', f), startTickers, watch, onSymbols: (f) => symEmitter.on('loaded', f),
    OTHER, okxId,
    async searchAll(q, filter) {
      q = q.trim().toUpperCase();
      const exs = filter && filter !== 'ALL' ? [filter] : ['FX', 'STOCK', 'BINANCE', 'OKX'];
      const out = [];
      const pinned = [];
      if (!filter || filter === 'ALL') for (const g of Object.values(MULTI_SOURCE)) if (q && g.match.test(q)) for (const [full, sym, desc, src] of g.rows) pinned.push({ full, ex: parse(full).ex, sym, desc, src, pin: true });
      for (const ex of exs) {
        if (ex === 'BINANCE' || ex === 'OKX') {
          try {
            // wait briefly only; the search refreshes itself when the list arrives
            const list = registry[ex] || await Promise.race([loadSymbols(ex), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), filter === ex ? 8000 : 700))]);
            for (const s of list) { if (!q || s.sym.includes(q) || s.base === q) out.push({ full: ex + ':' + s.sym, ex, sym: s.sym, desc: s.base + ' / ' + s.quote }); if (out.length > 400) break; }
          } catch (e) { if (filter === ex && e.message !== 'slow') TDS.toast(TDS.t('exBlocked', { ex }), 'warn'); }
        } else if (ex === 'FX') {
          for (const [s, d] of FX_LIST) if (!q || s.includes(q) || d.toUpperCase().includes(q)) out.push({ full: 'FX:' + s, ex, sym: s, desc: d });
          if (q && /^[A-Z]{6}$/.test(q) && !FX_LIST.find((x) => x[0] === q)) out.push({ full: 'FX:' + q, ex, sym: q, desc: 'Forex' });
        } else if (ex === 'STOCK') {
          for (const [s, d] of STOCK_LIST) if (!q || s.includes(q) || d.toUpperCase().includes(q)) out.push({ full: 'STOCK:' + s, ex, sym: s, desc: d });
          if (q && /^[A-Z0-9.^=\-]{1,12}$/.test(q) && !STOCK_LIST.find((x) => x[0] === q) && filter === 'STOCK') out.push({ full: 'STOCK:' + q, ex, sym: q, desc: 'Yahoo ticker' });
        } else if (ex === 'MT5') {
          for (const a of accounts().filter((x) => x.type === 'mt5')) {
            try { const syms = await ipc(api.data.mt5Symbols(a.id)); for (const s of syms) if (!q || s.toUpperCase().includes(q)) out.push({ full: 'MT5:' + s, ex, sym: s, desc: 'MT5 · ' + a.label }); }
            catch (e) { TDS.toast(e.message, 'warn'); }
          }
          if (!accounts().some((x) => x.type === 'mt5')) TDS.toast(TDS.t('needMt5Account'), 'warn');
        } else if (ex === 'OANDA') {
          for (const [s] of FX_LIST) if (!q || s.includes(q)) out.push({ full: 'OANDA:' + s, ex, sym: s, desc: 'OANDA' });
        } else {
          try { const syms = await ipc(api.data.publicSymbols(ex.toLowerCase())); for (const s of syms) if (!q || s.includes(q)) out.push({ full: ex + ':' + s, ex, sym: s, desc: ex }); }
          catch (e) { TDS.toast(e.message, 'warn'); }
        }
      }
      out.sort((a, b) => {
        const sa = (a.sym === q ? 0 : a.sym.startsWith(q) ? 1 : 2) - (/USDT$/.test(a.sym) ? 0.3 : 0);
        const sb = (b.sym === q ? 0 : b.sym.startsWith(q) ? 1 : 2) - (/USDT$/.test(b.sym) ? 0.3 : 0);
        return sa - sb;
      });
      const seen = new Set(pinned.map((r) => r.full));
      return [...pinned, ...out.filter((r) => !seen.has(r.full))].slice(0, 300);
    },
  };
})();
