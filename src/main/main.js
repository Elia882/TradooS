'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, dialog, session, shell, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { Vault } = require('./vault');
const { Brokers } = require('./brokers');
const { Telegram } = require('./telegram');
const aichat = require('./aichat');

const ROOT = path.join(__dirname, '..', '..');
const ICON = path.join(ROOT, 'assets', process.platform === 'win32' ? 'icon.ico' : 'logo.png');
const BRIDGE_DIR = app.isPackaged ? path.join(process.resourcesPath, 'mt5_bridge') : path.join(ROOT, 'mt5_bridge');

const ALLOWED_HTTP = ['fapi.binance.com', 'api.binance.com', 'api1.binance.com', 'api2.binance.com', 'api3.binance.com', 'data-api.binance.vision', 'www.okx.com', 'aws.okx.com', 'my.okx.com', 'query1.finance.yahoo.com', 'query2.finance.yahoo.com', 'stooq.com'];
// Some ISPs/countries block an exchange's main domain: try official mirrors in order and remember the one that works.
const MIRRORS = {
  'www.okx.com': ['www.okx.com', 'aws.okx.com', 'my.okx.com'],
  'api.binance.com': ['api.binance.com', 'api1.binance.com', 'api2.binance.com', 'api3.binance.com', 'data-api.binance.vision'],
};
const goodHost = {};
const deadHost = {}; // host -> time it failed (skip for 2 min)
function fetchT(url, ms = 8000, opts = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(new Error('TIMEOUT')), ms);
  return net.fetch(url, { ...opts, signal: ac.signal }).finally(() => clearTimeout(t));
}

// Optional dev-only fixture module (src/main/devmock.js). It is not part of
// every checkout, so resolve it lazily: if it is absent, TDS_MOCK simply falls
// through to the real network path instead of crashing the process.
let _devMock; // undefined = not tried yet, null = not available
function devMock() {
  if (_devMock === undefined) {
    try {
      _devMock = require('./devmock');
    } catch (e) {
      if (e && e.code !== 'MODULE_NOT_FOUND') throw e;
      _devMock = null;
    }
  }
  return _devMock;
}

let vault, brokers, telegram;
let autoLockMin = 15;
let lastActivity = Date.now();
const windows = new Set();

function log(...a) { if (!app.isPackaged) console.log(...a); }

function osWrap() {
  const available = safeStorage.isEncryptionAvailable();
  return {
    available,
    encrypt: (buf) => safeStorage.encryptString(buf.toString('base64')),
    decrypt: (buf) => Buffer.from(safeStorage.decryptString(buf), 'base64'),
  };
}

function createWindow(query = {}) {
  const win = new BrowserWindow({
    width: 1500, height: 900, minWidth: 980, minHeight: 600,
    backgroundColor: '#0d0f14',
    title: 'TradooS',
    icon: ICON,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'), { query });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  windows.add(win);
  win.on('closed', () => windows.delete(win));
  return win;
}

function splash() {
  const s = new BrowserWindow({
    width: 420, height: 420, frame: false, transparent: true, resizable: false, alwaysOnTop: true,
    icon: ICON, show: true, webPreferences: { sandbox: true, contextIsolation: true },
  });
  s.loadFile(path.join(ROOT, 'src', 'renderer', 'splash.html'));
  return s;
}

function trusted(e) {
  const url = (e.senderFrame && e.senderFrame.url) || '';
  if (!url.startsWith('file://')) throw new Error('UNTRUSTED_SENDER');
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    trusted(e);
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err), retryInMs: err && err.retryInMs };
    }
  });
}

function broadcast(channel, payload) {
  for (const w of windows) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}

async function doLock() {
  await brokers.disconnectAll();
  vault.lock();
  broadcast('vault:locked', true);
}

function registerIpc() {
  // ---------------- vault ----------------
  handle('vault:state', () => ({ exists: vault.exists(), unlocked: vault.isUnlocked(), osProtected: safeStorage.isEncryptionAvailable(), autoLockMin }));
  handle('vault:create', async (pw) => { await vault.create(pw); lastActivity = Date.now(); broadcast('vault:unlocked', true); return true; });
  handle('vault:unlock', async (pw) => { await vault.unlock(pw); lastActivity = Date.now(); broadcast('vault:unlocked', true); return true; });
  handle('vault:lock', doLock);
  handle('vault:changePassword', (o, n) => vault.changePassword(o, n));
  handle('vault:accounts', () => vault.listAccounts());
  handle('vault:addAccount', (acc) => { const id = vault.addAccount(acc); broadcast('vault:changed', true); return id; });
  handle('vault:removeAccount', async (id) => { await brokers.disconnect(id); const r = vault.removeAccount(id); broadcast('vault:changed', true); return r; });
  handle('vault:setAutoLock', (m) => { autoLockMin = Math.max(0, Math.min(240, Number(m) || 0)); return autoLockMin; });
  handle('vault:wipe', async () => {
    const r = await dialog.showMessageBox({
      type: 'warning', buttons: ['Cancel / إلغاء', 'Delete all / حذف الكل'], defaultId: 0, cancelId: 0,
      title: 'TradooS', message: 'Delete ALL saved API keys and accounts? This cannot be undone.\nحذف كل المفاتيح والحسابات المحفوظة؟ لا يمكن التراجع.',
    });
    if (r.response !== 1) return false;
    await brokers.disconnectAll();
    vault.wipe();
    broadcast('vault:locked', true);
    return true;
  });
  ipcMain.on('vault:activity', () => { lastActivity = Date.now(); });

  // ---------------- brokers ----------------
  handle('broker:exchanges', () => brokers.exchanges());
  handle('broker:connect', (id) => brokers.connect(id));
  handle('broker:disconnect', (id) => brokers.disconnect(id));
  handle('broker:status', () => brokers.status());
  handle('broker:account', (id) => brokers.account(id));
  handle('broker:positions', (id) => brokers.positions(id));
  handle('broker:orders', (id) => brokers.orders(id));
  handle('broker:place', (id, o) => brokers.place(id, o));
  handle('broker:cancel', (id, oid, sym) => brokers.cancel(id, oid, sym));
  handle('broker:close', (id, pid, extra) => brokers.close(id, pid, extra));
  handle('broker:modify', (id, pid, sl, tp, price) => brokers.modify(id, pid, sl, tp, price));
  handle('broker:trailing', (id, pid, dist) => brokers.setTrailing(id, pid, dist));
  handle('broker:trailingList', () => brokers.trailingList());
  handle('broker:deals', (id, from) => brokers.mt5Deals(id, from));
  handle('broker:info', (id, sym) => brokers.mt5Info(id, sym));
  handle('broker:closeAll', (id) => brokers.closeAll(id));

  // ---------------- market data ----------------
  handle('data:http', async (url, asText) => {
    const u = new URL(url);
    if (process.env.TDS_MOCK && !app.isPackaged) {
      const mock = devMock();
      if (mock) return mock(url);
    }
    if (u.protocol !== 'https:' || !ALLOWED_HTTP.includes(u.hostname)) throw new Error('HOST_NOT_ALLOWED');
    const base = u.hostname;
    let hosts = MIRRORS[base] ? [goodHost[base], ...MIRRORS[base]].filter((x, i, a) => x && a.indexOf(x) === i) : [base];
    const alive = hosts.filter((x) => !deadHost[x] || Date.now() - deadHost[x] > 120000);
    if (!alive.length) throw new Error('UNREACHABLE ' + base);
    hosts = alive;
    let lastErr;
    for (const host of hosts) {
      u.hostname = host;
      try {
        // net.fetch uses Chromium's network stack: honours the system proxy / VPN and the in-app proxy setting.
        const ua = /yahoo|stooq/.test(host) ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36' : 'TradooS/1.0';
        const r = await fetchT(u.toString(), 10000, { headers: { 'User-Agent': ua, Accept: asText ? 'text/csv,*/*' : 'application/json' } });
        if (r.status === 451 || r.status === 403) { lastErr = new Error('HTTP ' + r.status); deadHost[host] = Date.now(); continue; }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = asText ? await r.text() : await r.json();
        goodHost[base] = host; delete deadHost[host];
        return j;
      } catch (e) { lastErr = e; if (!/HTTP 4\d\d/.test(e.message)) deadHost[host] = Date.now(); }
    }
    const e = new Error('UNREACHABLE ' + base + ' (' + (lastErr && lastErr.message) + ')');
    throw e;
  });
  handle('net:setProxy', async (proxy) => {
    proxy = String(proxy || '').trim();
    if (proxy && !/^(https?|socks5?|socks4):\/\/[\w.\-]+(:\d+)?\/?$/i.test(proxy)) throw new Error('BAD_PROXY');
    await session.defaultSession.setProxy(proxy ? { proxyRules: proxy.replace(/\/$/, ''), proxyBypassRules: '<local>' } : { mode: 'system' });
    await session.defaultSession.closeAllConnections();
    for (const k of Object.keys(deadHost)) delete deadHost[k];
    brokers.setProxy(proxy || null);
    return true;
  });
  handle('net:test', async (url) => {
    const t0 = Date.now();
    try { const r = await fetchT(url, 8000, { headers: { 'User-Agent': 'TradooS/1.0' } }); return { ok: r.ok, status: r.status, ms: Date.now() - t0 }; }
    catch (e) { return { ok: false, error: e.message, ms: Date.now() - t0 }; }
  });
  handle('data:oandaCandles', (id, s, tf, n, to) => brokers.oandaCandles(id, s, tf, n, to));
  handle('data:oandaPrice', (id, s) => brokers.oandaPrice(id, s));
  handle('data:mt5Rates', (id, s, tf, n, to) => brokers.mt5Rates(id, s, tf, n, to));
  handle('data:mt5Tick', (id, s) => brokers.mt5Tick(id, s));
  handle('data:mt5Symbols', (id) => brokers.mt5Symbols(id));
  handle('data:mt5Ticks', (id, s, secs, to) => brokers.mt5Ticks(id, s, secs, to));
  handle('data:tdCandles', (id, s, tf, n, to) => brokers.tdCandles(id, s, tf, n, to));
  handle('data:tdPrice', (id, s) => brokers.tdPrice(id, s));
  handle('data:publicOHLCV', (ex, s, tf, n, since) => brokers.publicOHLCV(ex, s, tf, n, since));
  handle('data:publicSymbols', (ex) => brokers.publicSymbols(ex));

  // ---------------- windows & files ----------------
  handle('win:new', (tabId) => { createWindow(tabId ? { tab: String(tabId) } : {}); return true; });
  handle('win:fullscreen', () => { const w = BrowserWindow.getFocusedWindow(); if (w) w.setFullScreen(!w.isFullScreen()); return true; });
  handle('file:saveText', async (name, content) => {
    const ext = (String(name).match(/\.([a-z0-9]{1,5})$/i) || [, 'txt'])[1].toLowerCase();
    if (!['txt', 'csv', 'json'].includes(ext)) throw new Error('BAD_EXT');
    const r = await dialog.showSaveDialog({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, String(content), 'utf8');
    return r.filePath;
  });
  handle('file:openText', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Text', extensions: ['txt', 'csv', 'json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const st = fs.statSync(r.filePaths[0]);
    if (st.size > 5 * 1024 * 1024) throw new Error('FILE_TOO_LARGE');
    return fs.readFileSync(r.filePaths[0], 'utf8');
  });
  handle('file:saveImage', async (dataUrl, name) => {
    const r = await dialog.showSaveDialog({ defaultPath: name || 'TradooS.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (r.canceled || !r.filePath) return false;
    const b64 = String(dataUrl).split(',')[1] || '';
    fs.writeFileSync(r.filePath, Buffer.from(b64, 'base64'));
    return r.filePath;
  });
  // ---------------- telegram (token is write-only from the UI) ----------------
  handle('ai:chat', (accId, messages, system) => aichat.chat(vault, (u, o) => fetchT(u, 90000, o), accId, messages, system));
  // public Telegram channel preview page (t.me/s/<name>): no bot, no login; only the HTML text is returned
  handle('news:tgChannel', async (name) => {
    name = String(name || '').trim();
    if (!/^[A-Za-z0-9_]{4,64}$/.test(name)) throw new Error('TG_BAD_CHAT');
    if (process.env.TDS_MOCK && !app.isPackaged) { const now = Math.floor(Date.now() / 1000); const msg = (id, sec, text) => `<div class="tgme_widget_message" data-post="${name}/${id}"><div class="tgme_widget_message_text">${text}</div><a class="tgme_widget_message_date"><time datetime="${new Date((now - sec) * 1000).toISOString()}"></time></a></div>`; return `<div class="tgme_channel_info_header_title">Forex News AR</div>${msg(101, 3600, 'مؤشر مديري المشتريات PMI الأوروبي صدر أقل من المتوقع، ضغط على اليورو')}${msg(102, 60, '🔴 عاجل: بعد 5 دقائق صدور مؤشر أسعار المستهلكين CPI الأمريكي<br>الذهب XAUUSD والدولار تحت المراقبة')}`; }
    const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36', 'Accept-Language': 'en,ar;q=0.8' };
    const esc = (t) => String(t).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
    const unx = (t) => String(t || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const rssToHtml = (xml) => {
      const title = (xml.match(/<channel>[\s\S]*?<title>([\s\S]*?)<\/title>/) || [])[1] || name;
      let out = `<div class="tgme_channel_info_header_title">${esc(unx(title))}</div>`; let k = 0;
      for (const it of xml.match(/<item[\s\S]*?<\/item>/g) || []) {
        const link = unx((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1]); const id = (link.match(/\/(\d+)\s*$/) || [])[1] || String(++k);
        const desc = unx((it.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || (it.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
        const date = new Date(unx((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]) || Date.now());
        const text = desc.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
        out += `<div class="tgme_widget_message" data-post="${name}/${id}"><div class="tgme_widget_message_text">${esc(text).replace(/\n/g, '<br>')}</div><a class="tgme_widget_message_date"><time datetime="${isNaN(date) ? new Date().toISOString() : date.toISOString()}"></time></a></div>`;
      }
      return out;
    };
    // the official preview first, then mirrors (t.me is blocked on some networks)
    const sources = [['html', 'https://t.me/s/' + name], ['html', 'https://telegram.me/s/' + name], ['rss', 'https://rsshub.app/telegram/channel/' + name], ['rss', 'https://tg.i-c-a.su/rss/' + name], ['rss', 'https://rsshub.rssforever.com/telegram/channel/' + name]];
    let lastErr = null;
    for (const [kind, url] of sources) {
      try {
        const r = await fetchT(url, 9000, { headers: UA }); if (!r.ok) throw new Error('HTTP ' + r.status);
        const body = await r.text();
        if (kind === 'html') { if (!/tgme_widget_message/.test(body)) throw new Error('NO_POSTS'); return body.length > 3e6 ? body.slice(-3e6) : body; }
        if (!/<item/.test(body)) throw new Error('NO_POSTS'); return rssToHtml(body);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('UNREACHABLE');
  });
  handle('news:open', (url) => { if (/^https:\/\/t\.me\/[A-Za-z0-9_]{4,64}(\/\d+)?$/.test(String(url))) shell.openExternal(url); return true; });
  handle('tg:status', () => telegram.status());
  handle('tg:setToken', (tok) => telegram.setToken(tok));
  handle('tg:clear', () => telegram.clear());
  handle('tg:detect', () => telegram.detect());
  handle('tg:resolve', (chat) => telegram.resolveChat(chat));
  handle('tg:send', (chats, text) => telegram.send(chats, text));
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, bridgeDir: BRIDGE_DIR }));
}

app.setAppUserModelId('com.tradoos.app');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  vault = new Vault(path.join(app.getPath('userData'), 'vault.dat'), osWrap());
  brokers = new Brokers(vault, { bridgeDir: BRIDGE_DIR, log });
  telegram = new Telegram(path.join(app.getPath('userData'), 'telegram.dat'), osWrap(), (u, o) => fetchT(u, 12000, o));

  // Strict permissions: only notifications.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'notifications'));
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders } });
  });

  registerIpc();
  const sp = splash();
  const w = createWindow();
  w.once('ready-to-show', () => setTimeout(() => { if (!sp.isDestroyed()) sp.close(); }, 600));
  if (process.env.TDS_SHOT && !app.isPackaged) devShots(w);

  // idle auto-lock
  setInterval(() => {
    if (autoLockMin > 0 && vault.isUnlocked() && Date.now() - lastActivity > autoLockMin * 60000) doLock();
  }, 15000);
});

async function devShots(w) {
  const wc = w.webContents;
  wc.on('console-message', (_e, level, msg, line, src) => { if (level >= 2) console.log('[renderer]', msg, src + ':' + line); });
  const shot = async (name, js, wait = 1500) => {
    if (js) { try { await wc.executeJavaScript(js); } catch (e) { console.log('js error', name, e.message); } }
    await new Promise((r) => setTimeout(r, wait));
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(process.env.TDS_SHOT, name + '.png'), img.toPNG());
    console.log('shot', name);
  };
  w.setSize(1500, 900);
  await new Promise((r) => setTimeout(r, 5000));
  const steps = JSON.parse(process.env.TDS_STEPS || '[]');
  for (const [name, js, wait] of steps) await shot(name, js, wait);
  app.quit();
}

app.on('second-instance', () => {
  const w = [...windows][0];
  if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
});

app.on('window-all-closed', async () => {
  try { await brokers.disconnectAll(); } catch {}
  if (vault) vault.lock();
  app.quit();
});

app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (e) => e.preventDefault());
});
