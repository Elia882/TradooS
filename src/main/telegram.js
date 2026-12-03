'use strict';
// Telegram alerts. The bot token is encrypted with Windows DPAPI (safeStorage) and kept in the
// main process only: the renderer can set it, clear it, or see "set ✓ …last4", never read it back.
const fs = require('fs');

const API = 'https://api.telegram.org';
const MAX_LEN = 4000;

class Telegram {
  constructor(file, osWrap, fetchFn) {
    this.file = file; this.os = osWrap; this.fetch = fetchFn;
    this._token = null; this._bot = null; this._queue = Promise.resolve(); this._lastSend = 0;
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const buf = fs.readFileSync(this.file);
      const j = JSON.parse(this.os.available ? this.os.decrypt(buf).toString('utf8') : '{}');
      this._token = j.token || null; this._bot = j.bot || null;
    } catch { this._token = null; }
  }

  _save() {
    if (!this._token) { try { fs.unlinkSync(this.file); } catch {} return; }
    if (!this.os.available) throw new Error('OS_ENCRYPTION_UNAVAILABLE');
    const data = Buffer.from(JSON.stringify({ token: this._token, bot: this._bot }), 'utf8');
    fs.writeFileSync(this.file, this.os.encrypt(data), { mode: 0o600 });
  }

  status() {
    return { hasToken: !!this._token, hint: this._token ? '…' + this._token.slice(-4) : '', bot: this._bot };
  }

  async _call(method, body, token = this._token) {
    if (!token) throw new Error('TG_NO_TOKEN');
    const r = await this.fetch(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    let j = null; try { j = await r.json(); } catch {}
    if (!j || !j.ok) {
      const d = (j && j.description) || ('HTTP ' + r.status);
      // never echo the URL (it contains the token)
      throw new Error('Telegram: ' + String(d).replace(/bot\d+:[\w-]+/g, 'bot***'));
    }
    return j.result;
  }

  async setToken(token) {
    token = String(token || '').trim();
    if (!/^\d{5,}:[\w-]{30,}$/.test(token)) throw new Error('TG_BAD_TOKEN');
    const me = await this._call('getMe', {}, token); // validates before saving
    this._token = token; this._bot = me.username ? '@' + me.username : me.first_name;
    this._save();
    return this.status();
  }

  clear() { this._token = null; this._bot = null; this._save(); return this.status(); }

  // Chats/groups/channels that recently wrote to the bot (or where it was added as admin)
  async detect() {
    const ups = await this._call('getUpdates', { limit: 100, allowed_updates: ['message', 'channel_post', 'my_chat_member'] });
    const seen = new Map();
    for (const u of ups) {
      const c = (u.message || u.channel_post || u.my_chat_member || {}).chat;
      if (!c) continue;
      const name = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id);
      seen.set(String(c.id), { id: String(c.id), name, type: c.type, username: c.username ? '@' + c.username : '' });
    }
    return [...seen.values()];
  }

  // Accept "@channel", "https://t.me/channel", "t.me/channel", "-100123…", "123…"
  static normalizeChat(s) {
    s = String(s || '').trim();
    const m = s.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?([A-Za-z0-9_]{4,})\/?$/i);
    if (m) {
      if (/^(joinchat|\+)/i.test(m[1])) throw new Error('TG_PRIVATE_LINK');
      return '@' + m[1];
    }
    if (/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(\+|joinchat)/i.test(s)) throw new Error('TG_PRIVATE_LINK');
    if (/^@[A-Za-z0-9_]{4,}$/.test(s)) return s;
    if (/^-?\d{5,}$/.test(s)) return s;
    throw new Error('TG_BAD_CHAT');
  }

  async resolveChat(s) {
    const id = Telegram.normalizeChat(s);
    const c = await this._call('getChat', { chat_id: id });
    return { id: String(c.id), name: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username, type: c.type, username: c.username ? '@' + c.username : '' };
  }

  // Serialized, ~1 msg/sec per bot (Telegram limit is about 30/sec global, 20/min per group)
  send(chats, text) {
    const list = [...new Set((chats || []).map(String))].slice(0, 10);
    if (!list.length) return Promise.resolve({ sent: 0 });
    const msg = String(text || '').slice(0, MAX_LEN);
    const job = this._queue.then(async () => {
      let sent = 0; const errors = [];
      for (const chat of list) {
        const wait = 1100 - (Date.now() - this._lastSend);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        this._lastSend = Date.now();
        try { await this._call('sendMessage', { chat_id: chat, text: msg, disable_web_page_preview: true }); sent++; } catch (e) { errors.push(chat + ': ' + e.message); }
      }
      return { sent, errors };
    });
    this._queue = job.catch(() => {});
    return job;
  }
}

module.exports = { Telegram };
