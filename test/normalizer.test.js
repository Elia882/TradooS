'use strict';
/**
 * Candle normalization tests (src/core/data/normalizer.js).
 *
 * Runs in plain Node: src/core/package.json declares "type":"module", so the
 * module is imported with a dynamic import() from this CommonJS suite.
 * No Electron, no DOM, no network.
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

(async () => {
  const n = await import('../src/core/data/normalizer.js');
  console.log('normalizer tests\n');

  await t('tfSeconds resolves every timeframe the app uses', () => {
    eq(n.tfSeconds('1s'), 1);
    eq(n.tfSeconds('1m'), 60);
    eq(n.tfSeconds('5m'), 300);
    eq(n.tfSeconds('15m'), 900);
    eq(n.tfSeconds('1h'), 3600);
    eq(n.tfSeconds('4h'), 14400);
    eq(n.tfSeconds('1d'), 86400);
    eq(n.tfSeconds('1D'), 86400);
    eq(n.tfSeconds('1w'), 604800);
    eq(n.tfSeconds('1M'), 2592000);
    eq(n.tfSeconds('bogus'), 0);
    eq(n.tfSeconds(null), 0);
    eq(n.tfSeconds(900), 900);
  });

  await t('num() coerces strings and rejects garbage', () => {
    eq(n.num('123.45'), 123.45);
    eq(n.num(0), 0);
    eq(n.num(''), null);
    eq(n.num('abc'), null);
    eq(n.num(NaN), null);
    eq(n.num(undefined), null);
    eq(n.num(Infinity), null);
  });

  await t('makeCandle builds a canonical candle', () => {
    const c = n.makeCandle({ time: 1000, open: '1', high: 2, low: 0.5, close: 1.5, volume: '9' }, { source: 'BINANCEF' });
    assert.ok(n.isCandle(c), 'result must be a valid candle');
    eq(c.time, 1000);
    eq(c.open, 1);
    eq(c.close, 1.5);
    eq(c.volume, 9);
    eq(c.source, 'BINANCEF');
    eq(c.final, true);
  });

  await t('makeCandle accepts the alias keys real APIs use', () => {
    const c = n.makeCandle({ openTime: 5, o: 1, h: 2, l: 0.1, c: 1.9, v: 3 });
    assert.ok(n.isCandle(c));
    eq(c.time, 5);
    eq(c.low, 0.1);
  });

  await t('makeCandle rejects rows missing OHLC', () => {
    eq(n.makeCandle(null), null);
    eq(n.makeCandle({ time: 1, open: 1 }), null);          // no high/low/close
    eq(n.makeCandle({ time: 'x', open: 1, high: 1, low: 1, close: 1 }), null);
    eq(n.makeCandle({ open: 1, high: 1, low: 1, close: 1 }), null); // no time
  });

  await t('makeCandle defaults volume to 0', () => {
    eq(n.makeCandle({ time: 1, open: 1, high: 1, low: 1, close: 1 }).volume, 0);
  });

  await t('normalizeSeries sorts ascending', () => {
    const rows = [
      { time: 300, open: 1, high: 1, low: 1, close: 1 },
      { time: 100, open: 1, high: 1, low: 1, close: 1 },
      { time: 200, open: 1, high: 1, low: 1, close: 1 },
    ];
    const out = n.normalizeSeries(rows, { source: 'OKX' });
    eq(out.length, 3);
    eq(out.map((r) => r.time).join(','), '100,200,300');
    eq(out[0].source, 'OKX');
  });

  await t('normalizeSeries de-duplicates by time keeping the last row', () => {
    const rows = [
      { time: 100, open: 1, close: 1, high: 1, low: 1, volume: 1 },
      { time: 100, open: 1, close: 9, high: 9, low: 1, volume: 2 }, // live update
      { time: 200, open: 1, close: 1, high: 1, low: 1 },
    ];
    const out = n.normalizeSeries(rows);
    eq(out.length, 2);
    eq(out[0].close, 9, 'the newer duplicate must win');
    eq(out[0].volume, 2);
  });

  await t('normalizeSeries drops invalid rows and non-arrays', () => {
    const out = n.normalizeSeries([
      { time: 1, open: 1, high: 1, low: 1, close: 1 },
      { time: 2, open: 'oops' },
      null,
      'nonsense',
    ]);
    eq(out.length, 1);
    eq(out[0].time, 1);
    eq(n.normalizeSeries(null).length, 0);
    eq(n.normalizeSeries(undefined).length, 0);
  });

  await t('fromKline parses the Binance array shape', () => {
    // [openTime, open, high, low, close, volume, closeTime, ...]
    const c = n.fromKline([1000, '10', '12', '9', '11', '500', 1060, 'x'], { source: 'BINANCEF', nowSec: 2000 });
    assert.ok(n.isCandle(c));
    eq(c.time, 1000);
    eq(c.open, 10);
    eq(c.high, 12);
    eq(c.low, 9);
    eq(c.close, 11);
    eq(c.volume, 500);
    eq(c.final, true, 'closeTime (1060) is in the past');
    eq(c.source, 'BINANCEF');
  });

  await t('fromKline marks a still-forming bar as final:false', () => {
    const c = n.fromKline([1000, 10, 12, 9, 11, 500, 1060], { nowSec: 1030 });
    eq(c.final, false, 'closeTime (1060) is in the future');
    // without a clock we must not guess
    eq(n.fromKline([1000, 10, 12, 9, 11, 500, 1060]).final, true);
  });

  await t('fromKline rejects short/malformed rows', () => {
    eq(n.fromKline([]), null);
    eq(n.fromKline([1000, 10, 12]), null);
    eq(n.fromKline([1000, 'x', 12, 9, 11, 5]), null);
    eq(n.fromKline(null), null);
  });

  await t('bucket aligns a time down to the timeframe boundary', () => {
    eq(n.bucket(3700, '1h'), 3600);
    eq(n.bucket(7199, '1h'), 3600);
    eq(n.bucket(7200, '1h'), 7200);
    eq(n.bucket(90, '1m'), 60);
    eq(n.bucket(50, '1m'), 0);
    eq(n.bucketEnd(3700, '1h'), 7200);
    eq(n.bucket(999, 'nope'), 999, 'unknown tf passes through');
  });

  await t('isFinalAt derives closure from the clock, not a flag', () => {
    const c = { time: 3600, open: 1, high: 1, low: 1, close: 1, volume: 0, source: '', final: true };
    eq(n.isFinalAt(c, '1h', 4000), false, 'bar ends at 7200');
    eq(n.isFinalAt(c, '1h', 7200), true, 'bar ends exactly at 7200');
    eq(n.isFinalAt(c, '1h', 9000), true);
  });

  await t('isStale flags data older than one bar plus tolerance', () => {
    const c = { time: 3600, open: 1, high: 1, low: 1, close: 1, volume: 0, source: '', final: true };
    eq(n.isStale(c, '1h', 5000, 60), false);
    eq(n.isStale(c, '1h', 7201, 60), false, 'still inside bar + tolerance');
    eq(n.isStale(c, '1h', 8000, 60), true);
    eq(n.isStale(c, 'nope', 999999, 60), false, 'unknown tf => never stale');
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error('\nFailed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => {
  console.error('\nFatal:', e);
  process.exit(1);
});
