'use strict';
/**
 * Binance provider tests (src/core/data/providers/binance.js).
 *
 * Network is injected: `fetchJson` is a stub that records the URLs it was
 * asked for, and `createSocket` returns a controllable fake. No live exchange
 * access, so this suite is CI-safe and works offline.
 */
const assert = require('assert');

let pass = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { failures.push(name); console.error('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected,
    (msg || 'assert.strictEqual') + ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** A raw Binance kline row: [openTime(ms), o, h, l, c, v, closeTime(ms), ...] */
const kline = (openMs, close = '10', closeMs) =>
  [openMs, close, '11', '9', close, '42', closeMs == null ? openMs + 59999 : closeMs, '0', '123', '0', '0', '0'];

function makeSocketFactory() {
  const made = [];
  const createSocket = (url) => {
    const s = {
      url, readyState: 1, onopen: null, onclose: null, onerror: null, onmessage: null, closed: false,
      close() { this.closed = true; this.readyState = 3; if (this.onclose) this.onclose({}); },
    };
    made.push(s);
    return s;
  };
  createSocket.made = made;
  return createSocket;
}

/**
 * A realistic kline endpoint: honours `limit` (capped at Binance's 1000) and
 * `endTime`, returning rows ascending — which is what forces the provider's
 * paging loop to actually page.
 */
function seriesStub(total) {
  const ALL = [];
  for (let i = 0; i < total; i++) ALL.push(kline(i * 1000));
  const calls = [];
  const fetchJson = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const lim = Math.min(1000, Number(u.searchParams.get('limit')) || 200);
    const end = u.searchParams.get('endTime');
    let rows = ALL;
    if (end != null) rows = rows.filter((r) => r[0] <= Number(end));
    return rows.slice(Math.max(0, rows.length - lim));
  };
  return { fetchJson, calls };
}

(async () => {
  const { createBinanceProvider, toBinanceInterval, BINANCE_INTERVALS } =
    await import('../src/core/data/providers/binance.js');
  console.log('binance provider tests\n');

  const requests = [];
  const fetchJson = async (url) => { requests.push(url); return []; };
  const base = () => ({ restUrl: 'https://api.binance.com', wsUrls: ['wss://stream.binance.com:9443/ws'], fetchJson, createSocket: makeSocketFactory() });

  await t('factory validates its network dependencies', () => {
    assert.throws(() => createBinanceProvider({ fetchJson, createSocket: () => ({}) }),
      /restUrl is required/);
    assert.throws(() => createBinanceProvider({ restUrl: 'https://a', createSocket: () => ({}) }),
      /fetchJson is required/);
    assert.throws(() => createBinanceProvider({ restUrl: 'https://a', fetchJson }),
      /createSocket is required/);
    // both spot and futures construct cleanly
    assert.ok(createBinanceProvider(base()));
    assert.ok(createBinanceProvider(Object.assign(base(), { restUrl: 'https://fapi.binance.com' })));
  });

  await t('exposes the registry contract', () => {
    const p = createBinanceProvider(base());
    eq(p.id, 'BINANCE');
    assert.ok(p.label.length > 0);
    eq(p.capabilities.history, true);
    eq(p.capabilities.stream, true);
    eq(p.capabilities.symbols, 'exchange');
    assert.ok(p.capabilities.timeframes.includes('1m'));
    assert.ok(p.capabilities.timeframes.includes('1h'));
    eq(typeof p.history, 'function');
    eq(typeof p.subscribe, 'function');
    assert.ok(p.limits.restPerSec > 0);
    assert.ok(p.limits.maxCandles > 0);
  });

  await t('builds a futures provider with its own label and endpoint', async () => {
    const asked = [];
    const p = createBinanceProvider(Object.assign(base(), {
      id: 'BINANCEF',
      restUrl: 'https://fapi.binance.com',
      klinesPath: '/fapi/v1/klines',
      fetchJson: async (url) => { asked.push(url); return []; },
    }));
    eq(p.id, 'BINANCEF');
    eq(p.label, 'Binance Futures');
    await p.history({ symbol: 'BTCUSDT', tf: '1m' });
    assert.ok(/^https:\/\/fapi\.binance\.com\/fapi\/v1\/klines\?/.test(asked[0]),
      'futures must call /fapi/v1/klines, not the spot endpoint');
  });

  await t('maps the app timeframes onto Binance intervals', () => {
    eq(toBinanceInterval('1m'), '1m');
    eq(toBinanceInterval('5m'), '5m');
    eq(toBinanceInterval('1D'), '1d');
    eq(toBinanceInterval('1d'), '1d');
    eq(toBinanceInterval('1W'), '1w');
    eq(toBinanceInterval('1h'), '1h');
  });

  await t('history() converts ms to seconds and stamps the source', async () => {
    requests.length = 0;
    const p2 = createBinanceProvider(Object.assign(base(), {
      fetchJson: async (url) => { requests.push(url); return [kline(1600000000000, '10', 1600000059999)]; },
    }));
    const out = await p2.history({ symbol: 'BTCUSDT', tf: '1m', limit: 1 });
    eq(out.length, 1);
    eq(out[0].time, 1600000000, 'unix seconds, not ms');
    eq(out[0].open, 10);
    eq(out[0].high, 11);
    eq(out[0].low, 9);
    eq(out[0].volume, 42);
    eq(out[0].source, 'BINANCE');
    eq(out[0].final, true, 'closeTime is in the past');
    assert.ok(/symbol=BTCUSDT&interval=1m/.test(requests[0]), 'query must carry symbol+interval');
    assert.ok(/limit=1/.test(requests[0]));
  });

  await t('history() marks the still-forming bar as final:false', async () => {
    const local = async () => [kline(1600000000000, '10', Date.now() + 60000)];
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: local }));
    const out = await p.history({ symbol: 'BTCUSDT', tf: '1m', limit: 1 });
    eq(out[0].final, false, 'closeTime is in the future');
  });

  await t('history() pages backwards across the 1000-bar request cap', async () => {
    // Binance returns at most 1000 klines per call, so anything larger must
    // walk backwards with endTime — 2500 bars needs three round trips.
    const stub = seriesStub(3000);
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: stub.fetchJson }));
    const out = await p.history({ symbol: 'BTCUSDT', tf: '1m', limit: 2500 });

    eq(stub.calls.length, 3, 'three pages for 2500 bars at 1000 per page');
    assert.ok(/endTime=1999999/.test(stub.calls[1]), 'page 2 resumes just before page 1 oldest open');
    assert.ok(/endTime=999999/.test(stub.calls[2]), 'page 3 keeps walking backwards');
    assert.ok(/limit=500/.test(stub.calls[2]), 'the last page only asks for the remainder');
    eq(out.length, 2500);
    eq(out[0].time, 500, 'oldest bar reached');
    eq(out[out.length - 1].time, 2999, 'newest bar reached');
    eq(out[1].time - out[0].time, 1, 'stitched pages are ascending with no gap');
  });

  await t('history() stops at maxPages instead of looping forever', async () => {
    const stub = seriesStub(3000);
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: stub.fetchJson, maxPages: 3 }));
    const out = await p.history({ symbol: 'BTCUSDT', tf: '1m', limit: 5000 });
    eq(stub.calls.length, 3, 'exactly maxPages requests');
    eq(out.length, 3000, '3 pages x 1000 bars');
    assert.ok(out[0].time < out[out.length - 1].time, 'still ascending');
  });

  await t('history() stops when the exchange reports no more data', async () => {
    let n = 0;
    const local = async () => { n++; return []; };
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: local }));
    const out = await p.history({ symbol: 'BTCUSDT', tf: '1m' });
    eq(out.length, 0);
    eq(n, 1, 'an empty page ends the loop immediately');
  });

  await t('history() requires a symbol', async () => {
    const p = createBinanceProvider(base());
    await assert.rejects(() => p.history({ tf: '1m' }), /symbol is required/);
  });

  await t('subscribe() polls REST immediately when the stream is blocked', async () => {
    let n = 0;
    const local = async () => { n++; return [kline(Date.now() - 60000, '10')]; };
    const createSocket = makeSocketFactory();
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: local, createSocket, pollMs: 250 }));
    const got = [];
    const h = p.subscribe({ symbol: 'BTCUSDT', tf: '1m', onCandle: (c) => got.push(c) });
    await delay(30);
    assert.ok(n >= 1, 'the first REST poll must happen immediately');
    eq(got.length, 1);
    eq(got[0].source, 'BINANCE');
    eq(h.polling, true);
    eq(createSocket.made.length, 1, 'a socket was also opened');
    h.close();
    const after = n;
    await delay(300);
    eq(n, after, 'close() must stop the poll timer');
    eq(h.polling, false);
  });

  await t('a live WS candle stops the REST fallback', async () => {
    let n = 0;
    const local = async () => { n++; return [kline(Date.now() - 60000, '10')]; };
    const createSocket = makeSocketFactory();
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: local, createSocket, pollMs: 250, wsTimeoutMs: 5000 }));
    const got = [];
    const statuses = [];
    const h = p.subscribe({
      symbol: 'BTCUSDT', tf: '1m',
      onCandle: (c) => got.push(c),
      onStatus: (s, d) => statuses.push(s),
    });
    await delay(30);
    const pollsBefore = n;
    assert.ok(pollsBefore >= 1, 'polling should have started');

    const sock = createSocket.made[0];
    sock.onopen && sock.onopen();
    sock.onmessage({ data: JSON.stringify({ e: 'kline', k: { t: Date.now(), o: '1', h: '2', l: '0.5', c: '1.5', v: '7', x: true } }) });

    eq(got.length, 2, 'one polled + one streamed candle');
    const streamed = got[1];
    eq(streamed.close, 1.5);
    eq(streamed.final, true, 'k.x is the closure flag');
    eq(h.polling, false, 'streaming stops the fallback');
    assert.ok(statuses.includes('ok'));

    const pollsAfterStream = n;
    await delay(300);
    eq(n, pollsAfterStream, 'no further REST polls while streaming');
    h.close();
  });

  await t('a dropped stream resumes REST polling and schedules a reconnect', async () => {
    let n = 0;
    const local = async () => { n++; return [kline(Date.now() - 60000, '10')]; };
    const createSocket = makeSocketFactory();
    const p = createBinanceProvider(Object.assign(base(), { fetchJson: local, createSocket, pollMs: 250, wsTimeoutMs: 5000 }));
    const h = p.subscribe({ symbol: 'BTCUSDT', tf: '1m', onCandle() {} });
    await delay(30);
    const sock = createSocket.made[0];
    sock.onmessage({ data: JSON.stringify({ k: { t: Date.now(), o: '1', h: '2', l: '0.5', c: '1.5', v: '7', x: false } }) });
    eq(h.polling, false);

    sock.close();   // simulate the socket dropping
    eq(h.polling, true, 'polling must resume after the stream dies');
    const after = n;
    await delay(300);
    assert.ok(n > after, 'REST polling continues while reconnecting');
    assert.ok(h.attempts >= 1, 'the reconnect counter must advance');
    h.close();
    const stopped = n;
    await delay(300);
    eq(n, stopped, 'close() stops everything after a reconnect cycle');
  });

  await t('subscribe() requires a symbol and a stream capability', () => {
    const p = createBinanceProvider(base());
    assert.throws(() => p.subscribe({ tf: '1m', onCandle() {} }), /symbol is required/);
    const noStream = createBinanceProvider(Object.assign(base(), { wsUrls: [] }));
    eq(noStream.capabilities.stream, false);
    assert.throws(() => noStream.subscribe({ symbol: 'X', tf: '1m', onCandle() {} }), /NO_STREAM/);
  });

  await t('close() is safe to call twice and before anything happens', () => {
    const p = createBinanceProvider(base());
    const h = p.subscribe({ symbol: 'BTCUSDT', tf: '1m', onCandle() {} });
    h.close();
    h.close();
    eq(h.polling, false);
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error('\nFailed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => { console.error('\nFatal:', e); process.exit(1); });
