'use strict';
/* Drawing UI: floating toolbar for the selected drawing + full settings dialog
   (Style / Text / Coordinates / Visibility). Works for every tool in the catalogue. */
(function () {
  const { h, t: tr, store, toast, menuAt } = TDS;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const hexA = (c, a) => TDS.colorUtil.hexA(c, a);
  const toHex = (c) => TDS.colorUtil.toHex(c);
  const alphaOf = (c) => { const m = String(c || '').match(/rgba?\([^)]*?,\s*([\d.]+)\)$/); return m ? +m[1] : 1; };

  const FILL_TYPES = new Set(['rect', 'ellipse', 'circle', 'triangle', 'channel', 'rotatedRect', 'polyline', 'regression', 'flatTop', 'disjoint', 'pitchfork', 'schiff', 'modSchiff', 'insidePitchfork', 'gannBox', 'gannSquare', 'gannSquareFixed', 'xabcd', 'cypher', 'hs', 'arc', 'arrowMarker', 'fib', 'fibext']);
  const EXTEND_TYPES = new Set(['trend', 'channel', 'rect', 'regression', 'fibChannel']);
  const TEXT_TYPES = new Set(['text', 'note', 'callout', 'comment', 'priceNote', 'priceLabel', 'signpost', 'flag', 'pin', 'arrowUp', 'arrowDown', 'arrowMarker', 'trend', 'rect', 'fib', 'fibext']);
  const FIB_TYPES = new Set(['fib', 'fibext']);
  const LEVEL_TYPES = new Set(['fibChannel', 'fibTime', 'fibFan', 'fibCircles', 'fibArcs', 'fibWedge', 'gannBox']);
  const ALERT_TYPES = new Set(['trend', 'hline', 'hray', 'ray', 'extended']);
  const nameOf = (type) => (TDS.toolCatalog ? TDS.toolCatalog.nameOf(type) : type);

  // ---------- colour picker popover (palette + opacity) ----------
  const PALETTE = ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000',
    '#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63',
    '#fccbcd', '#ffe0b2', '#fff9c4', '#c8e6c9', '#ace5dc', '#b2ebf2', '#bbd9fb', '#d1c4e9', '#e1bee7', '#f8bbd0',
    '#f7525f', '#ffb74d', '#fff176', '#81c784', '#42bda8', '#4dd0e1', '#5b9cf6', '#9575cd', '#ba68c8', '#f06292',
    '#b22833', '#e65100', '#f57f17', '#1b5e20', '#056656', '#006064', '#0c3299', '#311b92', '#4a148c', '#880e4f',
    '#d4af37', '#f2d272', '#a8841c'];
  function colorPopover(anchor, value, onPick, withOpacity = true) {
    document.querySelectorAll('.cpop').forEach((x) => x.remove());
    let col = toHex(value), alpha = alphaOf(value);
    const pop = h('div.cpop');
    const emit = () => onPick(alpha >= 1 ? col : hexA(col, alpha));
    const grid = h('div.cpop-grid', null, ...PALETTE.map((c) => h('button.cpop-sw' + (c.toLowerCase() === col.toLowerCase() ? '.on' : ''), { style: { background: c }, title: c, onclick: () => { col = c; emit(); grid.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); grid.querySelector(`[title="${c}"]`).classList.add('on'); } })));
    const custom = h('input', { type: 'color', value: col }); custom.addEventListener('input', () => { col = custom.value; emit(); });
    const op = h('input', { type: 'range', min: 0, max: 100, value: Math.round(alpha * 100) }); const opv = h('span.muted.small', null, Math.round(alpha * 100) + '%');
    op.addEventListener('input', () => { alpha = +op.value / 100; opv.textContent = op.value + '%'; emit(); });
    pop.append(grid, h('div.cpop-row', null, h('span.small', null, '＋'), custom, withOpacity ? h('span.small.muted', null, tr('opacity')) : null, withOpacity ? op : null, withOpacity ? opv : null));
    document.body.append(pop);
    const r = anchor.getBoundingClientRect(); const pr = pop.getBoundingClientRect();
    pop.style.left = Math.max(6, Math.min(innerWidth - pr.width - 6, r.left)) + 'px';
    pop.style.top = (r.bottom + pr.height + 8 > innerHeight ? r.top - pr.height - 6 : r.bottom + 6) + 'px';
    const off = (e) => { if (!pop.contains(e.target) && e.target !== anchor) { pop.remove(); removeEventListener('pointerdown', off, true); } };
    setTimeout(() => addEventListener('pointerdown', off, true), 0);
    return pop;
  }
  const swatch = (value, onPick, opts = {}) => {
    const b = h('button.swatch' + (opts.cls ? '.' + opts.cls : ''), { title: opts.title || '', onclick: (e) => { e.stopPropagation(); colorPopover(b, value, (c) => { value = c; b.querySelector('i').style.background = c; onPick(c); }, opts.opacity !== false); } }, opts.icon ? h('span.sw-ic', null, opts.icon) : null, h('i', { style: { background: value } }));
    return b;
  };

  // ---------- templates ----------
  const STYLE_KEYS = (s) => { const o = clone(s); delete o.text; return o; };
  function templateMenu(layer, it, anchor) {
    const key = 'dtpl.' + it.type; const all = store.get(key, {});
    const items = [
      { label: tr('saveTemplateAs'), icon: '💾', onClick: async () => { const n = await TDS.prompt(tr('templateName')); if (!n) return; const a2 = store.get(key, {}); a2[n] = STYLE_KEYS(it.style); store.set(key, a2); toast(tr('saved'), 'ok'); } },
      { label: tr('saveAsDefault'), icon: '★', onClick: () => { store.set('style.' + it.type, STYLE_KEYS(it.style)); toast(tr('saved'), 'ok'); } },
      { label: tr('resetSettings'), icon: '⟲', onClick: () => { layer.snapshot(); const txt = it.style.text; it.style = { ...layer.styleFor(it.type), text: txt }; layer.save(); layer.render(); } },
    ];
    const names = Object.keys(all);
    if (names.length) { items.push('-'); for (const n of names) items.push({ label: n, icon: '▤', onClick: () => { layer.snapshot(); it.style = { ...it.style, ...all[n] }; layer.save(); layer.render(); }, actions: [{ icon: '✕', title: tr('remove'), onClick: () => { const a2 = store.get(key, {}); delete a2[n]; store.set(key, a2); } }] }); }
    menuAt(anchor, items);
  }

  // ---------- floating toolbar ----------
  function ensureBar(layer) {
    if (layer._fbar) return layer._fbar;
    const bar = h('div.dbar'); layer.view.el.append(bar); layer._fbar = bar;
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('mousedown', (e) => e.stopPropagation());
    return bar;
  }
  function paintBar(layer, it) {
    const bar = ensureBar(layer); bar.textContent = '';
    const s = it.style; const change = (fn) => { layer.snapshot(); fn(); layer.save(); layer.render(); };
    const grip = h('span.dbar-grip', { title: tr('drag') }, '⋮⋮');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation(); const host = layer.view.el.getBoundingClientRect(); const r0 = bar.getBoundingClientRect(); const dx = e.clientX - r0.left, dy = e.clientY - r0.top;
      const mv = (ev) => { const x = Math.max(0, Math.min(host.width - r0.width, ev.clientX - host.left - dx)), y = Math.max(0, Math.min(host.height - r0.height, ev.clientY - host.top - dy)); bar.style.left = x + 'px'; bar.style.top = y + 'px'; bar.style.transform = 'none'; store.set('dbarPos', { x: x / host.width, y: y / host.height }); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    const btn = (icon, title, fn, cls = '') => h('button.dbar-btn' + cls, { title, onclick: (e) => { e.stopPropagation(); fn(e.currentTarget); } }, icon);
    const sep = () => h('span.dbar-sep');
    bar.append(grip, btn('▤', tr('templates'), (a) => templateMenu(layer, it, a)), sep());
    bar.append(swatch(s.color, (c) => change(() => { s.color = c; }), { icon: '✎', title: tr('lineColor'), cls: 'line' }));
    if (FILL_TYPES.has(it.type)) bar.append(swatch(s.fillColor || hexA(s.color, 0.12), (c) => change(() => { s.fillColor = c; s.fill = true; }), { icon: '◼', title: tr('fillColor') }));
    if (TEXT_TYPES.has(it.type)) bar.append(swatch(s.textColor || s.color, (c) => change(() => { s.textColor = c; }), { icon: 'T', title: tr('textColor') }));
    bar.append(btn(h('span.dbar-w', null, h('i', { style: { height: Math.max(1, s.width || 1) + 'px' } }), (s.width || 1) + 'px'), tr('width'), (a) => menuAt(a, [1, 2, 3, 4].map((w) => ({ label: w + 'px', active: s.width === w, icon: h('i.wline', { style: { height: w + 'px' } }), onClick: () => change(() => { s.width = w; }) })))));
    bar.append(btn(h('span.dbar-ls', null, s.dash === 1 ? '─ ─' : s.dash === 2 ? '┈┈' : '━━'), tr('lineStyle'), (a) => menuAt(a, [[0, '━━━━', tr('solidL')], [1, '─ ─ ─', tr('dashed')], [2, '┈┈┈┈', tr('dotted')]].map(([v, ic, l]) => ({ label: l, icon: ic, active: (s.dash || 0) === v, onClick: () => change(() => { s.dash = v; }) })))));
    bar.append(sep(), btn('⚙', tr('settings'), () => openSettings(layer, it)));
    if (ALERT_TYPES.has(it.type)) bar.append(btn('⏰', tr('alertOnLine'), () => TDS.alerts.createFromDrawing(layer.view, it)));
    bar.append(btn(it.locked ? '🔒' : '🔓', tr('lockD'), () => { it.locked = !it.locked; layer.save(); paintBar(layer, it); }, it.locked ? '.on' : ''));
    bar.append(btn('🗑', tr('remove'), () => layer.removeItem(it.id), '.danger'));
    bar.append(btn('⋯', tr('more'), (a) => menuAt(a, [
      { label: tr('clone'), icon: '⧉', onClick: () => { layer.snapshot(); const c = clone(it); c.id = TDS.uid(); c.pts = c.pts.map((q) => ({ t: q.t + layer.view.step * 5, p: q.p })); layer.items.push(c); layer.sel = c.id; layer.save(); layer.render(); } },
      { label: tr('copy'), icon: '⎘', onClick: () => { TDS._drawClipboard = clone(it); toast(tr('copied'), 'ok', 900); } },
      { label: it.hidden ? tr('show') : tr('hide'), icon: '👁', onClick: () => { it.hidden = !it.hidden; layer.sel = null; layer.save(); layer.render(); } },
      '-',
      { label: tr('bringToFront'), icon: '⤒', onClick: () => change(() => { layer.items = layer.items.filter((x) => x !== it).concat([it]); }) },
      { label: tr('sendToBack'), icon: '⤓', onClick: () => change(() => { layer.items = [it].concat(layer.items.filter((x) => x !== it)); }) },
      '-',
      { label: tr('visibility') + '…', icon: '◐', onClick: () => openSettings(layer, it, 'visibility') },
    ])));
    // position: remembered spot, else centred above the chart
    const pos = store.get('dbarPos', null);
    if (pos) { const host = layer.view.el.getBoundingClientRect(); bar.style.left = Math.round(pos.x * host.width) + 'px'; bar.style.top = Math.round(pos.y * host.height) + 'px'; bar.style.transform = 'none'; }
    else { bar.style.left = '50%'; bar.style.top = '46px'; bar.style.transform = 'translateX(-50%)'; }
  }
  /** called after every render: show the bar for the selected drawing, hide otherwise */
  function sync(layer) {
    const it = layer.sel && !layer.tool && !layer.drag ? layer.items.find((x) => x.id === layer.sel) : null;
    if (!it) { if (layer._fbar) layer._fbar.style.display = 'none'; layer._fbarFor = null; return; }
    ensureBar(layer).style.display = '';
    const sig = it.id + JSON.stringify(it.style) + it.locked;
    if (layer._fbarFor !== sig) { layer._fbarFor = sig; paintBar(layer, it); }
  }

  // ---------- settings dialog ----------
  function openSettings(layer, it, startTab) {
    const orig = clone({ style: it.style, pts: it.pts, visibility: it.visibility || null, tp: it.tp, sl: it.sl });
    const s = it.style; it.visibility = it.visibility || {};
    let tab = startTab || 'style';
    const pane = h('div.is-pane'); const tabsEl = h('div.is-tabs');
    const live = () => layer.render();
    const row = (label, ...c) => h('label.is-row', null, h('span', null, label), h('span.is-ctl', null, ...c));
    const check = (label, get, set) => { const el = h('input', { type: 'checkbox', checked: !!get() }); el.addEventListener('change', () => { set(el.checked); live(); }); return h('label.is-check', null, el, h('span', null, label)); };
    const select = (opts, cur, set, cls = '') => { const el = h('select.inp.sm' + cls, null, opts.map(([v, l]) => h('option', { value: v, selected: String(cur) === String(v) }, l))); el.addEventListener('change', () => { set(el.value); live(); }); return el; };
    const widthSel = (cur, set) => select([1, 2, 3, 4].map((w) => [w, w + 'px']), cur || 1, (v) => set(+v), '.w-xs');
    const dashSel = (cur, set) => select([[0, '━━━'], [1, '─ ─ ─'], [2, '┈┈┈┈']], cur || 0, (v) => set(+v), '.w-xs');

    const drawStyle = () => {
      const g = h('div.is-grid');
      if (FIB_TYPES.has(it.type)) {
        const tbl = TDS.fibModel.fibTable(it).map((x) => ({ ...x })); s.levels = tbl;
        g.append(h('div.is-srow', null, check(tr('trendLine'), () => s.trendLine !== false, (v) => { s.trendLine = v; }), h('span.is-sctl', null, swatch(s.trendColor || s.color, (c) => { s.trendColor = c; live(); }), dashSel(s.trendDash != null ? s.trendDash : 1, (v) => { s.trendDash = v; }))));
        g.append(row(tr('levelsLine'), widthSel(s.levelsWidth || 1, (v) => { s.levelsWidth = v; }), dashSel(s.levelsDash || 0, (v) => { s.levelsDash = v; })));
        g.append(row(tr('extend'), select([['none', tr('extNone')], ['left', tr('extLeft')], ['right', tr('extRight')], ['both', tr('extBoth')]], TDS.fibModel.fibExtend(s), (v) => { s.extend = v; s.extendL = v === 'left' || v === 'both'; s.extendR = v === 'right' || v === 'both'; })));
        const lt = h('div.fib-table');
        tbl.forEach((lv) => {
          const cb = h('input', { type: 'checkbox', checked: lv.on !== false });
          const val = h('input.inp.sm', { type: 'number', step: 'any', value: lv.v });
          const cell = h('div.fib-cell' + (lv.on === false ? '.off' : ''), null, cb, val, swatch(lv.color, (c) => { lv.color = c; live(); }, { opacity: false }));
          cb.addEventListener('change', () => { lv.on = cb.checked; cell.classList.toggle('off', !cb.checked); live(); });
          val.addEventListener('change', () => { lv.v = parseFloat(val.value) || 0; live(); });
          lt.append(cell);
        });
        g.append(lt);
        g.append(h('div.is-srow', null, check(tr('useOneColor'), () => s.oneColor, (v) => { s.oneColor = v; }), swatch(s.oneColorValue || s.color, (c) => { s.oneColorValue = c; live(); }, { opacity: false })));
        const bgOp = h('input', { type: 'range', min: 0, max: 60, value: Math.round((s.bgOpacity != null ? s.bgOpacity : 0.12) * 100) }); bgOp.addEventListener('input', () => { s.bgOpacity = +bgOp.value / 100; live(); });
        g.append(h('div.is-srow', null, check(tr('background'), () => s.background !== false, (v) => { s.background = v; }), bgOp));
        g.append(check(tr('reverse'), () => s.reverse, (v) => { s.reverse = v; }), check(tr('prices'), () => s.prices !== false, (v) => { s.prices = v; }));
        g.append(h('div.is-srow', null, check(tr('levels'), () => s.showLevels !== false, (v) => { s.showLevels = v; }), select([['values', tr('values')], ['percents', tr('percents')]], s.levelsAs || 'values', (v) => { s.levelsAs = v; })));
        g.append(row(tr('labels'), select([['left', tr('left')], ['center', tr('center')], ['right', tr('right')]], s.labelsH || 'left', (v) => { s.labelsH = v; }), select([['top', tr('top')], ['middle', tr('middle')], ['bottom', tr('bottom')]], s.labelsV || 'middle', (v) => { s.labelsV = v; })));
        g.append(row(tr('fontSize'), select([8, 9, 10, 11, 12, 14, 16, 20, 24].map((n) => [n, n]), s.fontSize || 12, (v) => { s.fontSize = +v; }, '.w-xs')));
        pane.append(g); return;
      }
      g.append(h('div.is-srow', null, h('span', null, tr('line')), h('span.is-sctl', null, swatch(s.color, (c) => { s.color = c; live(); }), widthSel(s.width, (v) => { s.width = v; }), dashSel(s.dash, (v) => { s.dash = v; }))));
      if (it.type === 'trend' || it.type === 'arrow' || it.type === 'ray' || it.type === 'extended') {
        g.append(row(tr('leftEnd'), select([['normal', tr('normal')], ['arrow', tr('arrow')]], s.leftEnd || 'normal', (v) => { s.leftEnd = v; })), row(tr('rightEnd'), select([['normal', tr('normal')], ['arrow', tr('arrow')]], s.rightEnd || (it.type === 'arrow' ? 'arrow' : 'normal'), (v) => { s.rightEnd = v; })));
      }
      if (EXTEND_TYPES.has(it.type)) g.append(check(tr('extendLeft'), () => s.extendL, (v) => { s.extendL = v; }), check(tr('extendRight'), () => s.extendR, (v) => { s.extendR = v; }));
      if (it.type === 'trend') g.append(check(tr('showPrices'), () => s.showPrices, (v) => { s.showPrices = v; }), check(tr('showStats'), () => s.showStats, (v) => { s.showStats = v; }));
      if (FILL_TYPES.has(it.type)) g.append(h('div.is-srow', null, check(tr('background'), () => s.fill !== false, (v) => { s.fill = v; }), swatch(s.fillColor || hexA(s.color, 0.12), (c) => { s.fillColor = c; s.fill = true; live(); })));
      if (LEVEL_TYPES.has(it.type)) {
        const def = { fibChannel: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618], fibTime: [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618], fibFan: [0.236, 0.382, 0.5, 0.618, 0.786, 1], fibCircles: [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618], fibArcs: [0.236, 0.382, 0.5, 0.618, 0.786, 1], fibWedge: [0.236, 0.382, 0.5, 0.618, 0.786, 1], gannBox: [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1] }[it.type];
        const cur = (s.levels || def).map((x) => (typeof x === 'object' ? x : { v: x, on: true }));
        s.levels = cur;
        const lt = h('div.fib-table');
        cur.forEach((lv) => { const cb = h('input', { type: 'checkbox', checked: lv.on !== false }); const val = h('input.inp.sm', { type: 'number', step: 'any', value: lv.v }); cb.addEventListener('change', () => { lv.on = cb.checked; live(); }); val.addEventListener('change', () => { lv.v = +val.value; live(); }); lt.append(h('div.fib-cell', null, cb, val)); });
        const add = h('button.btn.sm', { onclick: () => { cur.push({ v: 1.272, on: true }); draw(); } }, '＋ ' + tr('level'));
        g.append(h('div.is-group', null, tr('levels')), lt, add);
      }
      if (it.type === 'regression') g.append(row(tr('deviation'), select([['std', '2σ'], ['max', 'Max']], s.devMode || 'std', (v) => { s.devMode = v; })));
      if (it.type === 'fixedVP' || it.type === 'anchoredVP') g.append(row(tr('rows'), select([12, 16, 24, 32, 48, 64].map((n) => [n, n]), s.rows || 24, (v) => { s.rows = +v; }, '.w-xs')));
      pane.append(g);
    };

    const drawText = () => {
      const g = h('div.is-grid');
      const ta = h('textarea.inp', { rows: 4, value: s.text || '', placeholder: tr('text') }); ta.addEventListener('input', () => { s.text = ta.value; live(); });
      g.append(h('div.is-srow', null, swatch(s.textColor || s.color, (c) => { s.textColor = c; live(); }), select([8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40].map((n) => [n, n]), s.fontSize || 14, (v) => { s.fontSize = +v; }, '.w-xs'),
        check('B', () => s.bold, (v) => { s.bold = v; }), check('I', () => s.italic, (v) => { s.italic = v; })), ta);
      if (it.type !== 'text') g.append(row(tr('textAlign'), select([['left', tr('left')], ['center', tr('center')], ['right', tr('right')]], s.textAlign || 'center', (v) => { s.textAlign = v; })));
      pane.append(g);
    };

    const drawCoords = () => {
      const g = h('div.is-grid'); const v = layer.view; const times = v.times;
      const barOf = (t) => { let lo = 0, hi = times.length - 1; if (!times.length) return 0; if (t >= times[hi]) return hi + Math.round((t - times[hi]) / v.step); while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; } return Math.abs(times[lo] - t) <= Math.abs(times[hi] - t) ? lo : hi; };
      const timeOf = (b) => (b <= times.length - 1 ? times[Math.max(0, b)] : times[times.length - 1] + (b - times.length + 1) * v.step);
      it.pts.forEach((q, k) => {
        const pr = h('input.inp.sm', { type: 'number', step: 'any', value: +q.p.toFixed(v.precision) });
        const br = h('input.inp.sm.w-s', { type: 'number', step: 1, value: barOf(q.t) });
        pr.addEventListener('change', () => { q.p = +pr.value; live(); });
        br.addEventListener('change', () => { q.t = timeOf(Math.round(+br.value)); live(); });
        g.append(h('label.is-row', null, h('span', null, `#${k + 1} (${tr('price')}, ${tr('bar')})`), h('span.is-ctl', null, pr, br)));
      });
      if (it.type === 'long' || it.type === 'short') {
        const tp = h('input.inp.sm', { type: 'number', step: 'any', value: it.tp }); tp.addEventListener('change', () => { it.tp = +tp.value; live(); });
        const sl = h('input.inp.sm', { type: 'number', step: 'any', value: it.sl }); sl.addEventListener('change', () => { it.sl = +sl.value; live(); });
        g.append(row(tr('takeProfit'), tp), row(tr('stopLoss'), sl));
      }
      pane.append(g);
    };

    const tabs = [['style', tr('style')], ...(TEXT_TYPES.has(it.type) || it.style.text ? [['text', tr('text')]] : []), ['coords', tr('coordinates')], ['visibility', tr('visibility')]];
    const draw = () => {
      tabsEl.textContent = ''; pane.textContent = '';
      for (const [k, l] of tabs) tabsEl.append(h('button' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; draw(); } }, l));
      if (tab === 'style') drawStyle(); else if (tab === 'text') drawText(); else if (tab === 'coords') drawCoords();
      else pane.append(TDS.indSettings.visibilityEditor(it.visibility, live));
    };
    draw();
    let committed = false;
    const m = TDS.modal({
      title: nameOf(it.type), width: 460, cls: 'dw-settings',
      body: h('div.is-wrap', null, tabsEl, pane),
      buttons: [
        { label: tr('templates') + ' ▾', onClick: (e) => { templateMenu(layer, it, e.currentTarget); return false; } },
        { label: tr('cancel'), onClick: () => {} },
        { label: tr('ok'), primary: true, onClick: () => { committed = true; const now = clone({ style: it.style, pts: it.pts, visibility: it.visibility, tp: it.tp, sl: it.sl }); Object.assign(it, orig); layer.snapshot(); Object.assign(it, now); layer.save(); layer.render(); } },
      ],
      onClose: () => { if (!committed) { Object.assign(it, orig); if (!orig.visibility) delete it.visibility; layer.render(); } },
    });
    return m;
  }

  TDS.drawUI = { sync, openSettings, colorPopover };
  // hook into the drawing layer
  const proto = TDS.DrawingLayer.prototype;
  proto.openSettings = function (it) { return openSettings(this, it); };
  const render0 = proto._render;
  proto._render = function () { render0.call(this); try { sync(this); } catch (e) { console.warn('dbar', e); } };
})();
