'use strict';
/**
 * Data quality checks tests (src/core/data/quality.js).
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

const bar = (time, o, h, l, c) => ({ time, open: o, high: h, low: l, close: c, volume: 10, source: 'TEST', final: true });

(async () => {
  const { checkQuality } = await import('../src/core/data/quality.js');
  console.log('quality tests\n');

  await t('empty series returns red', () => {
    const r = checkQuality([], { tf: '1m' });
    eq(r.ok, false);
    eq(r.health, 'red');
  });

  await t('clean series returns green with zero issues', () => {
    const series = Array.from({ length: 20 }, (_, i) => bar(i * 60, 100, 102, 99, 101));
    const r = checkQuality(series, { tf: '1m' });
    eq(r.ok, true);
    eq(r.health, 'green');
    eq(r.issues.length, 0);
  });

  await t('detects time gaps', () => {
    const series = [bar(0, 100, 101, 99, 100), bar(60, 100, 101, 99, 100), bar(300, 100, 101, 99, 100)];
    const r = checkQuality(series, { tf: '1m' });
    eq(r.stats.gaps, 1);
    eq(r.health, 'yellow');
  });

  await t('detects duplicate and out-of-order timestamps', () => {
    const series = [bar(120, 100, 101, 99, 100), bar(120, 100, 101, 99, 100), bar(60, 100, 101, 99, 100)];
    const r = checkQuality(series, { tf: '1m' });
    eq(r.stats.duplicates, 1);
    eq(r.stats.outOfOrder, 1);
    eq(r.health, 'red');
    eq(r.ok, false);
  });

  await t('detects flat candles', () => {
    const series = [bar(0, 100, 100, 100, 100), bar(60, 100, 101, 99, 100)];
    const r = checkQuality(series, { tf: '1m' });
    eq(r.stats.flat, 1);
    eq(r.health, 'red'); // 50% flat >= 0.2
  });

  await t('detects ATR spike anomaly', () => {
    const series = Array.from({ length: 16 }, (_, i) => bar(i * 60, 100, 101, 99, 100));
    series.push(bar(16 * 60, 100, 130, 99, 125)); // huge TR=31 vs ATR=2
    const r = checkQuality(series, { tf: '1m', atrPeriod: 14, atrMultiplier: 5 });
    eq(r.stats.spikes, 1);
    eq(r.health, 'yellow');
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
