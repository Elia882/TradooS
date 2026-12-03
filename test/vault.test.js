'use strict';
/**
 * TradooS vault test suite — run with:  npm test   (node test/vault.test.js)
 *
 * Runs in plain Node (no Electron): the Vault takes an `osWrap` argument, and
 * when it is omitted it degrades to an identity wrapper, which is exactly the
 * code path used on machines where the OS keystore is unavailable.
 *
 * Covered:
 *   - password policy            - create / unlock / lock / wipe
 *   - wrong password + back-off  - tamper detection (magic, header, body)
 *   - weakened-KDF rejection     - password change
 *   - key buffer zeroisation     - metadata-only account listing
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Vault } = require('../src/main/vault');

const GOOD_PW = 'TradooS-Test-2026!';
const NEW_PW = 'Another-Passw0rd!';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradoos-vault-'));
const FILE = path.join(dir, 'vault.dat');

let pass = 0;
const failures = [];
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('  ok   ' + name);
  } catch (e) {
    failures.push(name);
    console.error('  FAIL ' + name);
    console.error('       ' + (e && e.message));
  }
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, (msg || 'assert.strictEqual') +
    ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** Fresh vault file for tests that must not inherit state. */
function fresh(name) {
  return path.join(dir, name + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.dat');
}

(async () => {
  console.log('TradooS vault tests\n');

  // ---------------------------------------------------------------- policy
  await t('validatePassword rejects short passwords (<10)', () => {
    eq(Vault.validatePassword('Ab1!'), 'min10');
  });
  await t('validatePassword rejects single-class passwords', () => {
    eq(Vault.validatePassword('aaaaaaaaaaaa'), 'weak');
  });
  await t('validatePassword accepts a mixed password', () => {
    eq(Vault.validatePassword(GOOD_PW), null);
  });
  await t('validatePassword accepts Arabic-class characters', () => {
    eq(Vault.validatePassword('كلمةالسر2026'), null);
  });

  // ------------------------------------------------------------- lifecycle
  await t('create() writes a vault file and leaves it unlocked', async () => {
    const v = new Vault(FILE);
    eq(v.exists(), false);
    await v.create(GOOD_PW);
    eq(v.exists(), true);
    eq(v.isUnlocked(), true);
    assert.ok(fs.statSync(FILE).size > 0, 'vault file is empty');
    v.lock();
  });

  await t('create() refuses to overwrite an existing vault', async () => {
    const v = new Vault(FILE);
    await assert.rejects(() => v.create(GOOD_PW), /VAULT_EXISTS/);
  });

  await t('create() enforces the password policy', async () => {
    const v = new Vault(fresh('weak'));
    await assert.rejects(() => v.create('aaaaaaaaaaaa'), /PASSWORD_WEAK/);
    await assert.rejects(() => v.create('short'), /PASSWORD_MIN10/);
  });

  await t('unlock() opens the vault with the right password', async () => {
    const v = new Vault(FILE);
    eq(v.isUnlocked(), false);
    await v.unlock(GOOD_PW);
    eq(v.isUnlocked(), true);
    v.lock();
  });

  await t('lock() zeroes the key buffer and drops decrypted data', async () => {
    const v = new Vault(FILE);
    await v.unlock(GOOD_PW);
    const held = v.key;               // keep a reference across the lock
    assert.ok(held && held.length === 32, 'key should be a 32-byte buffer');
    v.lock();
    eq(v.isUnlocked(), false);
    eq(v.data, null);
    assert.ok(held.every((b) => b === 0), 'key buffer was not zeroised');
  });

  await t('unlock() rejects a wrong password and counts the failure', async () => {
    const f = fresh('wrong');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.lock();
    const v = new Vault(f);
    await assert.rejects(() => v.unlock('Totally-Wrong-1!'), /WRONG_PASSWORD/);
    eq(v.failures, 1);
    eq(v.isUnlocked(), false);
  });

  await t('unlock() throttles after 3 consecutive failures', async () => {
    const f = fresh('throttle');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.lock();
    const v = new Vault(f);
    for (let i = 0; i < 3; i++) {
      await assert.rejects(() => v.unlock('Totally-Wrong-1!'), /WRONG_PASSWORD/);
    }
    assert.ok(v.lockedUntil > Date.now(), 'lockedUntil was not set');
    await assert.rejects(() => v.unlock(GOOD_PW), /THROTTLED/, 'throttle should block even the right password');
    assert.ok(v.lockedUntil - Date.now() <= 300000, 'back-off must not exceed 5 minutes');
  });

  // --------------------------------------------------------------- tamper
  await t('unlock() detects a corrupted file magic', async () => {
    const f = fresh('magic');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.lock();
    const raw = fs.readFileSync(f);
    raw[1] ^= 0xff;                    // first byte of "TRDSVLT1"
    fs.writeFileSync(f, raw);
    const v = new Vault(f);
    await assert.rejects(() => v.unlock(GOOD_PW), /TAMPERED_OR_OTHER_MACHINE/);
  });

  await t('unlock() detects a flipped ciphertext byte', async () => {
    const f = fresh('body');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.lock();
    const raw = fs.readFileSync(f);
    raw[raw.length - 1] ^= 0xff;       // last byte of the ciphertext
    fs.writeFileSync(f, raw);
    const v = new Vault(f);
    // AAD/auth-tag mismatch surfaces as a failed decryption.
    await assert.rejects(() => v.unlock(GOOD_PW), /WRONG_PASSWORD|TAMPERED_OR_OTHER_MACHINE/);
  });

  await t('unlock() rejects weakened KDF params planted in the header', async () => {
    const f = fresh('kdf');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.lock();
    const raw = fs.readFileSync(f);
    assert.strictEqual(raw[0], 0, 'expected an unwrapped (no osWrap) vault');
    const inner = raw.subarray(1);
    const hlen = inner.readUInt32BE(8);
    const header = JSON.parse(inner.subarray(12, 12 + hlen).toString('utf8'));
    header.kdf.m = 1024;               // 1 MiB instead of 64 MiB
    header.kdf.t = 1;
    const nh = Buffer.from(JSON.stringify(header), 'utf8');
    const rebuilt = Buffer.concat([
      inner.subarray(0, 8),
      (() => { const b = Buffer.alloc(4); b.writeUInt32BE(nh.length); return b; })(),
      nh,
      inner.subarray(12 + hlen),
    ]);
    fs.writeFileSync(f, Buffer.concat([Buffer.from([0]), rebuilt]));
    const v = new Vault(f);
    await assert.rejects(() => v.unlock(GOOD_PW), /TAMPERED_OR_OTHER_MACHINE/);
  });

  // ------------------------------------------------------------ accounts
  await t('addAccount/listAccounts never expose full secrets', async () => {
    const f = fresh('acct');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    const API_KEY = 'sk-live-9f3a7c1b5d2e4a6f';
    const id = c.addAccount({
      type: 'ccxt', label: 'Binance', exchange: 'binance',
      secrets: { apiKey: API_KEY, secret: 'super-secret-value' },
    });
    assert.ok(id, 'addAccount should return an id');
    const list = c.listAccounts();
    eq(list.length, 1);
    eq(list[0].keyHint, '••••' + API_KEY.slice(-4));
    const dump = JSON.stringify(list);
    assert.ok(!dump.includes(API_KEY), 'full API key leaked into the listing');
    assert.ok(!dump.includes('super-secret-value'), 'secret leaked into the listing');
    c.lock();
  });

  await t('account operations require an unlocked vault', async () => {
    const f = fresh('locked');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.lock();
    assert.throws(() => c.addAccount({ type: 'ccxt' }), /LOCKED/);
    assert.throws(() => c.removeAccount('nope'), /LOCKED/);
    assert.deepStrictEqual(c.listAccounts(), []);
  });

  await t('addAccount rejects unknown account types', async () => {
    const f = fresh('type');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    assert.throws(() => c.addAccount({ type: 'evil' }), /BAD_TYPE/);
    c.lock();
  });

  await t('removeAccount deletes the record and its secrets', async () => {
    const f = fresh('rm');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    const id = c.addAccount({ type: 'data', label: 'Twelve', secrets: { token: 'td-secret-xyz' } });
    eq(c.removeAccount(id), true);
    eq(c.listAccounts().length, 0);
    eq(c.removeAccount(id), false);
    c.lock();
  });

  // ------------------------------------------------------- password change
  await t('changePassword re-encrypts and invalidates the old password', async () => {
    const f = fresh('pw');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.addAccount({ type: 'ai', label: 'Anthropic', secrets: { apiKey: 'sk-ant-0123456789abcdef' } });
    await c.changePassword(GOOD_PW, NEW_PW);

    const old = new Vault(f);
    await assert.rejects(() => old.unlock(GOOD_PW), /WRONG_PASSWORD/);

    const n = new Vault(f);
    await n.unlock(NEW_PW);
    eq(n.listAccounts().length, 1);
    n.lock();
  });

  await t('changePassword enforces policy on the new password', async () => {
    const f = fresh('pw-policy');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    await assert.rejects(() => c.changePassword(GOOD_PW, 'aaaaaaaaaaaa'), /PASSWORD_WEAK/);
    c.lock();
  });

  // ---------------------------------------------------------------- wipe
  await t('wipe() overwrites and removes the vault file', async () => {
    const f = fresh('wipe');
    const c = new Vault(f);
    await c.create(GOOD_PW);
    c.addAccount({ type: 'mt5', label: 'IC', secrets: { password: 'broker-pass' } });
    const before = fs.readFileSync(f);
    assert.ok(before.length > 64);
    c.wipe();
    eq(c.exists(), false);
    eq(c.isUnlocked(), false);
    eq(c.data, null);
  });

  await t('wipe() is safe to call when no vault exists', () => {
    const c = new Vault(fresh('wipe-missing'));
    c.wipe();
    eq(c.exists(), false);
  });

  // ------------------------------------------------------------- summary
  console.log(`\n${pass} passed, ${failures.length} failed`);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  if (failures.length) {
    console.error('\nFailed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => {
  console.error('\nFatal:', e);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  process.exit(1);
});
