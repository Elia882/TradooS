'use strict';
(function () {
  const { h, t: tr, toast, modal, confirmBox, ipc, fmtPrice, store, beep } = TDS;
  const api = window.tds;
  let accounts = [];
  let vaultState = { exists: false, unlocked: false };
  const em = new TDS.Emitter();
  const connected = new Set();

  async function refreshVault() {
    try { vaultState = await ipc(api.vault.state()); } catch (e) { vaultState = { exists: false, unlocked: false }; }
    accounts = vaultState.unlocked ? await ipc(api.vault.accounts()).catch(() => []) : [];
    if (!vaultState.unlocked) connected.clear();
    em.emit('change');
  }
  api.vault.on('locked', () => { refreshVault(); toast('🔒 ' + tr('vaultLocked')); });
  api.vault.on('unlocked', refreshVault);
  api.vault.on('changed', refreshVault);
  ['mousemove', 'keydown', 'mousedown', 'wheel'].forEach((ev) => window.addEventListener(ev, TDS.debounce(() => api.vault.activity(), 2000), { passive: true }));

  function errText(e) {
    const m = String(e.message || e);
    if (m.includes('WRONG_PASSWORD')) return tr('wrongPw');
    if (m.includes('THROTTLED')) return tr('throttled', { s: Math.ceil((e.retryInMs || 2000) / 1000) });
    if (m.includes('TAMPERED')) return tr('tampered');
    if (m.includes('PASSWORD_MIN10')) return tr('pwMin10');
    if (m.includes('PASSWORD_WEAK')) return tr('pwWeak');
    return m;
  }

  // ---------------- vault dialogs ----------------
  function vaultDialog() {
    return new Promise((resolve) => {
      if (vaultState.unlocked) { resolve(true); return; }
      const pw = h('input.inp', { type: 'password', autocomplete: 'new-password' });
      const pw2 = h('input.inp', { type: 'password', autocomplete: 'new-password' });
      const err = h('div.err');
      const meter = h('div.pw-meter', null, h('i'));
      const creating = !vaultState.exists;
      if (creating) pw.addEventListener('input', () => { const s = strength(pw.value); meter.firstChild.style.width = s * 25 + '%'; meter.dataset.s = s; });
      const body = h('div.form',
        null,
        h('div.vault-hero', null, h('img', { src: 'img/logo.png' }), h('div', null, h('b', null, tr('vaultTitle')), h('div.muted.small', null, vaultState.osProtected ? '🛡 ' + tr('osProtected') : '⚠ ' + tr('osNotProtected')))),
        creating ? h('div.note', null, tr('vaultCreateMsg')) : null,
        h('label.row', null, h('span', null, tr('password')), pw),
        creating ? meter : null,
        creating ? h('label.row', null, h('span', null, tr('confirmPassword')), pw2) : null,
        err);
      let done = false;
      const submit = async () => {
        err.textContent = '';
        try {
          if (creating) {
            if (pw.value !== pw2.value) { err.textContent = tr('pwMismatch'); return false; }
            await ipc(api.vault.create(pw.value));
          } else await ipc(api.vault.unlock(pw.value));
          pw.value = ''; pw2.value = '';
          await refreshVault();
          done = true; resolve(true);
          toast('🔓 ' + tr('vaultUnlocked'), 'ok');
          return true;
        } catch (e) { err.textContent = errText(e); pw.select(); return false; }
      };
      const m = modal({
        title: creating ? tr('vaultCreate') : tr('vaultUnlock'), width: 440, body,
        buttons: [{ label: tr('cancel') }, { label: creating ? tr('create') : tr('unlock'), primary: true, onClick: submit }],
        onClose: () => { if (!done) resolve(false); },
      });
      [pw, pw2].forEach((i) => i.addEventListener('keydown', async (e) => { if (e.key === 'Enter') { if (await submit()) m.close(); } }));
    });
  }
  function strength(p) { let s = 0; if (p.length >= 10) s++; if (p.length >= 14) s++; if (/[0-9]/.test(p) && /[a-zA-Z\u0600-\u06FF]/.test(p)) s++; if (/[^A-Za-z0-9\u0600-\u06FF]/.test(p)) s++; return s; }

  async function addAccountDialog() {
    if (!(await vaultDialog())) return;
    let exchanges = [];
    try { exchanges = await ipc(api.broker.exchanges()); } catch {}
    const type = h('select.inp', null, h('option', { value: 'mt5' }, tr('mt5')), h('option', { value: 'ccxt' }, tr('exchangeApi')), h('option', { value: 'oanda' }, tr('oanda')), h('option', { value: 'data' }, tr('dataProvider')), h('option', { value: 'ai' }, tr('aiProvider')));
    const label = h('input.inp', { placeholder: 'Main' });
    const fields = h('div');
    const f = {};
    const row = (l, c) => h('label.row', null, h('span', null, l), c);
    const pwd = (k) => (f[k] = h('input.inp', { type: 'password', autocomplete: 'off', spellcheck: false }));
    const txt = (k, ph) => (f[k] = h('input.inp', { autocomplete: 'off', spellcheck: false, placeholder: ph || '' }));
    const render = () => {
      fields.textContent = '';
      if (type.value === 'ccxt') {
        f.exchange = h('select.inp', null, exchanges.map((x) => h('option', { value: x }, x.toUpperCase())));
        f.sandbox = h('input', { type: 'checkbox' });
        fields.append(row(tr('exchange'), f.exchange), row(tr('apiKey'), pwd('apiKey')), row(tr('apiSecret'), pwd('secret')), row(tr('passphrase'), pwd('password')), row(tr('sandbox'), f.sandbox));
      } else if (type.value === 'mt5') {
        fields.append(h('div.note', null, tr('mt5Help')), row(tr('mt5Login'), txt('login')), row(tr('mt5Password'), pwd('password')), row(tr('mt5Server'), txt('server')), row(tr('mt5Path'), txt('terminalPath', 'C:\\Program Files\\MetaTrader 5\\terminal64.exe')));
      } else if (type.value === 'data') {
        fields.append(h('div.note', null, tr('tdHelp')), row(tr('apiKey'), pwd('apiKey')));
      } else if (type.value === 'ai') {
        f.provider = h('select.inp', null, h('option', { value: 'anthropic' }, 'Claude (Anthropic)'), h('option', { value: 'openai' }, 'OpenAI'));
        fields.append(h('div.note', null, tr('aiKeyHelp')), row(tr('aiProv'), f.provider), row(tr('apiKey'), pwd('apiKey')), row(tr('modelOptional'), txt('model', 'claude-sonnet-5-5')));
      } else {
        f.env = h('select.inp', null, h('option', { value: 'practice' }, tr('practice')), h('option', { value: 'live' }, tr('live')));
        fields.append(row(tr('oandaToken'), pwd('token')), row(tr('oandaAccount'), txt('accountId', '101-004-xxxxxxx-001')), row(tr('oandaEnv'), f.env));
      }
    };
    type.addEventListener('change', render); render();
    modal({
      title: tr('addAccount'), width: 500,
      body: h('div.form', null, row(tr('accountType'), type), row(tr('label'), label), fields, h('div.warn-box', null, '🔐 ' + tr('keyWarning'))),
      buttons: [{ label: tr('cancel') }, {
        label: tr('save'), primary: true, onClick: async () => {
          const v = (k) => (f[k] ? (f[k].type === 'checkbox' ? f[k].checked : f[k].value.trim()) : undefined);
          const acc = { type: type.value, label: label.value.trim() || undefined, secrets: {} };
          if (acc.type === 'ccxt') { acc.exchange = v('exchange'); acc.sandbox = v('sandbox'); acc.secrets = { apiKey: v('apiKey'), secret: v('secret'), password: v('password') }; if (!acc.secrets.apiKey || !acc.secrets.secret) { toast(tr('apiKey') + ' / ' + tr('apiSecret'), 'error'); return false; } }
          else if (acc.type === 'mt5') { acc.login = v('login'); acc.server = v('server'); acc.terminalPath = v('terminalPath'); acc.secrets = { password: v('password') }; acc.label = acc.label || 'MT5'; }
          else if (acc.type === 'ai') { acc.provider = v('provider'); acc.model = v('model') || undefined; acc.secrets = { apiKey: v('apiKey') }; if (!acc.secrets.apiKey) { toast(tr('apiKey'), 'error'); return false; } acc.label = acc.label || (acc.provider === 'openai' ? 'OpenAI' : 'Claude'); }
          else if (acc.type === 'data') { acc.provider = 'twelvedata'; acc.secrets = { apiKey: v('apiKey') }; if (!acc.secrets.apiKey) { toast(tr('apiKey'), 'error'); return false; } acc.label = acc.label || 'Twelve Data'; }
          else { acc.accountId = v('accountId'); acc.env = v('env'); acc.secrets = { token: v('token') }; if (!acc.secrets.token || !acc.accountId) { toast(tr('oandaToken'), 'error'); return false; } acc.label = acc.label || 'OANDA'; }
          // wipe inputs right away
          Object.values(f).forEach((el) => { if (el && el.value) el.value = ''; });
          try { await ipc(api.vault.addAccount(acc)); await refreshVault(); toast(tr('saved'), 'ok'); } catch (e) { toast(errText(e), 'error'); return false; }
        },
      }],
    });
  }

  async function connect(id) {
    try { await ipc(api.broker.connect(id)); connected.add(id); toast(tr('connected'), 'ok'); } catch (e) { toast(tr('error') + ': ' + e.message, 'error', 8000); }
    em.emit('change');
  }
  async function disconnect(id) { await ipc(api.broker.disconnect(id)).catch(() => {}); connected.delete(id); em.emit('change'); }

  // ---------------- accounts panel (right sidebar) ----------------
  function renderAccountsPanel(root) {
    const draw = () => {
      root.textContent = '';
      const head = h('div.panel-head', null, h('span', null, tr('accounts')), h('span.flex'));
      if (vaultState.unlocked) head.append(h('button.btn.sm', { onclick: () => ipc(api.vault.lock()) }, '🔒 ' + tr('lock')));
      root.append(head);
      if (!vaultState.unlocked) {
        root.append(h('div.vault-card', null, h('img', { src: 'img/logo.png' }), h('div', null, tr('vaultTitle')), h('button.btn.primary', { onclick: vaultDialog }, vaultState.exists ? '🔓 ' + tr('unlock') : '🔐 ' + tr('vaultCreate'))));
        return;
      }
      root.append(h('button.btn.primary.block', { onclick: addAccountDialog }, '＋ ' + tr('addAccount')));
      for (const a of accounts) {
        const on = connected.has(a.id);
        root.append(h('div.acc-card', null,
          h('div.acc-top', null, h('span.acc-type', null, a.type === 'ccxt' ? (a.exchange || '').toUpperCase() : a.type === 'data' ? 'DATA' : a.type === 'ai' ? 'AI' : a.type.toUpperCase()), h('b', null, a.label), h('span.flex'), h('span.dot' + (on ? '.on' : ''), { title: on ? tr('connected') : tr('disconnected') })),
          h('div.muted.small', null, [a.keyHint && ('🔑 ' + a.keyHint), a.login && ('# ' + a.login), a.server, a.model, a.sandbox && 'testnet', a.env].filter(Boolean).join(' · ')),
          h('div.acc-actions', null,
            a.type === 'ai' || a.type === 'data' ? h('span.muted.small', null, '✓ ' + tr('ready')) : on ? h('button.btn.sm', { onclick: () => disconnect(a.id) }, tr('disconnect')) : h('button.btn.sm.primary', { onclick: () => connect(a.id) }, tr('connect')),
            h('button.btn.sm.danger', { onclick: async () => { if (await confirmBox(tr('confirmRemove', { name: a.label }), { danger: true })) { await ipc(api.vault.removeAccount(a.id)); connected.delete(a.id); refreshVault(); } } }, tr('removeAccount')))));
      }
      const al = h('input.inp.sm', { type: 'number', min: 0, max: 240, value: vaultState.autoLockMin, onchange: async (e) => { vaultState.autoLockMin = await ipc(api.vault.setAutoLock(+e.target.value)); store.set('autoLock', vaultState.autoLockMin); } });
      root.append(h('div.vault-opts', null,
        h('label.row', null, h('span', null, tr('autoLock')), al),
        h('button.btn.sm', { onclick: changePwDialog }, tr('changePw')),
        h('button.btn.sm.danger', { onclick: async () => { if (await ipc(api.vault.wipe())) { connected.clear(); refreshVault(); } } }, tr('wipeVault')),
        h('div.muted.small', null, vaultState.osProtected ? '🛡 ' + tr('osProtected') : '⚠ ' + tr('osNotProtected'))));
    };
    em.on('change', draw); draw();
  }
  function changePwDialog() {
    const o = h('input.inp', { type: 'password' }), n = h('input.inp', { type: 'password' }), n2 = h('input.inp', { type: 'password' }); const err = h('div.err');
    modal({
      title: tr('changePw'), width: 420,
      body: h('div.form', null, h('label.row', null, h('span', null, tr('oldPw')), o), h('label.row', null, h('span', null, tr('newPw')), n), h('label.row', null, h('span', null, tr('confirmPassword')), n2), err),
      buttons: [{ label: tr('cancel') }, { label: tr('save'), primary: true, onClick: async () => { if (n.value !== n2.value) { err.textContent = tr('pwMismatch'); return false; } try { await ipc(api.vault.changePassword(o.value, n.value)); toast(tr('saved'), 'ok'); } catch (e) { err.textContent = errText(e); return false; } } }],
    });
  }

  // ---------------- bottom trading panel (tables) + monitoring ----------------
  class TradePanel {
    constructor(root) {
      this.root = root; this.tab = 'positions';
      this.cache = {};           // accountId -> { positions, orders, account }
      this.seen = {};            // accountId -> { pos:Map, ord:Map }
      this.dealsFrom = {};       // mt5 accountId -> unix sec
      em.on('change', () => this.draw());
      TDS.bus.on('activeView', () => { this.draw(); this.pushLines(); });
      TDS.bus.on('accountChanged', () => { this.poll(true); });
      this.draw();
      setInterval(() => this.poll(), 2500);
    }
    get view() { return TDS.activeView; }
    get accountId() { const v = this.view; return v && v.state.accountId && accounts.find((a) => a.id === v.state.accountId) ? v.state.accountId : null; }
    get data() { return this.cache[this.accountId] || { positions: [], orders: [], account: null }; }
    draw() {
      const r = this.root; r.textContent = '';
      const acc = accounts.find((a) => a.id === this.accountId);
      const tabs = h('div.tp-tabs', null,
        ...[['positions', tr('openPositions') + ` (${this.data.positions.length})`], ['orders', tr('openOrders') + ` (${this.data.orders.length})`], ['account', tr('account')]].map(([k, l]) => h('button.tp-tab' + (this.tab === k ? '.active' : ''), { onclick: () => { this.tab = k; this.draw(); } }, l)),
        h('span.flex'),
        h('span.muted.small', null, acc ? '● ' + acc.label : tr('selectAccount')),
        !vaultState.unlocked ? h('button.btn.sm.primary', { onclick: vaultDialog }, '🔓') : null,
        this.view ? h('button.btn.sm', { onclick: () => TDS.orderMenu(this.view, 'buy') }, '＋ ' + tr('newOrder')) : null,
        acc ? h('button.btn.sm.danger', { onclick: () => this.panic() }, '⛔ ' + tr('closeAll')) : null);
      r.append(tabs, h('div.tp-body', null, this.table()));
    }
    table() {
      const box = h('div.tp-table');
      if (!this.accountId) { box.append(h('div.empty', null, tr('selectAccount'))); return box; }
      const d = this.data;
      if (this.tab === 'account') {
        const a = d.account; if (!a) { box.append(h('div.empty', null, tr('loading'))); return box; }
        if (a.kind === 'spot') {
          const t = h('table.tbl', null, h('tr', null, h('th', null, 'Asset'), h('th', null, tr('balance')), h('th', null, tr('free')), h('th', null, 'Locked')));
          for (const x of a.assets) t.append(h('tr', null, h('td', null, x.asset), h('td', null, fmtPrice(x.total, 6)), h('td', null, fmtPrice(x.free, 6)), h('td', null, fmtPrice(x.used, 6))));
          box.append(t);
        } else box.append(h('div.acc-summary', null, ...[['balance', a.balance], ['equity', a.equity], ['margin', a.margin], ['free', a.free], ['pl', a.pl]].map(([k, v]) => h('div', null, h('span.muted', null, tr(k)), h('b.' + (k === 'pl' ? (v >= 0 ? 'up' : 'down') : ''), null, fmtPrice(v, 2) + ' ' + (a.currency || ''))))));
        return box;
      }
      const v = this.view;
      if (this.tab === 'positions') {
        const t = h('table.tbl', null, h('tr', null, ...['symbol', 'side', 'amount', 'entry', 'sl', 'tp', 'pl', 'actions'].map((k) => h('th', null, tr(k)))));
        for (const p of d.positions) {
          t.append(h('tr', { ondblclick: () => v && TDS.editMenu(v, p, 'position') }, h('td', null, p.symbol), h('td.' + (p.side === 'buy' ? 'up' : p.side === 'sell' ? 'down' : ''), null, p.side), h('td', null, p.amount), h('td', null, fmtPrice(p.price)), h('td', null, p.sl ? fmtPrice(p.sl) : '—'), h('td', null, p.tp ? fmtPrice(p.tp) : '—'),
            h('td.' + (p.pl >= 0 ? 'up' : 'down'), null, p.pl != null ? fmtPrice(p.pl, 2) : '—'),
            h('td', null, h('button.btn.sm', { onclick: () => v && TDS.editMenu(v, p, 'position') }, '✎'), ' ', h('button.btn.sm', { onclick: () => this.closePos(p) }, tr('closePos')))));
        }
        if (!d.positions.length) t.append(h('tr', null, h('td.empty', { colSpan: 8 }, '—')));
        box.append(t);
      } else {
        const t = h('table.tbl', null, h('tr', null, ...['symbol', 'side', 'type', 'amount', 'price', 'sl', 'tp', 'actions'].map((k) => h('th', null, tr(k)))));
        for (const o of d.orders) t.append(h('tr', { ondblclick: () => v && TDS.editMenu(v, o, 'order') }, h('td', null, o.symbol), h('td.' + (o.side === 'buy' ? 'up' : 'down'), null, o.side), h('td', null, o.type), h('td', null, o.amount), h('td', null, fmtPrice(o.price)), h('td', null, o.sl ? fmtPrice(o.sl) : '—'), h('td', null, o.tp ? fmtPrice(o.tp) : '—'), h('td', null, h('button.btn.sm', { onclick: () => v && TDS.editMenu(v, o, 'order') }, '✎'), ' ', h('button.btn.sm', { onclick: () => this.cancel(o) }, tr('cancelOrder')))));
        if (!d.orders.length) t.append(h('tr', null, h('td.empty', { colSpan: 8 }, '—')));
        box.append(t);
      }
      return box;
    }
    usedAccounts() {
      const ids = new Set();
      for (const v of (TDS.workspace && TDS.workspace.views) || []) if (v.state.accountId && accounts.find((a) => a.id === v.state.accountId)) ids.add(v.state.accountId);
      return [...ids];
    }
    async poll(force) {
      if (!vaultState.unlocked) { this.pushLines(); return; }
      if (this._polling && !force) return; this._polling = true;
      try {
        for (const id of this.usedAccounts()) {
          try {
            if (!connected.has(id)) { await ipc(api.broker.connect(id)); connected.add(id); em.emit('change'); }
            const [positions, orders] = await Promise.all([ipc(api.broker.positions(id)), ipc(api.broker.orders(id))]);
            const prev = this.cache[id];
            let account = prev && prev.account;
            if (this.tab === 'account' || !account || force) account = await ipc(api.broker.account(id)).catch(() => account);
            this.cache[id] = { positions, orders, account };
            this.detect(id, prev, this.cache[id]);
          } catch (e) { this._err = e.message; }
        }
        if (!document.activeElement || !this.root.contains(document.activeElement)) this.draw();
        this.pushLines();
      } finally { this._polling = false; }
    }
    /** Trade events -> notifications under the chart. */
    async detect(id, prev, cur) {
      const acc = accounts.find((a) => a.id === id); if (!acc || !prev) { if (acc && acc.type === 'mt5') this.dealsFrom[id] = Math.floor(Date.now() / 1000) - 5; return; }
      const pm = new Map(prev.positions.map((p) => [String(p.id), p])); const cm = new Map(cur.positions.map((p) => [String(p.id), p]));
      const om = new Map(prev.orders.map((o) => [String(o.id), o])); const cmo = new Map(cur.orders.map((o) => [String(o.id), o]));
      const tag = acc.label;
      for (const [k, p] of cm) if (!pm.has(k) && p.side !== 'hold') {
        const fromOrder = [...om.keys()].some((oid) => !cmo.has(oid));
        TDS.tradeNotify(fromOrder ? 'fill' : 'open', `${fromOrder ? tr('orderFilled') : tr('posOpened')} — ${p.side.toUpperCase()} ${p.amount} ${p.symbol}`, `@ ${fmtPrice(p.price)} · ${tag}`);
      }
      if (acc.type === 'mt5') {
        try {
          const deals = await ipc(api.broker.deals(id, this.dealsFrom[id] || Math.floor(Date.now() / 1000) - 60));
          for (const d of deals) {
            if (d.entry !== 'out' && d.entry !== 'out_by') continue;
            this.dealsFrom[id] = Math.max(this.dealsFrom[id] || 0, d.time + 1);
            const kind = d.reason === 'tp' ? 'tp' : d.reason === 'sl' ? 'sl' : 'close';
            TDS.tradeNotify(kind, `${kind === 'tp' ? tr('tpHit') : kind === 'sl' ? tr('slHit') : tr('posClosed')} — ${d.symbol} ${d.volume}`, `@ ${fmtPrice(d.price)} · ${d.profit >= 0 ? '+' : ''}${d.profit.toFixed(2)} · ${tag}`);
          }
        } catch {}
        return;
      }
      for (const [k, p] of pm) if (!cm.has(k) && p.side !== 'hold') {
        const last = TDS.activeView && TDS.activeView.bars.length ? TDS.activeView.bars[TDS.activeView.bars.length - 1].close : null;
        const near = (x) => x && last && Math.abs(last - x) / x < 0.0015;
        const kind = near(p.tp) ? 'tp' : near(p.sl) ? 'sl' : 'close';
        TDS.tradeNotify(kind, `${kind === 'tp' ? tr('tpHit') : kind === 'sl' ? tr('slHit') : tr('posClosed')} — ${p.symbol} ${p.amount}`, `${p.pl != null ? (p.pl >= 0 ? '+' : '') + p.pl.toFixed(2) : ''} · ${tag}`);
      }
    }
    pushLines() {
      const s = TDS.settings.get();
      for (const v of (TDS.workspace && TDS.workspace.views) || []) {
        const lines = [];
        const d = this.cache[v.state.accountId];
        if (d) {
          const { sym } = TDS.data.parse(v.state.symbol);
          const norm = (x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          const match = (x) => { const a = norm(x), b = norm(sym); return a === b || (a.startsWith(b) && a.length - b.length <= 4) || (b === 'XAUUSD' && a.startsWith('GOLD')); };
          if (s.showPositions) for (const p of d.positions) {
            if (!match(p.symbol) || p.price == null) continue;
            const edit = () => TDS.editMenu(v, p, 'position');
            lines.push({ id: 'e' + p.id, kind: 'entry', price: p.price, color: p.side === 'buy' ? '#2962ff' : '#f23645', label: `${p.side.toUpperCase()} ${p.amount}  ${p.pl != null ? (p.pl >= 0 ? '+' : '') + p.pl.toFixed(2) : ''}`, onClick: edit });
            if (p.sl) lines.push({ id: 's' + p.id, kind: 'sl', price: p.sl, color: '#f23645', label: 'SL', draggable: true, onClick: edit, onDrag: (price) => this.modify(v, p, price, p.tp) });
            if (p.tp) lines.push({ id: 't' + p.id, kind: 'tp', price: p.tp, color: '#089981', label: 'TP', draggable: true, onClick: edit, onDrag: (price) => this.modify(v, p, p.sl, price) });
          }
          if (s.showOrders) for (const o of d.orders) if (match(o.symbol) && o.price) {
            const edit = () => TDS.editMenu(v, o, 'order');
            lines.push({ id: 'o' + o.id, kind: 'order', price: o.price, color: '#ff9800', label: `${o.side.toUpperCase()} ${String(o.type).toUpperCase()} ${o.amount}`, draggable: true, onClick: edit, onDrag: (price) => this.modify(v, o, o.sl, o.tp, price) });
            if (o.sl) lines.push({ id: 'os' + o.id, kind: 'sl', price: o.sl, color: '#f2364599', label: 'SL', onClick: edit });
            if (o.tp) lines.push({ id: 'ot' + o.id, kind: 'tp', price: o.tp, color: '#08998199', label: 'TP', onClick: edit });
          }
        }
        v.draw.extra.tradeLines = lines; v.draw.render();
      }
    }
    async closePos(p) {
      if (TDS.settings.get().confirmOrders && !(await confirmBox(`${tr('closePos')} ${p.symbol} ${p.amount}?`))) return;
      try { await ipc(api.broker.close(this.accountId, p.id)); this.poll(true); } catch (e) { toast(e.message, 'error'); }
    }
    async cancel(o) { try { await ipc(api.broker.cancel(this.accountId, o.id, o.symbol)); this.poll(true); } catch (e) { toast(e.message, 'error'); } }
    async modify(v, p, sl, tp, price) {
      const prec = v ? v.precision : 5;
      sl = sl ? +(+sl).toFixed(prec) : null; tp = tp ? +(+tp).toFixed(prec) : null; if (price) price = +(+price).toFixed(prec);
      if (TDS.settings.get().confirmOrders && !(await confirmBox(`${p.symbol}${price ? '\n' + tr('price') + ' ' + price : ''}\nSL ${sl ?? '—'}   TP ${tp ?? '—'}`, { title: tr('confirmOrderTitle') }))) { this.pushLines(); return; }
      try { await ipc(api.broker.modify(v.state.accountId, p.id, sl, tp, price)); TDS.tradeNotify('info', tr('modified') + ' #' + p.id, `SL ${sl ?? '—'} · TP ${tp ?? '—'}${price ? ' · ' + price : ''}`); this.poll(true); }
      catch (e) { toast(e.message, 'error'); this.pushLines(); }
    }
    async panic() {
      const acc = accounts.find((a) => a.id === this.accountId); if (!acc) return;
      if (!(await confirmBox(tr('confirmCloseAll', { account: acc.label }), { danger: true, title: tr('closeAll') }))) return;
      try { const r = await ipc(api.broker.closeAll(acc.id)); const bad = r.filter((x) => !x.ok); toast(bad.length ? `${r.length - bad.length}/${r.length} ✓` : '✓ ' + tr('closeAll'), bad.length ? 'warn' : 'ok'); this.poll(true); }
      catch (e) { toast(e.message, 'error'); }
    }
  }

  TDS.trading = { onChange: (f) => em.on('change', f), refreshVault, vaultDialog, addAccountDialog, renderAccountsPanel, TradePanel, state: () => vaultState, accounts: () => accounts };
})();
