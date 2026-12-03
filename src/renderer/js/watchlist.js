'use strict';
(function () {
  const { h, store, uid, t: tr, menu, menuAt, prompt, confirmBox, toast, fmtPrice, fmtVol, ipc } = TDS;
  const ROW = 28;
  const FLAGS = ['#f23645', '#ff9800', '#f0b90b', '#4caf50', '#2962ff', '#9c27b0', '#00bcd4'];
  const DEFAULT = ['###Forex', 'FX:XAUUSD', 'FX:EURUSD', 'FX:GBPUSD', 'FX:USDJPY', 'FX:AUDUSD', 'FX:USDCAD', 'FX:XAGUSD', '###Indices', 'FX:US30', 'FX:NAS100', 'FX:SPX500', '###Crypto', 'BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'BINANCE:BNBUSDT', 'BINANCE:SOLUSDT', 'BINANCE:XRPUSDT', 'BINANCE:DOGEUSDT', '###Stocks', 'STOCK:AAPL', 'STOCK:NVDA', 'STOCK:TSLA', 'STOCK:2222.SR'];

  class Watchlist {
    constructor(root) {
      this.root = root;
      this.data = store.get('watchlists') || { lists: [{ id: uid(), name: 'TradooS', items: DEFAULT.slice() }], active: null };
      if (!this.data.active) this.data.active = this.data.lists[0].id;
      this.flags = store.get('flags', {});
      this.sort = null; // {col, dir}
      this.selected = null;
      this.build();
      TDS.data.startTickers();
      TDS.data.onTickers(() => this.paint());
      this.refreshWatch();
    }
    get list() { return this.data.lists.find((l) => l.id === this.data.active) || this.data.lists[0]; }
    save() { store.set('watchlists', this.data); this.refreshWatch(); }
    refreshWatch() { TDS.data.watch(this.list.items.filter((s) => !s.startsWith('###'))); }

    build() {
      const r = this.root; r.textContent = '';
      this.titleBtn = h('button.wl-title', { onclick: (e) => this.listsMenu(e.currentTarget) });
      const head = h('div.wl-head', null,
        this.titleBtn,
        h('span.flex'),
        h('button.icon-btn', { title: tr('addSymbol'), onclick: () => TDS.ui.symbolSearch(null, (full) => this.add(full)) }, '＋'),
        h('button.icon-btn', { title: tr('more'), onclick: (e) => this.moreMenu(e.currentTarget) }, '⋯'));
      const cols = h('div.wl-cols', null,
        ...[['sym', tr('symbol')], ['last', tr('last')], ['chg', tr('chg')], ['chgp', tr('chgp')], ['vol', tr('vol')]].map(([k, l]) =>
          h('span.c-' + k, { onclick: () => this.toggleSort(k) }, l, this.sort && this.sort.col === k ? (this.sort.dir > 0 ? ' ▲' : ' ▼') : '')));
      this.scroller = h('div.wl-scroll');
      this.spacer = h('div.wl-spacer');
      this.rows = h('div.wl-rows');
      this.scroller.append(this.spacer, this.rows);
      this.scroller.addEventListener('scroll', () => this.paint());
      new ResizeObserver(() => this.paint()).observe(this.scroller);
      this.details = h('div.wl-details');
      r.append(head, cols, this.scroller, this.details);
      this.paint();
    }
    toggleSort(col) {
      if (!this.sort || this.sort.col !== col) this.sort = { col, dir: col === 'sym' ? 1 : -1 };
      else if (this.sort.dir === -1 && col !== 'sym' || this.sort.dir === 1 && col === 'sym') this.sort.dir *= -1;
      else this.sort = null;
      this.build();
    }
    view() {
      let items = this.list.items.slice();
      if (this.sort) {
        items = items.filter((s) => !s.startsWith('###'));
        const val = (s) => { const t = TDS.data.tickers.get(s) || {}; return this.sort.col === 'sym' ? s.split(':')[1] : t[this.sort.col] ?? -Infinity; };
        items.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * this.sort.dir; });
      }
      // collapsed sections
      const out = []; let collapsed = false; const coll = store.get('collapsed', {});
      for (const s of items) {
        if (s.startsWith('###')) { collapsed = !!coll[this.list.id + s]; out.push(s); continue; }
        if (!collapsed) out.push(s);
      }
      return out;
    }
    paint() {
      if (!this.scroller.isConnected) return;
      const items = this.view(); this._items = items;
      this.titleBtn.textContent = this.list.name + ' ▾';
      this.spacer.style.height = items.length * ROW + 'px';
      const top = this.scroller.scrollTop, hgt = this.scroller.clientHeight || 400;
      const a = Math.max(0, Math.floor(top / ROW) - 5), b = Math.min(items.length, Math.ceil((top + hgt) / ROW) + 5);
      this.rows.style.transform = `translateY(${a * ROW}px)`;
      this.rows.textContent = '';
      const activeSym = TDS.activeView && TDS.activeView.state.symbol;
      for (let i = a; i < b; i++) {
        const s = items[i];
        if (s.startsWith('###')) {
          const key = this.list.id + s; const coll = store.get('collapsed', {});
          this.rows.append(h('div.wl-sec', { onclick: () => { coll[key] = !coll[key]; store.set('collapsed', coll); this.paint(); }, oncontextmenu: (e) => { e.preventDefault(); this.sectionMenu(s, e); } }, (coll[key] ? '▸ ' : '▾ ') + s.slice(3)));
          continue;
        }
        const t = TDS.data.tickers.get(s) || {};
        const { ex, sym } = TDS.data.parse(s);
        const dir = t.chg > 0 ? 'up' : t.chg < 0 ? 'down' : '';
        const flag = this.flags[s];
        const row = h('div.wl-row' + (s === activeSym ? '.active' : '') + (s === this.selected ? '.sel' : ''), {
          onclick: () => { this.selected = s; if (TDS.activeView) TDS.activeView.setSymbol(s); this.showDetails(s); this.paint(); TDS.bus.emit('symbolPicked', s); },
          oncontextmenu: (e) => { e.preventDefault(); this.rowMenu(s, e); },
          draggable: !this.sort,
          ondragstart: (e) => { e.dataTransfer.setData('text/plain', s); },
          ondragover: (e) => e.preventDefault(),
          ondrop: (e) => { e.preventDefault(); const from = e.dataTransfer.getData('text/plain'); this.move(from, s); },
        },
          h('span.c-sym', null, h('i.flag', { style: { background: flag != null ? FLAGS[flag] : 'transparent' }, onclick: (e) => { e.stopPropagation(); this.cycleFlag(s); } }), h('b', null, sym), h('small', null, ex)),
          h('span.c-last', null, fmtPrice(t.last)),
          h('span.c-chg.' + dir, null, t.chg != null ? (t.chg > 0 ? '+' : '') + fmtPrice(t.chg, TDS.decimalsFor(t.last)) : '—'),
          h('span.c-chgp.' + dir, null, t.chgp != null ? TDS.fmtPct(t.chgp) : '—'),
          h('span.c-vol', null, fmtVol(t.vol)));
        this.rows.append(row);
      }
      if (this.selected) this.showDetails(this.selected, true);
    }
    showDetails(s, quiet) {
      const t = TDS.data.tickers.get(s) || {};
      const { ex, sym } = TDS.data.parse(s);
      const d = this.details; d.textContent = '';
      d.append(h('div.wd-sym', null, h('b', null, sym), h('small', null, ex)),
        h('div.wd-price.' + (t.chg >= 0 ? 'up' : 'down'), null, fmtPrice(t.last), h('small', null, t.chgp != null ? ' ' + TDS.fmtPct(t.chgp) : '')),
        h('div.wd-row', null, h('span', null, tr('vol') + ' 24h'), h('span', null, fmtVol(t.vol))));
      if (!quiet) d.classList.add('show');
    }
    cycleFlag(s) { const f = this.flags[s]; if (f == null) this.flags[s] = 0; else if (f >= FLAGS.length - 1) delete this.flags[s]; else this.flags[s] = f + 1; store.set('flags', this.flags); this.paint(); }

    add(full, quiet) {
      full = normalize(full); if (!full) return false;
      if (this.list.items.includes(full)) { if (!quiet) toast(full + ' ✓'); return false; }
      this.list.items.push(full); this.save(); this.paint(); return true;
    }
    remove(s) { this.list.items = this.list.items.filter((x) => x !== s); this.save(); this.paint(); }
    move(from, to) {
      const it = this.list.items; const a = it.indexOf(from), b = it.indexOf(to);
      if (a < 0 || b < 0 || a === b) return;
      it.splice(a, 1); it.splice(b, 0, from); this.save(); this.paint();
    }

    rowMenu(s, e) {
      const others = this.data.lists.filter((l) => l.id !== this.list.id);
      menu(e.clientX, e.clientY, [
        { label: tr('newTab'), icon: '⊕', onClick: () => { TDS.workspace.add(); setTimeout(() => TDS.activeView.setSymbol(s), 50); } },
        { header: tr('flag') },
        ...FLAGS.map((c, i) => ({ label: '', icon: h('i.flag.big', { style: { background: c } }), active: this.flags[s] === i, onClick: () => { this.flags[s] = i; store.set('flags', this.flags); this.paint(); } })),
        { label: '✕ ' + tr('flag'), onClick: () => { delete this.flags[s]; store.set('flags', this.flags); this.paint(); } },
        ...(others.length ? ['-', { header: tr('addToWatchlist') }, ...others.map((l) => ({ label: l.name, icon: '→', onClick: () => { if (!l.items.includes(s)) l.items.push(s); this.save(); } }))] : []),
        '-',
        { label: tr('createAlert'), icon: '⏰', onClick: () => TDS.alerts.dialog({ symbol: s, price: (TDS.data.tickers.get(s) || {}).last }) },
        { label: tr('remove'), icon: '🗑', danger: true, onClick: () => this.remove(s) },
      ]);
    }
    sectionMenu(s, e) {
      menu(e.clientX, e.clientY, [
        { label: tr('renameList'), icon: '✎', onClick: async () => { const n = await prompt(tr('sectionName'), s.slice(3)); if (n) { const i = this.list.items.indexOf(s); this.list.items[i] = '###' + n; this.save(); this.paint(); } } },
        { label: tr('remove'), icon: '🗑', danger: true, onClick: () => this.remove(s) },
      ]);
    }
    listsMenu(anchor) {
      menuAt(anchor, [
        ...this.data.lists.map((l) => ({ label: `${l.name}  (${l.items.filter((x) => !x.startsWith('###')).length})`, icon: '☰', active: l.id === this.list.id, onClick: () => { this.data.active = l.id; this.save(); this.paint(); } })),
        '-',
        { label: tr('newList'), icon: '＋', onClick: async () => { const n = await prompt(tr('listName')); if (n) { const l = { id: uid(), name: n, items: [] }; this.data.lists.push(l); this.data.active = l.id; this.save(); this.paint(); } } },
        { label: tr('renameList'), icon: '✎', onClick: async () => { const n = await prompt(tr('listName'), this.list.name); if (n) { this.list.name = n; this.save(); this.paint(); } } },
        this.data.lists.length > 1 ? { label: tr('deleteList'), icon: '🗑', danger: true, onClick: async () => { if (await confirmBox(this.list.name, { danger: true })) { this.data.lists = this.data.lists.filter((l) => l !== this.list); this.data.active = this.data.lists[0].id; this.save(); this.paint(); } } } : null,
      ].filter(Boolean));
    }
    moreMenu(anchor) {
      menuAt(anchor, [
        { label: tr('addSection'), icon: '§', onClick: async () => { const n = await prompt(tr('sectionName')); if (n) { this.list.items.push('###' + n); this.save(); this.paint(); } } },
        { label: tr('importList'), icon: '⇩', onClick: () => this.importTxt() },
        { label: tr('exportList'), icon: '⇧', onClick: () => this.exportTxt() },
        '-',
        { label: tr('addAllBinance'), icon: '◆', onClick: () => this.addAll('BINANCE') },
        { label: tr('addAllOkx'), icon: '◆', onClick: () => this.addAll('OKX') },
        '-',
        { label: tr('clearList'), icon: '🗑', danger: true, onClick: async () => { if (await confirmBox(tr('clearList') + ' — ' + this.list.name, { danger: true })) { this.list.items = []; this.save(); this.paint(); } } },
      ]);
    }
    async addAll(ex) {
      try {
        toast(tr('loading'));
        const list = await TDS.data.loadSymbols(ex);
        const have = new Set(this.list.items);
        const sec = '###' + ex;
        if (!have.has(sec)) this.list.items.push(sec);
        let n = 0;
        // USDT pairs first, then the rest
        const sorted = list.slice().sort((a, b) => (b.quote === 'USDT') - (a.quote === 'USDT') || a.sym.localeCompare(b.sym));
        for (const s of sorted) { const f = ex + ':' + s.sym; if (!have.has(f)) { this.list.items.push(f); n++; } }
        this.save(); this.paint();
        toast(tr('imported', { n }), 'ok');
      } catch (e) { toast(e.message, 'error'); }
    }
    async importTxt() {
      try {
        const txt = await ipc(window.tds.file.openText());
        if (txt == null) return;
        const items = parseList(txt);
        let n = 0;
        for (const s of items) {
          if (s.startsWith('###')) { this.list.items.push(s); continue; }
          if (!this.list.items.includes(s)) { this.list.items.push(s); n++; }
        }
        this.save(); this.paint();
        toast(tr('imported', { n }), 'ok');
      } catch (e) { toast(e.message, 'error'); }
    }
    async exportTxt() {
      try {
        const content = this.list.items.join(',');
        const p = await ipc(window.tds.file.saveText(this.list.name.replace(/[\\/:*?"<>|]/g, '_') + '.txt', content));
        if (p) toast(tr('exported'), 'ok');
      } catch (e) { toast(e.message, 'error'); }
    }
  }

  function normalize(s) {
    s = String(s || '').trim();
    if (!s) return null;
    if (s.startsWith('###')) return s;
    s = s.toUpperCase().replace(/\s+/g, '');
    if (!s.includes(':')) s = 'BINANCE:' + s;
    const [ex, sym] = s.split(':');
    if (!/^[A-Z0-9]{2,15}$/.test(ex) || !/^[A-Z0-9._\-#!]{1,30}$/.test(sym)) return null;
    return ex + ':' + sym.replace('-', '');
  }
  /** Accepts TradingView exported lists: "###Section,BINANCE:BTCUSDT,..." or one per line. */
  function parseList(txt) {
    return String(txt).replace(/^﻿/, '').split(/[,\n\r;\t]+/).map((x) => x.trim()).filter(Boolean).map((x) => (x.startsWith('###') ? x : normalize(x))).filter(Boolean);
  }

  TDS.Watchlist = Watchlist;
  TDS.watchlistUtil = { parseList, normalize };
})();
