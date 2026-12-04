'use strict';
(function () {
  const LWC = window.LightweightCharts;
  const { h, t: tr, fmtPrice, fmtVol, tfSeconds, Emitter, debounce } = TDS;

  const TYPES = ['candles', 'hollow', 'bars', 'heikin', 'line', 'area', 'baseline', 'columns'];

  /** TradingView-style "Visibility" tab: show an indicator/drawing only on chosen timeframe ranges */
  function visibleOnTf(obj, interval) {
    const v = obj && obj.visibility; if (!v) return true;
    const m = String(interval).match(/^(\d+)([smhDWM])$/); if (!m) return true;
    const unit = m[2], n = +m[1]; const r = v[unit]; if (!r) return true;
    if (r.on === false) return false;
    return n >= (r.from || 1) && n <= (r.to || 1e9);
  }
  TDS.visibleOnTf = visibleOnTf;

  class ChartView extends Emitter {
    /**
     * @param {HTMLElement} host
     * @param {{symbol:string, interval:string, type:string, indicators:Array}} state
     */
    constructor(host, state) {
      super();
      this.state = { symbol: 'BINANCE:BTCUSDT', interval: '1h', type: 'candles', indicators: [], ...state };
      this.settings = TDS.settings.get();
      this.bars = []; this.times = []; this.step = 60; this.precision = 2;
      this.indSeries = []; this.indResults = new Map(); this.seriesInst = new Map(); this.selInd = null;
      this.hist = []; this.fut = []; this._lastSnap = null; this._restoring = false;
      this.on('state', () => this.commitHist());
      this.el = h('div.chart-cell', { dir: 'ltr' });
      this.legend = h('div.legend');
      this.statusDot = h('span.live-dot');
      this.loadingEl = h('div.chart-loading', null, tr('loading'));
      this.chartHost = h('div.chart-host');
      this.tzClock = h('div.tz-clock', { title: 'Timezone', onclick: (e) => { e.stopPropagation(); TDS.ui.tzMenu(e.currentTarget); } });
      // TradingView-style scale switches next to the clock: auto · % · log
      const setMode = (m) => { const cur = TDS.settings.get(); TDS.settings.set(m === 'pct' ? { percentScale: !cur.percentScale, logScale: false } : m === 'log' ? { logScale: !cur.logScale, percentScale: false } : { autoScale: true }); if (m === 'auto') this.chart.priceScale(this.settings.scalePos === 'left' ? 'left' : 'right').applyOptions({ autoScale: true }); };
      this.scaleBtns = h('div.scale-btns', null,
        h('button', { title: tr('autoScale'), onclick: (e) => { e.stopPropagation(); setMode('auto'); } }, 'A'),
        h('button', { title: tr('percentScale'), onclick: (e) => { e.stopPropagation(); setMode('pct'); } }, '%'),
        h('button', { title: tr('logScale'), onclick: (e) => { e.stopPropagation(); setMode('log'); } }, 'log'));
      this.el.append(this.chartHost, this.legend, this.loadingEl, this.tzClock, this.scaleBtns);
      host.append(this.el);
      this._createChart();
      this.draw = new TDS.DrawingLayer(this);
      this._ro = new ResizeObserver(() => this.draw.resize());
      this._ro.observe(this.el);
      this.el.addEventListener('mousedown', () => { TDS.activeView = this; this.emit('focus'); }, true);
      this._unsubSettings = TDS.settings.onChange((s) => { this.settings = s; this.applySettings(); });
      this._countdownTimer = setInterval(() => this.draw.render(), 1000);
      this._recalc = debounce(() => this.computeIndicators(), 600);
      this.load();
    }

    // ---------------- chart setup ----------------
    _chartOptions() {
      const s = this.settings;
      const right = s.scalePos !== 'left';
      const mode = s.logScale ? LWC.PriceScaleMode.Logarithmic : s.percentScale ? LWC.PriceScaleMode.Percentage : LWC.PriceScaleMode.Normal;
      const scale = { visible: true, mode, autoScale: s.autoScale, borderColor: s.scaleBorder, scaleMargins: { top: s.marginTop / 100, bottom: s.marginBottom / 100 } };
      const off = TDS.settings.tzOffset();
      return {
        autoSize: true,
        layout: {
          background: s.bgType === 'gradient' ? { type: LWC.ColorType.VerticalGradient, topColor: s.bg, bottomColor: s.bg2 } : { type: LWC.ColorType.Solid, color: s.bg },
          textColor: s.textColor, fontSize: s.fontSize, fontFamily: '-apple-system, "Segoe UI", Tahoma, Roboto, sans-serif',
          attributionLogo: false,
          panes: { separatorColor: s.scaleBorder, separatorHoverColor: 'rgba(41,98,255,0.3)', enableResize: true },
        },
        grid: { vertLines: { visible: s.gridV, color: s.gridColor }, horzLines: { visible: s.gridH, color: s.gridColor } },
        crosshair: { mode: s.crosshairMode, vertLine: { color: s.crosshairColor, labelBackgroundColor: '#363a45', style: LWC.LineStyle.Dashed }, horzLine: { color: s.crosshairColor, labelBackgroundColor: '#363a45', style: LWC.LineStyle.Dashed } },
        rightPriceScale: { ...scale, visible: right },
        leftPriceScale: { ...scale, visible: !right },
        timeScale: { borderColor: s.scaleBorder, timeVisible: true, secondsVisible: false, rightOffset: s.rightOffset, barSpacing: 7, minBarSpacing: 0.5 },
        localization: {
          locale: 'en-US',
          timeFormatter: (t) => fmtTime(t - 0, this.state.interval),
        },
        handleScale: { axisPressedMouseMove: { time: true, price: true } },
        kineticScroll: { mouse: false, touch: true },
        _off: off,
      };
    }
    _createChart() {
      const opts = this._chartOptions(); delete opts._off;
      this.chart = LWC.createChart(this.chartHost, opts);
      this.chart.subscribeCrosshairMove((p) => { this._hoverSeries = p && p.hoveredSeries; const hov = this._hoverSeries && this.seriesInst.get(this._hoverSeries); this.chartHost.style.cursor = hov ? 'pointer' : ''; this._onCrosshair(p); });
      if (this.chart.subscribeDblClick) this.chart.subscribeDblClick((p) => { const id = p && p.hoveredSeries && this.seriesInst.get(p.hoveredSeries); const inst = id && this.state.indicators.find((x) => x.id === id); if (inst) TDS.ui.indicatorSettings(this, inst); });
      this.chart.subscribeClick((p) => { if (this._replayPick) { const t = p && p.time != null ? p.time - this.off : null; TDS.bus.emit('chartClick', { view: this, time: t }); return; } });
      this.chart.subscribeClick((p) => { if (p && p.hoveredSeries && p.hoveredSeries === this.volSeries) { this.selectVolume(p.point); return; } const id = p && p.hoveredSeries && this.seriesInst.get(p.hoveredSeries); if (id) this.selectIndicator(id, p.point); else if (this.selInd) this.selectIndicator(null); });
      this.chartHost.addEventListener('contextmenu', (e) => {
        const id = this._hoverSeries && this.seriesInst.get(this._hoverSeries);
        if (!id) { e.preventDefault(); this.chartMenu(e); return; }
        e.preventDefault(); e.stopPropagation();
        this.selectIndicator(id);
        const inst = this.state.indicators.find((i) => i.id === id);
        TDS.menu(e.clientX, e.clientY, [
          { header: TDS.indName(inst) },
          { label: tr('settings'), icon: '⚙', onClick: () => TDS.ui.indicatorSettings(this, inst) },
          { label: inst.hidden ? tr('show') : tr('hide'), icon: '👁', onClick: () => this.updateIndicator(id, { hidden: !inst.hidden }) },
          '-',
          { label: tr('remove'), icon: '🗑', danger: true, onClick: () => this.removeIndicator(id) },
        ]);
      });
      this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => { this.draw && this.draw.render(); this._maybeLoadMore(r); });
      this.chart.subscribeClick(() => this.emit('focus'));
    }
    applySettings() {
      if (this.scaleBtns) { const st = TDS.settings.get(); const [a, pc, lg] = this.scaleBtns.children; pc.classList.toggle('on', !!st.percentScale); lg.classList.toggle('on', !!st.logScale); a.classList.toggle('on', !st.percentScale && !st.logScale); }
      if (this.bars && this.bars.length && this.step < 86400 && TDS.settings.tzOffset() !== this.off) { this.load(); }
      const opts = this._chartOptions(); delete opts._off;
      this.chart.applyOptions(opts);
      this._styleMainSeries();
      this._watermark();
      if (this.volSeries) { this.chart.removeSeries(this.volSeries); this.volSeries = null; }
      this._setVolume();
      this.renderLegend();
      this.draw.render();
    }
    _watermark() {
      try {
        if (this.wm) { this.wm.detach(); this.wm = null; }
        if (this.settings.watermark) {
          this.wm = LWC.createImageWatermark(this.chart.panes()[0], 'img/logo.png', { alpha: this.settings.watermarkOpacity, padding: 40, maxHeight: 220, maxWidth: 220 });
        }
      } catch (e) { console.warn('watermark', e); }
    }

    _mainSeriesDef() {
      const t = this.state.type;
      if (t === 'bars') return LWC.BarSeries;
      if (t === 'line') return LWC.LineSeries;
      if (t === 'area') return LWC.AreaSeries;
      if (t === 'baseline') return LWC.BaselineSeries;
      if (t === 'columns') return LWC.HistogramSeries;
      return LWC.CandlestickSeries;
    }
    _styleMainSeries() {
      if (!this.series) return;
      const s = this.settings; const t = this.state.type;
      const base = { priceLineVisible: s.lastPriceLine, lastValueVisible: s.priceLabel, priceFormat: { type: 'price', precision: this.precision, minMove: 1 / 10 ** this.precision }, priceScaleId: s.scalePos === 'left' ? 'left' : 'right' };
      if (t === 'candles' || t === 'heikin' || t === 'hollow') {
        Object.assign(base, {
          upColor: t === 'hollow' ? 'rgba(0,0,0,0)' : (s.body ? s.upColor : 'rgba(0,0,0,0)'), downColor: s.body ? s.downColor : 'rgba(0,0,0,0)',
          borderVisible: s.borders || t === 'hollow', borderUpColor: s.borderUp, borderDownColor: s.borderDown,
          wickVisible: s.wick, wickUpColor: s.wickUp, wickDownColor: s.wickDown,
        });
      } else if (t === 'bars') Object.assign(base, { upColor: s.upColor, downColor: s.downColor, thinBars: false });
      else if (t === 'line') Object.assign(base, { color: '#2962ff', lineWidth: 2 });
      else if (t === 'area') Object.assign(base, { lineColor: '#2962ff', topColor: 'rgba(41,98,255,0.35)', bottomColor: 'rgba(41,98,255,0.02)', lineWidth: 2 });
      else if (t === 'baseline') Object.assign(base, { baseValue: { type: 'price', price: this.bars.length ? this.bars[Math.max(0, this.bars.length - 300)].close : 0 }, topLineColor: s.upColor, bottomLineColor: s.downColor, topFillColor1: hexA(s.upColor, 0.28), topFillColor2: hexA(s.upColor, 0.05), bottomFillColor1: hexA(s.downColor, 0.05), bottomFillColor2: hexA(s.downColor, 0.28) });
      else if (t === 'columns') Object.assign(base, { color: s.upColor });
      this.series.applyOptions(base);
    }
    _buildMainSeries() {
      if (this.series) { try { this.markersApi && this.markersApi.detach(); } catch {} this.chart.removeSeries(this.series); this.markersApi = null; }
      this.series = this.chart.addSeries(this._mainSeriesDef(), {}, 0);
      this._styleMainSeries();
      this.markersApi = LWC.createSeriesMarkers(this.series, []);
    }
    _setVolume() {
      if (!this.settings.volumeOverlay || this.state.noVolume || this.state.indicators.some((i) => i.defId === 'volume')) return;
      this.volSeries = this.chart.addSeries(LWC.HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }, 0);
      this.volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      this._setVolData();
    }
    /** Volume overlay behaves like an indicator: hide / remove / restore (per chart, undo-able) */
    setVolume(on) {
      this.state.noVolume = !on;
      if (this.volSeries) { try { this.chart.removeSeries(this.volSeries); } catch {} this.volSeries = null; }
      if (on) this._setVolume();
      if (this._selBar && this.selInd === '__vol') this.selectIndicator(null);
      this.emit('state'); this.renderLegend();
    }
    selectVolume(point) {
      this.selectIndicator(null); this.selInd = '__vol';
      const bar = h('div.ind-selbar', null, h('b', null, 'Volume'),
        h('button', { title: tr('volumeAsIndicator'), onclick: () => { this.setVolume(false); this.addIndicator({ kind: 'builtin', defId: 'volume', values: {} }); } }, '⚙'),
        h('button.del', { title: tr('remove') + ' (Delete)', onclick: () => this.setVolume(false) }, '🗑'));
      const x = point ? point.x : 120, y = point ? point.y : 80;
      bar.style.left = Math.max(8, Math.min(this.el.clientWidth - 220, x + 12)) + 'px'; bar.style.top = Math.max(8, y - 44) + 'px';
      this.el.append(bar); this._selBar = bar; TDS.activeView = this;
    }
    _setVolData() {
      if (!this.volSeries) return;
      const s = this.settings; const off = this.off;
      this.volSeries.setData(this.bars.map((b) => ({ time: b.time + off, value: b.volume || 0, color: b.close >= b.open ? hexA(s.upColor, 0.35) : hexA(s.downColor, 0.35) })));
    }

    // ---------------- data ----------------
    _toSeries(bars) {
      const off = this.off; const t = this.state.type; const s = this.settings;
      const src = t === 'heikin' ? TDS.ta.heikin(bars) : bars;
      if (t === 'line' || t === 'area' || t === 'baseline') return src.map((b) => ({ time: b.time + off, value: b.close }));
      if (t === 'columns') return src.map((b, i) => ({ time: b.time + off, value: b.close, color: b.close >= (i ? src[i - 1].close : b.open) ? hexA(s.upColor, 0.8) : hexA(s.downColor, 0.8) }));
      if (s.colorBarsPrev && t !== 'heikin') {
        return src.map((b, i) => { const up = i ? b.close >= src[i - 1].close : b.close >= b.open; const c = up ? s.upColor : s.downColor; return { time: b.time + off, open: b.open, high: b.high, low: b.low, close: b.close, color: c, borderColor: c, wickColor: c }; });
      }
      return src.map((b) => ({ time: b.time + off, open: b.open, high: b.high, low: b.low, close: b.close }));
    }
    async load() {
      const myLoad = (this._loadSeq = (this._loadSeq || 0) + 1);
      if (this.unsub) { this.unsub(); this.unsub = null; }
      this.loadingEl.textContent = tr('loading'); this.loadingEl.style.display = '';
      this.exhausted = false;
      this.step = tfSeconds(this.state.interval);
      // daily and higher bars stay on their calendar date (like TradingView)
      this.off = this.step >= 86400 ? 0 : TDS.settings.tzOffset();
      this._buildMainSeries();
      this._watermark();
      let bars = [];
      this.chart.applyOptions({ timeScale: { secondsVisible: /s$/.test(this.state.interval) } });
      try {
        bars = await TDS.data.history(this.state.symbol, this.state.interval, { count: 800, source: this.state.source });
      } catch (e) {
        if (myLoad !== this._loadSeq) return;
        const m = String(e.message || e);
        const ex = TDS.data.parse(this.state.symbol).ex;
        this.loadingEl.textContent = /UNREACHABLE|fetch failed|ERR_|HTTP 451|HTTP 403/.test(m) ? tr('exBlocked', { ex }) : tr('error') + ': ' + m;
        this.bars = []; this.times = [];
        try { this.series.setData([]); } catch {}
        if (this.volSeries) { try { this.chart.removeSeries(this.volSeries); } catch {} this.volSeries = null; }
        for (const s of this.indSeries) { try { this.chart.removeSeries(s); } catch {} }
        this.indSeries = []; this.draw.extra.boxes = []; this.draw.items = []; this.draw.render();
        this.renderLegend();
        return;
      }
      if (myLoad !== this._loadSeq) return;
      this.sourceKey = bars.source; this.sourceLabel = bars.sourceLabel;
      this.bars = bars; this.times = bars.map((b) => b.time);
      if (bars.length > 1) this.step = Math.min(this.step, ...bars.slice(-20).map((b, i, a) => (i ? b.time - a[i - 1].time : Infinity)));
      this.step = tfSeconds(this.state.interval);
      const dp = TDS.decimalsFor(bars.length ? bars[bars.length - 1].close : 1);
      this.precision = this.settings.precision !== 'auto' ? +this.settings.precision : Number.isInteger(bars.priceHint) ? bars.priceHint : Math.max(dp, Math.min(guessPrecision(bars), dp + 3));
      this._point = null;
      this._styleMainSeries();
      this.series.setData(this._toSeries(bars));
      if (this.volSeries) { this.chart.removeSeries(this.volSeries); this.volSeries = null; }
      this._setVolume();
      this.chart.timeScale().scrollToRealTime();
      this.loadingEl.style.display = bars.length ? 'none' : '';
      if (!bars.length) this.loadingEl.textContent = tr('noData');
      this.draw.load();
      requestAnimationFrame(() => this.draw.resize());
      if (!this._restoring) this._lastSnap = this.snapNow();
      await this.computeIndicators();
      this.renderLegend();
      this.unsub = TDS.data.subscribe(this.state.symbol, this.state.interval, (b) => this._onBar(b), (st) => { this.liveStatus = st; this.statusDot.className = 'live-dot ' + st; this.statusDot.title = st === 'closed' ? TDS.t('marketClosed') : st === 'live' ? 'Live' : st; }, this.sourceKey);
      this._loadCompare();
      this.emit('loaded');
    }
    _onBar(b) {
      if (!this.bars.length) return;
      const last = this.bars[this.bars.length - 1];
      let isNew = false;
      if (b.time === last.time) Object.assign(last, b);
      else if (b.time > last.time) { this.bars.push({ ...b }); this.times.push(b.time); isNew = true; }
      else return;
      const t = this.state.type;
      if (t === 'heikin' || t === 'columns' || this.settings.colorBarsPrev) {
        const arr = this._toSeries(this.bars.slice(-3)); this.series.update(arr[arr.length - 1]);
      } else this.series.update(this._toSeries([b])[0]);
      if (this.volSeries) this.volSeries.update({ time: b.time + this.off, value: b.volume || 0, color: b.close >= b.open ? hexA(this.settings.upColor, 0.35) : hexA(this.settings.downColor, 0.35) });
      this.emit('tick', b, isNew);
      TDS.bus.emit('price', this.state.symbol, b.close);
      if (this.state.indicators.length) { if (isNew) this.computeIndicators(); else this._recalc(); }
      if (!this._hovering) this.renderLegend();
      this.draw.render();
    }
    async _maybeLoadMore(range) {
      if (!range || this.loadingMore || this.exhausted || !this.bars.length) return;
      if (range.from > 30) return;
      this.loadingMore = true;
      try {
        const older = await TDS.data.history(this.state.symbol, this.state.interval, { endTime: this.bars[0].time, count: 600, source: this.sourceKey });
        const fresh = older.filter((b) => b.time < this.bars[0].time);
        if (!fresh.length) { this.exhausted = true; return; }
        const vr = this.chart.timeScale().getVisibleLogicalRange();
        this.bars = fresh.concat(this.bars); this.times = this.bars.map((b) => b.time);
        this.series.setData(this._toSeries(this.bars));
        this._setVolData();
        if (vr) this.chart.timeScale().setVisibleLogicalRange({ from: vr.from + fresh.length, to: vr.to + fresh.length });
        await this.computeIndicators();
      } catch (e) { console.warn('loadMore', e); this.exhausted = true; } finally { this.loadingMore = false; }
    }

    barAt(t) {
      const i = this._idx(t); return i >= 0 ? this.bars[i] : null;
    }
    _idx(t) {
      const a = this.times; let lo = 0, hi = a.length - 1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] === t) return m; if (a[m] < t) lo = m + 1; else hi = m - 1; }
      return -1;
    }
    atr() { const n = this.bars.length; if (n < 15) return null; const a = TDS.ta.atr(this.bars.map((b) => b.high), this.bars.map((b) => b.low), this.bars.map((b) => b.close), 14); return a[n - 1]; }

    // ---------------- symbol / interval / type ----------------
    setSymbol(sym) { if (!sym || sym === this.state.symbol) return; this.state.symbol = sym; this.state.source = TDS.store.get('src.' + sym, 'auto'); this.state.compare = null; this.emit('state'); this.load(); }
    setInterval(tf) { if (!tf || tf === this.state.interval) return; this.state.interval = tf; this.emit('state'); this.load(); }
    setType(type) {
      if (!TYPES.includes(type) || type === this.state.type) return;
      this.state.type = type; this.emit('state');
      this._buildMainSeries(); this.series.setData(this._toSeries(this.bars)); this._applyMarkers(); this.draw.render();
    }

    indicatorColumns() {
      const cols = [];
      for (const inst of this.state.indicators) {
        const r = this.indResults.get(inst.id); if (!r || !r.plots) continue;
        r.plots.forEach((p, k) => { if (p.values && p.values.length === this.bars.length) cols.push({ name: (TDS.indName(inst) + (r.plots.length > 1 ? ' ' + (p.title || k + 1) : '')).replace(/,/g, ' '), values: p.values }); });
      }
      return cols;
    }

    // ---------------- right-click menu on the chart ----------------
    chartMenu(e) {
      const r = this.el.getBoundingClientRect();
      let price = null; try { price = this.series && this.series.coordinateToPrice(e.clientY - r.top); } catch {}
      const px = price != null ? fmtPrice(price, this.precision) : '';
      const sym = TDS.data.parse(this.state.symbol).sym;
      const inds = this.state.indicators;
      const items = [{ header: `${sym} · ${TDS.tfLabel(this.state.interval)}` }];
      if (price != null) {
        items.push(
          { label: `${tr('createAlert')} @ ${px}`, icon: '⏰', onClick: () => TDS.alerts.dialog({ symbol: this.state.symbol, price: +price.toFixed(this.precision) }) },
          { label: `${tr('buy')} ${tr('limit')} @ ${px}`, icon: '⬆', onClick: () => TDS.orderMenu(this, 'buy', { type: price < (this.bars.at(-1) || {}).close ? 'limit' : 'stop', price: +price.toFixed(this.precision) }) },
          { label: `${tr('sell')} ${tr('limit')} @ ${px}`, icon: '⬇', onClick: () => TDS.orderMenu(this, 'sell', { type: price > (this.bars.at(-1) || {}).close ? 'limit' : 'stop', price: +price.toFixed(this.precision) }) },
          { label: `${tr('copyPrice')} ${px}`, icon: '⧉', onClick: () => { navigator.clipboard.writeText(String(+price.toFixed(this.precision))); TDS.toast(tr('copied'), 'ok', 1200); } },
          '-');
      }
      items.push({ header: `${tr('indicators')} (${inds.length})` });
      if (!inds.length) items.push({ label: tr('addIndicator'), icon: 'ƒx', onClick: () => TDS.ui.indicatorsDialog(this) });
      for (const inst of inds) {
        items.push({ label: TDS.indName(inst) + (inst.hidden ? ` (${tr('hide')})` : ''), icon: '〰', onClick: () => TDS.ui.indicatorSettings(this, inst),
          actions: [
            { icon: '⚙', title: tr('settings'), onClick: () => TDS.ui.indicatorSettings(this, inst) },
            { icon: '👁', title: inst.hidden ? tr('show') : tr('hide'), onClick: () => this.updateIndicator(inst.id, { hidden: !inst.hidden }) },
            { icon: '🗑', title: tr('remove'), danger: true, onClick: () => this.removeIndicator(inst.id) },
          ] });
      }
      items.push(this.volSeries
        ? { label: 'Volume', icon: '▮', onClick: () => this.selectVolume({ x: e.clientX - this.el.getBoundingClientRect().left, y: e.clientY - this.el.getBoundingClientRect().top }), actions: [{ icon: '⚙', title: tr('volumeAsIndicator'), onClick: () => { this.setVolume(false); this.addIndicator({ kind: 'builtin', defId: 'volume', values: {} }); } }, { icon: '🗑', title: tr('remove'), danger: true, onClick: () => this.setVolume(false) }] }
        : (!this.state.indicators.some((i) => i.defId === 'volume') ? { label: tr('showVolume'), icon: '▮', onClick: () => this.setVolume(true) } : null));
      if (inds.length > 1) items.push({ label: tr('removeAllIndicators'), icon: '🗑', danger: true, onClick: () => { this.state.indicators = []; this.selectIndicator(null); this.emit('state'); this.computeIndicators().then(() => this._setVolume()); } });
      items.push('-',
        { label: tr('removeAllDrawings') + ` (${this.draw.items.length})`, icon: '✎', danger: this.draw.items.length > 0, onClick: () => this.draw.removeAll() },
        { label: tr('priceScale') + ': ' + (TDS.settings.get().percentScale ? '%' : TDS.settings.get().logScale ? 'log' : tr('regular')), icon: '⇕', onClick: () => {}, actions: [
          { icon: '₁₂₃', title: tr('regular'), onClick: () => TDS.settings.set({ percentScale: false, logScale: false }) },
          { icon: '%', title: tr('percentScale'), onClick: () => TDS.settings.set({ percentScale: true, logScale: false }) },
          { icon: 'log', title: tr('logScale'), onClick: () => TDS.settings.set({ logScale: true, percentScale: false }) }] },
        { label: tr('resetView'), icon: '⟲', onClick: () => { this.chart.timeScale().resetTimeScale(); this.chart.priceScale(this.settings.scalePos === 'left' ? 'left' : 'right').applyOptions({ autoScale: true }); this.chart.timeScale().scrollToRealTime(); } },
        { label: tr('screenshot'), icon: '📷', onClick: async () => { const url = await this.screenshot(); const p2 = await TDS.ipc(window.tds.file.saveImage(url, `TradooS_${sym}_${this.state.interval}.png`)); if (p2) TDS.toast(tr('saved'), 'ok'); } },
        '-',
        { label: tr('chartSettings') + '…', icon: '⚙', onClick: () => TDS.ui.chartSettings() });
      TDS.menu(e.clientX, e.clientY, items.filter(Boolean));
    }

    // ---------------- indicator selection (click the line on the chart) ----------------
    selectIndicator(id, point) {
      if (this._selBar) { this._selBar.remove(); this._selBar = null; }
      for (const [ser, sid] of this.seriesInst) { try { ser.applyOptions({ lineWidth: ser._baseWidth || 2 }); } catch {} }
      this.selInd = id || null;
      if (!id) return;
      for (const [ser, sid] of this.seriesInst) if (sid === id) { try { ser.applyOptions({ lineWidth: Math.min(4, (ser._baseWidth || 2) + 2) }); } catch {} }
      const inst = this.state.indicators.find((i) => i.id === id); if (!inst) return;
      const bar = h('div.ind-selbar', null,
        h('b', null, TDS.indName(inst)),
        h('button', { title: tr('settings'), onclick: () => TDS.ui.indicatorSettings(this, inst) }, '⚙'),
        h('button', { title: inst.hidden ? tr('show') : tr('hide'), onclick: () => { this.updateIndicator(id, { hidden: !inst.hidden }); } }, '👁'),
        h('button.del', { title: tr('remove') + ' (Delete)', onclick: () => this.removeIndicator(id) }, '🗑'));
      const x = point ? point.x : 120, y = point ? point.y : 80;
      bar.style.left = Math.max(8, Math.min(this.el.clientWidth - 220, x + 12)) + 'px';
      bar.style.top = Math.max(8, y - 44) + 'px';
      this.el.append(bar); this._selBar = bar;
      TDS.activeView = this;
    }

    // ---------------- data source / compare ----------------
    setSource(key) { this.state.source = key || 'auto'; TDS.store.set('src.' + this.state.symbol, this.state.source); this.emit('state'); this.load(); }
    setCompare(key) { this.state.compare = key || null; this.emit('state'); this._loadCompare(); }
    async _loadCompare() {
      if (this._cmpUnsub) { this._cmpUnsub(); this._cmpUnsub = null; }
      if (this.cmpSeries) { try { this.chart.removeSeries(this.cmpSeries); } catch {} this.cmpSeries = null; }
      this.cmpLast = null;
      const key = this.state.compare; if (!key || key === this.sourceKey) { this.renderLegend(); return; }
      try {
        const bars = await TDS.data.history(this.state.symbol, this.state.interval, { count: 800, source: key });
        if (key !== this.state.compare) return;
        this.cmpLabel = bars.sourceLabel;
        this.cmpSeries = this.chart.addSeries(LWC.LineSeries, { color: '#ff9800', lineWidth: 1, lineStyle: LWC.LineStyle.Dotted, priceLineVisible: false, lastValueVisible: true, title: bars.sourceLabel, priceScaleId: this.settings.scalePos === 'left' ? 'left' : 'right' }, 0);
        const off = this.off;
        this.cmpSeries.setData(bars.map((b) => ({ time: b.time + off, value: b.close })));
        this.cmpLast = bars[bars.length - 1].close;
        this._cmpUnsub = TDS.data.subscribe(this.state.symbol, this.state.interval, (b) => { if (!this.cmpSeries) return; this.cmpLast = b.close; try { this.cmpSeries.update({ time: b.time + this.off, value: b.close }); } catch {} if (!this._hovering) this.renderLegend(); }, null, key);
        this.renderLegend();
      } catch (e) { TDS.toast(TDS.t('error') + ': ' + e.message, 'error'); }
    }
    sourceMenu(anchor) {
      const all = TDS.data.listSources(this.state.symbol);
      if (all.length < 1) return;
      const cur = this.state.source || 'auto';
      const items = [{ header: TDS.t('dataSource') }, { label: TDS.t('autoSource'), icon: cur === 'auto' ? '●' : '○', onClick: () => this.setSource('auto') }];
      for (const s of all) items.push({ label: s.label, icon: cur === s.key ? '●' : '○', right: this.sourceKey === s.key ? '✓' : '', onClick: () => this.setSource(s.key) });
      items.push('-', { header: TDS.t('compareSource') });
      for (const s of all) if (s.key !== this.sourceKey) items.push({ label: s.label, icon: this.state.compare === s.key ? '☑' : '☐', onClick: () => this.setCompare(this.state.compare === s.key ? null : s.key) });
      if (this.state.compare) items.push({ label: TDS.t('remove'), icon: '✕', onClick: () => this.setCompare(null) });
      TDS.menuAt(anchor, items);
    }

    // ---------------- indicators ----------------
    addIndicator(inst) { inst.id = inst.id || TDS.uid(); if (inst.kind === 'builtin' && !inst.style) { const d = TDS.store.get('indDefaults.' + inst.defId, null); if (d) Object.assign(inst, { values: { ...(d.values || {}), ...(inst.values || {}) }, style: d.style, visibility: d.visibility }); } this.state.indicators.push(inst); this.emit('state'); if (inst.defId === 'volume' && this.volSeries) { this.chart.removeSeries(this.volSeries); this.volSeries = null; } this.computeIndicators(); }
    removeIndicator(id) {
      if (this.selInd === id) this.selectIndicator(null);
      const inst = this.state.indicators.find((i) => i.id === id);
      this.state.indicators = this.state.indicators.filter((i) => i.id !== id && !(inst && inst.kind === 'strategy' && i.group === id)); this.emit('state');
      this.computeIndicators().then(() => { if (inst && inst.defId === 'volume') this._setVolume(); });
    }
    updateIndicator(id, patch) { const i = this.state.indicators.find((x) => x.id === id); if (!i) return; Object.assign(i, patch); this.emit('state'); this.computeIndicators(); }

    async computeIndicators() {
      const bars = this.bars;
      const seq = (this._indSeq = (this._indSeq || 0) + 1);
      const results = [];
      for (const inst of this.state.indicators) {
        let r;
        try { r = await TDS.indicators.compute(inst, bars, { symbol: this.state.symbol, interval: this.state.interval }); } catch (e) { r = { error: e.message, plots: [] }; }
        results.push([inst, r]);
      }
      if (seq !== this._indSeq) return; // a newer computation started
      // remove old series & panes
      for (const s of this.indSeries) { try { this.chart.removeSeries(s); } catch {} }
      this.indSeries = []; this.seriesInst.clear();
      if (this._selBar) { this._selBar.remove(); this._selBar = null; }
      const keepSel = this.selInd;
      const panes = this.chart.panes();
      for (let i = panes.length - 1; i >= 1; i--) { try { this.chart.removePane(i); } catch {} }
      const off = this.off;
      let paneIdx = 0;
      const markers = []; const boxes = [];
      this.indResults.clear();
      for (const [inst, r] of results) {
        this.indResults.set(inst.id, r);
        if (r.error) { TDS.toast(`${tr('scriptError')}: ${(r.meta && r.meta.name) || ''} — ${r.error}`, 'error', 6000); continue; }
        if (inst.hidden || !visibleOnTf(inst, this.state.interval)) continue;
        const own = (r.plots || []).some((p) => p.pane === 'own') || (r.meta && r.meta.overlay === false && (r.plots || []).length);
        const pi = own ? ++paneIdx : 0;
        let first = null;
        const ST = inst.style || {};
        (r.plots || []).forEach((p, k) => {
          const ps = (ST.plots && ST.plots[k]) || {};
          if (ps.visible === false) return;
          const color = ps.color || (inst.colors && inst.colors[k]) || p.color || DEFAULT_COLORS[k % DEFAULT_COLORS.length];
          const type = ps.type || p.type;
          const width = ps.width || p.width || 2;
          const isHist = type === 'histogram';
          const def = isHist ? LWC.HistogramSeries : type === 'area' ? LWC.AreaSeries : LWC.LineSeries;
          const lastVis = ST.labelsOnScale != null ? ST.labelsOnScale : this.settings.showIndValues;
          const opts = isHist ? { color, priceLineVisible: false, lastValueVisible: lastVis, title: '' }
            : type === 'area' ? { lineColor: color, topColor: hexA(color, 0.3), bottomColor: hexA(color, 0.02), lineWidth: width, lineStyle: ps.lineStyle || 0, priceLineVisible: false, lastValueVisible: lastVis }
              : { color, lineWidth: width, lineStyle: ps.lineStyle || 0, priceLineVisible: false, lastValueVisible: lastVis, crosshairMarkerVisible: false, lineType: type === 'step' ? 1 : 0,
                ...(type === 'points' || type === 'circles' ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: Math.max(1.5, width) } : {}) };
          const prec = ST.precision != null && ST.precision !== 'default' ? +ST.precision : (pi === 0 ? this.precision : 2);
          opts.priceFormat = { type: 'price', precision: prec, minMove: 1 / 10 ** prec };
          if (pi === 0 && this.settings.scalePos === 'left') opts.priceScaleId = 'left';
          const s = this.chart.addSeries(def, opts, pi);
          const data = [];
          for (let j = 0; j < bars.length && j < p.values.length; j++) {
            const v = p.values[j];
            const pv = j ? p.values[j - 1] : null;
            if (v == null || !isFinite(v) || (type === 'step' && pv != null && isFinite(pv) && Math.abs(v - pv) > 1e-12 * Math.max(1, Math.abs(v)))) data.push({ time: bars[j].time + off });
            else data.push(p.colors && !ps.color ? { time: bars[j].time + off, value: v, color: p.colors[j] } : { time: bars[j].time + off, value: v });
          }
          s.setData(data);
          s._baseWidth = width;
          this.indSeries.push(s); this.seriesInst.set(s, inst.id);
          if (!first) first = s;
        });
        if (first) (r.hlines || []).forEach((hl, k) => { const hs = (ST.hlines && ST.hlines[k]) || {}; if (hs.visible === false) return; first.createPriceLine({ price: hs.price != null ? hs.price : hl.price, color: hs.color || hl.color, lineWidth: hs.width || 1, lineStyle: hs.lineStyle != null ? hs.lineStyle : LWC.LineStyle.Dashed, axisLabelVisible: false, title: '' }); });
        for (const m of r.markers || []) markers.push({ ...m, time: m.time + off });
        for (const b of r.boxes || []) boxes.push(b);
      }
      const ps = this.chart.panes();
      for (let i = 1; i < ps.length; i++) { try { ps[i].setHeight(Math.max(90, Math.min(160, this.el.clientHeight * 0.2))); } catch {} }
      this.selInd = keepSel && this.state.indicators.some((i) => i.id === keepSel) ? keepSel : null;
      if (this.selInd) for (const [ser, sid] of this.seriesInst) if (sid === this.selInd) { try { ser.applyOptions({ lineWidth: Math.min(4, (ser._baseWidth || 2) + 2) }); } catch {} }
      this._indMarkers = markers.sort((a, b) => a.time - b.time);
      this._applyMarkers();
      this.draw.extra.boxes = boxes;
      this.draw.render();
      this.renderLegend();
    }
    _applyMarkers() { try { if (this.markersApi) this.markersApi.setMarkers(this._indMarkers || []); } catch (e) { console.warn(e); } }

    // ---------------- legend / status line ----------------
    _onCrosshair(p) {
      this._hovering = !!(p && p.time);
      let bar = null;
      if (p && p.time != null) bar = this.barAt(p.time - this.off);
      this.renderLegend(bar);
      if (p && p.time != null) this.emit('crosshair', p.time - this.off);
    }
    syncCrosshair(t) {
      if (t == null || !this.series) { this.chart.clearCrosshairPosition(); return; }
      const b = this.barAt(t); if (!b) return;
      try { this.chart.setCrosshairPosition(b.close, b.time + this.off, this.series); } catch {}
    }
    renderLegend(bar) {
      const s = this.settings; const st = this.state;
      const b = bar || this.bars[this.bars.length - 1];
      const i = b ? this._idx(b.time) : -1;
      const prev = i > 0 ? this.bars[i - 1] : null;
      const L = this.legend; L.textContent = '';
      const { ex, sym } = TDS.data.parse(st.symbol);
      const top = h('div.lg-row.lg-main');
      if (s.showSymbol) {
        const multi = TDS.data.listSources(st.symbol).length > 1 || ['FX', 'STOCK', 'MT5', 'OANDA'].includes(ex);
        top.append(h('span.lg-sym', { onclick: () => TDS.ui.symbolSearch(this) }, sym), h('span.lg-sep', null, '·'), h('span.lg-tf', null, TDS.tfLabel(st.interval)), h('span.lg-sep', null, '·'), h('span.lg-ex', null, ex), this.statusDot);
        if (multi) top.append(h('button.lg-src', { title: TDS.t('dataSource'), onclick: (e) => this.sourceMenu(e.currentTarget) }, '⇄ ' + (this.sourceLabel || TDS.t('autoSource')) + ((st.source || 'auto') === 'auto' ? ' (auto)' : '')));
      }
      if (b && s.showOHLC) {
        const up = b.close >= b.open; const cls = up ? 'up' : 'down';
        const v = (k, val) => h('span.lg-kv', null, h('span.k', null, k), h('span.v.' + cls, null, fmtPrice(val, this.precision)));
        top.append(v('O', b.open), v('H', b.high), v('L', b.low), v('C', b.close));
        if (s.showChange && prev) { const d = b.close - prev.close; top.append(h('span.v.' + (d >= 0 ? 'up' : 'down'), null, `${d >= 0 ? '+' : ''}${fmtPrice(d, this.precision)} (${((d / prev.close) * 100).toFixed(2)}%)`)); }
      }
      L.append(top);
      if (this.cmpSeries && this.cmpLast != null && b) {
        const d = b.close - this.cmpLast;
        L.append(h('div.lg-row', null, h('span.k', { style: { color: '#ff9800' } }, '⋯ ' + this.cmpLabel + ' '), h('span.v', null, fmtPrice(this.cmpLast, this.precision)), h('span.k', null, ' Δ '), h('span.v', null, (d >= 0 ? '+' : '') + fmtPrice(d, this.precision))));
      }
      if (b && s.showVolume && this.volSeries) L.append(h('div.lg-row.lg-ind.lg-vol', null, h('span.k', null, 'Vol '), h('span.v', null, fmtVol(b.volume)),
        h('span.lg-acts', null, h('button.lg-btn', { title: tr('volumeAsIndicator'), onclick: () => { this.setVolume(false); this.addIndicator({ kind: 'builtin', defId: 'volume', values: {} }); } }, '⚙'), h('button.lg-btn', { title: tr('remove'), onclick: () => this.setVolume(false) }, '✕'))));
      for (const inst of st.indicators) {
        const r = this.indResults.get(inst.id);
        const name = indName(inst);
        const row = h('div.lg-row.lg-ind' + (inst.hidden ? '.off' : ''));
        if (s.showIndTitles) row.append(h('span.lg-iname', { ondblclick: (e) => { e.stopPropagation(); TDS.ui.indicatorSettings(this, inst); } }, name + paramsText(inst)));
        const IST = inst.style || {};
        if (s.showIndValues && IST.valuesInStatus !== false && r && r.plots && i >= 0) {
          r.plots.forEach((p, k) => { const ps = (IST.plots && IST.plots[k]) || {}; if (ps.visible === false) return; const val = p.values[i]; if (val != null) row.append(h('span.v', { style: { color: ps.color || (inst.colors && inst.colors[k]) || p.color || DEFAULT_COLORS[k % 8] } }, fmtPrice(val, IST.precision != null && IST.precision !== 'default' ? +IST.precision : Math.abs(val) < 1000 ? Math.min(4, this.precision) : 2))); });
        }
        if (r && r.error) row.append(h('span.v.down', null, '⚠ ' + r.error.slice(0, 60)));
        row.append(
          h('span.lg-btns', null,
            h('button.lg-btn', { title: tr('visibility'), onclick: () => this.updateIndicator(inst.id, { hidden: !inst.hidden }) }, inst.hidden ? '◌' : '👁'),
            h('button.lg-btn', { title: tr('settings'), onclick: () => TDS.ui.indicatorSettings(this, inst) }, '⚙'),
            h('button.lg-btn', { title: tr('remove'), onclick: () => this.removeIndicator(inst.id) }, '✕')));
        L.append(row);
      }
    }

    drawCountdown(ctx, g) {
      if (!this.settings.countdown || !this.bars.length || !this.series) return;
      const last = this.bars[this.bars.length - 1];
      const y = this.series.priceToCoordinate(last.close); if (y == null) return;
      const now = Date.now() / 1000; const end = last.time + this.step; let rem = Math.max(0, Math.round(end - now));
      if (this.step >= 86400 * 28) return;
      const hh = Math.floor(rem / 3600), mm = Math.floor((rem % 3600) / 60), ss = rem % 60;
      const txt = (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm).padStart(2, '0')) + ':' + String(ss).padStart(2, '0');
      const right = this.settings.scalePos !== 'left';
      const w = right ? this.chart.priceScale('right').width() : this.chart.priceScale('left').width();
      const x = right ? g.left + g.width : 0;
      ctx.save();
      ctx.fillStyle = last.close >= last.open ? this.settings.upColor : this.settings.downColor;
      ctx.globalAlpha = 0.85; ctx.fillRect(x, y + 10, w, 16); ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(txt, x + w / 2, y + 22);
      ctx.restore();
    }

    // ---------------- misc ----------------
    async screenshot() {
      const c = this.chart.takeScreenshot(true, false);
      const out = document.createElement('canvas'); out.width = c.width; out.height = c.height + 34;
      const ctx = out.getContext('2d');
      ctx.fillStyle = this.settings.bg; ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(c, 0, 34);
      ctx.drawImage(this.draw.canvas, 0, 34, c.width, c.height);
      const logo = await loadImg('img/logo.png');
      ctx.drawImage(logo, 8, 3, 28, 28);
      ctx.fillStyle = '#d4af37'; ctx.font = 'bold 15px sans-serif'; ctx.fillText('TradooS', 42, 23);
      ctx.fillStyle = this.settings.textColor; ctx.font = '13px sans-serif';
      ctx.fillText(`${this.state.symbol} · ${this.state.interval} · ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC`, 120, 23);
      return out.toDataURL('image/png');
    }
    serialize() { return JSON.parse(JSON.stringify(this.state)); }

    // ---------- unified undo / redo: symbol, timeframe, type, indicators and drawings ----------
    snapNow() { const st = this.state; return JSON.stringify({ st: { symbol: st.symbol, interval: st.interval, type: st.type, indicators: st.indicators, source: st.source, compare: st.compare, noVolume: !!st.noVolume }, d: this.draw ? this.draw.items : [] }); }
    commitHist() {
      if (this._restoring || !this.draw) return;
      const cur = this.snapNow();
      if (this._lastSnap == null) { this._lastSnap = cur; return; }
      if (cur === this._lastSnap) return;
      this.hist.push(this._lastSnap); if (this.hist.length > 200) this.hist.shift();
      this.fut = []; this._lastSnap = cur;
    }
    _restore(snap) {
      const o = JSON.parse(snap); const st = this.state;
      this._restoring = true; let async = false;
      try {
        const reload = o.st.symbol !== st.symbol || o.st.interval !== st.interval || (o.st.source || 'auto') !== (st.source || 'auto');
        const typeChanged = o.st.type !== st.type;
        const cmpChanged = (o.st.compare || null) !== (st.compare || null);
        const volChanged = !!o.st.noVolume !== !!st.noVolume;
        Object.assign(st, { symbol: o.st.symbol, interval: o.st.interval, type: o.st.type, indicators: o.st.indicators || [], source: o.st.source, compare: o.st.compare || null, noVolume: !!o.st.noVolume });
        if (volChanged && this.volSeries) { try { this.chart.removeSeries(this.volSeries); } catch {} this.volSeries = null; }
        if (volChanged && !st.noVolume) this._setVolume();
        this.draw.items = o.d || []; this.draw.sel = null; this.draw.save();
        this.selectIndicator && this.selInd && this.selectIndicator(null);
        this.emit('state');
        if (reload) { async = true; Promise.resolve(this.load()).finally(() => { this._restoring = false; this._lastSnap = this.snapNow(); }); return; }
        if (typeChanged) { this._buildMainSeries(); this.series.setData(this._toSeries(this.bars)); this._applyMarkers(); }
        if (cmpChanged) this._loadCompare();
        this.computeIndicators().then(() => this._setVolume && this._setVolume());
        this.draw.render(); this.renderLegend();
      } finally { if (!async) { this._restoring = false; this._lastSnap = this.snapNow(); } }
    }
    undo() { this.commitHist(); if (!this.hist.length) return; this.fut.push(this.snapNow()); this._restore(this.hist.pop()); }
    redo() { if (!this.fut.length) return; this.hist.push(this.snapNow()); this._restore(this.fut.pop()); }
    destroy() {
      if (this.unsub) this.unsub();
      if (this._cmpUnsub) this._cmpUnsub();
      if (this.tradeBar) this.tradeBar.destroy();
      clearInterval(this._countdownTimer);
      this._unsubSettings && this._unsubSettings();
      this._ro.disconnect();
      try { this.chart.remove(); } catch {}
      this.el.remove();
    }
  }

  const DEFAULT_COLORS = ['#2962ff', '#f0b90b', '#e91e63', '#26a69a', '#ab47bc', '#ff9800', '#00bcd4', '#8bc34a'];
  function indName(inst) {
    if (inst.kind === 'builtin') { const d = TDS.indicators.BUILTIN.find((x) => x.id === inst.defId); return d ? d.name.replace(/\s*\(.*\)/, '').replace('Exponential MA', 'EMA').replace('Moving Average', 'MA') : inst.defId; }
    if (inst.kind === 'strategy') { const s = TDS.strategies && TDS.strategies.byId(inst.stratId); return s ? `#${s.id} ${s.title}` : 'Strategy'; }
    const s = TDS.indicators.scripts.get(inst.scriptId); return s ? s.name : 'Script';
  }
  // TradingView-style short title: main (ungrouped) inputs only, e.g. "EMA 9 close", plus the timeframe when not the chart's
  function paramsText(inst) {
    const def = inst.kind === 'builtin' && TDS.indicators.BUILTIN.find((d) => d.id === inst.defId);
    if (inst.kind === 'strategy') return TDS.strategies ? TDS.strategies.statsText(inst.id) : '';
    if (!def) { const v = inst.values ? Object.values(inst.values).filter((x) => typeof x === 'number') : []; return v.length ? ' ' + v.slice(0, 4).join(' ') : ''; }
    const val = (i) => (inst.values && inst.values[i.key] != null ? inst.values[i.key] : i.def);
    const main = def.inputs.filter((i) => (!i.group || /SETTINGS/.test(i.group)) && i.type !== 'bool' && i.key !== 'offset' && !(i.disabledIf && i.disabledIf(inst.values || {}))).slice(0, 4).map(val);
    const tf = inst.values && inst.values.tf && inst.values.tf !== 'Chart' ? ' · ' + inst.values.tf : '';
    return (main.length ? ' ' + main.join(' ') : '') + tf;
  }
  function fmtTime(t, tf) {
    const d = new Date(t * 1000);
    const p = (n) => String(n).padStart(2, '0');
    const date = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
    if (/[DWM]$/.test(tf)) return date;
    return `${date} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` + (/s$/.test(tf) ? ':' + p(d.getUTCSeconds()) : '');
  }
  function guessPrecision(bars) {
    let m = 0; for (const b of bars.slice(-50)) { const s = String(b.close); const i = s.indexOf('.'); if (i >= 0) m = Math.max(m, s.length - i - 1); }
    return Math.min(m, 8);
  }
  function hexA(c, a) { return TDS.colorUtil.hexA(c, a); }
  function loadImg(src) { return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(new Image()); i.src = src; }); }

  TDS.ChartView = ChartView;
  TDS.CHART_TYPES = TYPES;
  TDS.indName = indName;
})();
