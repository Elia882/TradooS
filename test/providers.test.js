'use strict';
/**
 * Tests for OKX, Yahoo, Stooq and IPC market data providers.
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

function makeSocketFactory() {
  const made = [];
  const createSocket = (url) => {
    const s = { url, sent: [], closed: false, onopen: null, onmessage: null, onerror: null, onclose: null,
      send(d) { s.sent.push(d); }, close() { s.closed = true; } };
    made.push(s);
    return s;
  };
  return { made, createSocket };
}

(async () => {
  const { createOkxProvider, toOkxInstId, toOkxInterval } = await import('../src/core/data/providers/okx.js');
  const { createYahooProvider, yahooTickers } = await import('../src/core/data/providers/yahoo.js');
  const { createStooqProvider, toStooqSymbol } = await import('../src/core/data/providers/stooq.js');
  const { createIpcProvider } = await import('../src/core/data/providers/ipcProvider.js');

  console.log('providers tests\n');

  await t('OKX maps symbols and timeframes', () => {
    eq(toOkxInstId('BTCUSDT'), 'BTC-USDT');
    eq(toOkxInstId('XAUT-USDT'), 'XAUT-USDT');
    eq(toOkxInterval('1h'), '1H');
    eq(toOkxInterval('1D'), '1Dutc');
  });

  await t('OKX history() normalizes, sorts ascending and respects confirm flag', async () => {
    const urls = [];
    const p = createOkxProvider({
      now: () => 240_000,
      fetchJson: async (u) => {
        urls.push(u);
        return {
          data: [
            ['180000', '103', '104', '102', '103.5', '5', '0', '0', '0'],
            ['120000', '101', '102', '100', '101.5', '8', '0', '0', '1'],
          ],
        };
      },
      createSocket: () => ({}),
    });
    const bars = await p.history({ symbol: 'BTCUSDT', tf: '1m', limit: 2 });
    eq(bars.length, 2);
    eq(bars[0].time, 120);
    eq(bars[0].final, true);
    eq(bars[0].source, 'OKX');
    eq(bars[1].time, 180);
    eq(bars[1].final, false);
    assert(urls[0].includes('/api/v5/market/candles?'));
  });

  await t('OKX subscribe() uses WS and falls back to REST on error', async () => {
    const { made, createSocket } = makeSocketFactory();
    const got = [];
    const statuses = [];
    let polls = 0;
    const p = createOkxProvider({
      pollMs: 250,
      wsTimeoutMs: 500,
      fetchJson: async () => {
        polls++;
        return { data: [['60000', '10', '11', '9', '10.5', '2', '0', '0', '1']] };
      },
      createSocket,
    });
    const sub = p.subscribe({
      symbol: 'ETHUSDT',
      tf: '1m',
      onCandle: (c) => got.push(c),
      onStatus: (s) => statuses.push(s),
    });
    const ws = made[0];
    ws.onopen();
    assert(ws.sent[0].includes('candle1m'));
    ws.onmessage({ data: JSON.stringify({ data: [['120000', '20', '21', '19', '20.5', '3', '0', '0', '0']] }) });
    eq(got.length, 1);
    eq(got[0].close, 20.5);
    assert(statuses.includes('live'));

    ws.onerror(new Error('drop'));
    await delay(40);
    assert(polls >= 1, 'should poll REST after WS error');
    sub.close();
  });

  await t('Yahoo maps FX and commodity proxies and filters placeholder bars', async () => {
    assert.deepStrictEqual(yahooTickers('FX', 'EURUSD'), ['EURUSD=X']);
    assert.deepStrictEqual(yahooTickers('FX', 'XAUUSD'), ['GC=F']);

    const p = createYahooProvider({
      now: () => 500_000,
      fetchJson: async () => ({
        chart: {
          result: [{
            timestamp: [120, 180],
            indicators: {
              quote: [{
                open: [100, 101],
                high: [105, 101],
                low: [99, 101],
                close: [102, 101],
                volume: [50, 0], // second bar is flat zero-volume placeholder
              }],
            },
          }],
        },
      }),
    });
    const bars = await p.history({ symbol: 'AAPL', tf: '1m', limit: 10 });
    eq(bars.length, 1);
    eq(bars[0].time, 120);
    eq(bars[0].source, 'YAHOO');
  });

  await t('Stooq maps symbols and parses daily CSV', async () => {
    eq(toStooqSymbol('STOCK', 'AAPL'), 'aapl.us');
    eq(toStooqSymbol('FX', 'EURUSD'), 'eurusd');
    const p = createStooqProvider({
      now: () => Date.UTC(2026, 5, 10),
      fetchText: async () => [
        'Date,Open,High,Low,Close,Volume',
        '2026-06-01,100,105,99,104,1000',
        '2026-06-02,104,106,103,105,1200',
      ].join('\n'),
    });
    const bars = await p.history({ symbol: 'AAPL', tf: '1D', limit: 10, kind: 'STOCK' });
    eq(bars.length, 2);
    eq(bars[0].close, 104);
    eq(bars[1].source, 'STOOQ');
  });

  await t('IPC provider adapts MT5/OANDA/TD/CCXT uniformly', async () => {
    const p = createIpcProvider({
      id: 'OANDA',
      now: () => 300_000,
      fetchHistory: async () => [
        { time: 180, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 10 },
        { time: 120, open: 1.0, high: 1.1, low: 0.9, close: 1.05, volume: 12 },
      ],
    });
    eq(p.id, 'OANDA');
    const bars = await p.history({ symbol: 'EURUSD', tf: '1m', limit: 5 });
    eq(bars.length, 2);
    eq(bars[0].time, 120);
    eq(bars[0].source, 'OANDA');
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
