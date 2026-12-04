'use strict';
/**
 * Provider registry tests (src/core/data/registry.js).
 *
 * Uses stub providers with injected `now`, so there is no real clock, no
 * sleeping and no network involved.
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

/** Minimal provider stub. `impl` can override history/subscribe per test. */
function stub(id, impl = {}) {
  return Object.assign({
    id,
    label: id + ' provider',
    capabilities: { history: true, stream: true, timeframes: ['1m', '5m', '1h'], symbols: 'exchange' },
    limits: {},
    history: async () => [],
  }, impl);
}

const bar = (t, c = 1) => ({ time: t, open: c, high: c, low: c, close: c, volume: 1 });

(async () => {
  const { createRegistry, HEALTH } = await import('../src/core/data/registry.js');
  console.log('provider registry tests\n');

  let clock = 0;
  const reg = () => createRegistry({ now: () => clock, sleep: async () => {}, failureThreshold: 2, downThreshold: 4 });

  await t('registers a valid provider and upper-cases its id', () => {
    const r = reg();
    eq(r.register(stub('binancef')), 'BINANCEF');
    assert.ok(r.has('BINANCEF'));
    assert.ok(r.has('binancef'), 'lookup must be case-insensitive');
    eq(r.get('binancef').id, 'BINANCEF');
    eq(r.list().length, 1);
  });

  await t('rejects providers that break the contract', () => {
    const r = reg();
    assert.throws(() => r.register(null), /PROVIDER_INVALID/);
    assert.throws(() => r.register({}), /missing "id"/);
    assert.throws(() => r.register({ id: 'X' }), /missing "capabilities"/);
    assert.throws(() => r.register({ id: 'X', capabilities: {} }), /missing "history"/);
    assert.throws(() => r.register({ id: 'X', capabilities: {}, history: 'nope' }), /history\(\) must be a function/);
    assert.throws(() => r.register(stub('X', { subscribe: 'nope' })), /subscribe\(\) must be a function/);
    r.register(stub('dup'));
    assert.throws(() => r.register(stub('DUP')), /duplicate id/);
  });

  await t('supports() answers capability questions safely', () => {
    const r = reg();
    r.register(stub('A', { capabilities: { history: true, stream: false, timeframes: ['1m'] } }));
    eq(r.supports('A', 'history'), true);
    eq(r.supports('A', 'stream'), false);
    eq(r.supports('nope', 'history'), false);
  });

  await t('candidates() keeps the requested order for healthy providers', () => {
    const r = reg();
    r.register(stub('A')); r.register(stub('B')); r.register(stub('C'));
    eq(r.candidates('BTCUSDT', '1m', ['C', 'A', 'B']).join(','), 'C,A,B');
    eq(r.candidates('BTCUSDT', '1m').join(','), 'A,B,C', 'defaults to registration order');
  });

  await t('candidates() drops providers that cannot serve the timeframe', () => {
    const r = reg();
    r.register(stub('A', { capabilities: { history: true, stream: true, timeframes: ['1h'] } }));
    r.register(stub('B'));
    eq(r.candidates('X', '1m', ['A', 'B']).join(','), 'B');
    eq(r.candidates('X', '1h', ['A', 'B']).join(','), 'A,B');
    eq(r.candidates('X', '1d', ['A', 'B']).join(','), '', 'nobody supports it');
  });

  await t('candidates() prefers healthy over degraded and excludes down', async () => {
    const r = reg();
    r.register(stub('A'));
    r.register(stub('B'));
    r.register(stub('C'));
    // fail A twice (threshold 2) and C four times (down)
    for (let i = 0; i < 2; i++) r._recordError('A', new Error('x'));
    for (let i = 0; i < 4; i++) r._recordError('C', new Error('x'));
    eq(r.health('A').state, HEALTH.DEGRADED);
    eq(r.health('C').state, HEALTH.DOWN);
    eq(r.candidates('X', '1m', ['A', 'B', 'C']).join(','), 'B,A', 'healthy first, degraded still usable, down excluded');
    eq(r.candidates('X', '1m', ['A', 'B', 'C'], { allowDegraded: false }).join(','), 'B');
    eq(r.candidates('X', '1m', ['A', 'B', 'C'], { allowDown: true }).join(','), 'B,A,C');
  });

  await t('history() normalizes, de-duplicates and stamps the source', async () => {
    const r = reg();
    r.register(stub('A', {
      history: async () => [
        { time: 60, open: '2', high: 3, low: 1, close: 2, volume: 5 },
        { time: 30, open: 1, high: 1, low: 1, close: 1 },
        { time: 60, open: 2, high: 4, low: 1, close: 3, volume: 9 },
        { time: 'junk' },
      ],
    }));
    const out = await r.history('A', { symbol: 'BTCUSDT', tf: '1m' });
    eq(out.length, 2);
    eq(out.map((c) => c.time).join(','), '30,60');
    eq(out[1].close, 3, 'later duplicate wins');
    eq(out[0].source, 'A');
    eq(r.health('A').state, HEALTH.OK);
    eq(r.health('A').okCalls, 1);
  });

  await t('history() validates the query', async () => {
    const r = reg();
    r.register(stub('A'));
    await assert.rejects(() => r.history('nope', { symbol: 'X' }), /UNKNOWN_PROVIDER/);
    await assert.rejects(() => r.history('A', {}), /symbol is required/);
  });

  await t('history() enforces the provider rate limit', async () => {
    const r = reg();
    r.register(stub('A', { limits: { restPerSec: 1 }, history: async () => [bar(60)] }));
    await r.history('A', { symbol: 'X', tf: '1m' });      // consumes the single token
    await assert.rejects(() => r.history('A', { symbol: 'X', tf: '1m' }), /RATE_LIMITED A/);
    eq(r.health('A').consecutive, 1, 'a rate-limit rejection counts as a failure');
    eq(r.health('A').state, HEALTH.OK, 'one failure is still below the degradation threshold');
    clock = 1100;                                          // token has refilled
    const ok = await r.history('A', { symbol: 'X', tf: '1m' });
    eq(ok.length, 1);
    eq(r.health('A').state, HEALTH.OK, 'success clears the failure streak');
  });

  await t('history() records failures and escalates to down', async () => {
    const r = reg();
    r.register(stub('A', { history: async () => { throw new Error('HTTP 500'); } }));
    await assert.rejects(() => r.history('A', { symbol: 'X', tf: '1m' }), /HTTP 500/);
    eq(r.health('A').state, HEALTH.OK, 'one failure is still ok');
    await assert.rejects(() => r.history('A', { symbol: 'X', tf: '1m' }), /HTTP 500/);
    eq(r.health('A').state, HEALTH.DEGRADED, 'two consecutive failures => degraded');
    for (let i = 0; i < 2; i++) await assert.rejects(() => r.history('A', { symbol: 'X', tf: '1m' }));
    eq(r.health('A').state, HEALTH.DOWN, 'four consecutive failures => down');
    const h = r.health('A');
    eq(h.consecutive, 4);
    assert.ok(/HTTP 500/.test(h.detail));
    eq(h.calls, 4); eq(h.okCalls, 0);
    r.resetHealth('A');
    eq(r.health('A').state, HEALTH.OK);
  });

  await t('historyWithFailover() walks candidates until one succeeds', async () => {
    const r = reg();
    r.register(stub('A', { history: async () => { throw new Error('boom'); } }));
    r.register(stub('B', { history: async () => [bar(60), bar(120)] }));
    r.register(stub('C', { history: async () => [bar(60)] }));
    const res = await r.historyWithFailover({ symbol: 'X', tf: '1m' }, ['A', 'B', 'C']);
    eq(res.source, 'B');
    eq(res.candles.length, 2);
    eq(res.tried.join(','), 'A,B', 'C is never touched once B succeeds');
  });

  await t('historyWithFailover() gives up when every candidate fails', async () => {
    const r = reg();
    r.register(stub('A', { history: async () => { throw new Error('a'); } }));
    r.register(stub('B', { history: async () => { throw new Error('b'); } }));
    await assert.rejects(() => r.historyWithFailover({ symbol: 'X', tf: '1m' }, ['A', 'B']), /b/);
    eq(r.candidates('X', '1m', ['A', 'B']).length, 2,
      'one failure each is below the degraded threshold, so both stay available for a retry');
  });

  await t('historyWithFailover() stops on rate limiting instead of burning quota', async () => {
    const r = reg();
    r.register(stub('A', { limits: { restPerSec: 1 }, history: async () => [bar(60)] }));
    r.register(stub('B', { history: async () => [bar(60)] }));
    await r.history('A', { symbol: 'X', tf: '1m' });       // exhaust A's bucket
    await assert.rejects(
      () => r.historyWithFailover({ symbol: 'X', tf: '1m' }, ['A', 'B']),
      /RATE_LIMITED A/,
    );
  });

  await t('subscribe() proxies candles and records stream status', async () => {
    const r = reg();
    let send, sendStatus;
    r.register(stub('A', {
      subscribe: (q) => { send = q.onCandle; sendStatus = q.onStatus; return { close() {} }; },
    }));
    const seen = [];
    const statuses = [];
    const h = r.subscribe('A', {
      symbol: 'X', tf: '1m',
      onCandle: (c) => seen.push(c),
      onStatus: (s, d) => statuses.push(s + ':' + (d || '')),
    });
    assert.ok(h && typeof h.close === 'function');
    send(bar(60));
    eq(seen.length, 1);
    sendStatus('ok');
    eq(statuses.join(','), 'ok:');
    eq(r.health('A').okCalls, 1);
    sendStatus('error', 'ws closed');
    eq(r.health('A').consecutive, 1);
    eq(statuses.join(','), 'ok:,error:ws closed');
  });

  await t('subscribe() refuses providers without a stream', () => {
    const r = reg();
    r.register(stub('A', { capabilities: { history: true, stream: false, timeframes: [] }, subscribe: undefined }));
    assert.throws(() => r.subscribe('A', { symbol: 'X', tf: '1m', onCandle() {} }), /NO_STREAM/);
    assert.throws(() => r.subscribe('nope', { symbol: 'X', tf: '1m', onCandle() {} }), /UNKNOWN_PROVIDER/);
  });

  await t('healthAll() reports every registered provider', () => {
    const r = reg();
    r.register(stub('A')); r.register(stub('B'));
    const all = r.healthAll();
    eq(all.length, 2);
    eq(all.map((x) => x.id).sort().join(','), 'A,B');
    eq(all[0].state, HEALTH.OK);
    eq(all[0].rateRemaining, Infinity, 'no rate limit configured');
  });

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error('\nFailed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => { console.error('\nFatal:', e); process.exit(1); });
