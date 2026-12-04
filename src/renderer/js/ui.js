'use strict';
(function () {
  const { h, t: tr, modal, toast, store, menuAt, uid, debounce } = TDS;

  // ---------------- symbol search ----------------
  function symbolSearch(view, onPick) {
    const input = h('input.inp.big', { placeholder: tr('search'), spellcheck: false, dir: 'ltr' });
    // symbols are Latin: map the physical key so an Arabic keyboard layout still types A–Z / 0–9
    input.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const c = e.code || ''; const ch = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^(Digit|Numpad)[0-9]$/.test(c) ? c.slice(-1) : null;
      if (!ch || ch === e.key.toUpperCase()) return;
      e.preventDefault(); const a = input.selectionStart, b = input.selectionEnd;
      input.value = input.value.slice(0, a) + ch + input.value.slice(b); input.setSelectionRange(a + 1, a + 1); input.dispatchEvent(new Event('input'));
    });
    const filters = ['ALL', 'FX', 'STOCK', 'BINANCE', 'OKX', 'MT5', 'OANDA', ...TDS.data.OTHER];
    let filter = store.get('searchFilter', 'ALL');
    const chips = h('div.chips');
    const list = h('div.search-list');
    let results = [], idx = 0;
    const drawChips = () => { chips.textContent = ''; for (const f of filters) chips.append(h('button.chip' + (f === filter ? '.on' : ''), { onclick: () => { filter = f; store.set('searchFilter', f); drawChips(); run(); } }, f === 'ALL' ? tr('all') : f)); };
    const pick = (r) => {
      m.close();
      if (onPick) onPick(r.full); else (view || TDS.activeView).setSymbol(r.full);
      TDS.bus.emit('symbolPicked', r.full);
    };
    const drawList = () => {
      list.textContent = '';
      results.slice(0, 200).forEach((r, i) => list.append(h('div.search-row' + (i === idx ? '.on' : ''), { onclick: () => pick(r), onmouseenter: () => { idx = i; } },
        h('b', null, r.sym), h('span.muted', null, r.desc), h('span.flex'), r.src ? h('span.src-badge.s-' + r.src.toLowerCase(), null, r.src) : null, h('span.ex-badge', null, r.ex),
        h('button.icon-btn.sm', { title: tr('addToWatchlist'), onclick: (e) => { e.stopPropagation(); if (TDS.watchlist.add(r.full)) toast('＋ ' + r.full, 'ok'); } }, '＋'))));
      if (!results.length) list.append(h('div.empty', null, tr('noData')));
    };
    const run = debounce(async () => {
      const q = input.value.trim();
      // direct "EX:SYM" entry always allowed
      results = await TDS.data.searchAll(q.includes(':') ? q.split(':')[1] : q, q.includes(':') ? q.split(':')[0].toUpperCase() : filter);
      if (q.includes(':') && !results.find((r) => r.full === q.toUpperCase())) { const n = TDS.watchlistUtil.normalize(q); if (n) results.unshift({ full: n, ...TDS.data.parse(n), desc: '' }); }
      idx = 0; drawList();
    }, 150);
    input.addEventListener('input', run);
    const offSyms = TDS.data.onSymbols && TDS.data.onSymbols(() => { if (document.body.contains(input)) run(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { idx = Math.min(results.length - 1, idx + 1); drawList(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); drawList(); e.preventDefault(); }
      else if (e.key === 'Enter' && results[idx]) pick(results[idx]);
    });
    const m = modal({ title: tr('symbolSearch'), width: 640, body: h('div', null, input, chips, list), cls: 'search-modal' });
    drawChips(); run();
    return m;
  }

  // ---------------- timeframe menu ----------------
  function tfMenu(anchor, view) {
    const favs = store.get('tfFavs', ['5m', '15m', '1h', '4h', '1D']);
    const toggleFav = (tf) => { const f = store.get('tfFavs', ['5m', '15m', '1h', '4h', '1D']); const i = f.indexOf(tf); if (i >= 0) f.splice(i, 1); else f.push(tf); store.set('tfFavs', f.sort((a, b) => TDS.tfSeconds(a) - TDS.tfSeconds(b))); const r = anchor.getBoundingClientRect(); const savedAnchor = { getBoundingClientRect: () => (anchor.isConnected ? anchor.getBoundingClientRect() : r) }; TDS.bus.emit('activeView', view); setTimeout(() => { const m = document.querySelector('.menu'); const sc = m ? m.scrollTop : 0; tfMenu(savedAnchor, view); const m2 = document.querySelector('.menu'); if (m2) m2.scrollTop = sc; }, 0); };
    const item = (tf) => ({
      label: TDS.tfLabel(tf), active: view.state.interval === tf,
      onClick: () => view.setInterval(tf),
      actions: [{ icon: favs.includes(tf) ? '★' : '☆', title: tr('favorite'), onClick: () => toggleFav(tf) }],
    });
    const custom = store.get('tfCustom', []);
    menuAt(anchor, [
      { header: tr('seconds') }, ...['1s', '5s', '10s', '15s', '30s'].map(item),
      { header: tr('minutes') }, ...['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'].map(item),
      { header: tr('hours') }, ...['1h', '2h', '3h', '4h', '6h', '8h', '12h'].map(item),
      { header: tr('days') }, ...['1D', '2D', '3D', '1W', '1M', '3M'].map(item),
      ...(custom.length ? ['-', ...custom.map(item)] : []),
      '-',
      { label: tr('customTf'), icon: '＋', onClick: async () => { const v = await TDS.prompt(tr('customTf'), '20s'); if (v && /^\d+[smhDWM]$/.test(v)) { if (!custom.includes(v)) { custom.push(v); store.set('tfCustom', custom); } view.setInterval(v); } else if (v) toast('✕ ' + v, 'error'); } },
    ]);
    const mm = document.querySelector('.menu'); if (mm) mm.classList.add('tool-menu', 'tf-menu');
  }

  // ---------------- chart type menu ----------------
  const TS = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">${d}</svg>`;
  const TYPE_SVG = {
    candles: TS('<path d="M7 4v16M17 3v18"/><rect x="5" y="8" width="4" height="8" fill="currentColor"/><rect x="15" y="6" width="4" height="10"/>'),
    hollow: TS('<path d="M7 4v16M17 3v18"/><rect x="5" y="8" width="4" height="8"/><rect x="15" y="6" width="4" height="10"/>'),
    bars: TS('<path d="M8 4v16M5 8h3M8 15h3M16 3v18M13 6h3M16 17h3"/>'),
    heikin: TS('<path d="M6 6v12M12 4v14M18 7v13"/><rect x="4.5" y="9" width="3" height="6" fill="currentColor"/><rect x="10.5" y="7" width="3" height="7" fill="currentColor" fill-opacity=".5"/><rect x="16.5" y="10" width="3" height="7"/>'),
    line: TS('<path d="M3 17l5-6 4 3 4-7 5 5"/>'),
    area: TS('<path d="M3 17l5-6 4 3 4-7 5 5v8H3z" fill="currentColor" fill-opacity=".25"/>'),
    baseline: TS('<path d="M3 12h18" stroke-dasharray="2 2"/><path d="M3 15l5-7 4 6 4-9 5 6"/>'),
    columns: TS('<path d="M5 20v-6M10 20V8M15 20v-9M20 20V5" stroke-width="3"/>'),
  };
  const typeIcon = (k) => { const s = document.createElement('span'); s.className = 'tool-ic'; s.innerHTML = TYPE_SVG[k] || ''; return s; };
  const TYPE_ICONS = new Proxy({}, { get: (_, k) => typeIcon(k) });
  const typeFavs = () => TDS.store.get('typeFavs', ['candles', 'heikin']);
  function typeMenu(anchor, view) {
    const favs = typeFavs();
    menuAt(anchor, TDS.CHART_TYPES.map((k) => ({ label: tr(k === 'heikin' ? 'heikin' : k), icon: typeIcon(k), active: view.state.type === k,
      onClick: () => { view.setType(k); TDS.bus.emit('activeView', view); },
      actions: [{ icon: favs.includes(k) ? '★' : '☆', title: tr('favorite'), onClick: () => { const f = typeFavs(); const i = f.indexOf(k); i >= 0 ? f.splice(i, 1) : f.push(k); TDS.store.set('typeFavs', f); const r = anchor.getBoundingClientRect(); const savedAnchor = { getBoundingClientRect: () => (anchor.isConnected ? anchor.getBoundingClientRect() : r) }; TDS.bus.emit('activeView', view); setTimeout(() => typeMenu(savedAnchor, view), 0); } }] })));
    const m = document.querySelector('.menu'); if (m) m.classList.add('tool-menu');
  }

  // ---------------- indicators dialog ----------------
  function indicatorsDialog(view) {
    view = view || TDS.activeView;
    const search = h('input.inp', { placeholder: tr('search') });
    const side = h('div.ind-side');
    const list = h('div.ind-list');
    let tab = 'builtin';
    const lang = TDS.i18n.lang;
    const draw = () => {
      side.textContent = '';
      for (const [k, l] of [['builtin', tr('builtIn')], ['strategies', tr('strategiesTab') + ' (' + TDS.strats.count() + ')'], ['mine', tr('myScripts')]]) side.append(h('div.ind-tab' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; draw(); } }, l));
      side.append(h('button.btn.sm.primary', { onclick: () => { m.close(); editor(view); } }, '＋ ' + tr('newScript')));
      list.textContent = '';
      const q = search.value.trim().toLowerCase();
      search.style.display = tab === 'strategies' ? 'none' : '';
      if (typeof m !== 'undefined' && m.box) m.box.style.width = tab === 'strategies' ? 'min(1180px, 94vw)' : '680px';
      if (tab === 'strategies') {
        // The ~940 KB library is loaded on demand; render a placeholder until it
        // arrives rather than showing an empty list as if there were no strategies.
        if (!TDS.strats.have()) {
          list.append(h('div.ind-row.muted', null, tr('loading')));
          TDS.strats.ensure().then(draw).catch(() => {
            list.textContent = '';
            list.append(h('div.ind-row', null, '⚠ ' + tr('error')));
          });
          return;
        }
        list.append(TDS.strategies.browser(view, () => m.close())); return;
      }
      if (tab === 'builtin') {
        for (const d of TDS.indicators.BUILTIN) {
          const name = lang === 'ar' ? `${d.name} — ${d.ar}` : d.name;
          if (q && !name.toLowerCase().includes(q)) continue;
          list.append(h('div.ind-row', { onclick: () => { view.addIndicator({ kind: 'builtin', defId: d.id, values: {} }); toast('＋ ' + d.name, 'ok', 1500); } }, h('span', null, name), h('span.muted.small', null, d.overlay ? '' : '▭')));
        }
      } else {
        for (const s of TDS.indicators.scripts.list()) {
          if (q && !s.name.toLowerCase().includes(q)) continue;
          list.append(h('div.ind-row', { onclick: () => { view.addIndicator({ kind: 'script', scriptId: s.id, values: {} }); toast('＋ ' + s.name, 'ok', 1500); } },
            h('span', null, s.name), h('span.flex'),
            h('button.icon-btn.sm', { title: tr('editor'), onclick: (e) => { e.stopPropagation(); m.close(); editor(view, s); } }, '✎')));
        }
      }
    };
    search.addEventListener('input', draw);
    const m = modal({ title: tr('indicators'), width: 680, body: h('div', null, search, h('div.ind-wrap', null, side, list)), cls: 'ind-modal' });
    draw();
  }

  // ---------------- indicator editor ----------------
  function editor(view, script) {
    view = view || TDS.activeView;
    const s = script ? { ...script } : { id: 'u-' + uid(), name: 'My indicator', code: `indicator({ name: 'My indicator', overlay: true });\nconst len = input('Length', 20);\nplot('SMA', ta.sma(close, len), { color: '#f0b90b', width: 2 });\n` };
    const name = h('input.inp', { value: s.name });
    const code = h('textarea.code', { spellcheck: false, value: s.code });
    code.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); const p = code.selectionStart; code.value = code.value.slice(0, p) + '  ' + code.value.slice(code.selectionEnd); code.selectionStart = code.selectionEnd = p + 2; } });
    const out = h('div.code-out');
    const help = h('details.help', null, h('summary', null, '?'), h('pre', null,
`${tr('scriptHelp')}

indicator({ name, overlay: true|false })
input(name, default, {options:[...]})          → value
plot(title, series, {color, width, type:'line'|'histogram'|'area'|'step', pane:'overlay'|'own'})
hist(title, series, {color})
hline(price, {color, title})
marker(i, {position:'aboveBar'|'belowBar', shape:'arrowUp'|'arrowDown'|'circle'|'square', color, text})
box(i1, top, i2, bottom, {color, border, text})   // zones e.g. FVG
ta.sma ema wma hma rma rsi macd bb stoch atr vwap cci obv dmi supertrend ichimoku
ta.highest lowest stdev change crossover crossunder
n = number of bars, bars[i] = {time, open, high, low, close, volume}`));
    const test = async () => {
      out.textContent = tr('loading');
      const r = await TDS.indicators.runScript(code.value, view.bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })), {});
      out.textContent = r.error ? '⚠ ' + r.error : `✓ ${r.plots.length} plots · ${r.markers.length} markers · ${r.boxes.length} boxes · ${r.inputs.length} inputs`;
      out.className = 'code-out ' + (r.error ? 'bad' : 'good');
      return !r.error;
    };
    const saveIt = () => { s.name = name.value.trim() || 'Script'; s.code = code.value; TDS.indicators.scripts.upsert(s); return s; };
    modal({
      title: tr('editor'), width: 820, cls: 'editor-modal',
      body: h('div.editor', null, h('label.row', null, h('span', null, tr('scriptName')), name), code, h('div.ed-bar', null, h('button.btn.sm', { onclick: test }, '▶ Test'), help), out),
      buttons: [
        script ? { label: tr('deleteScript'), danger: true, onClick: async () => { if (await TDS.confirmBox(s.name, { danger: true })) { TDS.indicators.scripts.remove(s.id); view.state.indicators.filter((i) => i.scriptId === s.id).forEach((i) => view.removeIndicator(i.id)); } else return false; } } : null,
        { label: tr('save'), onClick: () => { saveIt(); toast(tr('saved'), 'ok'); } },
        { label: tr('run'), primary: true, onClick: async () => { if (!(await test())) return false; const sv = saveIt(); const ex = view.state.indicators.find((i) => i.scriptId === sv.id); if (ex) view.computeIndicators(); else view.addIndicator({ kind: 'script', scriptId: sv.id, values: {} }); } },
      ].filter(Boolean),
    });
  }

  // ---------------- indicator settings ----------------
  function indicatorSettings(view, inst) {
    const r = view.indResults.get(inst.id) || {};
    let inputs = [];
    if (inst.kind === 'builtin') inputs = (TDS.indicators.BUILTIN.find((d) => d.id === inst.defId) || {}).inputs || [];
    else inputs = r.inputs || [];
    const vals = { ...(inst.values || {}) };
    const fields = {};
    const body = h('div.form');
    body.append(h('div.sub', null, tr('inputs')));
    for (const i of inputs) {
      const v = vals[i.key] ?? i.def;
      let el;
      if (i.type === 'bool') el = h('input', { type: 'checkbox', checked: !!v });
      else if (i.type === 'select' || i.options) el = h('select.inp', null, (i.options || []).map((o) => h('option', { value: o, selected: o === v }, o)));
      else if (i.type === 'color') el = h('input', { type: 'color', value: v });
      else el = h('input.inp', { type: i.type === 'text' ? 'text' : 'number', step: i.type === 'float' ? 'any' : 1, value: v });
      fields[i.key] = { el, i };
      body.append(h('label.row', null, h('span', null, i.label || i.key), el));
    }
    body.append(h('div.sub', null, tr('style')));
    const colorEls = [];
    (r.plots || []).forEach((p, k) => {
      const c = h('input', { type: 'color', value: TDS.colorUtil.toHex((inst.colors && inst.colors[k]) || p.color || '#2962ff') });
      colorEls.push(c);
      body.append(h('label.row', null, h('span', null, p.title), c));
    });
    modal({
      title: TDS.indName(inst), width: 420, body,
      buttons: [{ label: tr('resetDefault'), onClick: () => { view.updateIndicator(inst.id, { values: {}, colors: null }); } }, { label: tr('cancel') }, {
        label: tr('ok'), primary: true, onClick: () => {
          const nv = {};
          for (const [k, { el, i }] of Object.entries(fields)) nv[k] = i.type === 'bool' ? el.checked : (i.type === 'int' ? parseInt(el.value, 10) : i.type === 'float' ? parseFloat(el.value) : el.value);
          view.updateIndicator(inst.id, { values: nv, colors: colorEls.length ? colorEls.map((c) => c.value) : inst.colors });
        },
      }],
    });
  }

  // ---------------- chart settings ----------------
  function chartSettings() {
    const s0 = { ...TDS.settings.get() };
    const s = { ...s0 };
    const tabs = [['symbol', tr('tabSymbol')], ['status', tr('tabStatus')], ['scales', tr('tabScales')], ['appearance', tr('tabAppearance')], ['trading', tr('tabTrading')], ['telegram', '✈ ' + tr('telegram')], ['network', tr('tabNetwork')]];
    let tab = 'symbol';
    const nav = h('div.set-nav'); const pane = h('div.set-pane');
    const live = () => TDS.settings.set({ ...s });
    const color = (k) => { const el = h('input', { type: 'color', value: TDS.colorUtil.toHex(s[k]) }); el.addEventListener('input', () => { s[k] = el.value; live(); }); return el; };
    const check = (k, label) => { const el = h('input', { type: 'checkbox', checked: !!s[k] }); el.addEventListener('change', () => { s[k] = el.checked; if (k === 'logScale' && el.checked) s.percentScale = false; if (k === 'percentScale' && el.checked) s.logScale = false; live(); draw(); }); return h('label.row', null, h('span', null, label), el); };
    const num = (k, label, min, max, step = 1) => { const el = h('input.inp.sm', { type: 'number', value: s[k], min, max, step }); el.addEventListener('change', () => { s[k] = +el.value; live(); }); return h('label.row', null, h('span', null, label), el); };
    const sel = (k, label, opts) => { const el = h('select.inp.sm', null, opts.map(([v, l]) => h('option', { value: v, selected: String(s[k]) === String(v) }, l))); el.addEventListener('change', () => { s[k] = isNaN(+el.value) || el.value === '' ? el.value : (typeof s0[k] === 'number' ? +el.value : el.value); if (k === 'theme') Object.assign(s, s.theme === 'light' ? TDS.settings.LIGHT : TDS.settings.DARK); live(); draw(); }); return h('label.row', null, h('span', null, label), el); };
    const draw = () => {
      nav.textContent = ''; pane.textContent = '';
      for (const [k, l] of tabs) nav.append(h('div.set-tab' + (k === tab ? '.on' : ''), { onclick: () => { tab = k; draw(); } }, l));
      if (tab === 'symbol') {
        pane.append(
          h('div.sub', null, tr('candles')),
          h('div.row3', null, h('span'), h('span.muted', null, tr('up')), h('span.muted', null, tr('down'))),
          h('div.row3', null, check('body', tr('body')), color('upColor'), color('downColor')),
          h('div.row3', null, check('borders', tr('borders')), color('borderUp'), color('borderDown')),
          h('div.row3', null, check('wick', tr('wick')), color('wickUp'), color('wickDown')),
          check('colorBarsPrev', tr('colorBars')),
          sel('precision', tr('precision'), [['auto', tr('default')], ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), String(n)])]),
          h('label.row', null, h('span', null, tr('timezone')), h('button.btn.sm', { onclick: () => tzPicker(() => { Object.assign(s, { timezone: TDS.settings.get().timezone }); draw(); }) }, (() => { const l = TDS.settings.tzLabel(s.timezone); return `(${l.gmt}) ${l.name}`; })())));
      } else if (tab === 'status') {
        pane.append(check('showSymbol', tr('showSymbol')), check('showOHLC', tr('showOHLC')), check('showChange', tr('showChange')), check('showVolume', tr('showVolume')), check('volumeOverlay', tr('showVolume') + ' (overlay)'), check('showIndTitles', tr('showIndTitles')), check('showIndValues', tr('showIndValues')));
      } else if (tab === 'scales') {
        pane.append(check('lastPriceLine', tr('lastPriceLine')), check('priceLabel', tr('priceLabel')), check('countdown', tr('countdown')), check('logScale', tr('logScale')), check('percentScale', tr('percentScale')), check('autoScale', tr('autoScale')),
          sel('scalePos', tr('scalePosition'), [['right', tr('right')], ['left', tr('left')]]),
          num('marginTop', tr('marginTop'), 0, 40), num('marginBottom', tr('marginBottom'), 0, 40), num('rightOffset', tr('rightOffset'), 0, 100));
      } else if (tab === 'appearance') {
        pane.append(
          sel('theme', tr('theme'), [['dark', tr('dark')], ['light', tr('light')]]),
          sel('bgType', tr('background'), [['solid', tr('solid')], ['gradient', tr('gradient')]]),
          h('label.row', null, h('span', null, tr('background')), color('bg'), s.bgType === 'gradient' ? color('bg2') : null),
          check('gridV', tr('gridV')), check('gridH', tr('gridH')), h('label.row', null, h('span', null, 'Grid'), color('gridColor')),
          sel('crosshairMode', tr('crosshair'), [[0, 'Normal'], [1, tr('magnet')], [3, 'Magnet OHLC'], [2, '—']]),
          h('label.row', null, h('span', null, tr('crosshairColor')), color('crosshairColor')),
          h('label.row', null, h('span', null, tr('textColor')), color('textColor')),
                    check('watermark', tr('watermark')), num('watermarkOpacity', tr('watermarkOpacity'), 0.01, 0.5, 0.01),
          h('div.sub', null, tr('sizes')),
          num('fontSize', tr('scaleFont'), 8, 20),
          num('legendFontSize', tr('legendFont'), 9, 18),
          sel('tbarZoom', tr('tradeBtnSize'), [[0.6, tr('sizeXS')], [0.75, tr('sizeS')], [0.9, tr('sizeM')], [1, tr('sizeL')], [1.15, tr('sizeXL')]]));
      } else if (tab === 'telegram') {
        TDS.telegram.render(pane);
      } else if (tab === 'network') {
        const inp = h('input.inp', { value: s.proxy || '', placeholder: 'socks5://127.0.0.1:1080', spellcheck: false });
        const out = h('div.form');
        const apply = async () => { try { await TDS.ipc(window.tds.net.setProxy(inp.value.trim())); s.proxy = inp.value.trim(); live(); return true; } catch (e) { toast(e.message, 'error'); return false; } };
        const test = async () => {
          if (!(await apply())) return;
          out.textContent = tr('loading');
          const targets = [['Binance', 'https://api.binance.com/api/v3/time'], ['OKX', 'https://www.okx.com/api/v5/public/time'], ['OKX (AWS)', 'https://aws.okx.com/api/v5/public/time'], ['OANDA', 'https://api-fxpractice.oanda.com/v3/accounts'], ['Bybit', 'https://api.bybit.com/v5/market/time']];
          const res = await Promise.all(targets.map(([n, u]) => TDS.ipc(window.tds.net.test(u)).then((r) => [n, r]).catch((e) => [n, { ok: false, error: e.message }])));
          out.textContent = '';
          for (const [n, r] of res) out.append(h('div.row', null, h('span', null, n), h('b.' + (r.status && (r.status < 500) && r.status !== 403 && r.status !== 451 ? 'up' : 'down'), null, (r.status && r.status < 500 && r.status !== 403 && r.status !== 451 ? '✓ ' + tr('reachable') : '✕ ' + tr('unreachable')) + (r.ms ? `  ${r.ms}ms` : '') + (r.status ? `  (HTTP ${r.status})` : r.error ? `  (${String(r.error).slice(0, 40)})` : ''))));
        };
        inp.addEventListener('change', apply);
        pane.append(h('div.note', null, tr('proxyHelp')), h('label.row', null, h('span', null, tr('proxy')), inp), h('button.btn.sm.primary', { onclick: test }, tr('testConn')), out);
      } else if (tab === 'trading') {
        pane.append(check('oneClick', tr('oneClick')), check('showPositions', tr('showPositions')), check('showOrders', tr('showOrders')), check('confirmOrders', tr('confirmOrders')), check('sound', tr('soundOn')),
          (() => { const el = h('input', { type: 'range', min: 0, max: 100, step: 5, value: s.soundVolume ?? 40 }); const v = h('span.muted', null, (s.soundVolume ?? 40) + '%'); el.addEventListener('input', () => { s.soundVolume = +el.value; v.textContent = el.value + '%'; live(); }); el.addEventListener('change', () => TDS.beep(988, 160)); return h('label.row', null, h('span', null, tr('soundVolume')), h('span.row-inline', null, el, v)); })(),
          sel('tbarZoom', tr('tradeBtnSize'), [[0.6, tr('sizeXS')], [0.75, tr('sizeS')], [0.9, tr('sizeM')], [1, tr('sizeL')], [1.15, tr('sizeXL')]]));
      }
    };
    draw();
    const tmplSel = () => {
      const t = TDS.settings.templates();
      return h('div.set-tmpl', null,
        h('button.btn.sm', { onclick: async () => { const n = await TDS.prompt(tr('saveTemplate')); if (n) { TDS.settings.saveTemplate(n); toast(tr('saved'), 'ok'); } } }, '💾 ' + tr('saveTemplate')),
        h('button.btn.sm', { onclick: (e) => menuAt(e.currentTarget, Object.keys(t).length ? Object.keys(t).map((n) => ({ label: n, onClick: () => { TDS.settings.applyTemplate(n); Object.assign(s, TDS.settings.get()); draw(); } })) : [{ label: '—' }]) }, '📂 ' + tr('applyTemplate')));
    };
    modal({
      title: tr('chartSettings'), width: 640, cls: 'settings-modal',
      body: h('div.settings', null, nav, pane, tmplSel()),
      buttons: [
        { label: tr('resetDefault'), onClick: () => { TDS.settings.reset(); } },
        { label: tr('cancel'), onClick: () => { TDS.settings.set(s0); } },
        { label: tr('ok'), primary: true },
      ],
    });
  }

  // ---------------- timezone ----------------
  function setTz(id) { TDS.settings.set({ timezone: id }); TDS.toast(tr('timezone') + ': ' + TDS.settings.tzLabel(id).gmt + ' ' + TDS.settings.tzLabel(id).name, 'ok', 1600); }
  function tzMenu(anchor) {
    const cur = TDS.settings.get().timezone;
    const item = (id, label) => { const l = TDS.settings.tzLabel(id); return { label: `(${l.gmt}) ${label || l.name}`, active: cur === id, onClick: () => setTz(id) }; };
    const items = [{ header: tr('timezone') }, item('local', tr('localTime') + ' — ' + TDS.settings.tzLabel('local').name), item('utc', 'UTC (GMT)'), '-'];
    for (const [id, name] of TDS.settings.POPULAR_TZ.map((x) => [x[0], x[1]]).sort((a, b) => TDS.settings.tzOffset(a[0]) - TDS.settings.tzOffset(b[0]))) items.push(item(id, name));
    items.push('-', { label: tr('allTimezones') + '…', icon: '🌐', onClick: () => tzPicker() });
    const r = anchor.getBoundingClientRect();
    const close = TDS.menu(r.left, r.top - 8, items);
    const m = document.querySelector('.menu'); if (m) { m.classList.add('tall'); const mr = m.getBoundingClientRect(); m.style.top = Math.max(6, r.top - mr.height - 4) + 'px'; m.style.left = Math.max(6, Math.min(r.right - mr.width, innerWidth - mr.width - 6)) + 'px'; }
    return close;
  }
  function tzPicker(after) {
    const zones = TDS.settings.allZones();
    const cur = TDS.settings.get().timezone;
    const q = h('input.inp', { placeholder: tr('searchCityOrGmt'), spellcheck: false });
    const list = h('div.tz-list');
    let close;
    const fill = () => {
      const f = q.value.trim().toLowerCase().replace(/\s+/g, '_');
      list.textContent = '';
      const rows = [{ id: 'local', name: tr('localTime') + ' — ' + TDS.settings.tzLabel('local').name }, { id: 'utc', name: 'UTC (GMT)' }, ...zones.map((z) => ({ id: z.id, name: z.id.replace(/_/g, ' ') }))];
      for (const r of rows) {
        const g = TDS.settings.tzLabel(r.id).gmt;
        if (f && !(r.id.toLowerCase().includes(f) || r.name.toLowerCase().includes(f.replace(/_/g, ' ')) || g.toLowerCase().includes(f) || g.replace(':00', '').toLowerCase().includes(f))) continue;
        list.append(h('div.tz-item' + (r.id === cur ? '.on' : ''), { onclick: () => { setTz(r.id); close && close(); after && after(); } }, h('span.g', null, g), h('span', null, r.name)));
      }
    };
    q.addEventListener('input', fill); fill();
    close = modal({ title: '🌐 ' + tr('timezone'), width: 460, body: h('div.tz-pick', null, h('div.note', null, tr('tzHelp')), q, list), buttons: [{ label: tr('close') }] }).close;
    setTimeout(() => { q.focus(); const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'center' }); }, 50);
  }

  function about() {
    modal({
      title: 'TradooS', width: 460,
      body: h('div.about', null, h('img', { src: 'img/logo.png' }), h('h2', null, 'TradooS'), h('div.muted', null, 'the Future is yours'),
        h('p.small', null, 'Version 1.7.5'),
        h('p.small.muted', null, tr('riskNote')),
        h('p.small.muted', null, 'Charts powered by TradingView Lightweight Charts™ (Apache 2.0) — ', h('a', { href: 'https://www.tradingview.com/', target: '_blank' }, 'tradingview.com'), '. Exchange connectivity via CCXT (MIT).')),
      buttons: [{ label: tr('ok'), primary: true }],
    });
  }

  TDS.ui = { symbolSearch, tfMenu, typeMenu, typeIcon, typeFavs, indicatorsDialog, editor, indicatorSettings, chartSettings, about, tzMenu, tzPicker, telegramDialog: (...a) => TDS.telegram.dialog(...a), TYPE_ICONS };
})();
