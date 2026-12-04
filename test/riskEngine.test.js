'use strict';
/**
 * Risk engine tests (src/core/risk/riskEngine.js).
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
  const { createRiskEngine } = await import('../src/core/risk/riskEngine.js');
  console.log('riskEngine tests\n');

  await t('allows valid order within limits and records audit log', () => {
    const r = createRiskEngine({ maxSize: 2, maxDailyLoss: 100, maxOpenTrades: 3, maxSpreadPct: 0.2, now: () => 1000 });
    const res = r.evaluate(
      { symbol: 'BTCUSDT', side: 'buy', size: 1 },
      { dailyLoss: 20, openTrades: 1, stale: false, spreadPct: 0.05, candle: { final: true } },
    );
    eq(res.allowed, true);
    eq(res.reason, 'OK');
    eq(r.getAuditLog().length, 1);
  });

  await t('rejects stale data, unclosed candle, and high spread', () => {
    const r = createRiskEngine({ maxSpreadPct: 0.1 });
    eq(r.evaluate({ symbol: 'XAUUSD', side: 'buy', size: 1 }, { stale: true }).reason, 'STALE_DATA');
    eq(r.evaluate({ symbol: 'XAUUSD', side: 'buy', size: 1 }, { candle: { final: false } }).reason, 'UNCLOSED_CANDLE');
    eq(r.evaluate({ symbol: 'XAUUSD', side: 'buy', size: 1 }, { spreadPct: 0.25 }).reason, 'SPREAD_TOO_HIGH');
  });

  await t('enforces maxSize, maxDailyLoss, and maxOpenTrades', () => {
    const r = createRiskEngine({ maxSize: 1, maxDailyLoss: 100, maxOpenTrades: 2 });
    eq(r.evaluate({ symbol: 'EURUSD', side: 'buy', size: 2 }).reason, 'MAX_SIZE_EXCEEDED');
    eq(r.evaluate({ symbol: 'EURUSD', side: 'buy', size: 1 }, { dailyLoss: 100 }).reason, 'DAILY_LOSS_LIMIT');
    eq(r.evaluate({ symbol: 'EURUSD', side: 'buy', size: 1 }, { openTrades: 2 }).reason, 'MAX_OPEN_TRADES');
  });

  await t('kill switch blocks new orders but allows reduceOnly exits', () => {
    const r = createRiskEngine();
    r.setKillSwitch(true);
    eq(r.evaluate({ symbol: 'BTCUSDT', side: 'buy', size: 1 }).reason, 'KILL_SWITCH_ACTIVE');
    eq(r.evaluate({ symbol: 'BTCUSDT', side: 'sell', size: 1, reduceOnly: true }).allowed, true);
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
