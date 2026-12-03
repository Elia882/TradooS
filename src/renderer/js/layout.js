'use strict';
(function () {
  const { h, store, uid, t: tr, menu, prompt, bus } = TDS;
  const LAYOUTS = {
    '1': { n: 1, cls: 'g1' }, '2v': { n: 2, cls: 'g2v' }, '2h': { n: 2, cls: 'g2h' }, '3v': { n: 3, cls: 'g3v' }, '3h': { n: 3, cls: 'g3h' },
    '4': { n: 4, cls: 'g4' }, '6': { n: 6, cls: 'g6' }, '8': { n: 8, cls: 'g8' },
  };
  const DEFAULT_SYMBOLS = ['BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'OKX:SOLUSDT', 'BINANCE:BNBUSDT', 'OKX:XRPUSDT', 'BINANCE:DOGEUSDT', 'OKX:ADAUSDT', 'BINANCE:LINKUSDT'];

  const params = new URLSearchParams(location.search);
  const detachedId = params.get('tab');
  const KEY = detachedId ? 'detached.' + detachedId : 'workspace';

  function newChartState(i = 0, base) {
    return { symbol: (base && base.symbol) || DEFAULT_SYMBOLS[i % DEFAULT_SYMBOLS.length], interval: (base && base.interval) || '1h', type: (base && base.type) || 'candles', indicators: [] };
  }
  function newTab(name) { return { id: uid(), name: name || 'BTCUSDT', layout: '1', sync: { symbol: false, interval: false, crosshair: true }, charts: [newChartState(0)], active: 0 }; }

  class Workspace {
    constructor(tabsBar, gridHost) {
      this.tabsBar = tabsBar; this.gridHost = gridHost;
      const saved = store.get(KEY);
      this.ws = saved && saved.tabs && saved.tabs.length ? saved : { tabs: [newTab()], active: null };
      if (!this.ws.active || !this.ws.tabs.find((t) => t.id === this.ws.active)) this.ws.active = this.ws.tabs[0].id;
      this.views = [];
      if (!detachedId) this._mergeReturned();
      window.addEventListener('storage', (e) => { if (!detachedId && e.key === 'tds.returnTabs') this._mergeReturned(true); });
      if (detachedId) window.addEventListener('beforeunload', () => { this.saveNow(); const r = store.get('returnTabs', []); r.push(this.ws.tabs[0]); store.set('returnTabs', r); store.del(KEY); });
      this.save = TDS.debounce(() => this.saveNow(), 400);
      bus.on('drawings:changed', (sym, src) => { for (const v of this.views) if (v !== src && v.state.symbol === sym) v.draw.load(); });
    }
    _mergeReturned(render) {
      const r = store.get('returnTabs', []);
      if (!r.length) return;
      store.set('returnTabs', []);
      for (const t of r) if (t && !this.ws.tabs.find((x) => x.id === t.id)) this.ws.tabs.push(t);
      this.saveNow();
      if (render) this.renderTabs();
    }
    get tab() { return this.ws.tabs.find((t) => t.id === this.ws.active); }
    saveNow() {
      const tab = this.tab;
      if (tab) { tab.charts = this.views.map((v) => v.serialize()); }
      store.set(KEY, this.ws);
      if (tab && tab.namedAs && store.get('layoutAutosave', true)) {
        const all = store.get('namedLayouts', {});
        if (all[tab.namedAs]) { all[tab.namedAs] = { ...JSON.parse(JSON.stringify(tab)), savedAt: Date.now() }; store.set('namedLayouts', all); }
      }
    }
    quickSave() {
      if (this.tab.namedAs) { const keep = store.get('layoutAutosave', true); store.set('layoutAutosave', true); this.saveNow(); store.set('layoutAutosave', keep); TDS.toast(tr('saved') + ' · ' + this.tab.namedAs, 'ok', 1400); }
      else this.saveNamed();
    }

    // ---------- tabs ----------
    renderTabs() {
      const bar = this.tabsBar; bar.textContent = '';
      for (const t of this.ws.tabs) {
        const el = h('div.tab' + (t.id === this.ws.active ? '.active' : ''), {
          onclick: () => this.activate(t.id),
          oncontextmenu: (e) => { e.preventDefault(); this.tabMenu(t, e.clientX, e.clientY); },
          ondblclick: () => this.rename(t),
          title: t.name,
        }, h('span.tab-name', null, t.name), h('button.tab-x', { title: tr('closeTab'), onclick: (e) => { e.stopPropagation(); this.close(t.id); } }, '✕'));
        bar.append(el);
      }
      if (!detachedId) bar.append(h('button.tab-add', { title: tr('newTab'), onclick: () => this.add() }, '+'));
    }
    tabMenu(t, x, y) {
      menu(x, y, [
        { label: tr('renameTab'), icon: '✎', onClick: () => this.rename(t) },
        { label: tr('duplicateTab'), icon: '⧉', onClick: () => { this.saveNow(); const c = JSON.parse(JSON.stringify(t)); c.id = uid(); c.name += ' 2'; this.ws.tabs.push(c); this.activate(c.id); } },
        detachedId ? null : { label: tr('detachTab'), icon: '⇱', onClick: () => this.detach(t) },
        '-',
        { label: tr('closeTab'), icon: '✕', danger: true, onClick: () => this.close(t.id) },
      ].filter(Boolean));
    }
    async rename(t) { const n = await prompt(tr('renameTab'), t.name); if (n) { t.name = n.slice(0, 40); this.renderTabs(); this.save(); } }
    add() { this.saveNow(); const base = this.views[0] ? this.views[0].state : null; const t = newTab(); if (base) t.charts = [newChartState(0, { ...base, symbol: base.symbol })]; t.name = TDS.data.parse(t.charts[0].symbol).sym; this.ws.tabs.push(t); this.activate(t.id); }
    close(id) {
      if (this.ws.tabs.length === 1) { if (detachedId) window.close(); return; }
      const i = this.ws.tabs.findIndex((t) => t.id === id);
      const wasActive = this.ws.active === id;
      this.ws.tabs.splice(i, 1);
      if (wasActive) { this.views.forEach((v) => v.destroy()); this.views = []; this.ws.active = this.ws.tabs[Math.max(0, i - 1)].id; this.mount(); }
      this.renderTabs(); this.save();
    }
    async detach(t) {
      if (this.ws.tabs.length === 1) { this.add(); }
      this.saveNow();
      store.set('detached.' + t.id, { tabs: [t], active: t.id });
      await TDS.ipc(window.tds.win.open(t.id));
      this.close(t.id);
    }
    activate(id) {
      if (id === this.ws.active) return;
      this.saveNow();
      this.views.forEach((v) => v.destroy()); this.views = [];
      this.ws.active = id; this.mount(); this.renderTabs(); this.save();
    }

    // ---------- grid ----------
    mount() {
      const tab = this.tab;
      const L = LAYOUTS[tab.layout] || LAYOUTS['1'];
      while (tab.charts.length < L.n) tab.charts.push(newChartState(tab.charts.length, tab.charts[0]));
      this.gridHost.className = 'grid ' + L.cls;
      this.gridHost.textContent = '';
      this.views = [];
      for (let i = 0; i < L.n; i++) {
        const cell = h('div.grid-cell');
        this.gridHost.append(cell);
        const v = new TDS.ChartView(cell, tab.charts[i]);
        v.index = i;
        v.tradeBar = new TDS.TradeBar(v);
        v.on('loaded', () => { if (!v.state.accountId && /^(mt5|oanda):/.test(v.sourceKey || '')) { v.state.accountId = v.sourceKey.split(':')[1]; v.tradeBar.render(); } });
        v.on('focus', () => this.setActiveView(v));
        v.on('state', () => { this._syncFrom(v); this.save(); if (v === TDS.activeView) bus.emit('activeView', v); if (i === 0) this._autoName(); });
        v.on('crosshair', (time) => { if (tab.sync.crosshair) this.views.forEach((o) => { if (o !== v) o.syncCrosshair(time); }); });
        v.on('toolDone', () => bus.emit('toolDone'));
        this.views.push(v);
      }
      this.setActiveView(this.views[Math.min(tab.active || 0, this.views.length - 1)]);
    }
    _autoName() { const tab = this.tab; if (!tab.custom) { tab.name = TDS.data.parse(this.views[0].state.symbol).sym; this.renderTabs(); } }
    setActiveView(v) {
      if (!v) return;
      TDS.activeView = v; this.tab.active = v.index;
      this.views.forEach((o) => o.el.parentElement.classList.toggle('active', o === v && this.views.length > 1));
      bus.emit('activeView', v);
    }
    setLayout(key) {
      if (!LAYOUTS[key]) return;
      this.saveNow();
      const tab = this.tab; tab.layout = key;
      this.views.forEach((v) => v.destroy());
      this.mount(); this.save();
    }
    _syncFrom(v) {
      const tab = this.tab;
      if (this._syncing) return; this._syncing = true;
      try {
        for (const o of this.views) {
          if (o === v) continue;
          if (tab.sync.symbol && o.state.symbol !== v.state.symbol) o.setSymbol(v.state.symbol);
          if (tab.sync.interval && o.state.interval !== v.state.interval) o.setInterval(v.state.interval);
        }
      } finally { this._syncing = false; }
    }
    layoutMenu(anchor) {
      const tab = this.tab;
      const items = [{ header: tr('layout') }];
      for (const k of ['1', '2v', '2h', '3v', '3h', '4', '6', '8']) if (LAYOUTS[k]) items.push({ label: layoutLabel(k), icon: layoutIcon(k), active: tab.layout === k, onClick: () => this.setLayout(k) });
      items.push('-',
        { label: tr('syncSymbol'), icon: tab.sync.symbol ? '☑' : '☐', onClick: () => { tab.sync.symbol = !tab.sync.symbol; this.save(); } },
        { label: tr('syncInterval'), icon: tab.sync.interval ? '☑' : '☐', onClick: () => { tab.sync.interval = !tab.sync.interval; this.save(); } },
        { label: tr('syncCrosshair'), icon: tab.sync.crosshair ? '☑' : '☐', onClick: () => { tab.sync.crosshair = !tab.sync.crosshair; this.save(); } },
        '-',
        { label: tr('saveLayout'), icon: '💾', onClick: () => this.saveNamed() },
        { label: tr('loadLayout'), icon: '📂', onClick: () => this.loadNamedMenu(anchor) },
        detachedId ? null : { label: tr('detachTab'), icon: '⇱', onClick: () => this.detach(tab) },
      );
      TDS.menuAt(anchor, items.filter(Boolean));
    }
    async saveNamed(asNew) {
      const n = await prompt(tr('layoutName'), asNew ? (this.tab.namedAs || this.tab.name) + ' 2' : (this.tab.namedAs || this.tab.name)); if (!n) return;
      this.tab.namedAs = n; this.tab.name = n; this.tab.custom = true;
      const all = store.get('namedLayouts', {}); all[n] = { ...JSON.parse(JSON.stringify(this.tab)), savedAt: Date.now() }; store.set('namedLayouts', all);
      this.saveNow(); this.renderTabs(); TDS.bus.emit('activeView', TDS.activeView);
      TDS.toast(tr('saved') + ' · ' + n, 'ok');
    }
    openNamed(n) {
      const all = store.get('namedLayouts', {}); if (!all[n]) return;
      const ex = this.ws.tabs.find((t) => t.namedAs === n); if (ex) { this.activate(ex.id); return; }
      const t = JSON.parse(JSON.stringify(all[n])); delete t.savedAt; t.id = uid(); t.name = n; t.namedAs = n; t.custom = true; this.saveNow(); this.ws.tabs.push(t); this.activate(t.id);
    }
    async downloadData(view) {
      view = view || TDS.activeView; if (!view || !view.bars.length) return;
      const off = view.off; const iso = (t) => new Date((t + off) * 1000).toISOString().replace('T', ' ').slice(0, 19);
      const ind = view.indicatorColumns ? view.indicatorColumns() : [];
      const head = ['time', 'open', 'high', 'low', 'close', 'volume', ...ind.map((c) => c.name)];
      const rows = view.bars.map((b, i) => [iso(b.time), b.open, b.high, b.low, b.close, b.volume || 0, ...ind.map((c) => (c.values[i] == null ? '' : c.values[i]))].join(','));
      const sym = TDS.data.parse(view.state.symbol).sym;
      const p = await TDS.ipc(window.tds.file.saveText(`${sym}_${view.state.interval}.csv`, head.join(',') + '\n' + rows.join('\n')));
      if (p) TDS.toast(tr('saved'), 'ok');
    }
    async exportLayout() {
      this.saveNow(); const t = JSON.parse(JSON.stringify(this.tab)); delete t.id;
      const p = await TDS.ipc(window.tds.file.saveText((t.namedAs || t.name || 'layout').replace(/[\\/:*?"<>|]/g, '_') + '.tradoos.json', JSON.stringify({ app: 'TradooS', kind: 'layout', v: 1, tab: t }, null, 1)));
      if (p) TDS.toast(tr('saved'), 'ok');
    }
    async importLayout() {
      const txt = await TDS.ipc(window.tds.file.openText()); if (!txt) return;
      try {
        const j = JSON.parse(txt); if (!j || j.app !== 'TradooS' || !j.tab || !Array.isArray(j.tab.charts)) throw new Error('bad');
        const t = j.tab; t.id = uid(); t.custom = true; t.charts = t.charts.slice(0, 8);
        if (!LAYOUTS[t.layout]) t.layout = '1';
        this.saveNow(); this.ws.tabs.push(t); this.activate(t.id);
      } catch { TDS.toast(tr('badFile'), 'error'); }
    }
    newLayout() { this.saveNow(); const t = newTab(); t.name = tr('untitled'); this.ws.tabs.push(t); this.activate(t.id); }

    // TradooS layout hub (our own design: visual split picker + actions)
    layoutHub(anchor) {
      document.querySelectorAll('.hub').forEach((x) => x.remove());
      const tab = this.tab; const ar = TDS.i18n.lang === 'ar';
      const hub = h('div.hub');
      const close = () => { hub.remove(); removeEventListener('pointerdown', outside, true); removeEventListener('keydown', esc, true); };
      const outside = (e) => { if (!hub.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
      const esc = (e) => { if (e.key === 'Escape') close(); };
      const tile = (k) => h('button.hub-tile' + (tab.layout === k ? '.on' : ''), { title: layoutLabel(k), onclick: () => { this.setLayout(k); close(); } }, layoutGlyph(k), h('span', null, layoutLabel(k).replace(/ \(.*\)/, '')));
      const toggle = (label, get, set) => { const on = get(); return h('button.hub-toggle' + (on ? '.on' : ''), { onclick: (e) => { set(!get()); e.currentTarget.classList.toggle('on', get()); } }, h('span', null, label), h('i')); };
      const act = (icon, label, fn, kbd) => h('button.hub-act', { onclick: () => { close(); fn(); } }, h('span.hub-ic', null, icon), h('span.hub-lb', null, label), kbd ? h('kbd', null, kbd) : null);
      const all = store.get('namedLayouts', {}); const names = Object.keys(all).sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
      const fmtAgo = (ms) => { if (!ms) return ''; const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? tr('justNow') : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
      hub.append(...[
        h('div.hub-head', null, h('div', null, h('div.hub-title', null, tab.namedAs || tab.name || tr('untitled')), h('div.hub-sub', null, tab.namedAs ? (store.get('layoutAutosave', true) ? '● ' + tr('autosaveOn') : tr('autosaveOff')) : tr('notSavedYet'))),
          h('button.hub-save', { onclick: () => { close(); this.quickSave(); } }, '💾 ', tr('save'), h('kbd', null, 'Ctrl+S'))),
        h('div.hub-sec', null, tr('chartSplit')),
        h('div.hub-tiles', null, ...['1', '2v', '2h', '3v', '3h', '4', '6', '8'].filter((k) => LAYOUTS[k]).map(tile)),
        h('div.hub-sec', null, tr('options')),
        h('div.hub-toggles', null,
          toggle(tr('autosave'), () => store.get('layoutAutosave', true), (v) => store.set('layoutAutosave', v)),
          toggle(tr('syncSymbol'), () => tab.sync.symbol, (v) => { tab.sync.symbol = v; this.save(); }),
          toggle(tr('syncInterval'), () => tab.sync.interval, (v) => { tab.sync.interval = v; this.save(); }),
          toggle(tr('syncCrosshair'), () => tab.sync.crosshair, (v) => { tab.sync.crosshair = v; this.save(); })),
        h('div.hub-sec', null, tr('actions')),
        h('div.hub-acts', null,
          act('✚', tr('newLayout'), () => this.newLayout()),
          act('⎘', tr('saveAsCopy'), () => this.saveNamed(true)),
          act('⇣', tr('downloadData'), () => this.downloadData()),
          act('⇪', tr('exportLayout'), () => this.exportLayout()),
          act('⇩', tr('importLayout'), () => this.importLayout()),
          detachedId ? null : act('⇱', tr('detachTab'), () => this.detach(tab))),
        names.length ? h('div.hub-sec', null, tr('myLayouts') + ` (${names.length})`) : null,
        names.length ? h('div.hub-list', null, ...names.map((n) => h('div.hub-item' + (tab.namedAs === n ? '.on' : ''), { onclick: () => { close(); this.openNamed(n); } },
          h('span.hub-dot'), h('span.hub-lb', null, n), h('span.hub-meta', null, `${(all[n].charts || []).length}× · ${fmtAgo(all[n].savedAt)}`),
          h('button.hub-del', { title: tr('remove'), onclick: async (e) => { e.stopPropagation(); if (!(await TDS.confirmBox(tr('remove') + ' “' + n + '”?', { danger: true }))) return; const a2 = store.get('namedLayouts', {}); delete a2[n]; store.set('namedLayouts', a2); for (const t of this.ws.tabs) if (t.namedAs === n) delete t.namedAs; e.target.closest('.hub-item').remove(); } }, '✕')))) : null].filter(Boolean));
      document.body.append(hub);
      const r = anchor.getBoundingClientRect(); const hr = hub.getBoundingClientRect();
      hub.style.top = Math.min(innerHeight - hr.height - 8, r.bottom + 6) + 'px';
      hub.style.left = Math.max(8, Math.min(innerWidth - hr.width - 8, (ar ? r.left : r.right - hr.width))) + 'px';
      setTimeout(() => { addEventListener('pointerdown', outside, true); addEventListener('keydown', esc, true); }, 0);
    }
    loadNamedMenu(anchor) {
      const all = store.get('namedLayouts', {});
      const items = Object.keys(all).map((n) => ({ label: n, icon: '▦', onClick: () => { const t = JSON.parse(JSON.stringify(all[n])); t.id = uid(); t.name = n; t.custom = true; this.saveNow(); this.ws.tabs.push(t); this.activate(t.id); } }));
      if (!items.length) items.push({ label: '—' });
      TDS.menuAt(anchor, items);
    }
  }
  function layoutLabel(k) { return { '1': '1', '2v': '2 ⇆', '2h': '2 ⇅', '3v': '3 ⇆', '3h': '3 ⇅', '4': '4 (2×2)', '6': '6 (3×2)', '8': '8 (4×2)' }[k]; }
  function layoutGlyph(k) {
    const cells = { '1': [[0, 0, 1, 1]], '2v': [[0, 0, .5, 1], [.5, 0, .5, 1]], '2h': [[0, 0, 1, .5], [0, .5, 1, .5]], '3v': [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]], '3h': [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]], '4': [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]], '6': [0, 1, 2].flatMap((c) => [[c / 3, 0, 1 / 3, .5], [c / 3, .5, 1 / 3, .5]]), '8': [0, 1, 2, 3].flatMap((c) => [[c / 4, 0, .25, .5], [c / 4, .5, .25, .5]]) }[k] || [[0, 0, 1, 1]];
    const W = 34, H = 24; const s = document.createElement('span'); s.className = 'hub-glyph';
    s.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${cells.map(([x, y, w, hh]) => `<rect x="${x * W + 1}" y="${y * H + 1}" width="${w * W - 2}" height="${hh * H - 2}" rx="2"/>`).join('')}</svg>`;
    return s;
  }
  function layoutIcon(k) { return { '1': '▢', '2v': '◫', '2h': '⊟', '3v': '▥', '3h': '☰', '4': '⊞', '6': '▦', '8': '▩' }[k]; }

  TDS.Workspace = Workspace;
  TDS.isDetached = !!detachedId;
})();
