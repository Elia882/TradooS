'use strict';
/* Drawing tools layer: a canvas on top of the main pane. Drawing points are
   stored as {t: UTC seconds, p: price}, so they survive history loading,
   timeframe changes and app restarts. */
(function () {
  const { h, store, uid, menu, t: tr } = TDS;

  const TOOLS = {
    trend: { n: 2 }, ray: { n: 2 }, extended: { n: 2 }, arrow: { n: 2 },
    hline: { n: 1 }, hray: { n: 1 }, vline: { n: 1 },
    channel: { n: 3 }, rect: { n: 2 }, ellipse: { n: 2 },
    fib: { n: 2 }, fibext: { n: 3 }, text: { n: 1 }, measure: { n: 2 },
    long: { n: 1 }, short: { n: 1 }, brush: { n: -1 },
  };
  const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];
  // TradingView-like full level table (value, enabled, color)
  const FIB_TABLE = [[0, 1, '#787b86'], [0.236, 1, '#f23645'], [0.382, 1, '#ff9800'], [0.5, 1, '#4caf50'], [0.618, 1, '#089981'], [0.786, 1, '#00bcd4'], [1, 1, '#787b86'], [1.618, 1, '#2962ff'], [2.618, 1, '#f23645'], [3.618, 1, '#9c27b0'], [4.236, 1, '#e91e63'],
    [1.272, 0, '#ff9800'], [1.414, 0, '#4caf50'], [2, 0, '#089981'], [2.272, 0, '#00bcd4'], [2.414, 0, '#2962ff'], [3, 0, '#9c27b0'], [3.272, 0, '#e91e63'], [3.414, 0, '#ff5252'], [4, 0, '#ff9800'], [4.272, 0, '#4caf50'], [4.414, 0, '#089981'], [4.618, 0, '#00bcd4'], [4.764, 0, '#2962ff']]
    .map(([v, on, color]) => ({ v, on: !!on, color }));
  const FIBEXT_TABLE = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.414, 1.618, 2, 2.618, 3.618, 4.236].map((v, k) => ({ v, on: [0, 0.618, 1, 1.272, 1.618, 2, 2.618].includes(v), color: ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86', '#ff9800', '#4caf50', '#2962ff', '#089981', '#f23645', '#9c27b0', '#e91e63'][k] }));
  function fibTable(it) {
    const s = it.style; const base = it.type === 'fibext' ? FIBEXT_TABLE : FIB_TABLE;
    if (Array.isArray(s.levels) && s.levels.length && typeof s.levels[0] === 'object') return s.levels;
    if (Array.isArray(s.levels) && s.levels.length) return s.levels.map((v, k) => ({ v, on: true, color: (base.find((b) => b.v === v) || base[k % base.length]).color }));
    return base.map((x) => ({ ...x }));
  }
  function fibExtend(s) { return s.extend || (s.extendL && s.extendR ? 'both' : s.extendL ? 'left' : s.extendR ? 'right' : 'none'); }
  const FIBEXT_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2, 2.618];
  const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86', '#2962ff', '#9c27b0'];
  const DEF_STYLE = { color: '#2962ff', width: 2, dash: 0, fill: true, fillColor: 'rgba(41,98,255,0.12)', extendL: false, extendR: false, text: '', fontSize: 14 };

  class DrawingLayer {
    constructor(view) {
      this.view = view;
      this.items = [];
      this.tool = null;          // active tool id or null (cursor)
      this.temp = null;          // drawing being created
      this.sel = null;           // selected id
      this.drag = null;          // {kind:'handle'|'body'|'trade', ...}
      this.hover = null;
      this.magnet = false;
      this.hidden = false;
      this.lockAll = false;
      this.undoStack = []; this.redoStack = [];
      this.extra = { boxes: [], tradeLines: [], previewLines: [], fibPreview: null, analysis: null }; // from indicators / trading
      this.picker = null;
      this.canvas = h('canvas.draw-layer');
      view.el.append(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this._bind();
      this.measure = null;
    }

    // ---------- persistence ----------
    key() { return 'drawings.' + this.view.state.symbol; }
    load() { this.items = store.get(this.key(), []); this.sel = null; this.undoStack = []; this.redoStack = []; this.render(); }
    save() { store.set(this.key(), this.items); TDS.bus.emit('drawings:changed', this.view.state.symbol, this.view); if (this.view.commitHist) this.view.commitHist(); }
    snapshot() { this.undoStack.push(JSON.stringify(this.items)); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = []; }
    undo() { if (this.view.undo) return this.view.undo(); if (!this.undoStack.length) return; this.redoStack.push(JSON.stringify(this.items)); this.items = JSON.parse(this.undoStack.pop()); this.save(); this.render(); }
    redo() { if (this.view.redo) return this.view.redo(); if (!this.redoStack.length) return; this.undoStack.push(JSON.stringify(this.items)); this.items = JSON.parse(this.redoStack.pop()); this.save(); this.render(); }
    removeAll() { if (!this.items.length) return; this.snapshot(); this.items = []; this.sel = null; this.save(); this.render(); }

    /** Next click on the chart returns a price (used by the order menu 📍 buttons). */
    pickPrice(cb) { this.picker = cb; this.view.el.classList.add('picking'); }

    setTool(tool) { this.tool = tool && TOOLS[tool] ? tool : null; this.temp = null; this.canvas.classList.toggle('active', !!this.tool); this.view.el.classList.toggle('drawing-mode', !!this.tool); this.render(); }

    // ---------- coordinates ----------
    geom() {
      const c = this.view.chart;
      const ps = c.paneSize(0);
      const leftW = this.view.settings.scalePos === 'left' ? c.priceScale('left').width() : 0;
      return { left: leftW, width: c.timeScale().width(), height: ps.height };
    }
    tToX(t) {
      const v = this.view; const times = v.times; if (!times.length) return null;
      const step = v.step;
      let logical;
      if (t <= times[0]) logical = (t - times[0]) / step;
      else if (t >= times[times.length - 1]) logical = times.length - 1 + (t - times[times.length - 1]) / step;
      else {
        let lo = 0, hi = times.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
        logical = lo + (t - times[lo]) / (times[hi] - times[lo]);
      }
      // the chart library only maps whole bars inside the data reliably: interpolate between whole bars ourselves
      const ts = v.chart.timeScale(); const n = times.length;
      const at = (i) => ts.logicalToCoordinate(i);
      const i0 = Math.max(0, Math.min(n - 1, Math.floor(logical)));
      const x0 = at(i0); if (x0 == null) return null;
      const x1 = n > 1 ? at(i0 > 0 ? i0 - 1 : 1) : null;
      const spacing = x1 != null ? Math.abs(x0 - x1) || (ts.options().barSpacing || 6) : (ts.options().barSpacing || 6);
      return x0 + (logical - i0) * spacing + this.geom().left;
    }
    xToT(x) {
      const v = this.view; const times = v.times; if (!times.length) return 0;
      const logical = v.chart.timeScale().coordinateToLogical(x - this.geom().left);
      if (logical == null) return times[times.length - 1];
      const i = Math.floor(logical);
      if (i < 0) return times[0] + logical * v.step;
      if (i >= times.length - 1) return times[times.length - 1] + (logical - (times.length - 1)) * v.step;
      return times[i] + (logical - i) * (times[i + 1] - times[i]);
    }
    pToY(p) { const y = this.view.series.priceToCoordinate(p); return y == null ? null : y; }
    yToP(y) { return this.view.series.coordinateToPrice(y); }
    snapTime(t) {
      const times = this.view.times; if (!times.length) return t;
      if (t >= times[times.length - 1]) { const s = this.view.step; return times[times.length - 1] + Math.round((t - times[times.length - 1]) / s) * s; }
      let lo = 0, hi = times.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
      return Math.abs(times[lo] - t) <= Math.abs(times[hi] - t) ? times[lo] : times[hi];
    }
    pointFromEvent(e) {
      const r = this.canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let t = this.snapTime(this.xToT(x)), p = this.yToP(y);
      let snapped = false;
      if (this.magnet || e.ctrlKey) {
        const b = this.view.barAt(t);
        if (b) {
          let best = p, bd = Infinity;
          for (const v of [b.open, b.high, b.low, b.close]) { const d = Math.abs(this.pToY(v) - y); if (d < bd) { bd = d; best = v; } }
          // strong magnet when the magnet button is on; weak (near only) while holding Ctrl
          if (this.magnet ? bd < 400 : bd < 30) { p = best; snapped = true; }
        }
      }
      return { t, p, x, y, snapped };
    }

    // ---------- events ----------
    _bind() {
      const el = this.view.el;
      const opts = { capture: true };
      const ui = (e) => e.target && e.target.closest && e.target.closest('.dbar, .tbar, .order-menu, .ind-selbar');
      el.addEventListener('pointerdown', (e) => { if (!ui(e)) this.onDown(e); }, opts);
      el.addEventListener('pointermove', (e) => { if (!ui(e)) this.onMove(e); }, opts);
      window.addEventListener('pointerup', (e) => this.onUp(e), opts);
      el.addEventListener('mousedown', (e) => { if (this._consumed) { e.stopPropagation(); e.preventDefault(); } }, opts);
      el.addEventListener('dblclick', (e) => { if (this.temp && TOOLS[this.temp.type].n === -2) { e.stopPropagation(); this.finishMulti(); return; } const hit = this.hitTest(e); if (hit && hit.item) { e.stopPropagation(); this.openSettings(hit.item); } }, opts);
      window.addEventListener('keydown', (e) => {
        if (!this.temp || TOOLS[this.temp.type].n !== -2) return;
        if (e.key === 'Enter') { e.preventDefault(); this.finishMulti(); }
      });
      el.addEventListener('contextmenu', (e) => {
        if (ui(e)) return;
        if (this.temp && TOOLS[this.temp.type].n === -2 && this.temp.pts.length > 2) { e.preventDefault(); e.stopPropagation(); this.temp.pts.pop(); this.finishMulti(); return; }
        if (this.tool) { e.preventDefault(); e.stopPropagation(); this.cancelTool(); return; }
        const hit = this.hitTest(e);
        if (hit && hit.item) { e.preventDefault(); e.stopPropagation(); this.sel = hit.item.id; this.render(); this.contextMenu(hit.item, e); }
      }, opts);
    }
    inPane(e) {
      const r = this.canvas.getBoundingClientRect(); const g = this.geom();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      return x >= g.left && x <= g.left + g.width && y >= 0 && y <= g.height;
    }
    consume(e) { this._consumed = true; e.stopPropagation(); e.preventDefault(); }

    onDown(e) {
      this._consumed = false;
      if (e.button !== 0) return;
      TDS.activeView = this.view;
      if (this.picker && this.inPane(e)) {
        this.consume(e);
        const pt = this.pointFromEvent(e); const cb = this.picker; this.picker = null; this.view.el.classList.remove('picking');
        cb(pt.p); return;
      }
      // trade lines first (drag SL/TP, click to edit)
      const tl = this.hitTradeLine(e);
      if (tl && (tl.draggable || tl.onClick)) { this.consume(e); this.drag = { kind: 'trade', line: tl, startY: e.clientY, moved: false }; return; }
      if (!this.inPane(e)) return;
      if (this.tool) {
        this.consume(e);
        const pt = this.pointFromEvent(e);
        const n = TOOLS[this.tool].n;
        if (this.tool === 'long' || this.tool === 'short') { this.createPosition(this.tool, pt); return; }
        if (this.tool === 'text') { this.createText(pt); return; }
        if (n === -1) { this.temp = { id: uid(), type: this.tool, pts: [{ t: pt.t, p: pt.p }], style: this.styleFor(this.tool) }; this.drag = { kind: 'brush' }; return; }
        if (n === -2) { // variable number of points: click to add, double-click / Enter to finish
          if (!this.temp) this.temp = { id: uid(), type: this.tool, pts: [{ t: pt.t, p: pt.p }, { t: pt.t, p: pt.p }], style: this.styleFor(this.tool) };
          else this.temp.pts.push({ t: pt.t, p: pt.p });
          this.render(); return;
        }
        if (!this.temp) {
          this.temp = { id: uid(), type: this.tool, pts: [{ t: pt.t, p: pt.p }], style: this.styleFor(this.tool) };
          if (n === 1) { this.commitTemp(); return; }
          this.temp.pts.push({ t: pt.t, p: pt.p });
          this.drag = { kind: 'creating' };
        } else {
          this.temp.pts[this.temp.pts.length - 1] = { t: pt.t, p: pt.p };
          if (this.temp.pts.length >= n) this.commitTemp();
          else this.temp.pts.push({ t: pt.t, p: pt.p });
        }
        this.render();
        return;
      }
      const hit = this.hitTest(e);
      if (hit && hit.item) {
        this.sel = hit.item.id;
        if (!hit.item.locked && !this.lockAll) {
          this.consume(e);
          this.snapshot();
          const pt = this.pointFromEvent(e);
          hit.item._otp = hit.item.tp; hit.item._osl = hit.item.sl;
          this.drag = { kind: hit.handle != null ? 'handle' : 'body', item: hit.item, handle: hit.handle, start: pt, orig: JSON.parse(JSON.stringify(hit.item.pts)) };
        }
        this.render();
      } else if (this.sel) { this.sel = null; this.render(); }
    }

    onMove(e) {
      if (this.drag && this.drag.kind === 'trade') {
        this.consume(e);
        if (Math.abs(e.clientY - this.drag.startY) < 3 && !this.drag.moved) return;
        if (!this.drag.line.draggable) return;
        this.drag.moved = true;
        const r = this.canvas.getBoundingClientRect();
        this.drag.line.dragPrice = this.yToP(e.clientY - r.top);
        this.render();
        return;
      }
      if (this.tool && this.temp && (this.drag || TOOLS[this.tool].n > 1 || TOOLS[this.tool].n === -2)) {
        const pt = this.pointFromEvent(e);
        if (TOOLS[this.temp.type].n === -1) this.temp.pts.push({ t: this.xToT(pt.x), p: pt.p });
        else this.temp.pts[this.temp.pts.length - 1] = { t: pt.t, p: pt.p };
        this.render();
        if (this.drag) this.consume(e);
        return;
      }
      if (this.drag && (this.drag.kind === 'handle' || this.drag.kind === 'body')) {
        this.consume(e);
        const pt = this.pointFromEvent(e);
        const it = this.drag.item;
        if (this.drag.kind === 'handle') {
          const hi = this.drag.handle;
          if (it.type === 'long' || it.type === 'short') this.dragPositionHandle(it, hi, pt);
          else it.pts[hi] = { t: pt.t, p: pt.p };
        } else {
          const dt = pt.t - this.drag.start.t, dp = pt.p - this.drag.start.p;
          it.pts = this.drag.orig.map((q) => ({ t: q.t + dt, p: q.p + dp }));
          if (it.type === 'long' || it.type === 'short') { it.tp = it._otp + dp; it.sl = it._osl + dp; }
        }
        this.render();
        return;
      }
      if (this.tool && !this.temp && this.inPane(e)) { this.hoverPt = this.pointFromEvent(e); this.render(); }
      else if (this.hoverPt) { this.hoverPt = null; this.render(); }
      // hover cursor
      const hit = this.hitTest(e) || this.hitTradeLine(e);
      const was = this.hover; this.hover = hit && hit.item ? hit.item.id : null;
      this.view.el.style.cursor = this.picker ? 'crosshair' : hit ? (hit.draggable ? 'ns-resize' : hit.onClick ? 'pointer' : hit.handle != null ? 'move' : hit.item ? 'pointer' : '') : '';
      if (hit && hit.handle != null) this.view.el.style.cursor = 'move';
      if (was !== this.hover) this.render();
    }

    onUp(e) {
      if (this.drag && this.drag.kind === 'trade') {
        const l = this.drag.line; const price = l.dragPrice; const moved = this.drag.moved; l.dragPrice = null; this.drag = null;
        if (moved && price != null && l.onDrag) l.onDrag(price);
        else if (!moved && l.onClick) l.onClick();
        this.render(); setTimeout(() => (this._consumed = false), 0); return;
      }
      if (this.drag && this.drag.kind === 'brush') { this.commitTemp(); this.drag = null; this._consumed = false; return; }
      if (this.drag && this.drag.kind === 'creating') {
        // drag-to-create: if mouse moved enough, finish on release
        const a = this.temp && this.temp.pts[0], b = this.temp && this.temp.pts[this.temp.pts.length - 1];
        if (a && b && (Math.abs(this.tToX(a.t) - this.tToX(b.t)) > 6 || Math.abs(this.pToY(a.p) - this.pToY(b.p)) > 6) && TOOLS[this.temp.type].n === 2) this.commitTemp();
        this.drag = null;
      }
      if (this.drag && (this.drag.kind === 'handle' || this.drag.kind === 'body')) { this.drag = null; this.save(); }
      setTimeout(() => (this._consumed = false), 0);
    }

    cancelTool() { this.temp = null; this.drag = null; this.hoverPt = null; this.render(); if (TDS.toolbar) TDS.toolbar.set('cursor'); }
    styleFor(type) { const T = TOOLS[type] || {}; return { ...DEF_STYLE, ...(T.style || {}), ...(TDS.store.get('style.' + type) || {}) }; }
    finishMulti() {
      if (!this.temp || TOOLS[this.temp.type].n !== -2) return false;
      const P = this.temp.pts; // drop the floating point and duplicates from the double-click
      while (P.length > 1 && Math.abs(P[P.length - 1].t - P[P.length - 2].t) < 1e-9 && Math.abs(P[P.length - 1].p - P[P.length - 2].p) < 1e-12) P.pop();
      if (P.length < (TOOLS[this.temp.type].min || 2)) { this.temp = null; this.render(); return true; }
      this.commitTemp(); return true;
    }
    commitTemp() {
      const it = this.temp; this.temp = null; this.drag = null;
      if (!it) return;
      if (it.type === 'measure') { this.measure = it; this.render(); setTimeout(() => { if (this.measure === it) { this.measure = null; this.render(); } }, 6000); this.view.emit('toolDone'); return; }
      const T = TOOLS[it.type] || {};
      if (T.init) T.init(it, this);
      if (T.prompt && !it.style.text) {
        TDS.prompt(tr('text')).then((txt) => {
          if (!txt) { this.render(); this.view.emit('toolDone'); return; }
          it.style.text = txt; this.snapshot(); this.items.push(it); this.sel = it.id; this.save(); this.render();
          if (!TDS.toolbar || !TDS.toolbar.stayInDrawing) this.view.emit('toolDone');
        });
        return;
      }
      this.snapshot();
      this.items.push(it); this.sel = it.id; this.save(); this.render();
      if (!TDS.toolbar || !TDS.toolbar.stayInDrawing) this.view.emit('toolDone');
    }

    createText(pt) {
      TDS.prompt(tr('text')).then((txt) => {
        if (!txt) { this.view.emit('toolDone'); return; }
        this.temp = { id: uid(), type: 'text', pts: [{ t: pt.t, p: pt.p }], style: { ...DEF_STYLE, color: '#d1d4dc', text: txt, ...(TDS.store.get('style.text') || {}) } };
        this.commitTemp();
      });
    }
    createPosition(type, pt) {
      const step = this.view.step;
      const atr = this.view.atr() || pt.p * 0.005;
      const it = { id: uid(), type, pts: [{ t: pt.t, p: pt.p }, { t: pt.t + step * 25, p: pt.p }], style: { ...DEF_STYLE }, tp: type === 'long' ? pt.p + atr * 3 : pt.p - atr * 3, sl: type === 'long' ? pt.p - atr * 1.5 : pt.p + atr * 1.5 };
      this.temp = it; this.commitTemp();
    }
    dragPositionHandle(it, hi, pt) {
      if (hi === 0) it.pts[0] = { t: pt.t, p: pt.p };
      else if (hi === 1) it.pts[1] = { t: pt.t, p: it.pts[0].p };
      else if (hi === 2) it.tp = pt.p;
      else if (hi === 3) it.sl = pt.p;
    }

    // ---------- hit testing ----------
    handlesOf(it) {
      const P = it.pts.map((q) => ({ x: this.tToX(q.t), y: this.pToY(q.p) }));
      if (it.type === 'long' || it.type === 'short') {
        const x1 = P[0].x, x2 = P[1].x;
        return [{ x: x1, y: P[0].y }, { x: x2, y: P[0].y }, { x: (x1 + x2) / 2, y: this.pToY(it.tp) }, { x: (x1 + x2) / 2, y: this.pToY(it.sl) }];
      }
      if (TOOLS[it.type] && TOOLS[it.type].n === -1) return [];
      if (TOOLS[it.type] && TOOLS[it.type].handles) return TOOLS[it.type].handles(P, it, this.H(this.ctx, it, this.geom()));
      return P;
    }
    hitTest(e) {
      if (this.hidden) return null;
      const r = this.canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const g = this.geom();
      if (x < g.left || x > g.left + g.width || y < 0 || y > g.height) return null;
      for (let k = this.items.length - 1; k >= 0; k--) {
        const it = this.items[k];
        if (it.hidden || (TDS.visibleOnTf && !TDS.visibleOnTf(it, this.view.state.interval))) continue;
        if (it.id === this.sel) {
          const hs = this.handlesOf(it);
          for (let i = 0; i < hs.length; i++) if (hs[i].x != null && Math.hypot(hs[i].x - x, hs[i].y - y) < 8) return { item: it, handle: i };
        }
        if (this.hitShape(it, x, y, g)) return { item: it, handle: null };
      }
      return null;
    }
    hitShape(it, x, y, g) {
      const P = it.pts.map((q) => ({ x: this.tToX(q.t), y: this.pToY(q.p) }));
      if (P.some((q) => q.x == null || q.y == null)) return false;
      const near = (ax, ay, bx, by, tol = 6) => distSeg(x, y, ax, ay, bx, by) < tol;
      const W = g.left + g.width;
      switch (it.type) {
        case 'hline': return Math.abs(y - P[0].y) < 6;
        case 'hray': return Math.abs(y - P[0].y) < 6 && x >= P[0].x - 6;
        case 'vline': return Math.abs(x - P[0].x) < 6;
        case 'trend': case 'arrow': case 'measure': return near(P[0].x, P[0].y, P[1].x, P[1].y);
        case 'ray': case 'extended': { const [a, b] = extendLine(P[0], P[1], g.left, W, it.type === 'extended'); return near(a.x, a.y, b.x, b.y); }
        case 'rect': { const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x), y1 = Math.min(P[0].y, P[1].y), y2 = Math.max(P[0].y, P[1].y); return x >= x1 - 5 && x <= x2 + 5 && y >= y1 - 5 && y <= y2 + 5; }
        case 'ellipse': { const cx = (P[0].x + P[1].x) / 2, cy = (P[0].y + P[1].y) / 2, rx = Math.abs(P[1].x - P[0].x) / 2 + 4, ry = Math.abs(P[1].y - P[0].y) / 2 + 4; return ((x - cx) ** 2) / rx ** 2 + ((y - cy) ** 2) / ry ** 2 <= 1; }
        case 'channel': { if (P.length < 3) return false; const off = P[2].y - lineYAt(P[0], P[1], P[2].x); return near(P[0].x, P[0].y, P[1].x, P[1].y) || near(P[0].x, P[0].y + off, P[1].x, P[1].y + off) || (y >= Math.min(lineYAt(P[0], P[1], x), lineYAt(P[0], P[1], x) + off) && y <= Math.max(lineYAt(P[0], P[1], x), lineYAt(P[0], P[1], x) + off) && x >= Math.min(P[0].x, P[1].x) && x <= Math.max(P[0].x, P[1].x)); }
        case 'fib': case 'fibext': { const ex = fibExtend(it.style); const x1 = ex === 'left' || ex === 'both' ? g.left : Math.min(...P.map((q) => q.x)), x2 = ex === 'right' || ex === 'both' ? W : Math.max(...P.map((q) => q.x)); const ys = this.fibYs(it); return (x >= x1 - 5 && x <= x2 + 5 && ys.some((yy) => Math.abs(yy - y) < 5)) || near(P[0].x, P[0].y, P[1].x, P[1].y); }
        case 'text': { this.ctx.font = `${it.style.fontSize}px sans-serif`; const w = this.ctx.measureText(it.style.text).width; return x >= P[0].x - 4 && x <= P[0].x + w + 4 && y >= P[0].y - it.style.fontSize - 4 && y <= P[0].y + 6; }
        case 'long': case 'short': { const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x); const ys = [this.pToY(it.tp), this.pToY(it.sl), P[0].y]; return x >= x1 && x <= x2 && y >= Math.min(...ys) && y <= Math.max(...ys); }
        case 'brush': { for (let i = 1; i < P.length; i++) if (near(P[i - 1].x, P[i - 1].y, P[i].x, P[i].y)) return true; return false; }
      }
      const T = TOOLS[it.type];
      if (T) {
        const H = this.H(this.ctx, it, g);
        if (T.hit) return !!T.hit(x, y, P, it, H);
        if (T.box) { const b = T.box(P, it, H); if (b && x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4) return true; }
        if (T.area) { const poly = T.area(P, it, H); if (poly && pointInPoly(x, y, poly)) return true; }
        const segs = T.segs ? T.segs(P, it, H) : P.slice(1).map((q, i) => [P[i], q]).concat(T.closed && P.length > 2 ? [[P[P.length - 1], P[0]]] : []);
        for (const [a, b] of segs) if (a && b && a.x != null && b.x != null && near(a.x, a.y, b.x, b.y, Math.max(6, (it.style.width || 1) / 2 + 3))) return true;
      }
      return false;
    }
    hitTradeLine(e) {
      const r = this.canvas.getBoundingClientRect();
      const y = e.clientY - r.top;
      for (const l of [...this.extra.previewLines, ...this.extra.tradeLines]) { const ly = this.pToY(l.price); if (ly != null && Math.abs(ly - y) < 5) return l; }
      return null;
    }
    fibPrice(it, l) {
      const P = it.pts; const rev = !!it.style.reverse;
      if (it.type === 'fib') { let a = P[0].p, b = P[1].p; if (rev) [a, b] = [b, a]; return b + (a - b) * l; }
      if (P.length < 3) return null;
      const d = (P[1].p - P[0].p) * (rev ? -1 : 1); return P[2].p + d * l;
    }
    fibYs(it) { return fibTable(it).filter((x) => x.on !== false).map((x) => { const pr = this.fibPrice(it, x.v); return pr == null ? null : this.pToY(pr); }).filter((y) => y != null); }

    // ---------- menus & settings ----------
    contextMenu(it, e) {
      menu(e.clientX, e.clientY, [
        { label: tr('drawingSettings'), icon: '⚙', onClick: () => this.openSettings(it) },
        { label: tr('clone'), icon: '⧉', onClick: () => { this.snapshot(); const c = JSON.parse(JSON.stringify(it)); c.id = uid(); c.pts = c.pts.map((q) => ({ t: q.t + this.view.step * 5, p: q.p })); this.items.push(c); this.save(); this.render(); } },
        { label: tr('lockD'), icon: it.locked ? '🔒' : '🔓', active: it.locked, onClick: () => { it.locked = !it.locked; this.save(); } },
        (it.type === 'hline' || it.type === 'hray' || it.type === 'trend') ? { label: tr('alertOnLine'), icon: '⏰', onClick: () => TDS.alerts.createFromDrawing(this.view, it) } : null,
        '-',
        { label: tr('remove'), icon: '🗑', danger: true, onClick: () => this.removeItem(it.id) },
      ].filter(Boolean));
    }
    removeItem(id) { this.snapshot(); this.items = this.items.filter((x) => x.id !== id); if (this.sel === id) this.sel = null; this.save(); this.render(); }
    removeSelected() { if (this.sel) this.removeItem(this.sel); }
    openSettings(it) {
      const s = it.style;
      const color = h('input', { type: 'color', value: toHex(s.color) });
      const width = h('select.inp', null, [1, 2, 3, 4].map((w) => h('option', { value: w, selected: s.width === w }, w + 'px')));
      const dash = h('select.inp', null, [[0, tr('solidL')], [1, tr('dashed')], [2, tr('dotted')]].map(([v, l]) => h('option', { value: v, selected: s.dash === v }, l)));
      const fillC = h('input', { type: 'color', value: toHex(s.fillColor) });
      const fill = h('input', { type: 'checkbox', checked: s.fill });
      const extL = h('input', { type: 'checkbox', checked: s.extendL });
      const extR = h('input', { type: 'checkbox', checked: s.extendR });
      const text = h('input.inp', { value: s.text || '' });
      const fsz = h('input.inp', { type: 'number', value: s.fontSize || 14, min: 8, max: 48 });
      const levels = h('input.inp', { value: (s.levels || (it.type === 'fibext' ? FIBEXT_LEVELS : FIB_LEVELS)).join(', ') });
      const row = (l, ...c) => h('label.row', null, h('span', null, l), ...c);
      const body = h('div.form', null,
        row(tr('color'), color), row(tr('width'), width), row(tr('lineStyle'), dash),
        ['rect', 'ellipse', 'channel', 'fib', 'fibext'].includes(it.type) ? row(tr('fill'), fill, fillC) : null,
        ['trend', 'channel', 'fib', 'fibext', 'rect'].includes(it.type) ? row(tr('extendLeft'), extL) : null,
        ['trend', 'channel', 'fib', 'fibext', 'rect'].includes(it.type) ? row(tr('extendRight'), extR) : null,
        row(tr('text'), text), row(tr('fontSize'), fsz),
        ['fib', 'fibext'].includes(it.type) ? row(tr('levels'), levels) : null,
      );
      TDS.modal({
        title: tr('drawingSettings'), body, width: 400,
        buttons: [{ label: tr('cancel') }, {
          label: tr('ok'), primary: true, onClick: () => {
            this.snapshot();
            const fa = hexA(fillC.value, 0.15);
            Object.assign(s, { color: color.value, width: +width.value, dash: +dash.value, fill: fill.checked, fillColor: fa, extendL: extL.checked, extendR: extR.checked, text: text.value, fontSize: +fsz.value || 14 });
            if (['fib', 'fibext'].includes(it.type)) { const lv = levels.value.split(/[,\s]+/).map(Number).filter((n) => isFinite(n)); if (lv.length) s.levels = lv; }
            TDS.store.set('style.' + it.type, { color: s.color, width: s.width, dash: s.dash, fill: s.fill, fillColor: s.fillColor });
            this.save(); this.render();
          },
        }],
      });
    }

    // ---------- rendering ----------
    resize() {
      const r = this.view.el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(r.width * dpr); this.canvas.height = Math.round(r.height * dpr);
      this.canvas.style.width = r.width + 'px'; this.canvas.style.height = r.height + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.render();
    }
    render() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = null; try { this._render(); } catch (e) { console.warn('draw', e); } });
    }
    _render() {
      const ctx = this.ctx; const v = this.view;
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      if (!v.series || !v.times.length) return;
      const g = this.geom();
      ctx.save();
      ctx.beginPath(); ctx.rect(g.left, 0, g.width, g.height); ctx.clip();
      // indicator boxes (e.g. FVG)
      for (const b of this.extra.boxes) {
        const x1 = this.tToX(b.t1), x2 = this.tToX(b.t2), y1 = this.pToY(b.top), y2 = this.pToY(b.bottom);
        if ([x1, x2, y1, y2].some((q) => q == null)) continue;
        ctx.fillStyle = b.color; ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        if (b.border) { ctx.strokeStyle = b.border; ctx.lineWidth = 1; ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); }
        if (b.text) { ctx.fillStyle = b.border || '#d1d4dc'; ctx.font = '10px sans-serif'; ctx.fillText(b.text, Math.min(x1, x2) + 3, Math.min(y1, y2) + 11); }
      }
      if (this.extra.analysis) this.drawAnalysis(ctx, g, this.extra.analysis);
      if (!this.hidden) {
        for (const it of this.items) if (!it.hidden && (!TDS.visibleOnTf || TDS.visibleOnTf(it, this.view.state.interval))) this.drawItem(ctx, it, g, it.id === this.sel || it.id === this.hover);
      }
      if (this.temp) this.drawItem(ctx, this.temp, g, true);
      if (this.tool && this.hoverPt && this.hoverPt.snapped) {
        const x = this.tToX(this.hoverPt.t), y = this.pToY(this.hoverPt.p);
        if (x != null && y != null) { ctx.save(); ctx.setLineDash([]); ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(212,175,55,.25)'; ctx.fill(); ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.restore(); }
      }
      if (this.measure) this.drawItem(ctx, this.measure, g, false);
      ctx.restore();
      this.drawTradeLines(ctx, g);
      v.drawCountdown(ctx, g);
    }
    setDash(ctx, d, w) { ctx.setLineDash(d === 1 ? [6 * w / 2 + 2, 4] : d === 2 ? [w, 3] : []); }
    drawItem(ctx, it, g, selected) {
      const s = it.style; const P = it.pts.map((q) => ({ x: this.tToX(q.t), y: this.pToY(q.p) }));
      if (P.some((q) => q.x == null || q.y == null)) return;
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width; this.setDash(ctx, s.dash, s.width); ctx.fillStyle = s.fillColor;
      const W = g.left + g.width;
      const line = (a, b) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
      const label = (txt, x, y, color, align = 'left') => { ctx.save(); ctx.setLineDash([]); ctx.font = `${s.fontSize || 12}px -apple-system, Segoe UI, Tahoma, sans-serif`; ctx.fillStyle = color || s.color; ctx.textAlign = align; ctx.fillText(txt, x, y); ctx.restore(); };
      switch (it.type) {
        case 'trend': {
          let [a, b] = [P[0], P[1]];
          if (s.extendL || s.extendR) { const [ea, eb] = extendLine(a, b, g.left, W, true); if (s.extendL) a = a.x < b.x ? ea : eb; if (s.extendR) b = a.x < b.x ? eb : ea; }
          line(a, b); if (s.text) label(s.text, (P[0].x + P[1].x) / 2, (P[0].y + P[1].y) / 2 - 6, s.textColor);
          const head = (from, to) => { const ang = Math.atan2(to.y - from.y, to.x - from.x); const L = 8 + s.width * 2; ctx.save(); ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(to.x - L * Math.cos(ang - 0.45), to.y - L * Math.sin(ang - 0.45)); ctx.lineTo(to.x, to.y); ctx.lineTo(to.x - L * Math.cos(ang + 0.45), to.y - L * Math.sin(ang + 0.45)); ctx.stroke(); ctx.restore(); };
          if (s.rightEnd === 'arrow') head(P[0], P[1]); if (s.leftEnd === 'arrow') head(P[1], P[0]);
          if (s.showStats) { const dp = it.pts[1].p - it.pts[0].p; const bars = Math.round((it.pts[1].t - it.pts[0].t) / this.view.step); label(`${TDS.fmtPrice(dp, this.view.precision)} (${((dp / it.pts[0].p) * 100).toFixed(2)}%) · ${bars} bars`, P[1].x + 6, P[1].y + 14, s.color); }
          if (s.showPrices) { label(TDS.fmtPrice(it.pts[0].p, this.view.precision), P[0].x, P[0].y + (P[0].y > P[1].y ? 14 : -6), s.color, 'center'); label(TDS.fmtPrice(it.pts[1].p, this.view.precision), P[1].x, P[1].y + (P[1].y > P[0].y ? 14 : -6), s.color, 'center'); }
          break;
        }
        case 'ray': { const [, b] = extendLine(P[0], P[1], g.left, W, false); line(P[0], b); break; }
        case 'extended': { const [a, b] = extendLine(P[0], P[1], g.left, W, true); line(a, b); break; }
        case 'arrow': {
          line(P[0], P[1]); const ang = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x); const L = 10 + s.width * 2;
          ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(P[1].x, P[1].y); ctx.lineTo(P[1].x - L * Math.cos(ang - 0.4), P[1].y - L * Math.sin(ang - 0.4)); ctx.lineTo(P[1].x - L * Math.cos(ang + 0.4), P[1].y - L * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fillStyle = s.color; ctx.fill();
          break;
        }
        case 'hline': case 'hray': {
          line({ x: it.type === 'hray' ? P[0].x : g.left, y: P[0].y }, { x: W, y: P[0].y });
          this.axisLabel(ctx, g, P[0].y, TDS.fmtPrice(it.pts[0].p, this.view.precision), s.color);
          if (s.text) label(s.text, (it.type === 'hray' ? P[0].x : g.left) + 6, P[0].y - 5);
          break;
        }
        case 'vline': line({ x: P[0].x, y: 0 }, { x: P[0].x, y: g.height }); if (s.text) label(s.text, P[0].x + 4, 14); break;
        case 'rect': {
          let x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x); if (s.extendR) x2 = W; if (s.extendL) x1 = g.left;
          const y1 = Math.min(P[0].y, P[1].y), hgt = Math.abs(P[1].y - P[0].y);
          if (s.fill) ctx.fillRect(x1, y1, x2 - x1, hgt); ctx.strokeRect(x1, y1, x2 - x1, hgt);
          if (s.text) label(s.text, x1 + 4, y1 + 14);
          break;
        }
        case 'ellipse': {
          ctx.beginPath(); ctx.ellipse((P[0].x + P[1].x) / 2, (P[0].y + P[1].y) / 2, Math.abs(P[1].x - P[0].x) / 2, Math.abs(P[1].y - P[0].y) / 2, 0, 0, Math.PI * 2);
          if (s.fill) ctx.fill(); ctx.stroke(); break;
        }
        case 'channel': {
          line(P[0], P[1]);
          if (P.length > 2) {
            const off = P[2].y - lineYAt(P[0], P[1], P[2].x);
            const a2 = { x: P[0].x, y: P[0].y + off }, b2 = { x: P[1].x, y: P[1].y + off };
            line(a2, b2);
            ctx.save(); ctx.setLineDash([4, 4]); ctx.lineWidth = 1; line({ x: P[0].x, y: P[0].y + off / 2 }, { x: P[1].x, y: P[1].y + off / 2 }); ctx.restore();
            if (s.fill) { ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(a2.x, a2.y); ctx.closePath(); ctx.fill(); }
          }
          break;
        }
        case 'fib': case 'fibext': {
          const tbl = fibTable(it).filter((x) => x.on !== false);
          const ex = fibExtend(s);
          const x1 = ex === 'left' || ex === 'both' ? g.left : Math.min(...P.map((q) => q.x)), x2 = ex === 'right' || ex === 'both' ? W : Math.max(...P.map((q) => q.x));
          const rows = tbl.map((x) => { const pr = this.fibPrice(it, x.v); return { ...x, pr, y: pr == null ? null : this.pToY(pr), c: s.oneColor ? s.oneColorValue || s.color : x.color }; }).filter((r) => r.y != null);
          const sorted = [...rows].sort((p, q) => p.y - q.y);
          ctx.save(); ctx.setLineDash([]);
          if (s.background !== false) for (let i = 1; i < sorted.length; i++) { ctx.fillStyle = hexA(sorted[i].c, s.bgOpacity != null ? s.bgOpacity : 0.12); ctx.fillRect(x1, sorted[i - 1].y, x2 - x1, sorted[i].y - sorted[i - 1].y); }
          ctx.lineWidth = s.levelsWidth || 1; this.setDash(ctx, s.levelsDash || 0, ctx.lineWidth);
          const fsz = s.fontSize || 12; ctx.font = fsz + 'px -apple-system, Segoe UI, Tahoma, sans-serif';
          const lh = s.labelsH || 'left', lvp = s.labelsV || 'middle';
          for (const r of rows) {
            ctx.strokeStyle = r.c; ctx.beginPath(); ctx.moveTo(x1, r.y); ctx.lineTo(x2, r.y); ctx.stroke();
            if (s.showLabels === false) continue;
            const lvTxt = s.levelsAs === 'percents' ? +(r.v * 100).toFixed(2) + '%' : String(r.v);
            const txt = (s.showLevels !== false ? lvTxt : '') + (s.prices !== false ? `${s.showLevels !== false ? ' ' : ''}(${TDS.fmtPrice(r.pr, this.view.precision)})` : '');
            if (!txt) continue;
            ctx.fillStyle = r.c; ctx.textAlign = lh === 'left' ? 'right' : lh === 'right' ? 'left' : 'center';
            const tx = lh === 'left' ? x1 - 4 : lh === 'right' ? x2 + 4 : (x1 + x2) / 2;
            const ty = lvp === 'top' ? r.y - 4 : lvp === 'bottom' ? r.y + fsz + 1 : r.y + fsz / 2 - 2;
            if (lh === 'left' && tx < g.left + 30) { ctx.textAlign = 'left'; ctx.fillText(txt, x1 + 4, r.y - 3); } else ctx.fillText(txt, tx, ty);
          }
          ctx.restore();
          if (s.trendLine !== false) { ctx.save(); ctx.strokeStyle = s.trendColor || s.color; ctx.lineWidth = 1; this.setDash(ctx, s.trendDash != null ? s.trendDash : 1, 1); line(P[0], P[1]); if (P[2]) line(P[1], P[2]); ctx.restore(); }
          if (s.text) label(s.text, (x1 + x2) / 2, Math.min(...rows.map((r) => r.y)) - 6, s.textColor || s.color, 'center');
          break;
        }
        case 'text': {
          ctx.save(); ctx.font = `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${s.fontSize}px -apple-system, Segoe UI, Tahoma, sans-serif`; ctx.fillStyle = s.textColor || s.color;
          String(s.text).split('\n').forEach((ln, k) => ctx.fillText(ln, P[0].x, P[0].y + k * (s.fontSize + 4))); ctx.restore();
          break;
        }
        case 'measure': {
          const dp = it.pts[1].p - it.pts[0].p, pct = (dp / it.pts[0].p) * 100;
          const bars = Math.round((it.pts[1].t - it.pts[0].t) / this.view.step);
          const up = dp >= 0; const col = up ? 'rgba(41,98,255,' : 'rgba(242,54,69,';
          ctx.fillStyle = col + '0.18)'; ctx.fillRect(Math.min(P[0].x, P[1].x), Math.min(P[0].y, P[1].y), Math.abs(P[1].x - P[0].x), Math.abs(P[1].y - P[0].y));
          ctx.strokeStyle = col + '1)'; ctx.setLineDash([]); ctx.lineWidth = 1; line(P[0], P[1]);
          const txt = `${TDS.fmtPrice(dp, this.view.precision)} (${pct.toFixed(2)}%)  ${bars} bars`;
          ctx.font = '12px sans-serif'; const w = ctx.measureText(txt).width + 12;
          const bx = (P[0].x + P[1].x) / 2 - w / 2, by = up ? Math.min(P[0].y, P[1].y) - 26 : Math.max(P[0].y, P[1].y) + 6;
          ctx.fillStyle = col + '0.9)'; roundRect(ctx, bx, by, w, 20, 4); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(txt, bx + 6, by + 14);
          break;
        }
        case 'long': case 'short': {
          const x1 = Math.min(P[0].x, P[1].x), x2 = Math.max(P[0].x, P[1].x); const ye = P[0].y, ytp = this.pToY(it.tp), ysl = this.pToY(it.sl);
          if (ytp == null || ysl == null) break;
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(8,153,129,0.22)'; ctx.fillRect(x1, Math.min(ye, ytp), x2 - x1, Math.abs(ytp - ye));
          ctx.fillStyle = 'rgba(242,54,69,0.22)'; ctx.fillRect(x1, Math.min(ye, ysl), x2 - x1, Math.abs(ysl - ye));
          ctx.strokeStyle = '#787b86'; ctx.lineWidth = 1; line({ x: x1, y: ye }, { x: x2, y: ye });
          const e = it.pts[0].p; const tpD = Math.abs(it.tp - e), slD = Math.abs(it.sl - e);
          const rr = slD ? (tpD / slD).toFixed(2) : '∞';
          ctx.font = '11px sans-serif'; ctx.fillStyle = '#fff';
          const tag = (txt, y, bg) => { const w = ctx.measureText(txt).width + 10; const x = (x1 + x2) / 2 - w / 2; ctx.fillStyle = bg; roundRect(ctx, x, y - 9, w, 18, 3); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(txt, x + 5, y + 4); };
          tag(`TP ${TDS.fmtPrice(it.tp, this.view.precision)}  ${((tpD / e) * 100).toFixed(2)}%`, ytp + (ytp < ye ? -12 : 12), '#089981');
          tag(`SL ${TDS.fmtPrice(it.sl, this.view.precision)}  ${((slD / e) * 100).toFixed(2)}%`, ysl + (ysl < ye ? -12 : 12), '#f23645');
          tag(`${it.type === 'long' ? 'Long' : 'Short'}  R:R ${rr}`, ye, '#2a2e39');
          break;
        }
        case 'brush': {
          ctx.beginPath(); P.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); break;
        }
        default: {
          const T = TOOLS[it.type];
          if (T && T.draw) { ctx.save(); try { T.draw(ctx, P, it, this.H(ctx, it, g)); } catch (err) { console.warn(it.type, err); } ctx.restore(); }
        }
      }
      if (selected && !it.locked) {
        ctx.setLineDash([]);
        for (const hp of this.handlesOf(it)) {
          if (hp.x == null || hp.y == null) continue;
          ctx.beginPath(); ctx.arc(hp.x, hp.y, 4.5, 0, Math.PI * 2); ctx.fillStyle = this.view.settings.theme === 'light' ? '#fff' : '#131722'; ctx.fill(); ctx.strokeStyle = '#2962ff'; ctx.lineWidth = 1.5; ctx.stroke();
        }
      }
    }
    // helpers handed to tools from tools.js
    H(ctx, it, g) {
      const L = this; const s = it.style; const W = g.left + g.width;
      const font = (sz) => `${sz || s.fontSize || 12}px -apple-system, Segoe UI, Tahoma, sans-serif`;
      return {
        L, g, W, s, ctx, view: this.view, step: this.view.step, prec: this.view.precision,
        X: (t) => L.tToX(t), Y: (p) => L.pToY(p), T: (x) => L.xToT(x), P: (y) => L.yToP(y),
        fp: (p) => TDS.fmtPrice(p, L.view.precision), hexA, extendLine, lineYAt, roundRect, distSeg,
        line(a, b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); },
        poly(pts, close, fill) { if (!pts.length) return; ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); if (close) ctx.closePath(); if (fill) ctx.fill(); ctx.stroke(); },
        fillPoly(pts, color) { ctx.save(); ctx.fillStyle = color; ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); ctx.fill(); ctx.restore(); },
        dashed(fn, d = [4, 4], w = 1) { ctx.save(); ctx.setLineDash(d); ctx.lineWidth = w; fn(); ctx.restore(); },
        text(txt, x, y, color, align = 'left', size, bold) { ctx.save(); ctx.setLineDash([]); ctx.font = (bold ? 'bold ' : '') + font(size); ctx.fillStyle = color || s.color; ctx.textAlign = align; ctx.fillText(txt, x, y); ctx.restore(); },
        measure(txt, size) { ctx.save(); ctx.font = font(size); const w = ctx.measureText(txt).width; ctx.restore(); return w; },
        tag(txt, x, y, bg, fg = '#fff', align = 'center', size = 11) {
          ctx.save(); ctx.setLineDash([]); ctx.font = font(size); const w = ctx.measureText(txt).width + 10; const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
          ctx.fillStyle = bg; roundRect(ctx, x0, y - 9, w, 18, 3); ctx.fill(); ctx.fillStyle = fg; ctx.fillText(txt, x0 + 5, y + 4); ctx.restore(); return { x: x0, y: y - 9, w, h: 18 };
        },
        arrowHead(a, b, size) { const ang = Math.atan2(b.y - a.y, b.x - a.x); const Ls = size || 8 + (s.width || 1) * 2; ctx.save(); ctx.setLineDash([]); ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - Ls * Math.cos(ang - 0.4), b.y - Ls * Math.sin(ang - 0.4)); ctx.lineTo(b.x - Ls * Math.cos(ang + 0.4), b.y - Ls * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fill(); ctx.restore(); },
        ray(a, b) { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1; const k = 5000 / d; return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; },
        hline(y, x1 = g.left, x2 = W) { ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); },
        vline(x) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, g.height); ctx.stroke(); },
        axis(y, txt, color) { L.axisLabel(ctx, g, y, txt, color || s.color); },
        bars(t1, t2) { const a = Math.min(t1, t2), b = Math.max(t1, t2); return L.view.bars.filter((q) => q.time >= a && q.time <= b); },
        fill: s.fill !== false ? (s.fillColor || hexA(s.color, 0.12)) : null,
      };
    }
    axisLabel(ctx, g, y, text, color) {
      ctx.save(); ctx.setLineDash([]);
      const right = this.view.settings.scalePos !== 'left';
      const x = right ? g.left + g.width : 0; const w = right ? this.view.chart.priceScale('right').width() : g.left;
      ctx.beginPath(); ctx.rect(0, 0, this.canvas.width, this.canvas.height); ctx.clip();
      ctx.fillStyle = color; ctx.fillRect(x, y - 9, w, 18);
      ctx.fillStyle = '#fff'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(text, x + w / 2, y + 4);
      ctx.restore();
    }
    // projected candles from the reversal zone (AI)
    drawGhost(ctx, g, G) {
      const set = this.view.settings; const up = set.upColor, dn = set.downColor;
      const rz = G.rz;
      const x1 = this.tToX(rz.t1), x2 = this.tToX(rz.t2 + this.view.step), y1 = this.pToY(rz.top), y2 = this.pToY(rz.bottom);
      if ([x1, x2, y1, y2].every((q) => q != null)) {
        const col = G.dir > 0 ? up : dn;
        ctx.fillStyle = TDS.colorUtil.hexA(col, 0.13);
        ctx.fillRect(x1, Math.min(y1, y2), x2 - x1, Math.abs(y2 - y1));
        ctx.strokeStyle = col; ctx.setLineDash([4, 3]); ctx.lineWidth = 1; ctx.strokeRect(x1, Math.min(y1, y2), x2 - x1, Math.abs(y2 - y1));
        ctx.setLineDash([]); ctx.font = 'bold 11px sans-serif'; ctx.fillStyle = col;
        ctx.fillText(G.label, x1 + 4, (G.dir > 0 ? Math.max(y1, y2) + 13 : Math.min(y1, y2) - 5));
      }
      const xa = this.tToX(G.candles[0].t), xb = G.candles[1] ? this.tToX(G.candles[1].t) : null;
      const bw = Math.max(1, Math.min(18, (xb != null && xa != null ? Math.abs(xb - xa) : 6) * 0.62));
      ctx.save(); ctx.globalAlpha = 0.55;
      for (const c of G.candles) {
        const x = this.tToX(c.t); if (x == null || x > g.left + g.width + bw) continue;
        const yo = this.pToY(c.o), yc = this.pToY(c.c), yh = this.pToY(c.h), yl = this.pToY(c.l); if ([yo, yc, yh, yl].some((q) => q == null)) continue;
        const col = c.c >= c.o ? up : dn;
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(x, yh); ctx.lineTo(x, yl); ctx.stroke();
        ctx.fillStyle = col; ctx.setLineDash([3, 2]);
        const top = Math.min(yo, yc), hgt = Math.max(1, Math.abs(yc - yo));
        ctx.globalAlpha = 0.28; ctx.fillRect(x - bw / 2, top, bw, hgt);
        ctx.globalAlpha = 0.85; ctx.strokeRect(x - bw / 2, top, bw, hgt); ctx.globalAlpha = 0.55;
      }
      ctx.restore();
    }
    drawAnalysis(ctx, g, A) {
      const W = g.left + g.width;
      ctx.save(); ctx.font = '11px sans-serif';
      if (A.ghost) this.drawGhost(ctx, g, A.ghost);
      for (const z of A.zones || []) {
        const x1 = this.tToX(z.t1), x2 = Math.min(W, this.tToX(z.t2) ?? W), y1 = this.pToY(z.top), y2 = this.pToY(z.bottom);
        if ([x1, y1, y2].some((q) => q == null)) continue;
        ctx.fillStyle = z.color; ctx.fillRect(x1, Math.min(y1, y2), x2 - x1, Math.abs(y2 - y1));
        if (z.label) { ctx.fillStyle = '#d1d4dc'; ctx.fillText(z.label, x2 - ctx.measureText(z.label).width - 6, Math.min(y1, y2) + 11); }
      }
      for (const l of A.hlines || []) {
        const y = this.pToY(l.p); if (y == null) continue;
        ctx.strokeStyle = l.color; ctx.lineWidth = 1; ctx.setLineDash(l.dash ? [5, 4] : []);
        ctx.beginPath(); ctx.moveTo(g.left, y); ctx.lineTo(W, y); ctx.stroke();
        if (l.label) { ctx.fillStyle = l.color; ctx.fillText(`${l.label}  ${TDS.fmtPrice(l.p, this.view.precision)}`, W - 150, y - 3); }
      }
      for (const v of A.vlines || []) {
        const x = this.tToX(v.t); if (x == null) continue;
        ctx.strokeStyle = v.color; ctx.lineWidth = 1; ctx.setLineDash(v.dash ? [4, 4] : []);
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, g.height); ctx.stroke();
        if (v.label) { ctx.fillStyle = v.color; ctx.fillText(v.label, x + 3, 14); }
      }
      for (const l of A.lines || []) {
        let a = { x: this.tToX(l.t1), y: this.pToY(l.p1) }, b = { x: this.tToX(l.t2), y: this.pToY(l.p2) };
        if ([a.x, a.y, b.x, b.y].some((q) => q == null)) continue;
        if (l.extend) b = extendLine(a, b, g.left, W, false)[1];
        ctx.strokeStyle = l.color; ctx.lineWidth = l.width || 1; ctx.setLineDash(l.dash ? [5, 4] : []);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        if (l.label) { ctx.fillStyle = l.color; ctx.fillText(l.label, Math.min(W - 60, b.x - 40), b.y - 4); }
      }
      ctx.setLineDash([]); ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
      for (const t of A.labels || []) {
        const x = this.tToX(t.t), y = this.pToY(t.p); if (x == null || y == null) continue;
        const yy = t.pos === 'below' ? y + 16 : y - 8;
        ctx.fillStyle = t.color; ctx.fillText(t.text, x, yy);
      }
      ctx.restore();
    }
    drawTradeLines(ctx, g) {
      const fp = this.extra.fibPreview;
      if (fp) {
        ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 1;
        const xa = this.tToX(fp.ta), xb = this.tToX(fp.tb), ya = this.pToY(fp.a), yb = this.pToY(fp.b);
        if ([xa, xb, ya, yb].every((q) => q != null)) {
          ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke();
          for (const L of [0, 0.5, ...fp.levels]) { const p = fp.side === 'buy' ? fp.a + (fp.b - fp.a) * L : fp.a - (fp.a - fp.b) * L; const y = this.pToY(p); if (y == null) continue; ctx.beginPath(); ctx.moveTo(Math.min(xa, xb), y); ctx.lineTo(g.left + g.width, y); ctx.stroke(); ctx.fillStyle = '#d4af37'; ctx.font = '10px sans-serif'; ctx.fillText('Fib ' + L, Math.min(xa, xb) + 3, y - 3); }
        }
        ctx.restore();
      }
      for (const l of [...this.extra.tradeLines, ...this.extra.previewLines]) {
        const price = l.dragPrice != null ? l.dragPrice : l.price;
        const y = this.pToY(price); if (y == null || y < 0 || y > g.height) continue;
        ctx.save(); ctx.strokeStyle = l.color; ctx.lineWidth = l.id && String(l.id).startsWith('pv') ? 1.5 : 1; ctx.setLineDash(l.kind === 'entry' ? [] : [5, 4]);
        ctx.beginPath(); ctx.moveTo(g.left, y); ctx.lineTo(g.left + g.width, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = '11px sans-serif';
        const txt = l.label + (l.dragPrice != null ? '  → ' + TDS.fmtPrice(l.dragPrice, this.view.precision) : '');
        const w = ctx.measureText(txt).width + 12; const x = g.left + g.width - w - 70;
        ctx.fillStyle = l.color; roundRect(ctx, x, y - 9, w, 18, 3); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(txt, x + 6, y + 4);
        ctx.restore();
        this.axisLabel(ctx, g, y, TDS.fmtPrice(price, this.view.precision), l.color);
      }
    }
  }

  // ---------- geometry helpers ----------
  function distSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay; const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function lineYAt(a, b, x) { return b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x); }
  function extendLine(a, b, xmin, xmax, both) {
    if (a.x === b.x) return [{ x: a.x, y: both ? -1e4 : a.y }, { x: a.x, y: b.y > a.y ? 1e4 : -1e4 }];
    const dir = b.x > a.x ? 1 : -1;
    const end = { x: dir > 0 ? xmax : xmin, y: lineYAt(a, b, dir > 0 ? xmax : xmin) };
    const start = both ? { x: dir > 0 ? xmin : xmax, y: lineYAt(a, b, dir > 0 ? xmin : xmax) } : a;
    return [start, end];
  }
  function pointInPoly(x, y, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; }
  function roundRect(ctx, x, y, w, hh, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r); ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function toHex(c) {
    if (!c) return '#2962ff'; if (c[0] === '#') return c.slice(0, 7);
    const m = c.match(/\d+(\.\d+)?/g); if (!m) return '#2962ff';
    return '#' + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('');
  }
  function hexA(hex, a) { const h2 = toHex(hex).slice(1); const n = parseInt(h2, 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }

  TDS.DrawingLayer = DrawingLayer;
  TDS.DRAW_TOOLS = TOOLS;
  TDS.DRAW_DEF_STYLE = DEF_STYLE;
  TDS.fibModel = { FIB_TABLE, FIBEXT_TABLE, fibTable, fibExtend };
  TDS.drawGeom = { distSeg, lineYAt, extendLine, pointInPoly, roundRect };
  TDS.colorUtil = { toHex, hexA };
})();
