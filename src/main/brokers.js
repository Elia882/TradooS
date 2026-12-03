'use strict';
/**
 * Broker layer (main process only). Holds live connections built from vault
 * secrets. Renderer talks to it through narrow IPC calls and never sees keys.
 */
const ccxt = require('ccxt');
const { Mt5Manager } = require('./mt5');
let netFetch = fetch;
try { const { net } = require('electron'); if (net && net.fetch) netFetch = (u, o) => { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15000); return net.fetch(u, { ...o, signal: ac.signal }).finally(() => clearTimeout(t)); }; } catch {}

const POPULAR_EXCHANGES = ['binance', 'okx', 'bybit', 'bitget', 'kucoin', 'gate', 'mexc', 'htx', 'kraken', 'coinbase', 'bingx', 'bitfinex', 'cryptocom'];

function tfToOanda(tf) {
  const m = { '5s': 'S5', '10s': 'S10', '15s': 'S15', '30s': 'S30', '1m': 'M1', '3m': 'M2', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '2h': 'H2', '4h': 'H4', '6h': 'H6', '12h': 'H12', '1D': 'D', '1W': 'W', '1M': 'M' };
  return m[tf] || 'M1';
}

class OandaClient {
  constructor(acc) {
    this.acc = acc;
    this.base = acc.env === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
  }
  async req(path, opts = {}) {
    const r = await netFetch(this.base + path, {
      method: opts.method || 'GET',
      headers: {
        Authorization: 'Bearer ' + this.acc.secrets.token,
        'Content-Type': 'application/json',
        'Accept-Datetime-Format': 'UNIX',
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.errorMessage || ('OANDA HTTP ' + r.status));
    return j;
  }
  inst(sym) { return sym.includes('_') ? sym : sym.replace(/^([A-Z]{3})([A-Z]{3})$/, '$1_$2'); }
  async candles(sym, tf, count = 500, to) {
    let q = `/v3/instruments/${this.inst(sym)}/candles?granularity=${tfToOanda(tf)}&price=M&count=${count}`;
    if (to) q += `&to=${to}`;
    const j = await this.req(q);
    return j.candles.map((c) => ({ time: Math.floor(Number(c.time)), open: +c.mid.o, high: +c.mid.h, low: +c.mid.l, close: +c.mid.c, volume: c.volume }));
  }
  async price(sym) {
    const j = await this.req(`/v3/accounts/${this.acc.accountId}/pricing?instruments=${this.inst(sym)}`);
    const p = j.prices[0];
    return { bid: +p.bids[0].price, ask: +p.asks[0].price, time: Math.floor(Number(p.time)) };
  }
  async summary() {
    const j = await this.req(`/v3/accounts/${this.acc.accountId}/summary`);
    const a = j.account;
    return { currency: a.currency, balance: +a.balance, equity: +a.NAV, margin: +a.marginUsed, free: +a.marginAvailable, pl: +a.unrealizedPL };
  }
  async positions() {
    const j = await this.req(`/v3/accounts/${this.acc.accountId}/openTrades`);
    return j.trades.map((t) => ({
      id: t.id, symbol: t.instrument.replace('_', ''), side: +t.currentUnits > 0 ? 'buy' : 'sell',
      amount: Math.abs(+t.currentUnits), price: +t.price, pl: +t.unrealizedPL,
      sl: t.stopLossOrder ? +t.stopLossOrder.price : null, tp: t.takeProfitOrder ? +t.takeProfitOrder.price : null,
    }));
  }
  async orders() {
    const j = await this.req(`/v3/accounts/${this.acc.accountId}/pendingOrders`);
    return j.orders.filter((o) => ['LIMIT', 'STOP', 'MARKET_IF_TOUCHED'].includes(o.type)).map((o) => ({
      id: o.id, symbol: (o.instrument || '').replace('_', ''), side: +o.units > 0 ? 'buy' : 'sell', type: o.type.toLowerCase(),
      amount: Math.abs(+o.units), price: +o.price,
    }));
  }
  async place(o) {
    const units = (o.side === 'buy' ? 1 : -1) * Math.abs(o.amount);
    const order = { instrument: this.inst(o.symbol), units: String(units), timeInForce: o.type === 'market' ? 'FOK' : 'GTC', positionFill: 'DEFAULT' };
    order.type = o.type === 'market' ? 'MARKET' : o.type === 'limit' ? 'LIMIT' : 'STOP';
    if (o.type !== 'market') order.price = String(o.price);
    if (o.sl) order.stopLossOnFill = { price: String(o.sl) };
    if (o.tp) order.takeProfitOnFill = { price: String(o.tp) };
    const j = await this.req(`/v3/accounts/${this.acc.accountId}/orders`, { method: 'POST', body: { order } });
    return { ok: true, id: (j.orderFillTransaction || j.orderCreateTransaction || {}).id };
  }
  async cancel(id) { await this.req(`/v3/accounts/${this.acc.accountId}/orders/${id}/cancel`, { method: 'PUT' }); return { ok: true }; }
  async close(id) { await this.req(`/v3/accounts/${this.acc.accountId}/trades/${id}/close`, { method: 'PUT' }); return { ok: true }; }
  async modify(id, sl, tp, trailing) {
    const body = {};
    body.stopLoss = sl ? { price: String(sl) } : null;
    body.takeProfit = tp ? { price: String(tp) } : null;
    if (trailing) body.trailingStopLoss = { distance: String(trailing) };
    else if (trailing === 0) body.trailingStopLoss = null;
    await this.req(`/v3/accounts/${this.acc.accountId}/trades/${id}/orders`, { method: 'PUT', body });
    return { ok: true };
  }
}

const TD_TF = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '45m': '45min', '1h': '1h', '2h': '2h', '4h': '4h', '8h': '8h', '1D': '1day', '1W': '1week', '1M': '1month' };
class TwelveDataClient {
  constructor(acc) { this.acc = acc; }
  sym(s) { s = s.toUpperCase(); return s.includes('/') ? s : s.length === 6 ? s.slice(0, 3) + '/' + s.slice(3) : s; }
  async get(path) {
    const r = await netFetch('https://api.twelvedata.com' + path + (path.includes('?') ? '&' : '?') + 'apikey=' + encodeURIComponent(this.acc.secrets.apiKey));
    const j = await r.json();
    if (j.status === 'error') throw new Error('TwelveData: ' + (j.message || j.code));
    return j;
  }
  async candles(sym, tf, count = 500, to) {
    const iv = TD_TF[tf]; if (!iv) throw new Error('TF_NOT_SUPPORTED');
    let q = `/time_series?symbol=${encodeURIComponent(this.sym(sym))}&interval=${iv}&outputsize=${Math.min(count, 5000)}&timezone=UTC&order=ASC&format=JSON`;
    if (to) q += `&end_date=${encodeURIComponent(new Date((to - 1) * 1000).toISOString().slice(0, 19).replace('T', ' '))}`;
    const j = await this.get(q);
    return (j.values || []).map((v) => ({ time: Math.floor(Date.parse(v.datetime.replace(' ', 'T') + 'Z') / 1000), open: +v.open, high: +v.high, low: +v.low, close: +v.close, volume: +v.volume || 0 }));
  }
  async price(sym) { const j = await this.get(`/price?symbol=${encodeURIComponent(this.sym(sym))}`); const p = +j.price; return { bid: p, ask: p, time: Math.floor(Date.now() / 1000) }; }
}

class Brokers {
  constructor(vault, opts = {}) {
    this.vault = vault;
    this.conns = new Map(); // id -> { type, client }
    this.publicEx = new Map();
    this.mt5 = new Mt5Manager(opts.bridgeDir, opts.log);
    this.proxy = null;
  }

  setProxy(url) {
    this.proxy = url;
    const apply = (ex) => { ex.httpsProxy = undefined; ex.socksProxy = undefined; if (!url) return; if (/^socks/i.test(url)) ex.socksProxy = url; else ex.httpsProxy = url.replace(/\/?$/, '/'); };
    for (const ex of this.publicEx.values()) apply(ex);
    for (const c of this.conns.values()) if (c.type === 'ccxt') apply(c.client);
    this._applyProxy = apply;
  }

  exchanges() { return POPULAR_EXCHANGES.filter((e) => ccxt.exchanges.includes(e)); }

  async _ccxt(acc) {
    const Cls = ccxt[acc.exchange];
    if (!Cls) throw new Error('UNSUPPORTED_EXCHANGE');
    const ex = new Cls({
      apiKey: acc.secrets.apiKey,
      secret: acc.secrets.secret,
      password: acc.secrets.password,
      uid: acc.secrets.uid,
      enableRateLimit: true,
      options: { defaultType: 'spot' },
    });
    if (acc.sandbox && ex.setSandboxMode) ex.setSandboxMode(true);
    if (this._applyProxy) this._applyProxy(ex);
    await ex.loadMarkets();
    return ex;
  }

  async connect(id) {
    if (this.conns.has(id)) return { ok: true };
    const acc = this.vault._getAccount(id);
    let client;
    if (acc.type === 'ccxt') client = await this._ccxt(acc);
    else if (acc.type === 'oanda') client = new OandaClient(acc);
    else if (acc.type === 'mt5') client = await this.mt5.start(acc);
    else if (acc.type === 'data') client = new TwelveDataClient(acc);
    this.conns.set(id, { type: acc.type, client, exchange: acc.exchange });
    return { ok: true };
  }

  async disconnect(id) {
    const c = this.conns.get(id);
    if (!c) return;
    if (c.type === 'mt5') await this.mt5.stop(id);
    this.conns.delete(id);
  }

  async disconnectAll() {
    for (const id of [...this.conns.keys()]) await this.disconnect(id);
  }

  status() {
    return [...this.conns.entries()].map(([id, c]) => ({ id, type: c.type, exchange: c.exchange || null }));
  }

  async _conn(id) {
    if (!this.conns.has(id)) await this.connect(id);
    return this.conns.get(id);
  }

  /** Chart symbol like "BTCUSDT" or "BTC-USDT" -> ccxt unified "BTC/USDT". */
  _ccxtSymbol(ex, sym) {
    if (sym.includes('/')) return sym;
    const m = ex.markets_by_id && ex.markets_by_id[sym];
    if (m) return (Array.isArray(m) ? m[0] : m).symbol;
    const dash = sym.replace('-', '');
    for (const s of Object.values(ex.markets)) {
      if (s.spot && (s.id === sym || (s.base + s.quote) === dash)) return s.symbol;
    }
    throw new Error('UNKNOWN_SYMBOL ' + sym);
  }

  async account(id) {
    const c = await this._conn(id);
    if (c.type === 'ccxt') {
      const b = await c.client.fetchBalance();
      const assets = Object.entries(b.total || {}).filter(([, v]) => v > 0).map(([k, v]) => ({ asset: k, total: v, free: b.free[k], used: b.used[k] }));
      return { kind: 'spot', assets };
    }
    if (c.type === 'oanda') return { kind: 'margin', ...(await c.client.summary()) };
    return { kind: 'margin', ...(await c.client.call('GET', '/account')) };
  }

  async positions(id) {
    const c = await this._conn(id);
    if (c.type === 'ccxt') {
      const b = await c.client.fetchBalance();
      return Object.entries(b.total || {}).filter(([k, v]) => v > 0 && !['USDT', 'USDC', 'USD', 'FDUSD'].includes(k)).map(([k, v]) => ({ id: k, symbol: k + '/USDT', side: 'hold', amount: v, price: null, pl: null }));
    }
    if (c.type === 'oanda') return c.client.positions();
    return c.client.call('GET', '/positions');
  }

  async orders(id) {
    const c = await this._conn(id);
    if (c.type === 'ccxt') {
      let list = [];
      try { list = await c.client.fetchOpenOrders(); } catch (e) {
        if (!String(e.message).includes('symbol')) throw e;
      }
      return list.map((o) => ({ id: o.id, symbol: o.symbol, side: o.side, type: o.type, amount: o.amount, price: o.price, filled: o.filled }));
    }
    if (c.type === 'oanda') return c.client.orders();
    return c.client.call('GET', '/orders');
  }

  async mt5Sym(c, sym) {
    c.symCache = c.symCache || {};
    if (!c.symCache[sym]) c.symCache[sym] = await c.client.call('GET', `/resolve?symbol=${encodeURIComponent(sym)}`);
    return c.symCache[sym];
  }

  async place(id, o) {
    const c = await this._conn(id);
    if (!(o.amount > 0)) throw new Error('BAD_AMOUNT');
    if (c.type === 'mt5') o = { ...o, symbol: await this.mt5Sym(c, o.symbol) };
    if (c.type === 'ccxt') {
      const sym = this._ccxtSymbol(c.client, o.symbol);
      const amount = Number(c.client.amountToPrecision(sym, o.amount));
      let r;
      if (o.type === 'market') r = await c.client.createOrder(sym, 'market', o.side, amount);
      else if (o.type === 'limit') r = await c.client.createOrder(sym, 'limit', o.side, amount, Number(c.client.priceToPrecision(sym, o.price)));
      else r = await c.client.createOrder(sym, 'stop_loss_limit', o.side, amount, Number(c.client.priceToPrecision(sym, o.price)), { stopPrice: o.price, triggerPrice: o.price });
      return { ok: true, id: r.id };
    }
    if (c.type === 'oanda') return c.client.place(o);
    return c.client.call('POST', '/order', o);
  }

  async cancel(id, orderId, symbol) {
    const c = await this._conn(id);
    if (c.type === 'ccxt') { await c.client.cancelOrder(orderId, symbol); return { ok: true }; }
    if (c.type === 'oanda') return c.client.cancel(orderId);
    return c.client.call('POST', '/cancel', { ticket: orderId });
  }

  async close(id, posId, extra = {}) {
    const c = await this._conn(id);
    if (c.type === 'ccxt') {
      // spot "close" = sell the free balance of that asset to USDT
      const b = await c.client.fetchBalance();
      const free = b.free[posId];
      if (!(free > 0)) throw new Error('NOTHING_TO_CLOSE');
      const sym = this._ccxtSymbol(c.client, posId + '/USDT');
      await c.client.createOrder(sym, 'market', 'sell', Number(c.client.amountToPrecision(sym, free)));
      return { ok: true };
    }
    if (c.type === 'oanda') return c.client.close(posId);
    return c.client.call('POST', '/close', { ticket: posId, volume: extra.volume });
  }

  async modify(id, posId, sl, tp, price) {
    const c = await this._conn(id);
    if (c.type === 'ccxt') throw new Error('SPOT_NO_SLTP');
    if (c.type === 'oanda') return c.client.modify(posId, sl, tp);
    return c.client.call('POST', '/modify', { ticket: posId, sl, tp, price });
  }

  // ---------- trailing stop ----------
  /** OANDA: native server-side trailing. MT5: managed here every second while TradooS is open. */
  async setTrailing(id, posId, distance) {
    const c = await this._conn(id);
    if (c.type === 'oanda') { const p = (await c.client.positions()).find((x) => String(x.id) === String(posId)); return c.client.modify(posId, p && p.sl, p && p.tp, distance || 0); }
    if (c.type !== 'mt5') throw new Error('TRAILING_NOT_SUPPORTED');
    this.trails = this.trails || new Map();
    const key = id + ':' + posId;
    if (!distance) { this.trails.delete(key); return { ok: true }; }
    this.trails.set(key, { id, posId: String(posId), distance: +distance });
    if (!this._trailTimer) this._trailTimer = setInterval(() => this._trailTick().catch(() => {}), 1000);
    return { ok: true };
  }
  trailingList() { return this.trails ? [...this.trails.values()] : []; }
  async _trailTick() {
    if (!this.trails || !this.trails.size) return;
    const byAcc = {};
    for (const t of this.trails.values()) (byAcc[t.id] = byAcc[t.id] || []).push(t);
    for (const [id, list] of Object.entries(byAcc)) {
      const c = this.conns.get(id); if (!c) continue;
      const pos = await c.client.call('GET', '/positions');
      for (const t of list) {
        const p = pos.find((x) => String(x.id) === t.posId);
        if (!p) { this.trails.delete(id + ':' + t.posId); continue; }
        const tk = await c.client.call('GET', `/tick?symbol=${encodeURIComponent(p.symbol)}`);
        const ref = p.side === 'buy' ? tk.bid : tk.ask;
        const want = p.side === 'buy' ? ref - t.distance : ref + t.distance;
        const better = p.side === 'buy' ? (!p.sl || want > p.sl + t.distance * 0.05) : (!p.sl || want < p.sl - t.distance * 0.05);
        if (better) { try { await c.client.call('POST', '/modify', { ticket: p.id, sl: want, tp: p.tp }); } catch {} }
      }
    }
  }

  async closeAll(id) {
    const res = [];
    const pos = await this.positions(id);
    for (const p of pos) {
      try { await this.close(id, p.id); res.push({ id: p.id, ok: true }); } catch (e) { res.push({ id: p.id, ok: false, error: e.message }); }
    }
    const ords = await this.orders(id);
    for (const o of ords) {
      try { await this.cancel(id, o.id, o.symbol); res.push({ id: o.id, ok: true }); } catch (e) { res.push({ id: o.id, ok: false, error: e.message }); }
    }
    return res;
  }

  // ---------- market data that needs the main process ----------
  async oandaCandles(id, sym, tf, count, to) { const c = await this._conn(id); return c.client.candles(sym, tf, count, to); }
  async oandaPrice(id, sym) { const c = await this._conn(id); return c.client.price(sym); }
  async mt5Rates(id, sym, tf, count, to) { const c = await this._conn(id); sym = await this.mt5Sym(c, sym); return c.client.call('GET', `/rates?symbol=${encodeURIComponent(sym)}&tf=${tf}&count=${count || 500}${to ? '&to=' + to : ''}`); }
  async mt5Tick(id, sym) { const c = await this._conn(id); sym = await this.mt5Sym(c, sym); return c.client.call('GET', `/tick?symbol=${encodeURIComponent(sym)}`); }
  async mt5Ticks(id, sym, seconds, to) { const c = await this._conn(id); sym = await this.mt5Sym(c, sym); return c.client.call('GET', `/ticks?symbol=${encodeURIComponent(sym)}&seconds=${seconds}${to ? '&to=' + to : ''}`); }
  async mt5Info(id, sym) { const c = await this._conn(id); sym = await this.mt5Sym(c, sym); return c.client.call('GET', `/info?symbol=${encodeURIComponent(sym)}`); }
  async mt5Deals(id, from) { const c = await this._conn(id); return c.client.call('GET', `/deals?from=${from}`); }
  async tdCandles(id, sym, tf, count, to) { const c = await this._conn(id); return c.client.candles(sym, tf, count, to); }
  async tdPrice(id, sym) { const c = await this._conn(id); return c.client.price(sym); }
  async mt5Symbols(id) { const c = await this._conn(id); return c.client.call('GET', '/symbols'); }

  async publicOHLCV(exchange, symbol, tf, limit = 500, since) {
    if (!POPULAR_EXCHANGES.includes(exchange)) throw new Error('UNSUPPORTED_EXCHANGE');
    let ex = this.publicEx.get(exchange);
    if (!ex) { ex = new ccxt[exchange]({ enableRateLimit: true }); if (this._applyProxy) this._applyProxy(ex); await ex.loadMarkets(); this.publicEx.set(exchange, ex); }
    const sym = this._ccxtSymbol(ex, symbol);
    const map = { '1D': '1d', '1W': '1w', '1M': '1M' };
    const rows = await ex.fetchOHLCV(sym, map[tf] || tf, since, limit);
    return rows.map((r) => ({ time: Math.floor(r[0] / 1000), open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] }));
  }

  async publicSymbols(exchange) {
    if (!POPULAR_EXCHANGES.includes(exchange)) throw new Error('UNSUPPORTED_EXCHANGE');
    let ex = this.publicEx.get(exchange);
    if (!ex) { ex = new ccxt[exchange]({ enableRateLimit: true }); if (this._applyProxy) this._applyProxy(ex); await ex.loadMarkets(); this.publicEx.set(exchange, ex); }
    return Object.values(ex.markets).filter((m) => m.spot && m.active !== false).map((m) => (m.base + m.quote));
  }
}

module.exports = { Brokers, POPULAR_EXCHANGES };
