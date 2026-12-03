'use strict';
/* Indicator settings dialog: Inputs / Style / Visibility (TradingView-like, TradooS look).
   Changes preview live; Cancel restores the original. */
(function () {
  const { h, t: tr, modal, store } = TDS;
  const clone = (o) => JSON.parse(JSON.stringify(o || null));
  const LINE_STYLES = [[0, '━━━'], [2, '─ ─ ─'], [1, '┈┈┈┈']];
  const WIDTHS = [1, 2, 3, 4];
  const PLOT_TYPES = [['line', 'Line'], ['step', 'Step line'], ['histogram', 'Histogram'], ['area', 'Area'], ['circles', 'Circles']];

  /** Visibility editor, shared with drawings. vis = { s:{on,from,to}, m, h, D, W, M } */
  const VIS_UNITS = [['s', 'seconds', 1, 59], ['m', 'minutes', 1, 59], ['h', 'hours', 1, 24], ['D', 'days', 1, 366], ['W', 'weeks', 1, 52], ['M', 'months', 1, 12]];
  function visibilityEditor(vis, onChange) {
    const box = h('div.vis-grid');
    for (const [u, label, mn, mx] of VIS_UNITS) {
      const r = vis[u] || (vis[u] = { on: true, from: mn, to: mx });
      const cb = h('input', { type: 'checkbox', checked: r.on !== false });
      const a = h('input.inp.sm', { type: 'number', min: mn, max: mx, value: r.from || mn });
      const b = h('input.inp.sm', { type: 'number', min: mn, max: mx, value: r.to || mx });
      const bar = h('div.vis-bar', null, h('i'));
      const paint = () => { const i = bar.firstChild; const f = (+a.value - mn) / (mx - mn || 1), t = (+b.value - mn) / (mx - mn || 1); i.style.insetInlineStart = (f * 100) + '%'; i.style.width = Math.max(2, (t - f) * 100) + '%'; [a, b, bar].forEach((x) => x.classList.toggle('off', !cb.checked)); };
      const upd = () => { r.on = cb.checked; r.from = Math.max(mn, Math.min(mx, +a.value || mn)); r.to = Math.max(r.from, Math.min(mx, +b.value || mx)); paint(); onChange(); };
      cb.addEventListener('change', upd); a.addEventListener('change', upd); b.addEventListener('change', upd);
      box.append(h('label.vis-row', null, cb, h('span.vis-lb', null, tr(label))), a, bar, b);
      paint();
    }
    return box;
  }

  function inputField(i, vals, onChange, isDisabled) {
    const v = vals[i.key] ?? i.def;
    let el;
    const type = i.type || (typeof i.def === 'boolean' ? 'bool' : typeof i.def === 'number' ? (Number.isInteger(i.def) ? 'int' : 'float') : i.options ? 'select' : /^#[0-9a-f]{6,8}$/i.test(String(i.def)) ? 'color' : 'text');
    if (type === 'bool') { el = h('input', { type: 'checkbox', checked: !!v }); el.addEventListener('change', () => { vals[i.key] = el.checked; onChange(); }); return { row: h('label.is-check', null, el, h('span', null, i.label || i.key)), el, full: true }; }
    if (type === 'select' || i.options) { el = h('select.inp.sm', null, (i.options || []).map((o) => h('option', { value: o, selected: String(o) === String(v) }, o))); el.addEventListener('change', () => { vals[i.key] = el.value; onChange(); }); }
    else if (type === 'color') { el = h('input', { type: 'color', value: TDS.colorUtil.toHex(v) }); el.addEventListener('input', () => { vals[i.key] = el.value; onChange(); }); }
    else if (type === 'int' || type === 'float') { el = h('input.inp.sm', { type: 'number', value: v, step: i.step || (type === 'int' ? 1 : 0.1), min: i.min, max: i.max }); el.addEventListener('change', () => { vals[i.key] = type === 'int' ? parseInt(el.value, 10) : parseFloat(el.value); onChange(); }); }
    else { el = h('input.inp.sm', { value: v }); el.addEventListener('change', () => { vals[i.key] = el.value; onChange(); }); }
    return { row: h('label.is-row', null, h('span', null, i.label || i.key), el), el };
  }

  function indicatorSettings(view, inst) {
    view = view || TDS.activeView; if (!view || !inst) return;
    const orig = clone({ values: inst.values, style: inst.style, visibility: inst.visibility, colors: inst.colors });
    const r = view.indResults.get(inst.id) || {};
    const def = inst.kind === 'builtin' ? TDS.indicators.BUILTIN.find((d) => d.id === inst.defId) : null;
    const inputs = def ? def.inputs : (r.inputs || []);
    const vals = { ...(inst.values || {}) };
    for (const i of inputs) if (vals[i.key] == null) vals[i.key] = i.def;
    const style = clone(inst.style) || {}; style.plots = style.plots || []; style.hlines = style.hlines || [];
    const vis = clone(inst.visibility) || {};
    let tab = 'inputs';
    const pane = h('div.is-pane'); const tabsEl = h('div.is-tabs');
    let tmr = null;
    const apply = () => { clearTimeout(tmr); tmr = setTimeout(() => view.updateIndicator(inst.id, { values: { ...vals }, style: clone(style), visibility: clone(vis) }), 120); };

    const drawInputs = () => {
      const fields = [];
      let lastGroup = null;
      const grid = h('div.is-grid');
      if (!inputs.length) grid.append(h('div.muted.small', null, tr('noInputs')));
      for (const i of inputs) {
        if (i.group && i.group !== lastGroup) { grid.append(h('div.is-group', null, i.group)); lastGroup = i.group; }
        const f = inputField(i, vals, () => { refreshDisabled(); apply(); });
        f.i = i; fields.push(f); grid.append(f.row);
      }
      const refreshDisabled = () => { for (const f of fields) if (f.i.disabledIf) { const d = !!f.i.disabledIf(vals); f.el.disabled = d; f.row.classList.toggle('dis', d); } };
      refreshDisabled();
      pane.append(grid);
    };

    const drawStyle = () => {
      const grid = h('div.is-style');
      (r.plots || []).forEach((p, k) => {
        const s = style.plots[k] || (style.plots[k] = {});
        const cb = h('input', { type: 'checkbox', checked: s.visible !== false }); cb.addEventListener('change', () => { s.visible = cb.checked; apply(); });
        const col = h('input', { type: 'color', value: TDS.colorUtil.toHex(s.color || (inst.colors && inst.colors[k]) || p.color || '#2962ff') }); col.addEventListener('input', () => { s.color = col.value; apply(); });
        const wd = h('select.inp.sm.w-xs', null, WIDTHS.map((w) => h('option', { value: w, selected: (s.width || p.width || 2) === w }, w + 'px'))); wd.addEventListener('change', () => { s.width = +wd.value; apply(); });
        const ls = h('select.inp.sm.w-xs', null, LINE_STYLES.map(([v, l]) => h('option', { value: v, selected: (s.lineStyle || 0) === v }, l))); ls.addEventListener('change', () => { s.lineStyle = +ls.value; apply(); });
        const tp = h('select.inp.sm', null, PLOT_TYPES.map(([v, l]) => h('option', { value: v, selected: (s.type || p.type || 'line') === v || (v === 'circles' && (s.type || p.type) === 'points') }, l))); tp.addEventListener('change', () => { s.type = tp.value; apply(); });
        grid.append(h('div.is-srow', null, h('label.is-check', null, cb, h('span', null, p.title || 'Plot ' + (k + 1))), h('div.is-sctl', null, col, wd, ls, tp)));
      });
      if ((r.hlines || []).length) {
        grid.append(h('div.is-group', null, tr('levels')));
        r.hlines.forEach((l, k) => {
          const s = style.hlines[k] || (style.hlines[k] = {});
          const cb = h('input', { type: 'checkbox', checked: s.visible !== false }); cb.addEventListener('change', () => { s.visible = cb.checked; apply(); });
          const col = h('input', { type: 'color', value: TDS.colorUtil.toHex(s.color || l.color || '#787b86') }); col.addEventListener('input', () => { s.color = col.value; apply(); });
          const ls = h('select.inp.sm.w-xs', null, LINE_STYLES.map(([v, t]) => h('option', { value: v, selected: (s.lineStyle != null ? s.lineStyle : 2) === v }, t))); ls.addEventListener('change', () => { s.lineStyle = +ls.value; apply(); });
          const val = h('input.inp.sm.w-s', { type: 'number', value: s.price != null ? s.price : l.price, step: 'any' }); val.addEventListener('change', () => { s.price = +val.value; apply(); });
          grid.append(h('div.is-srow', null, h('label.is-check', null, cb, h('span', null, l.title || tr('level') + ' ' + (k + 1))), h('div.is-sctl', null, col, ls, val)));
        });
      }
      grid.append(h('div.is-group', null, tr('outputValues')));
      const pr = h('select.inp.sm', null, [['default', tr('default')], ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, n === 0 ? '1' : '0.' + '0'.repeat(n - 1) + '1'])].map(([v, l]) => h('option', { value: v, selected: String(style.precision ?? 'default') === String(v) }, l)));
      pr.addEventListener('change', () => { style.precision = pr.value === 'default' ? 'default' : +pr.value; apply(); });
      const lab = h('input', { type: 'checkbox', checked: style.labelsOnScale !== false }); lab.addEventListener('change', () => { style.labelsOnScale = lab.checked; apply(); });
      const stv = h('input', { type: 'checkbox', checked: style.valuesInStatus !== false }); stv.addEventListener('change', () => { style.valuesInStatus = stv.checked; apply(); });
      grid.append(h('label.is-row', null, h('span', null, tr('precision')), pr), h('label.is-check', null, lab, h('span', null, tr('labelsOnScale'))), h('label.is-check', null, stv, h('span', null, tr('valuesInStatus'))));
      pane.append(grid);
    };

    const draw = () => {
      tabsEl.textContent = ''; pane.textContent = '';
      for (const [k, l] of [['inputs', tr('inputs')], ['style', tr('style')], ['visibility', tr('visibility')]]) tabsEl.append(h('button' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; draw(); } }, l));
      if (tab === 'inputs') drawInputs();
      else if (tab === 'style') drawStyle();
      else pane.append(visibilityEditor(vis, apply));
    };
    draw();
    const defaultsMenu = (anchor) => TDS.menuAt(anchor, [
      { label: tr('resetSettings'), icon: '⟲', onClick: () => { committed = true; close(); view.updateIndicator(inst.id, { values: {}, style: null, visibility: null, colors: null }); setTimeout(() => indicatorSettings(view, view.state.indicators.find((x) => x.id === inst.id)), 200); } },
      def ? { label: tr('saveAsDefault'), icon: '★', onClick: () => { store.set('indDefaults.' + def.id, { values: { ...vals }, style: clone(style), visibility: clone(vis) }); TDS.toast(tr('saved'), 'ok'); } } : null,
    ].filter(Boolean));
    let close; let committed = false;
    const m = modal({
      title: TDS.indName(inst), width: 430, cls: 'ind-settings',
      body: h('div.is-wrap', null, tabsEl, pane),
      buttons: [
        { label: tr('defaults') + ' ▾', onClick: (e) => { defaultsMenu(e.currentTarget); return false; } },
        { label: tr('cancel'), onClick: () => {} },
        { label: tr('ok'), primary: true, onClick: () => { committed = true; clearTimeout(tmr); view.updateIndicator(inst.id, { values: { ...vals }, style: clone(style), visibility: clone(vis) }); } },
      ],
      onClose: () => { if (!committed) { clearTimeout(tmr); view.updateIndicator(inst.id, orig); } },
    });
    close = m.close;
    return m;
  }

  TDS.indSettings = { indicatorSettings, visibilityEditor };
  // replace the old simple dialog
  if (TDS.ui) TDS.ui.indicatorSettings = indicatorSettings;
})();
