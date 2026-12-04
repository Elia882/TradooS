'use strict';
(function () {
  const { h, $, t: tr, store, bus, ipc, toast, menuAt } = TDS;

  // ---------------- left drawing toolbar (catalogue in tools.js) ----------------
  const CAT = () => TDS.toolCatalog;
  class Toolbar {
    constructor(root) {
      this.root = root; this.tool = 'cursor'; this.last = store.get('toolLast', {}); this.stayInDrawing = false;
      this.magnet = store.get('magnet', false); this.locked = false; this.hidden = false;
      bus.on('toolDone', () => { if (!this.stayInDrawing) this.set('cursor'); });
      bus.on('activeView', () => this.applyToView());
      this.draw();
    }
    applyToView() {
      for (const v of TDS.workspace.views) {
        v.draw.setTool(v === TDS.activeView && !['cursor', 'crosshair'].includes(this.tool) ? this.tool : null);
        v.draw.magnet = this.magnet; v.draw.lockAll = this.locked; v.draw.hidden = this.hidden; v.draw.render();
        const drawing = v === TDS.activeView && !['cursor', 'crosshair'].includes(this.tool);
        try { v.chart.applyOptions({ crosshair: { mode: this.magnet && drawing ? (LWC.CrosshairMode.MagnetOHLC != null ? LWC.CrosshairMode.MagnetOHLC : LWC.CrosshairMode.Magnet) : v.settings.crosshairMode } }); } catch {}
      }
    }
    set(tool) { this.tool = tool; if (tool === 'crosshair' || tool === 'cursor') TDS.settings.get(); this.applyToView(); this.draw(); }
    draw() {
      const r = this.root; r.textContent = '';
      const { GROUPS, iconEl, nameOf } = CAT();
      const favs = store.get('toolFavs', []);
      const toggleFav = (k) => { const f = store.get('toolFavs', []); const i = f.indexOf(k); i >= 0 ? f.splice(i, 1) : f.push(k); store.set('toolFavs', f); this.draw(); };
      for (const g of GROUPS) {
        const tools = g.items.filter((x) => typeof x === 'string');
        const cur = tools.includes(this.last[g.id]) ? this.last[g.id] : tools[0];
        const active = tools.includes(this.tool);
        const shown = active ? this.tool : cur;
        const openMenu = (anchor) => {
          const items = [];
          for (const x of g.items) {
            if (typeof x !== 'string') { items.push({ header: TDS.i18n.lang === 'ar' ? x.ar : x.en }); continue; }
            items.push({ label: nameOf(x), icon: iconEl(x), active: this.tool === x, onClick: () => { this.last[g.id] = x; store.set('toolLast', this.last); this.set(x); },
              actions: x === 'cursor' || x === 'crosshair' ? null : [{ icon: favs.includes(x) ? '★' : '☆', title: tr('favorite'), onClick: () => toggleFav(x) }] });
          }
          const close = menuAt(anchor, items);
          const m = document.querySelector('.menu'); if (m) m.classList.add('tool-menu');
          return close;
        };
        const btn = h('div.tb-group' + (active ? '.on' : ''), null,
          h('button.tb-btn' + (active ? '.on' : ''), { title: nameOf(shown), onclick: () => this.set(shown), oncontextmenu: (e) => { e.preventDefault(); openMenu(e.currentTarget); } }, iconEl(shown)),
          tools.length > 1 ? h('button.tb-more', { title: '…', onclick: (e) => openMenu(e.currentTarget.parentNode) }, '›') : null);
        r.append(btn);
      }
      r.append(h('div.tb-sep'));
      r.append(h('button.tb-btn' + (this.magnet ? '.on' : ''), { title: tr('magnet'), onclick: () => { this.magnet = !this.magnet; store.set('magnet', this.magnet); this.applyToView(); this.draw(); } }, '🧲'));
      r.append(h('button.tb-btn' + (this.stayInDrawing ? '.on' : ''), { title: 'Stay in drawing mode', onclick: () => { this.stayInDrawing = !this.stayInDrawing; this.draw(); } }, '✏'));
      r.append(h('button.tb-btn' + (this.locked ? '.on' : ''), { title: tr('lockAll'), onclick: () => { this.locked = !this.locked; this.applyToView(); this.draw(); } }, this.locked ? '🔒' : '🔓'));
      r.append(h('button.tb-btn' + (this.hidden ? '.on' : ''), { title: tr('hideAll'), onclick: () => { this.hidden = !this.hidden; this.applyToView(); this.draw(); } }, this.hidden ? '🙈' : '👁'));
      this.drawFavBar(favs);
      r.append(h('button.tb-btn', { title: tr('deleteAll'), onclick: async () => { if (TDS.activeView && await TDS.confirmBox(tr('deleteAll'), { danger: true })) TDS.activeView.draw.removeAll(); } }, '🗑'));
    }
  }

  Toolbar.prototype.drawFavBar = function (favs) {
    let bar = document.getElementById('fav-tools');
    if (!favs.length) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = h('div#fav-tools'); document.body.append(bar);
      const pos = store.get('favBarPos', null); if (pos) { bar.style.left = pos.x + 'px'; bar.style.top = pos.y + 'px'; }
    }
    bar.textContent = '';
    const grip = h('div.fav-grip', { title: tr('drag') }, '⋮⋮');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault(); const r0 = bar.getBoundingClientRect(); const dx = e.clientX - r0.left, dy = e.clientY - r0.top;
      const mv = (ev) => { bar.style.left = Math.max(0, Math.min(innerWidth - 40, ev.clientX - dx)) + 'px'; bar.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy)) + 'px'; };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); store.set('favBarPos', { x: parseInt(bar.style.left), y: parseInt(bar.style.top) }); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    bar.append(grip);
    for (const k of favs) bar.append(h('button.tb-btn' + (this.tool === k ? '.on' : ''), { title: TDS.toolCatalog.nameOf(k), onclick: () => this.set(k) }, TDS.toolCatalog.iconEl(k)));
  };

  // ---------------- page zoom (whole app incl. chart fonts) ----------------
  const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
  function setZoom(f) {
    f = Math.max(0.1, Math.min(1.5, Math.round(f * 100) / 100)); store.set('pageZoom', f);
    try { window.tds.zoom.set(f); } catch {}
    setTimeout(() => { window.dispatchEvent(new Event('resize')); TDS.bus.emit('activeView', TDS.activeView); }, 60);
  }
  function zoomMenu(anchor) {
    const cur = store.get('pageZoom', 1);
    TDS.menuAt(anchor, [{ header: tr('pageZoom') }, ...[...ZOOMS].reverse().map((z) => ({ label: Math.round(z * 100) + '%', active: Math.abs(cur - z) < 0.005, onClick: () => setZoom(z) })), '-',
      { label: tr('zoomIn'), icon: '＋', right: 'Ctrl +', onClick: () => setZoom(ZOOMS.find((z) => z > cur + 0.001) || 1.5) },
      { label: tr('zoomOut'), icon: '－', right: 'Ctrl −', onClick: () => setZoom([...ZOOMS].reverse().find((z) => z < cur - 0.001) || 0.1) },
      { label: tr('zoomReset'), icon: '⟲', right: 'Ctrl 0', onClick: () => setZoom(1) }]);
  }
  TDS.pageZoom = { set: setZoom, menu: zoomMenu };

  // ---------------- header ----------------
  function buildHeader(root) {
    const draw = () => {
      const v = TDS.activeView; root.textContent = '';
      const lang = TDS.i18n.lang;
      root.append(
        h('button.hb.zoom-pill', { title: tr('pageZoom') + ' (Ctrl + / Ctrl − / Ctrl 0)', onclick: (e) => zoomMenu(e.currentTarget) }, '⊕ ', Math.round(store.get('pageZoom', 1) * 100) + '%'),
        h('div.brand', { onclick: TDS.ui.about, title: 'TradooS' }, h('img', { src: 'img/logo.png' }), h('span', null, 'TradooS')),
        h('button.hb.sym', { onclick: () => TDS.ui.symbolSearch(v) }, '🔍 ', v ? TDS.data.parse(v.state.symbol).sym : tr('search')),
        h('div.hsep'));
      if (v) {
        const favs = store.get('tfFavs', ['5m', '15m', '1h', '4h', '1D']);
        for (const tf of favs) root.append(h('button.hb.tf' + (v.state.interval === tf ? '.on' : ''), { onclick: () => v.setInterval(tf) }, TDS.tfLabel(tf)));
        root.append(h('button.hb' + (favs.includes(v.state.interval) ? '' : '.on'), { onclick: (e) => TDS.ui.tfMenu(e.currentTarget, v), title: tr('timeframes') }, favs.includes(v.state.interval) ? '▾' : TDS.tfLabel(v.state.interval) + ' ▾'));
        root.append(h('div.hsep'),
          ...TDS.ui.typeFavs().filter((k) => TDS.CHART_TYPES.includes(k)).map((k) => h('button.hb.tfav' + (v.state.type === k ? '.on' : ''), { title: tr(k), onclick: () => { v.setType(k); TDS.bus.emit('activeView', v); } }, TDS.ui.typeIcon(k))),
          h('button.hb' + (TDS.ui.typeFavs().includes(v.state.type) ? '' : '.on'), { title: tr('chartType'), onclick: (e) => TDS.ui.typeMenu(e.currentTarget, v) }, TDS.ui.typeFavs().includes(v.state.type) ? '▾' : [TDS.ui.typeIcon(v.state.type), ' ▾']),
          h('button.hb', { onclick: () => TDS.ui.indicatorsDialog(v) }, 'ƒx ', tr('indicators')),
          h('button.hb' + (v.replay ? '.on' : ''), { title: tr('replay') + ' — ' + tr('replayHelp'), onclick: () => (v.replay ? v.replayStop() : v.replayStart()) }, '⏪ ', tr('replay')),
          h('button.hb', { title: tr('undo') + ' (Ctrl+Z)', onclick: () => v.undo() }, '↶'),
          h('button.hb', { title: tr('redo') + ' (Ctrl+Y)', onclick: () => v.redo() }, '↷'));
      }
      root.append(h('span.flex'),
        (() => { const t = TDS.workspace && TDS.workspace.tab; return h('button.hb.layout-pill', { title: tr('layout'), onclick: (e) => TDS.workspace.layoutHub(e.currentTarget) }, h('span.lp-dot' + (t && t.namedAs ? '.saved' : '')), h('span.lp-name', null, (t && (t.namedAs || t.name)) || tr('layout')), ' ▾'); })(),
        h('button.hb', { title: tr('settings'), onclick: () => TDS.ui.chartSettings() }, '⚙'),
        h('button.hb', { title: tr('screenshot'), onclick: (e) => shotMenu(e.currentTarget) }, '📷'),
        h('button.hb', { title: tr('theme'), onclick: () => TDS.settings.setTheme(TDS.settings.get().theme === 'dark' ? 'light' : 'dark') }, TDS.settings.get().theme === 'dark' ? '☀' : '☾'),
        h('button.hb', { title: tr('language'), onclick: () => TDS.i18n.setLang(lang === 'ar' ? 'en' : 'ar') }, lang === 'ar' ? 'EN' : 'ع'),
        h('button.hb', { title: tr('fullscreen'), onclick: () => ipc(window.tds.win.fullscreen()) }, '⛶'),
        h('button.hb.vault' + (TDS.trading.state().unlocked ? '.open' : ''), { title: TDS.trading.state().unlocked ? tr('vaultUnlocked') : tr('vaultLocked'), onclick: () => { if (TDS.trading.state().unlocked) ipc(window.tds.vault.lock()); else TDS.trading.vaultDialog(); } }, TDS.trading.state().unlocked ? '🔓' : '🔒'));
    };
    bus.on('activeView', draw);
    TDS.settings.onChange(draw);
    TDS.i18n.onChange(draw);
    TDS.trading.onChange(draw);
    return draw;
  }
  async function shotMenu(anchor) {
    const v = TDS.activeView; if (!v) return;
    menuAt(anchor, [
      { label: 'PNG…', icon: '💾', onClick: async () => { const url = await v.screenshot(); const p = await ipc(window.tds.file.saveImage(url, `TradooS_${TDS.data.parse(v.state.symbol).sym}_${v.state.interval}.png`)); if (p) toast(tr('saved'), 'ok'); } },
      { label: 'Clipboard', icon: '📋', onClick: async () => { const url = await v.screenshot(); const blob = await (await fetch(url)).blob(); try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast(tr('copied'), 'ok'); } catch (e) { toast(e.message, 'error'); } } },
    ]);
  }

  // ---------------- side drawers (overlay on the chart; double-click to pin) ----------------
  function buildSidebar(panel, rail, bottom) {
    let cur = store.get('sidePanel', null);
    let pinned = store.get('sidePinned', false);
    let botOpen = store.get('bottomOpen', false);
    let botPinned = store.get('bottomPinned', false);
    const panels = { watchlist: h('div.sp.sp-watch'), ai: h('div.sp.sp-ai'), tree: h('div.sp.sp-tree'), news: h('div.sp.sp-news'), code: h('div.sp.sp-code'), scanner: h('div.sp.sp-scan'), alerts: h('div.sp.sp-alerts'), accounts: h('div.sp.sp-acc') };
    TDS.watchlist = new TDS.Watchlist(panels.watchlist);
    TDS.aiPanel = TDS.aiPanelApi = TDS.panels.aiPanel(panels.ai);
    const subs = { news: TDS.news.renderPanel(panels.news), tree: TDS.panels.objectTree(panels.tree), code: TDS.panels.codeStudio(panels.code), scanner: TDS.panels.scanner(panels.scanner) };
    TDS.alerts.renderPanel(panels.alerts);
    TDS.trading.renderAccountsPanel(panels.accounts);
    Object.values(panels).forEach((p) => panel.append(p));
    const apply = () => {
      document.body.classList.toggle('side-open', !!cur);
      document.body.classList.toggle('side-pinned', !!cur && pinned);
      document.body.classList.toggle('bottom-open', botOpen);
      document.body.classList.toggle('bottom-pinned', botOpen && botPinned);
      for (const [k, p] of Object.entries(panels)) p.style.display = k === cur ? '' : 'none';
      if (cur === 'watchlist') TDS.watchlist.paint();
      if (cur === 'ai' && TDS.aiPanel) TDS.aiPanel.refresh();
      if (subs[cur]) subs[cur].refresh();
      store.set('sidePanel', pinned ? cur : null); store.set('sidePinned', pinned); store.set('bottomOpen', botPinned && botOpen); store.set('bottomPinned', botPinned);
    };
    let clickTimer = null;
    const onRail = (k, dbl) => {
      if (dbl) { clearTimeout(clickTimer); cur = k; pinned = !pinned; draw(); TDS.toast(pinned ? '📌 ' + tr('pinned') : tr('unpinned'), 'info', 1500); return; }
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { cur = cur === k ? null : k; draw(); }, 220);
    };
    const onBottom = (dbl) => {
      if (dbl) { clearTimeout(clickTimer); botOpen = true; botPinned = !botPinned; draw(); return; }
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { botOpen = !botOpen; draw(); }, 220);
    };
    const draw = () => {
      rail.textContent = '';
      const R = (d) => { const s2 = document.createElement('span'); s2.className = 'rail-ic'; s2.innerHTML = `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`; return s2; };
      const RAIL = [
        ['watchlist', 'watchlist', 'railWatch', R('<path d="M4 6h16M4 12h16M4 18h10"/><path d="M18 16l1 2 2 .3-1.5 1.4.4 2.1L18 20.8l-1.9 1 .4-2.1L15 18.3l2-.3z" fill="currentColor"/>')],
        ['ai', 'aiAnalysis', 'railAi', R('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" fill="currentColor" fill-opacity=".25"/><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z"/>')],
        ['news', 'news', 'railNews', R('<rect x="3" y="4" width="15" height="16" rx="2"/><path d="M18 8h3v10a2 2 0 0 1-2 2H5M7 8h7M7 12h7M7 16h4"/>')],
        ['tree', 'objectTree', 'railTree', R('<rect x="3" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="10" width="7" height="5" rx="1.5"/><rect x="14" y="17" width="7" height="4" rx="1.5"/><path d="M6.5 8v4.5H14M6.5 12.5V19H14"/>')],
        ['code', 'codeStudio', 'railCode', R('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16"/>')],
        ['scanner', 'scanner', 'railScan', R('<circle cx="11" cy="11" r="7"/><path d="M11 7v4l3 2M20 20l-3.5-3.5"/>')],
        ['alerts', 'alerts', 'railAlerts', R('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>')],
        ['accounts', 'accounts', 'railAcc', R('<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.5" fill="currentColor"/>')],
      ];
      for (const [k, l, short, ic] of RAIL) {
        rail.append(h('button.rail-btn' + (cur === k ? '.on' : '') + (cur === k && pinned ? '.pin' : ''), { title: tr(l) + ' — ' + tr('dblPin'), onclick: () => onRail(k, false), ondblclick: () => onRail(k, true) }, ic, h('span.rail-lb', null, tr(short))));
      }
      rail.append(h('span.flex'), h('button.rail-btn' + (botOpen ? '.on' : '') + (botOpen && botPinned ? '.pin' : ''), { title: tr('trading') + ' — ' + tr('dblPin'), onclick: () => onBottom(false), ondblclick: () => onBottom(true) }, R('<path d="M7 4v16M7 4L4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3"/>'), h('span.rail-lb', null, tr('railTrade'))));
      apply();
    };
    // close the floating watchlist after picking a symbol (unless pinned)
    TDS.bus.on('symbolPicked', () => { if (!pinned && cur === 'watchlist') { cur = null; draw(); } });
    TDS.bus.on('aiRan', () => { if (!pinned && cur === 'ai') setTimeout(() => { cur = null; draw(); }, 350); });
    // click on the chart closes floating drawers
    document.getElementById('grid').addEventListener('mousedown', () => {
      let ch = false;
      if (cur && !pinned) { cur = null; ch = true; }
      if (botOpen && !botPinned) { botOpen = false; ch = true; }
      if (ch) draw();
    });
    TDS.i18n.onChange(() => { TDS.watchlist.build(); draw(); });
    TDS.sidebar = { open: (k) => { cur = k; draw(); }, pin: (k) => { cur = k; pinned = true; draw(); }, openBottom: () => { botOpen = true; draw(); } };
    draw();
  }

  // ---------------- resizers ----------------
  function makeResizer(handle, getSize, setSize, axis, invert) {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      const start = axis === 'x' ? e.clientX : e.clientY; const s0 = getSize();
      const move = (ev) => { const d = (axis === 'x' ? ev.clientX : ev.clientY) - start; setSize(s0 + (invert ? -d : d)); };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
  }

  // ---------------- keyboard ----------------
  function keys() {
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.querySelector('.modal-back')) return;
      const v = TDS.activeView;
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd' || e.code === 'Equal')) { const c = store.get('pageZoom', 1); setZoom(ZOOMS.find((z) => z > c + 0.001) || 1.5); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === '-' || e.code === 'NumpadSubtract' || e.code === 'Minus')) { const c = store.get('pageZoom', 1); setZoom([...ZOOMS].reverse().find((z) => z < c - 0.001) || 0.1); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) { setZoom(1); e.preventDefault(); return; }
      const code = e.code || ''; const latin = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^(Digit|Numpad)[0-9]$/.test(code) ? code.slice(-1) : null;
      if ((e.ctrlKey || e.metaKey) && (latin === 'Z' || e.key.toLowerCase() === 'z')) { if (v) (e.shiftKey ? v.redo() : v.undo()); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && (latin === 'Y' || e.key.toLowerCase() === 'y')) { v && v.redo(); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && latin === 'C' && v && v.draw.sel) { const it = v.draw.items.find((x) => x.id === v.draw.sel); if (it) { TDS._drawClipboard = JSON.parse(JSON.stringify(it)); toast(tr('copied'), 'ok', 900); } e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && latin === 'V' && v && TDS._drawClipboard) { const c = JSON.parse(JSON.stringify(TDS._drawClipboard)); c.id = TDS.uid(); c.pts = c.pts.map((q) => ({ t: q.t + v.step * 3, p: q.p })); v.draw.snapshot(); v.draw.items.push(c); v.draw.sel = c.id; v.draw.save(); v.draw.render(); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && (latin === 'S' || e.key.toLowerCase() === 's')) { TDS.workspace.quickSave(); e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && (latin === 'K' || e.key.toLowerCase() === 'k')) { TDS.ui.symbolSearch(v); e.preventDefault(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (v && v.selInd === '__vol') { v.setVolume(false); return; } if (v && v.selInd) { v.removeIndicator(v.selInd); return; } v && v.draw.removeSelected(); return; }
      if (e.key === 'Escape') { if (v && v.selInd) v.selectIndicator(null); if (v) { v.draw.temp = null; v.draw.hoverPt = null; v.draw.render(); } TDS.toolbar.set('cursor'); return; }
      if (e.altKey && e.key.toLowerCase() === 't') { TDS.toolbar.set('trend'); e.preventDefault(); return; }
      if (e.altKey && e.key.toLowerCase() === 'h') { TDS.toolbar.set('hline'); e.preventDefault(); return; }
      if (e.altKey && e.key.toLowerCase() === 'f') { TDS.toolbar.set('fib'); e.preventDefault(); return; }
      if (e.altKey && e.key.toLowerCase() === 'a') { TDS.alerts.dialog(); e.preventDefault(); return; }
      if (e.key === '/' ) { TDS.ui.indicatorsDialog(v); e.preventDefault(); return; }
      // TradingView-style: start typing a symbol or a timeframe number
      // works with any keyboard layout (Arabic too): use the physical key
      if (latin && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (/^[0-9]$/.test(latin)) quickTf(latin);
        else { const m = TDS.ui.symbolSearch(v); const inp = m.box.querySelector('input'); inp.value = latin; inp.dispatchEvent(new Event('input')); setTimeout(() => { inp.focus(); inp.setSelectionRange(1, 1); }, 0); }
        e.preventDefault();
      }
    });
  }
  function quickTf(first) {
    const v = TDS.activeView; if (!v) return;
    const inp = h('input.inp.big', { value: first });
    const m = TDS.modal({ title: tr('timeframes'), width: 300, body: h('div', null, inp, h('div.muted.small', null, '5 = 5m · 60 = 1h · 30s · 1D · 1W')) });
    inp.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      let val = inp.value.trim();
      if (/^\d+$/.test(val)) { const n = +val; val = n % 60 === 0 && n >= 60 ? n / 60 + 'h' : n + 'm'; }
      else val = val.replace(/^(\d+)([dwDW])$/, (_, n, u) => n + u.toUpperCase()).replace(/^(\d+)H$/, '$1h').replace(/^(\d+)S$/, '$1s');
      if (/^\d+[smhDWM]$/.test(val)) v.setInterval(val);
      m.close();
    });
  }

  // ---------------- boot ----------------
  async function boot() {
    try { const z = store.get('pageZoom', 1); if (z !== 1) window.tds.zoom.set(z); } catch {}
    TDS.i18n.apply();
    // Start fetching the ~940 KB strategy library right away so it downloads
    // while the shell and the vault refresh run; it is awaited below, BEFORE
    // the Workspace restores charts, so a saved strategy can never render
    // against an undefined TDS.STRATS.
    const stratsP = TDS.strats.boot();
    const app = $('#app');
    const header = h('header#header');
    const tabs = h('div#tabs');
    const left = h('nav#toolbar');
    const grid = h('div#grid.grid');
    const bottom = h('section#bottom');
    const bottomResize = h('div.resize-y');
    const side = h('aside#side');
    const sideResize = h('div.resize-x');
    const rail = h('div#rail');
    const center = h('main#center', null, tabs, grid, bottomResize, bottom);
    app.append(header, h('div#body', null, left, center, sideResize, side, rail));

    const sideW = store.get('sideW', 320); document.documentElement.style.setProperty('--side-w', sideW + 'px');
    const botH = store.get('bottomH', 240); document.documentElement.style.setProperty('--bottom-h', botH + 'px');
    makeResizer(sideResize, () => side.getBoundingClientRect().width, (w) => { w = TDS.clamp(w, 220, 640); document.documentElement.style.setProperty('--side-w', w + 'px'); store.set('sideW', w); }, 'x', document.documentElement.dir !== 'rtl');
    makeResizer(bottomResize, () => bottom.getBoundingClientRect().height, (hh) => { hh = TDS.clamp(hh, 120, 600); document.documentElement.style.setProperty('--bottom-h', hh + 'px'); store.set('bottomH', hh); }, 'y', true);

    if (TDS.settings.get().proxy) ipc(window.tds.net.setProxy(TDS.settings.get().proxy)).catch(() => {});
    await TDS.trading.refreshVault();
    const al = store.get('autoLock'); if (al != null) ipc(window.tds.vault.setAutoLock(al)).catch(() => {});
    await stratsP;
    TDS.workspace = new TDS.Workspace(tabs, grid);
    TDS.toolbar = new Toolbar(left);
    buildHeader(header);
    TDS.workspace.renderTabs();
    TDS.workspace.mount();
    buildSidebar(side, rail, bottom);
    TDS.tradePanel = new TDS.trading.TradePanel(bottom);
    keys();
    TDS.i18n.onChange(() => { TDS.workspace.renderTabs(); TDS.toolbar.draw(); TDS.workspace.views.forEach((v) => v.renderLegend()); });
    window.addEventListener('beforeunload', () => TDS.workspace.saveNow());
    setInterval(() => TDS.workspace.saveNow(), 30000);
    // warm the symbol lists in the background so search is instant
    setTimeout(() => { for (const ex of ['BINANCE', 'OKX']) TDS.data.loadSymbols(ex).catch(() => {}); }, 1500);
    // timezone clock in each chart's bottom corner
    const tick = () => {
      const st = TDS.settings.get(); const off = TDS.settings.tzOffset(); const d = new Date(Date.now() + off * 1000);
      const txt = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} (${TDS.settings.tzLabel().short})`;
      for (const el of document.querySelectorAll('.tz-clock')) {
        el.textContent = txt;
        const left = st.scalePos === 'left';
        el.style.right = left ? '' : '4px'; el.style.left = left ? '4px' : '';
        el.title = TDS.settings.tzLabel().gmt + ' ' + TDS.settings.tzLabel().name;
        const sb = el.parentNode && el.parentNode.querySelector('.scale-btns');
        if (sb) { const w = el.offsetWidth + 10; sb.style.right = left ? '' : w + 'px'; sb.style.left = left ? w + 'px' : ''; }
      }
    };
    tick(); setInterval(tick, 1000);
  }

  window.addEventListener('DOMContentLoaded', () => boot().catch((e) => { console.error(e); document.body.append(h('pre.fatal', null, String(e.stack || e))); }));
})();
