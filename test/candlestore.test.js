'use strict';
/**
 * Candle store tests (src/core/data/candleStore.js).
 * No browser APIs: persistence uses the injected in-memory backend.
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

const c = (t, close = 1, extra = {}) => ({ time: t, open: close, high: close, low: close, close, volume: 1, source: 'T', final: true, ...extra });
const times = (s) => s.all().map((x) => x.time).join(',');

(async () => {
  const { createCandleStore, createMemoryBackend } = await import('../src/core/data/candleStore.js');
  console.log('candle store tests\n');

  await t('starts empty with no timeframe', () => {
    const s = createCandleStore();
    eq(s.count(), 0);
    eq(s.isEmpty(), true);
    eq(s.first(), null);
    eq(s.last(), null);
    eq(s.getTimeframe(), null);
    eq(s.all().length, 0);
  });

  await t('reset() sorts and collapses duplicate timestamps (last wins)', () => {
    const s = createCandleStore();
    eq(s.reset([c(300), c(100), c(200), c(200, 9)]), 3);
    eq(times(s), '100,200,300');
    eq(s.at(1).close, 9, 'the later duplicate must win');
  });

  await t('reset() rejects garbage and non-arrays', () => {
    const s = createCandleStore();
    eq(s.reset(null), 0);
    eq(s.reset([c(1), { time: 'x' }, null]), 1);
    eq(s.count(), 1);
  });

  await t('merge() fills history without discarding existing bars', () => {
    const s = createCandleStore();
    s.reset([c(200), c(300)]);
    eq(s.merge([c(100), c(400), c(200, 5)]), 3);
    eq(times(s), '100,200,300,400');
    eq(s.at(1).close, 5);
    eq(s.merge([]), 0);
    eq(s.merge('nope'), 0);
  });

  await t('update() inserts out-of-order bars in the right slot', () => {
    const s = createCandleStore();
    s.reset([c(100), c(300)]);
    eq(s.update(c(200)), true);
    eq(times(s), '100,200,300');
    eq(s.update(c(50)), true);
    eq(times(s), '50,100,200,300');
    eq(s.update(c(1000)), true);
    eq(times(s), '50,100,200,300,1000');
    eq(s.update({ time: 'bad' }), false, 'a candle without a numeric time is dropped');
    eq(s.update(null), false);
  });

  await t('update() re-sends the live bar instead of duplicating it', () => {
    const s = createCandleStore();
    s.reset([c(100, 1), c(200, 1)]);
    eq(s.update(c(200, 2, { final: false })), true);
    eq(s.count(), 2, 'the still-forming bar must not create a second row');
    eq(s.last().close, 2);
    eq(s.last().final, false);
  });

  await t('enforces the memory cap, dropping the oldest bars', () => {
    const s = createCandleStore({ max: 120 });
    eq(s.max, 120, 'max must be exposed');
    const rows = [];
    for (let i = 0; i < 500; i++) rows.push(c(i));
    s.reset(rows);
    eq(s.count(), 120, 'reset() must trim');
    eq(s.first().time, 380);
    eq(s.last().time, 499);
    for (let i = 500; i < 560; i++) s.update(c(i));
    eq(s.count(), 120, 'merge/update must keep trimming');
    eq(s.first().time, 440);
  });

  await t('clamps a nonsensical max to a usable floor', () => {
    eq(createCandleStore({ max: 0 }).max, 100);
    eq(createCandleStore({ max: -5 }).max, 100);
    eq(createCandleStore({ max: 1000.7 }).max, 1000);
  });

  await t('slice() returns an inclusive time window', () => {
    const s = createCandleStore();
    s.reset([c(100), c(200), c(300), c(400)]);
    eq(s.slice(200, 300).map((x) => x.time).join(','), '200,300');
    eq(s.slice(150, 350).map((x) => x.time).join(','), '200,300');
    eq(s.slice(999, 1000).length, 0);
    eq(s.slice(null, 200).map((x) => x.time).join(','), '100,200');
    eq(s.slice(300, null).map((x) => x.time).join(','), '300,400');
    eq(s.slice(0, 0).length, 0, 'empty store yields an empty slice');
  });

  await t('supports negative indexing and range reads', () => {
    const s = createCandleStore();
    s.reset([c(100), c(200), c(300)]);
    eq(s.at(-1).time, 300);
    eq(s.at(-3).time, 100);
    eq(s.at(0).time, 100);
    eq(s.at(99), null, 'out of range returns null, not undefined');
    eq(s.first().time, 100);
    eq(s.last().time, 300);
  });

  await t('setTimeframe() invalidates the series on a real change', () => {
    const s = createCandleStore();
    s.reset([c(100)]);
    eq(s.setTimeframe('1m'), '1m');
    eq(s.count(), 1, 'same timeframe keeps the data');
    eq(s.setTimeframe('5m'), '5m');
    eq(s.count(), 0, 'switching timeframe clears the series');
    eq(s.setTimeframe('5m'), '5m');
    eq(s.count(), 0);
  });

  await t('trimBefore() drops bars older than a cut-off', () => {
    const s = createCandleStore();
    s.reset([c(100), c(200), c(300), c(400)]);
    eq(s.trimBefore(250), 2);
    eq(times(s), '300,400');
    eq(s.trimBefore(null), 0, 'no cut-off is a no-op');
  });

  await t('persists through the injected backend only when dirty', async () => {
    let saves = 0;
    const backend = {
      async save(id, candles) { saves++; eq(id, 'myws'); assert.ok(Array.isArray(candles)); },
      async load() { return null; },
    };
    const s = createCandleStore({ backend, id: 'myws' });
    eq(s.isDirty(), false, 'a fresh store is clean');
    eq(await s.flush(), false, 'nothing dirty => no save');
    eq(saves, 0);

    s.reset([c(100)]);
    eq(s.isDirty(), true);
    eq(await s.flush(), true);
    eq(saves, 1);
    eq(await s.flush(), false, 'clean after a successful flush');
    eq(saves, 1);

    eq(await s.flush(true), true, 'force bypasses the dirty check');
    eq(saves, 2);
  });

  await t('load() restores a persisted series', async () => {
    const backend = createMemoryBackend({ ws1: [c(100), c(50), c(300)] });
    const s = createCandleStore({ backend, id: 'ws1' });
    eq(await s.load(), 3);
    eq(times(s), '50,100,300', 'restored series is sorted');
    eq(await s.flush(), false, 'load() must not mark the store dirty');

    const missing = createCandleStore({ backend, id: 'nope' });
    eq(await missing.load(), 0);
  });

  await t('load() survives a corrupt backend instead of throwing', async () => {
    const s = createCandleStore({ id: 'x', backend: { save() {}, load() { throw new Error('boom'); } } });
    eq(await s.load(), 0);
    eq(s.isEmpty(), true);
  });

  await t('clear() empties the series', () => {
    const s = createCandleStore();
    s.reset([c(1)]);
    s.clear();
    eq(s.count(), 0);
    eq(s.slice(0, 1000).length, 0);
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error('\nFailed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => { console.error('\nFatal:', e); process.exit(1); });
