'use strict';
/**
 * TradooS encrypted key vault.
 *
 * Layers:
 *   1. Master password -> Argon2id (64 MiB, 3 passes) -> 256-bit key.
 *   2. Secrets JSON encrypted with AES-256-GCM (random 96-bit IV). The file header
 *      (version, KDF params, salt) is bound as AAD, so changing ANY byte of the
 *      file — header or body — makes decryption fail (tamper detection).
 *   3. The whole file is wrapped with the OS key store (Windows DPAPI via
 *      Electron safeStorage) so a copied file cannot be opened on another
 *      machine / Windows account, even with the password.
 *
 * Secrets never leave the main process. The renderer only ever receives
 * account metadata and a masked hint (last 4 chars). There is no "reveal" API.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { argon2id } = require('hash-wasm');

const MAGIC = 'TRDSVLT1';
const KDF = { alg: 'argon2id', m: 65536, t: 3, p: 1, len: 32 };

class Vault {
  /**
   * @param {string} file absolute path of vault file
   * @param {{encrypt:(b:Buffer)=>Buffer, decrypt:(b:Buffer)=>Buffer, available:boolean}} osWrap
   */
  constructor(file, osWrap) {
    this.file = file;
    this.osWrap = osWrap || { available: false, encrypt: (b) => b, decrypt: (b) => b };
    this.key = null;        // Buffer, only while unlocked
    this.data = null;       // { accounts: [...] }
    this.salt = null;
    this.failures = 0;
    this.lockedUntil = 0;
  }

  exists() { return fs.existsSync(this.file); }
  isUnlocked() { return !!this.key; }

  static validatePassword(pw) {
    if (typeof pw !== 'string' || pw.length < 10) return 'min10';
    let classes = 0;
    if (/[a-z]/.test(pw)) classes++;
    if (/[A-Z]/.test(pw)) classes++;
    if (/[0-9]/.test(pw)) classes++;
    if (/[^A-Za-z0-9]/.test(pw)) classes++;
    if (/[؀-ۿ]/.test(pw)) classes++;
    if (classes < 2) return 'weak';
    return null;
  }

  async _derive(password, salt, params = KDF) {
    const hex = await argon2id({
      password: password.normalize('NFKC'),
      salt,
      parallelism: params.p,
      iterations: params.t,
      memorySize: params.m,
      hashLength: params.len,
      outputType: 'hex',
    });
    return Buffer.from(hex, 'hex');
  }

  async create(password) {
    if (this.exists()) throw new Error('VAULT_EXISTS');
    const err = Vault.validatePassword(password);
    if (err) throw new Error('PASSWORD_' + err.toUpperCase());
    this.salt = crypto.randomBytes(16);
    this.key = await this._derive(password, this.salt);
    this.data = { accounts: [], createdAt: Date.now() };
    this._save();
    return true;
  }

  _header(params = KDF, salt = this.salt) {
    return Buffer.from(JSON.stringify({ v: 1, kdf: params, salt: salt.toString('base64') }), 'utf8');
  }

  _save() {
    if (!this.key) throw new Error('LOCKED');
    const header = this._header();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(header);
    const plain = Buffer.from(JSON.stringify(this.data), 'utf8');
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    plain.fill(0);
    const tag = cipher.getAuthTag();
    const hlen = Buffer.alloc(4); hlen.writeUInt32BE(header.length);
    const inner = Buffer.concat([Buffer.from(MAGIC), hlen, header, iv, tag, ct]);
    const outer = this.osWrap.available ? this.osWrap.encrypt(inner) : inner;
    const flag = Buffer.from([this.osWrap.available ? 1 : 0]);
    const tmp = this.file + '.tmp';
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, Buffer.concat([flag, outer]), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  async unlock(password) {
    const now = Date.now();
    if (now < this.lockedUntil) {
      const e = new Error('THROTTLED'); e.retryInMs = this.lockedUntil - now; throw e;
    }
    const raw = fs.readFileSync(this.file);
    let inner;
    try {
      const wrapped = raw[0] === 1;
      const body = raw.subarray(1);
      if (wrapped && !this.osWrap.available) throw new Error('OS_KEYSTORE_UNAVAILABLE');
      inner = wrapped ? this.osWrap.decrypt(body) : body;
    } catch (e) {
      if (e.message === 'OS_KEYSTORE_UNAVAILABLE') throw e;
      throw new Error('TAMPERED_OR_OTHER_MACHINE');
    }
    if (inner.subarray(0, 8).toString() !== MAGIC) throw new Error('TAMPERED_OR_OTHER_MACHINE');
    const hlen = inner.readUInt32BE(8);
    const header = inner.subarray(12, 12 + hlen);
    let h;
    try { h = JSON.parse(header.toString('utf8')); } catch { throw new Error('TAMPERED_OR_OTHER_MACHINE'); }
    const off = 12 + hlen;
    const iv = inner.subarray(off, off + 12);
    const tag = inner.subarray(off + 12, off + 28);
    const ct = inner.subarray(off + 28);
    const salt = Buffer.from(h.salt, 'base64');
    // refuse weakened KDF params planted in a tampered header
    if (h.kdf.m < KDF.m || h.kdf.t < KDF.t) throw new Error('TAMPERED_OR_OTHER_MACHINE');
    const key = await this._derive(password, salt, h.kdf);
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAAD(header);
      d.setAuthTag(tag);
      const plain = Buffer.concat([d.update(ct), d.final()]);
      this.data = JSON.parse(plain.toString('utf8'));
      plain.fill(0);
    } catch {
      key.fill(0);
      this.failures++;
      // exponential back-off after 3 failures: 2s, 4s, 8s ... max 5 min
      if (this.failures >= 3) this.lockedUntil = Date.now() + Math.min(300000, 1000 * 2 ** (this.failures - 2));
      throw new Error('WRONG_PASSWORD');
    }
    this.failures = 0;
    this.key = key;
    this.salt = salt;
    return true;
  }

  lock() {
    if (this.key) this.key.fill(0);
    this.key = null;
    if (this.data) {
      for (const a of this.data.accounts || []) {
        if (a.secrets) for (const k of Object.keys(a.secrets)) a.secrets[k] = null;
      }
    }
    this.data = null;
  }

  async changePassword(oldPw, newPw) {
    const err = Vault.validatePassword(newPw);
    if (err) throw new Error('PASSWORD_' + err.toUpperCase());
    const keep = this.data;
    this.lock();
    await this.unlock(oldPw);
    this.salt = crypto.randomBytes(16);
    const nk = await this._derive(newPw, this.salt);
    this.key.fill(0);
    this.key = nk;
    if (!keep) throw new Error('LOCKED');
    this._save();
  }

  static hint(v) {
    if (!v) return '';
    const s = String(v);
    return '••••' + s.slice(-4);
  }

  /** Metadata only — never secrets. */
  listAccounts() {
    if (!this.data) return [];
    return this.data.accounts.map((a) => ({
      id: a.id,
      type: a.type,
      label: a.label,
      exchange: a.exchange || null,
      provider: a.provider || null,
      sandbox: !!a.sandbox,
      env: a.env || null,
      terminalPath: a.terminalPath || null,
      login: a.login ? Vault.hint(a.login) : null,
      server: a.server || null,
      accountId: a.accountId ? Vault.hint(a.accountId) : null,
      model: a.model || null,
      // hint shows last 4 chars of an API key/token only; passwords are never hinted
      keyHint: a.secrets && (a.secrets.apiKey || a.secrets.token) ? Vault.hint(a.secrets.apiKey || a.secrets.token) : (a.secrets && a.secrets.password ? '••••••••' : ''),
      createdAt: a.createdAt,
    }));
  }

  addAccount(acc) {
    if (!this.data) throw new Error('LOCKED');
    const allowed = ['ccxt', 'mt5', 'oanda', 'data', 'ai'];
    if (!allowed.includes(acc.type)) throw new Error('BAD_TYPE');
    const id = crypto.randomUUID();
    const clean = {
      id,
      type: acc.type,
      label: String(acc.label || acc.exchange || acc.type).slice(0, 60),
      exchange: acc.exchange ? String(acc.exchange).toLowerCase().replace(/[^a-z0-9]/g, '') : undefined,
      provider: acc.provider ? String(acc.provider).toLowerCase().replace(/[^a-z0-9]/g, '') : undefined,
      sandbox: !!acc.sandbox,
      env: acc.env === 'live' ? 'live' : (acc.type === 'oanda' ? 'practice' : undefined),
      terminalPath: acc.terminalPath ? String(acc.terminalPath) : undefined,
      server: acc.server ? String(acc.server) : undefined,
      login: acc.login ? String(acc.login) : undefined,
      accountId: acc.accountId ? String(acc.accountId) : undefined,
      model: acc.model ? String(acc.model).slice(0, 80) : undefined,
      secrets: {},
      createdAt: Date.now(),
    };
    const s = acc.secrets || {};
    for (const k of ['apiKey', 'secret', 'password', 'token', 'uid']) {
      if (s[k]) clean.secrets[k] = String(s[k]).trim();
    }
    this.data.accounts.push(clean);
    this._save();
    return id;
  }

  removeAccount(id) {
    if (!this.data) throw new Error('LOCKED');
    const i = this.data.accounts.findIndex((a) => a.id === id);
    if (i < 0) return false;
    const a = this.data.accounts[i];
    for (const k of Object.keys(a.secrets || {})) a.secrets[k] = null;
    this.data.accounts.splice(i, 1);
    this._save();
    return true;
  }

  /** Internal use by broker layer only (main process). */
  _getAccount(id) {
    if (!this.data) throw new Error('LOCKED');
    const a = this.data.accounts.find((x) => x.id === id);
    if (!a) throw new Error('NO_ACCOUNT');
    return a;
  }

  wipe() {
    this.lock();
    if (fs.existsSync(this.file)) {
      // overwrite before unlink
      const size = fs.statSync(this.file).size;
      fs.writeFileSync(this.file, crypto.randomBytes(size));
      fs.unlinkSync(this.file);
    }
  }
}

module.exports = { Vault };
