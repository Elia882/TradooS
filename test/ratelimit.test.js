'use strict';
/**
 * Rate limiter tests (src/core/data/rateLimit.js).
 *
 * The limiter never reads the wall clock itself — `now` is always passed in —
 * so every scenario is deterministic with no real sleeping.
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
  const { createRateLimiter, createFixedWindow, RateLimited } = await import('../src/core/data/rateLimit.js');
  console.log('rate limiter tests\n');

  await t('starts with a full bucket', () => {
    const rl = createRateLimiter({ capacity: 5, refillPerSec: 5 });
    eq(rl.available(0), 5);
  });

  await t('allows a burst up to capacity then refuses', () => {
    const rl = createRateLimiter({ capacity: 3, refillPerSec: 1 });
    eq(rl.tryTake(0), true);
    eq(rl.tryTake(0), true);
    eq(rl.tryTake(0), true);
    eq(rl.tryTake(0), false, 'bucket must be empty after 3 takes');
    eq(rl.available(0), 0);
  });

  await t('refills continuously at refillPerSec', () => {
    const rl = createRateLimiter({ capacity: 5, refillPerSec: 5 }); // 1 token / 200ms
    for (let i = 0; i < 5; i++) assert.ok(rl.tryTake(0));
    eq(rl.tryTake(0), false);
    eq(rl.available(200), 1, '200ms at 5 tok/s => 1 token');
    eq(rl.available(600), 3, '600ms at 5 tok/s => 3 tokens');
    eq(rl.available(10000), 5, 'never exceeds capacity');
    eq(rl.tryTake(10000), true);
  });

  await t('does not refill when time does not advance or goes backwards', () => {
    const rl = createRateLimiter({ capacity: 2, refillPerSec: 10 });
    rl.tryTake(1000); rl.tryTake(1000);
    eq(rl.tryTake(1000), false);
    eq(rl.tryTake(900), false, 'a clock going backwards must not mint tokens');
    eq(rl.available(1000), 0);
  });

  await t('retryAfterMs reports the wait for the next token', () => {
    const rl = createRateLimiter({ capacity: 1, refillPerSec: 2 }); // 1 token / 500ms
    rl.tryTake(0);
    eq(rl.retryAfterMs(0), 500);
    eq(rl.retryAfterMs(250), 250);
    eq(rl.retryAfterMs(500), 0);
    eq(rl.tryTake(500), true);
  });

  await t('refund returns a token without exceeding capacity', () => {
    const rl = createRateLimiter({ capacity: 2, refillPerSec: 1 });
    rl.tryTake(0); rl.tryTake(0);
    eq(rl.available(0), 0);
    rl.refund();
    eq(rl.available(0), 1);
    rl.refund(50);
    eq(rl.available(0), 2, 'refund must respect capacity');
  });

  await t('take() waits via the injected sleeper then consumes', async () => {
    const rl = createRateLimiter({ capacity: 1, refillPerSec: 1 });
    rl.tryTake(0);
    let slept = null;
    const clock = { now: 0 };
    const sleep = async (ms) => { slept = ms; clock.now += ms; };
    const p = rl.take(clock.now, sleep);
    await p;
    eq(slept, 1000, 'should have waited one full second');
    eq(rl.tryTake(clock.now + 1), false, 'token was consumed by take()');
  });

  await t('reset restores a full bucket', () => {
    const rl = createRateLimiter({ capacity: 4, refillPerSec: 1 });
    for (let i = 0; i < 4; i++) rl.tryTake(0);
    eq(rl.tryTake(0), false);
    rl.reset(0);
    eq(rl.available(0), 4);
    eq(rl.tryTake(0), true);
  });

  await t('degenerate options are clamped instead of dividing by zero', () => {
    const rl = createRateLimiter({ capacity: 0, refillPerSec: 0 });
    eq(rl.capacity, 1, 'capacity must be >= 1');
    eq(rl.tryTake(0), true, 'at least one request must always be allowed');
    eq(rl.tryTake(0), false);
    assert.ok(rl.retryAfterMs(0) > 0, 'a non-zero refill rate must eventually free a token');
  });

  await t('RateLimited carries the retry delay', () => {
    const e = new RateLimited(1234.5, 'TWELVEDATA');
    assert.ok(e instanceof Error);
    eq(e.name, 'RateLimited');
    eq(e.retryAfterMs, 1234.5);
    eq(e.provider, 'TWELVEDATA');
    assert.ok(/RATE_LIMITED TWELVEDATA/.test(e.message));
    eq(new RateLimited(-10).retryAfterMs, 0, 'never negative');
  });

  await t('fixed window allows exactly `limit` per window', () => {
    const w = createFixedWindow({ limit: 3, windowMs: 60000 });
    eq(w.tryTake(0), true);
    eq(w.tryTake(30000), true);
    eq(w.tryTake(59000), true);
    eq(w.tryTake(59999), false);
    eq(w.retryAfterMs(59999), 1, 'wait until the window rolls over');
    eq(w.tryTake(60000), true, 'new window resets the count');
    eq(w.retryAfterMs(61000), 0);
  });

  await t('fixed window reports remaining quota', () => {
    const w = createFixedWindow({ limit: 2, windowMs: 1000 });
    eq(w.available(0), 2);
    w.tryTake(0);
    eq(w.available(0), 1);
    w.tryTake(0);
    eq(w.available(0), 0);
    w.reset(0);
    eq(w.available(0), 2);
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error('\nFailed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => { console.error('\nFatal:', e); process.exit(1); });
