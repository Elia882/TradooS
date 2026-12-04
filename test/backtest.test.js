'use strict';
/**
 * Backtest engine tests (src/core/strategies/backtest.js).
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

const bar = (time, o, c, final = true) => ({ time, open: o, high: Math.max(o, c), low: Math.min(o, c), close: c, volume: 10, final });

(async () => {
  const { runBacktest } = await import('../src/core/strategies/backtest.js');
  console.log('backtest tests\n');

  await t('executes on next bar open (no look-ahead) and computes metrics', () => {
    const bars = [
      bar(60, 100, 102),
      bar(120, 103, 110), // buy signal from bar 0 enters at 103
      bar(180, 112, 115), // close signal from bar 1 exits at 112 -> +9
    ];
    const res = runBacktest(bars, (_b, i) => (i === 0 ? 'buy' : i === 1 ? 'close' : null), {
      initialCapital: 1000,
      size: 2,
    });
    eq(res.totalTrades, 1);
    eq(res.wins, 1);
    eq(res.winRate, 1);
    eq(res.netProfit, 18);
    eq(res.finalEquity, 1018);
    eq(res.trades[0].entryPrice, 103);
    eq(res.trades[0].exitPrice, 112);
  });

  await t('ignores unclosed bars (final: false)', () => {
    let calls = 0;
    const bars = [bar(60, 100, 101, true), bar(120, 102, 105, false)];
    runBacktest(bars, () => { calls++; return null; });
    eq(calls, 1);
  });

  await t('applies commission and slippage and tracks drawdown', () => {
    const bars = [
      bar(60, 100, 100),
      bar(120, 100, 90),  // buy @ 100.1 (10bps slip)
      bar(180, 90, 90),   // close @ 89.91 (10bps slip)
    ];
    const res = runBacktest(bars, (_b, i) => (i === 0 ? 'buy' : i === 1 ? 'close' : null), {
      initialCapital: 1000,
      size: 1,
      commissionPct: 0.1,
      slippageBps: 10,
    });
    eq(res.totalTrades, 1);
    eq(res.losses, 1);
    assert(res.netProfit < -10);
    assert(res.maxDrawdown > 10);
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
