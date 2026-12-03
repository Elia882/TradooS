'use strict';
/* Bar Replay (all timeframes): pick a start bar, then play / step forward through history.
   Changing the timeframe during replay keeps the replay time. Live data is paused meanwhile. */
(function () {
  const { h, t: tr, toast, store } = TDS;
  const CV = TDS.ChartView.prototype;
  const SPEEDS = [[3000, '0.3×'], [1500, '0.7×'], [1000, '1×'], [500, '2×'], [300, '3×'], [200, '5×'], [100, '10×']];

  CV.replayStart = function () {
    if (!this.bars.length) return;
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.replay = this.replay || { full: this.bars.slice(), k: this.bars.length - 1, playing: false, speed: store.get('replaySpeed', 1000), time: null };
    this.replay.full = this.replay.full.length >= this.bars.length ? this.replay.full : this.bars.slice();
    this.el.classList.add('replay-on');
    this.replayPick(true);
    this.replayPanel();
  };
  /** pick mode: next click on the chart sets the start bar */
  CV.replayPick = function (on) {
    this._replayPick = on; this.el.classList.toggle('replay-pick', on);
    if (on) { this.replayPause(); if (this._rpHint) this._rpHint.remove(); this._rpHint = h('div.rp-hint', null, '✂ ' + tr('replayPickHint')); this.el.append(this._rpHint); }
    else if (this._rpHint) { this._rpHint.remove(); this._rpHint = null; }
  };
  CV.replayAtTime = function (t) {
    const R = this.replay; if (!R) return;
    let k = R.full.findIndex((b) => b.time >= t); if (k < 0) k = R.full.length - 1;
    R.k = Math.max(5, Math.min(R.full.length - 1, k));
    this.replayPick(false);
    this._replayApply(true);
  };
  CV._replayApply = async function (full) {
    const R = this.replay; if (!R) return;
    this.bars = R.full.slice(0, R.k + 1); this.times = this.bars.map((b) => b.time); R.time = this.bars[this.bars.length - 1].time;
    if (full) {
      this.series.setData(this._toSeries(this.bars)); this._setVolData && this._setVolData();
      const ts = this.chart.timeScale(); const n = this.bars.length; ts.setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 8 });
    }
    await this.computeIndicators(); this.draw.render(); this.renderLegend(); this.replayPanel();
  };
  CV.replayStep = function (n = 1) {
    const R = this.replay; if (!R) return;
    if (R.k >= R.full.length - 1) { this.replayPause(); toast(tr('replayEnd'), 'info', 2000); return; }
    for (let i = 0; i < n && R.k < R.full.length - 1; i++) {
      R.k++; const b = R.full[R.k];
      this.bars.push({ ...b }); this.times.push(b.time);
      const t = this.state.type;
      if (t === 'heikin' || t === 'columns' || this.settings.colorBarsPrev) { const arr = this._toSeries(this.bars.slice(-3)); this.series.update(arr[arr.length - 1]); }
      else this.series.update(this._toSeries([b])[0]);
      if (this.volSeries) this.volSeries.update({ time: b.time + this.off, value: b.volume || 0, color: b.close >= b.open ? TDS.colorUtil.hexA(this.settings.upColor, 0.35) : TDS.colorUtil.hexA(this.settings.downColor, 0.35) });
      this.emit('tick', b, true);
    }
    R.time = this.bars[this.bars.length - 1].time;
    // indicators: every step when slow, throttled when fast
    const now = Date.now(); if (!R.lastInd || now - R.lastInd > 250 || !R.playing) { R.lastInd = now; this.computeIndicators(); }
    this.draw.render(); this.renderLegend(); this._rpUpdate && this._rpUpdate();
  };
  CV.replayPlay = function () {
    const R = this.replay; if (!R || this._replayPick) return;
    R.playing = true; clearInterval(R.timer);
    R.timer = setInterval(() => this.replayStep(1), R.speed); this.replayPanel();
  };
  CV.replayPause = function () { const R = this.replay; if (!R) return; R.playing = false; clearInterval(R.timer); if (this._rp) this.replayPanel(); };
  CV.replaySpeed = function (ms) { const R = this.replay; if (!R) return; R.speed = ms; store.set('replaySpeed', ms); if (R.playing) this.replayPlay(); else this.replayPanel(); };
  CV.replayStop = function () {
    const R = this.replay; if (!R) return; clearInterval(R.timer);
    this.replay = null; this.replayPick(false); this.el.classList.remove('replay-on');
    if (this._rp) { this._rp.remove(); this._rp = null; }
    this.load();
  };

  CV.replayPanel = function () {
    const R = this.replay; if (!R) return;
    if (!this._rp) { this._rp = h('div.rp-panel'); this.el.append(this._rp); this._rp.addEventListener('pointerdown', (e) => e.stopPropagation()); }
    const p = this._rp; p.textContent = '';
    const btn = (ic, title, fn, cls = '') => h('button.rp-btn' + cls, { title, onclick: (e) => { e.stopPropagation(); fn(e.currentTarget); } }, ic);
    const fmt = (t) => { if (!t) return '—'; const d = new Date((t + this.off) * 1000); const z = (n) => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}-${z(d.getUTCMonth() + 1)}-${z(d.getUTCDate())} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}`; };
    const prog = h('div.rp-prog', null, h('i', { style: { width: ((R.k + 1) / R.full.length) * 100 + '%' } }));
    const when = h('span.rp-time', null, this._replayPick ? tr('replaySelect') : fmt(R.time));
    this._rpUpdate = () => { prog.firstChild.style.width = ((R.k + 1) / R.full.length) * 100 + '%'; when.textContent = fmt(R.time); };
    p.append(
      h('span.rp-badge', null, '⏪ ' + tr('replay')),
      btn('✂', tr('replaySelectBar'), (a) => TDS.menuAt(a, [
        { label: tr('replaySelectBar'), icon: '✂', onClick: () => this.replayPick(true) },
        { label: tr('replaySelectDate') + '…', icon: '📅', onClick: async () => { const v = await TDS.prompt(tr('replaySelectDate') + ' (YYYY-MM-DD HH:MM)', fmt(R.time)); if (!v) return; const t = Date.parse(v.replace(' ', 'T') + 'Z') / 1000 - this.off; if (isFinite(t)) this.replayAtTime(t); } },
        { label: tr('replayRandom'), icon: '🎲', onClick: () => { const k = Math.floor(R.full.length * 0.2 + Math.random() * R.full.length * 0.7); this.replayAtTime(R.full[k].time); } },
        { label: tr('replayFirst'), icon: '⏮', onClick: () => this.replayAtTime(R.full[Math.min(60, R.full.length - 1)].time) },
      ]), this._replayPick ? '.on' : ''),
      R.playing ? btn('⏸', tr('pause') + ' (Shift+↓)', () => this.replayPause(), '.big') : btn('▶', tr('play') + ' (Shift+↓)', () => this.replayPlay(), '.big'),
      btn('⏭', tr('forward') + ' (Shift+→)', () => this.replayStep(1)),
      btn(h('span.rp-speed', null, (SPEEDS.find((s) => s[0] === R.speed) || [0, '1×'])[1]), tr('speed'), (a) => TDS.menuAt(a, SPEEDS.map(([ms, l]) => ({ label: l, active: R.speed === ms, onClick: () => this.replaySpeed(ms) })))),
      h('span.rp-sep'), when, prog,
      btn('⇥', tr('replayToRealtime'), () => { this.replayPause(); R.k = R.full.length - 1; this._replayApply(true); }),
      btn('✕', tr('exitReplay'), () => this.replayStop(), '.danger'));
  };

  // hooks into existing ChartView behaviour
  const onBar0 = CV._onBar; CV._onBar = function (b) { if (this.replay) return; return onBar0.call(this, b); };
  const setInterval0 = CV.setInterval;
  CV.setInterval = function (tf) {
    if (!this.replay) return setInterval0.call(this, tf);
    const t = this.replay.time; clearInterval(this.replay.timer); this.replay = null;
    this.state.interval = tf; this.emit('state');
    Promise.resolve(this.load()).then(() => { if (this.unsub) { this.unsub(); this.unsub = null; } this.replay = { full: this.bars.slice(), k: this.bars.length - 1, playing: false, speed: store.get('replaySpeed', 1000), time: t }; this.el.classList.add('replay-on'); this.replayAtTime(t); });
  };
  const more0 = CV._maybeLoadMore;
  CV._maybeLoadMore = async function (range) {
    if (!this.replay) return more0.call(this, range);
    const before = this.bars.length; await more0.call(this, range);
    const added = this.bars.length - before;
    if (added > 0) { const R = this.replay; R.full = this.bars.slice(0, added).concat(R.full); R.k += added; }
  };
  // click on chart while picking
  TDS.bus.on('chartClick', ({ view, time }) => { if (view._replayPick && time != null) view.replayAtTime(time); });

  // keyboard: Shift+→ step, Shift+↓ play/pause
  document.addEventListener('keydown', (e) => {
    const v = TDS.activeView; if (!v || !v.replay || !e.shiftKey) return;
    if (e.key === 'ArrowRight') { v.replayStep(1); e.preventDefault(); }
    else if (e.key === 'ArrowDown') { v.replay.playing ? v.replayPause() : v.replayPlay(); e.preventDefault(); }
  });
  TDS.replay = { start: (v) => (v || TDS.activeView) && (v || TDS.activeView).replayStart() };
})();
