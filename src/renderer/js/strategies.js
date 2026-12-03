'use strict';
/* Strategy library: the user's 416 strategies (forexstrategiesresources, translated to Arabic) as chart indicators.
   Each strategy = its computable indicators (overlay lines + oscillators in their own panes) + Buy/Sell arrows when
   all of its indicators agree (confluence), + the full rules text. Proprietary MT4 indicators that have no public
   formula are listed as "not available" and are not faked. */
(function () {
  const ta = TDS.ta, t2 = TDS.ta2, S = t2.S; const isn = (v) => typeof v === 'number' && isFinite(v);
  const UP = '#089981', DN = '#f23645';
  const AR = () => TDS.i18n.lang === 'ar';
  const DATA = () => TDS.STRATS || [];
  const P = (c, k, d) => (c.p && c.p[k] != null && isFinite(c.p[k]) ? +c.p[k] : d);
  const int = (v, lo = 1, hi = 500) => Math.max(lo, Math.min(hi, Math.round(v)));
  const st = (n, f) => { const a = new Int8Array(n); for (let i = 0; i < n; i++) a[i] = f(i) || 0; return a; };
  const sgn = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
  const recent = (arr, i, k, fn) => { for (let j = i; j >= Math.max(0, i - k + 1); j--) if (fn(arr[j], j)) return true; return false; };

  // thresholds parsed from the text: [['>', 55], ['<', 45]] -> { buy, sell, os, ob, rev }
  function levels(th, def, mode) {
    const t = th || []; const hi = t.filter((x) => x[1] > def.mid).map((x) => x[1]), lo = t.filter((x) => x[1] < def.mid).map((x) => x[1]);
    const ext = t.some((x) => x[1] >= def.ob || x[1] <= def.os);
    const rev = !!(mode && mode.rev) && ext;
    return { rev, buy: hi.length ? Math.min(...hi) : def.mid, sell: lo.length ? Math.max(...lo) : def.mid, ob: Math.max(def.ob, ...(hi.length ? [Math.max(...hi)] : [])), os: Math.min(def.os, ...(lo.length ? [Math.min(...lo)] : [])) };
  }
  // oscillator state: trend (above buy level / below sell level) or reversal (back out of OS/OB zone)
  function oscState(n, v, lv, k = 3) {
    if (lv.rev) return st(n, (i) => (i && isn(v[i]) ? (recent(v, i, k, (x) => x < lv.os) && v[i] > v[i - 1] ? 1 : recent(v, i, k, (x) => x > lv.ob) && v[i] < v[i - 1] ? -1 : 0) : 0));
    return st(n, (i) => (isn(v[i]) ? (v[i] > lv.buy ? 1 : v[i] < lv.sell ? -1 : 0) : 0));
  }
  // channel state: breakout / reversal (touch & back inside) / position vs basis
  function chanState(bars, ch, mode, def = 'basis') {
    const n = bars.length; const m = mode && mode.brk && !mode.rev ? 'brk' : mode && mode.rev ? 'rev' : def;
    if (m === 'brk') return st(n, (i) => (bars[i].close > ch.upper[i] ? 1 : bars[i].close < ch.lower[i] ? -1 : 0));
    if (m === 'rev') return st(n, (i) => (recent(bars, i, 3, (b, j) => b.low <= ch.lower[j]) && bars[i].close > ch.lower[i] && bars[i].close < ch.mid[i] ? 1 : recent(bars, i, 3, (b, j) => b.high >= ch.upper[j]) && bars[i].close < ch.upper[i] && bars[i].close > ch.mid[i] ? -1 : 0));
    return st(n, (i) => sgn(bars[i].close - ch.mid[i]));
  }
  const slope = (n, a) => st(n, (i) => (i && isn(a[i]) && isn(a[i - 1]) ? sgn(a[i] - a[i - 1]) : 0));
  const dirSt = (n, d) => st(n, (i) => d[i]);
  const dirLine = (title, line, dir, width = 2) => ({ title, values: line, color: UP, width, colors: Array.from(dir, (d, i) => (i + 1 < dir.length && dir[i + 1] !== d ? 'rgba(0,0,0,0)' : d === -1 ? DN : UP)) });
  const lineP = (title, values, color, width = 1, type) => ({ title, values, color, width, ...(type ? { type } : {}) });
  const chanP = (name, ch, c = '#787b86') => [lineP(name + ' mid', ch.mid, c), lineP(name + ' upper', ch.upper, DN), lineP(name + ' lower', ch.lower, UP)];
  const MA_COL = ['#f0b90b', '#2962ff', '#e91e63', '#26a69a', '#ab47bc', '#ff9800'];

  /** each component → { label, plots[], pane: {defId, values} | null, states: [{name, a}], gates: [{name, a}] } */
  const COMP = {
    ma(c, b, cx) {
      const n = b.length, cl = S(b, 'close'); const list = (c.p || []).map(([t, p]) => ({ t, p: int(p), v: TDS.indicators.ma(t === 'SMMA' ? 'RMA' : t, cl, int(p)) }));
      const out = { label: list.map((x) => `${x.t} ${x.p}`).join(', '), plots: list.map((x, k) => lineP(`${x.t} ${x.p}`, x.v, MA_COL[k % 6], 1.5)), states: [], gates: [] };
      const long = list.filter((x) => x.p >= 100), short = list.filter((x) => x.p < 100);
      const trendOnly = short.length === 0 ? long : long;
      if (short.length >= 2) { const s3 = short.slice(0, 3); out.states.push({ name: s3.map((x) => x.p).join('>'), a: st(n, (i) => { const v = s3.map((x) => x.v[i]); if (v.some((q) => !isn(q))) return 0; let up = true, dn = true; for (let k = 1; k < v.length; k++) { if (!(v[k - 1] > v[k])) up = false; if (!(v[k - 1] < v[k])) dn = false; } return up ? 1 : dn ? -1 : 0; }) }); }
      else if (short.length === 1) out.states.push({ name: `close vs ${short[0].t}${short[0].p}`, a: st(n, (i) => (isn(short[0].v[i]) ? sgn(cl[i] - short[0].v[i]) : 0)) });
      for (const x of trendOnly) out.states.push({ name: `close vs ${x.t}${x.p}`, a: st(n, (i) => (isn(x.v[i]) ? sgn(cl[i] - x.v[i]) : 0)) });
      void cx; return out;
    },
    bb(c, b, cx) { const ch = t2.bands(b, int(P(c, 0, 20)), P(c, 1, 2)); return { label: `Bollinger ${int(P(c, 0, 20))},${P(c, 1, 2)}`, plots: chanP('BB', ch, '#2962ff'), states: [{ name: 'BB', a: chanState(b, ch, cx.mode, 'rev') }] }; },
    keltner(c, b, cx) { const ch = t2.keltner(b, int(P(c, 0, 20)), P(c, 1, 2)); return { label: `Keltner ${int(P(c, 0, 20))}`, plots: chanP('KC', ch, '#00bcd4'), states: [{ name: 'Keltner', a: chanState(b, ch, cx.mode) }] }; },
    donchian(c, b, cx) { const p = int(P(c, 0, 20)); const ch = t2.donchian(b, p); const prevU = t2.shift(ch.upper, 1), prevL = t2.shift(ch.lower, 1); const n = b.length; const brk = st(n, (i) => (b[i].close > prevU[i] ? 1 : b[i].close < prevL[i] ? -1 : 0)); let d = 0; const hold = st(n, (i) => (brk[i] ? (d = brk[i]) : d)); return { label: `Donchian ${p}`, plots: chanP('DC', ch, '#ff9800'), states: [{ name: 'Donchian breakout', a: cx.mode && cx.mode.rev && !cx.mode.brk ? chanState(b, ch, cx.mode) : hold }] }; },
    envelopes(c, b, cx) { const ch = t2.envelopes(b, int(P(c, 0, 14)), P(c, 1, 0.1)); return { label: `Envelopes ${int(P(c, 0, 14))}`, plots: chanP('Env', ch), states: [{ name: 'Envelopes', a: chanState(b, ch, cx.mode, 'rev') }] }; },
    tmabands(c, b, cx) { const ch = t2.tmabands(b, int(P(c, 0, 20)), P(c, 1, 2)); return { label: `TMA bands ${int(P(c, 0, 20))}`, plots: chanP('TMA', ch), states: [{ name: 'TMA', a: chanState(b, ch, cx.mode, 'rev') }] }; },
    nwe(c, b, cx) { const ch = t2.nwe(S(b, 'close'), P(c, 0, 8), P(c, 1, 3)); return { label: 'Nadaraya-Watson', plots: chanP('NWE', ch), states: [{ name: 'NWE', a: chanState(b, ch, cx.mode, 'rev') }] }; },
    linreg(c, b) { const p = int(P(c, 0, 50)); const r = t2.linreg(S(b, 'close'), p); return { label: `Regression ${p}`, plots: [lineP('Regression', r.val, '#2962ff', 1.5), lineP('Reg upper', r.val.map((v, i) => v + 2 * r.dev[i]), '#787b86'), lineP('Reg lower', r.val.map((v, i) => v - 2 * r.dev[i]), '#787b86')], states: [{ name: 'Regression slope', a: st(b.length, (i) => sgn(r.slope[i])) }] }; },
    psar(c, b) { const r = t2.psar(b, P(c, 0, 0.02), P(c, 0, 0.02), P(c, 1, 0.2)); return { label: 'Parabolic SAR', plots: [lineP('PSAR', r.line, '#2962ff', 2, 'points')], states: [{ name: 'PSAR', a: dirSt(b.length, r.dir) }] }; },
    supertrend(c, b) { const r = ta.supertrend(S(b, 'high'), S(b, 'low'), S(b, 'close'), int(P(c, 0, 10)), P(c, 1, 3)); return { label: `SuperTrend ${int(P(c, 0, 10))},${P(c, 1, 3)}`, plots: [dirLine('SuperTrend', r.line, r.dir)], states: [{ name: 'SuperTrend', a: dirSt(b.length, r.dir) }] }; },
    ichimoku(c, b) { const r = ta.ichimoku(S(b, 'high'), S(b, 'low'), int(P(c, 0, 9)), int(P(c, 1, 26)), int(P(c, 2, 52))); const d = int(P(c, 1, 26)) - 1; const A = t2.shift(r.spanA, d), Bs = t2.shift(r.spanB, d); const n = b.length; return { label: 'Ichimoku', plots: [lineP('Tenkan', r.tenkan, '#2962ff'), lineP('Kijun', r.kijun, '#b71c1c'), lineP('Span A', A, UP), lineP('Span B', Bs, DN)], states: [{ name: 'Price vs cloud', a: st(n, (i) => (isn(A[i]) && isn(Bs[i]) ? (b[i].close > Math.max(A[i], Bs[i]) ? 1 : b[i].close < Math.min(A[i], Bs[i]) ? -1 : 0) : 0)) }, { name: 'Tenkan/Kijun', a: st(n, (i) => sgn(r.tenkan[i] - r.kijun[i])) }] }; },
    vwap(c, b) { const v = ta.vwap(S(b, 'high'), S(b, 'low'), S(b, 'close'), S(b, 'volume'), S(b, 'time')); return { label: 'VWAP', plots: [lineP('VWAP', v, '#ff9800', 1.5)], states: [{ name: 'Price vs VWAP', a: st(b.length, (i) => sgn(b[i].close - v[i])) }] }; },
    ha(c, b) { const h = ta.heikin(b); return { label: 'Heikin Ashi', plots: [], states: [{ name: 'Heikin Ashi colour', a: st(b.length, (i) => sgn(h[i].close - h[i].open)) }], note: 'ha' }; },
    pivots(c, b) { const p = t2.pivots(b); return { label: 'Pivot points', plots: [lineP('Pivot', p.P, '#f0b90b', 1, 'step'), lineP('R1', p.R1, DN, 1, 'step'), lineP('S1', p.S1, UP, 1, 'step')], states: [] }; },
    fractals(c, b) { const f = t2.fractals(b, 2); return { label: 'Fractals', plots: [lineP('Fractal up', f.up, DN, 3, 'points'), lineP('Fractal down', f.dn, UP, 3, 'points')], states: [] }; },
    zigzag(c, b) { return { label: 'ZigZag', plots: [lineP('ZigZag', t2.zigzag(b, int(P(c, 0, 12))).line, '#f0b90b', 1.5)], states: [] }; },
    gmma(c, b) { const g = t2.gmma(S(b, 'close')); return { label: 'GMMA', plots: [lineP('GMMA fast', g.fast, '#00bcd4', 1.5), lineP('GMMA slow', g.slow, DN, 1.5)], states: [{ name: 'GMMA fast vs slow', a: st(b.length, (i) => sgn(g.fast[i] - g.slow[i])) }] }; },
    // adaptive / colour-changing moving averages → slope
    ...Object.fromEntries([['t3', 'T3', (a, p) => t2.t3(a, p), 8], ['zlema', 'Zero-lag MA', (a, p) => t2.zlema(a, p), 32], ['jma', 'Jurik MA', (a, p) => t2.jma(a, p), 14], ['frama', 'FRAMA', null, 16], ['kama', 'KAMA', (a, p) => t2.kama(a, p), 10], ['alma', 'ALMA', (a, p) => t2.alma(a, p), 21], ['vidya', 'VIDYA', (a, p) => t2.vidya(a, p), 14], ['hma', 'Hull MA', (a, p) => ta.hma(a, p), 21]].map(([k, name, fn, d]) => [k, (c, b) => { const p = int(P(c, 0, d)); const v = fn ? fn(S(b, 'close'), p) : t2.frama(S(b, 'high'), S(b, 'low'), S(b, 'close'), p); return { label: `${name} ${p}`, plots: [lineP(`${name} ${p}`, v, '#e91e63', 2)], states: [{ name: `${name} slope`, a: slope(b.length, v) }] }; }])),
    ...Object.fromEntries([['halftrend', 'HalfTrend', (b, c) => t2.halftrend(b, int(P(c, 0, 2)))], ['utbot', 'UT Bot', (b, c) => t2.utbot(b, P(c, 0, 1), int(P(c, 1, 10)))], ['ssl', 'SSL', (b, c) => t2.ssl(b, int(P(c, 0, 10)))], ['gannhilo', 'Gann HiLo', (b, c) => t2.gannhilo(b, int(P(c, 0, 10)))], ['trendmagic', 'Trend Magic', (b, c) => t2.trendmagic(b, int(P(c, 0, 20)), P(c, 1, 1), int(P(c, 2, 5)))], ['rangefilter', 'Range Filter', (b, c) => t2.rangefilter(b, int(P(c, 0, 100)), P(c, 1, 3))], ['alphatrend', 'AlphaTrend', (b, c) => t2.alphatrend(b, int(P(c, 0, 14)), P(c, 1, 1))], ['chandelier', 'Chandelier', (b, c) => t2.chandelier(b, int(P(c, 0, 22)), P(c, 1, 3))], ['voltystop', 'Volty Stop', (b, c) => t2.voltystop(b, int(P(c, 0, 10)), P(c, 1, 4))], ['bbstop', 'BBStop', (b, c) => t2.bbstop(b, int(P(c, 0, 20)), P(c, 1, 2))]].map(([k, name, fn]) => [k, (c, b) => { const r = fn(b, c); return { label: name, plots: [dirLine(name, r.line, r.dir)], states: [{ name, a: dirSt(b.length, r.dir) }] }; }])),
    // ---------- oscillators (own pane = the real built-in indicator) ----------
    rsi(c, b, cx) { const p = int(P(c, 0, 14)); const v = ta.rsi(S(b, 'close'), p); const lv = levels(cx.th.rsi, { mid: 50, ob: 70, os: 30 }, cx.mode); return { label: `RSI ${p}` + (lv.rev ? ` (${lv.os}/${lv.ob})` : lv.buy !== 50 ? ` (>${lv.buy} / <${lv.sell})` : ''), pane: { defId: 'rsi', values: { length: p, ob: lv.ob, os: lv.os } }, states: [{ name: 'RSI', a: oscState(b.length, v, lv) }] }; },
    rsx(c, b, cx) { const p = int(P(c, 0, 14)); const v = t2.rsx(S(b, 'close'), p); const lv = levels(cx.th.rsi, { mid: 50, ob: 70, os: 30 }, cx.mode); return { label: `RSX ${p} (≈ smoothed RSI)`, pane: { defId: 'rsi', values: { length: p } }, states: [{ name: 'RSX', a: oscState(b.length, v, lv) }] }; },
    cci(c, b, cx) { const p = int(P(c, 0, 14)); const v = ta.cci(S(b, 'high'), S(b, 'low'), S(b, 'close'), p); const lv = levels(cx.th.cci, { mid: 0, ob: 100, os: -100 }, cx.mode); return { label: `CCI ${p}`, pane: { defId: 'cci', values: { length: p } }, states: [{ name: 'CCI', a: oscState(b.length, v, lv) }] }; },
    woodiecci(c, b) { const p = int(P(c, 0, 14)); const v = ta.cci(S(b, 'high'), S(b, 'low'), S(b, 'close'), p); return { label: `Woodie CCI ${p}/${int(P(c, 1, 6))}`, pane: { defId: 'woodiecci', values: { len: p, turbo: int(P(c, 1, 6)) } }, states: [{ name: 'Woodie CCI', a: st(b.length, (i) => sgn(v[i])) }] }; },
    macd(c, b) { const f = int(P(c, 0, 12)), s = int(P(c, 1, 26)), g = int(P(c, 2, 9)); const r = ta.macd(S(b, 'close'), f, s, g); return { label: `MACD ${f},${s},${g}`, pane: { defId: 'macd', values: { fast: f, slow: s, signal: g } }, states: [g <= 1 ? { name: 'MACD > 0', a: st(b.length, (i) => sgn(r.macd[i])) } : { name: 'MACD > signal', a: st(b.length, (i) => sgn(r.macd[i] - r.signal[i])) }] }; },
    stoch(c, b, cx) {
      const k = int(P(c, 0, 5)), d = int(P(c, 1, 3)), s = int(P(c, 2, 3)); const r = ta.stoch(S(b, 'high'), S(b, 'low'), S(b, 'close'), k, d, s); const lv = levels(cx.th.stoch, { mid: 50, ob: 80, os: 20 }, cx.mode); const n = b.length;
      const a = lv.rev ? st(n, (i) => (r.k[i] > r.d[i] && recent(r.k, i, 4, (x) => x < lv.os) ? 1 : r.k[i] < r.d[i] && recent(r.k, i, 4, (x) => x > lv.ob) ? -1 : 0)) : st(n, (i) => (r.k[i] > r.d[i] && r.k[i] < lv.ob ? 1 : r.k[i] < r.d[i] && r.k[i] > lv.os ? -1 : 0));
      return { label: `Stochastic ${k},${d},${s}`, pane: { defId: 'stoch', values: { k, d, smooth: s } }, states: [{ name: 'Stochastic', a }] };
    },
    adx(c, b, cx) {
      const p = int(P(c, 0, 14)); const r = ta.dmi(S(b, 'high'), S(b, 'low'), S(b, 'close'), p); const t = cx.th.adx || []; const below = t.find((x) => x[0] === '<'); const above = t.find((x) => x[0] === '>'); const lim = below ? below[1] : above ? above[1] : P(c, 1, 20) > 5 && P(c, 1, 20) < 60 ? P(c, 1, 20) : 20;
      return { label: `ADX ${p} ${below ? '<' : '>'} ${lim}`, pane: { defId: 'adx', values: { length: p, smoothingLen: p } }, gates: [{ name: `ADX ${below ? '<' : '>'} ${lim}`, a: st(b.length, (i) => (isn(r.adx[i]) && (below ? r.adx[i] < lim : r.adx[i] > lim) ? 1 : 0)) }], states: /\bDI\b|\+DI/.test(cx.text) ? [{ name: '+DI vs -DI', a: st(b.length, (i) => sgn(r.plus[i] - r.minus[i])) }] : [] };
    },
    mfi(c, b, cx) { const p = int(P(c, 0, 14)); const v = t2.mfi(b, p); const lv = levels(cx.th.mfi, { mid: 50, ob: 80, os: 20 }, cx.mode); return { label: `MFI ${p}`, pane: { defId: 'mfi', values: { length: p } }, states: [{ name: 'MFI', a: oscState(b.length, v, lv) }] }; },
    williams(c, b, cx) { const p = int(P(c, 0, 14)); const v = t2.williams(b, p); const lv = levels(cx.th.williams, { mid: -50, ob: -20, os: -80 }, cx.mode); return { label: `Williams %R ${p}`, pane: { defId: 'williams', values: { length: p } }, states: [{ name: '%R', a: oscState(b.length, v, lv) }] }; },
    rsioma(c, b, cx) { const p = int(P(c, 0, 14)), m = int(P(c, 1, 21)); const r = t2.rsioma(S(b, 'close'), p, m); const lv = levels(cx.th.rsioma, { mid: 50, ob: 80, os: 20 }, cx.mode); const n = b.length; const a = st(n, (i) => (r.rsi[i] > r.sig[i] && r.rsi[i] > lv.buy ? 1 : r.rsi[i] < r.sig[i] && r.rsi[i] < lv.sell ? -1 : 0)); return { label: `RSIOMA ${p}/${m}`, pane: { defId: 'rsioma', values: { len: p, ma: m } }, states: [{ name: 'RSIOMA', a }] }; },
    laguerre(c, b, cx) { const g = P(c, 0, 0.7) < 1 ? P(c, 0, 0.7) : 0.7; const v = t2.laguerre(S(b, 'close'), g); const t = (cx.th.laguerre || []).map((x) => [x[0], x[1] > 1 ? x[1] / 100 : x[1]]); const lv = levels(t, { mid: 0.5, ob: 0.85, os: 0.15 }, { rev: 1 }); return { label: `Laguerre RSI ${g}`, pane: { defId: 'laguerre', values: { gamma: g } }, states: [{ name: 'Laguerre', a: oscState(b.length, v, lv, 4) }] }; },
    fisher(c, b) { const p = int(P(c, 0, 10)); const r = t2.fisher(b, p); return { label: `Fisher ${p}`, pane: { defId: 'fisher', values: { len: p } }, states: [{ name: 'Fisher > trigger', a: st(b.length, (i) => sgn(r.fisher[i] - r.trigger[i])) }] }; },
    stc(c, b) { const v = t2.stc(S(b, 'close'), int(P(c, 0, 10)), int(P(c, 1, 23)), int(P(c, 2, 50))); return { label: 'Schaff Trend Cycle', pane: { defId: 'stc', values: { cycle: int(P(c, 0, 10)), fast: int(P(c, 1, 23)), slow: int(P(c, 2, 50)) } }, states: [{ name: 'STC', a: st(b.length, (i) => (i && v[i] > v[i - 1] && v[i] > 25 ? 1 : i && v[i] < v[i - 1] && v[i] < 75 ? -1 : 0)) }] }; },
    qqe(c, b) { const r = t2.qqe(S(b, 'close'), int(P(c, 0, 14)), int(P(c, 1, 5)), P(c, 2, 4.236)); return { label: 'QQE', pane: { defId: 'qqe', values: { len: int(P(c, 0, 14)), sf: int(P(c, 1, 5)), q: P(c, 2, 4.236) } }, states: [{ name: 'QQE', a: st(b.length, (i) => (r.rsi[i] > r.trail[i] && r.rsi[i] > 50 ? 1 : r.rsi[i] < r.trail[i] && r.rsi[i] < 50 ? -1 : 0)) }] }; },
    tdi(c, b) { const r = t2.tdi(S(b, 'close')); return { label: 'TDI', pane: { defId: 'tdi', values: {} }, states: [{ name: 'TDI green/red', a: st(b.length, (i) => (r.green[i] > r.red[i] && r.green[i] > r.mid[i] ? 1 : r.green[i] < r.red[i] && r.green[i] < r.mid[i] ? -1 : 0)) }] }; },
    wavetrend(c, b) { const r = t2.wavetrend(b, int(P(c, 0, 10)), int(P(c, 1, 21))); return { label: 'WaveTrend', pane: { defId: 'wavetrend', values: { n1: int(P(c, 0, 10)), n2: int(P(c, 1, 21)) } }, states: [{ name: 'WT1 > WT2', a: st(b.length, (i) => sgn(r.wt1[i] - r.wt2[i])) }] }; },
    ao(c, b) { const a = t2.ao(b); return { label: 'Awesome Oscillator', pane: { defId: 'ao', values: {} }, states: [{ name: 'AO', a: st(b.length, (i) => (i && a[i] > 0 && a[i] > a[i - 1] ? 1 : i && a[i] < 0 && a[i] < a[i - 1] ? -1 : 0)) }] }; },
    ac(c, b) { const a = t2.ac(b); return { label: 'Accelerator', pane: { defId: 'ac', values: {} }, states: [{ name: 'AC', a: st(b.length, (i) => (i ? sgn(a[i] - a[i - 1]) : 0)) }] }; },
    momentum(c, b) { const p = int(P(c, 0, 14)); const v = t2.momentum(S(b, 'close'), p); return { label: `Momentum ${p}`, pane: { defId: 'momentum', values: { len: p } }, states: [{ name: 'Momentum', a: st(b.length, (i) => sgn(v[i])) }] }; },
    trix(c, b) { const r = t2.trix(S(b, 'close'), int(P(c, 0, 14))); return { label: 'TRIX', pane: { defId: 'trix', values: { len: int(P(c, 0, 14)) } }, states: [{ name: 'TRIX', a: st(b.length, (i) => sgn(r.trix[i] - r.sig[i])) }] }; },
    demarker(c, b) { const v = t2.demarker(b, int(P(c, 0, 14))); return { label: 'DeMarker', pane: { defId: 'demarker', values: { len: int(P(c, 0, 14)) } }, states: [{ name: 'DeMarker', a: st(b.length, (i) => sgn(v[i] - 0.5)) }] }; },
    rvi(c, b) { const r = t2.rvi(b, int(P(c, 0, 10))); return { label: 'RVI', pane: { defId: 'rvi', values: { len: int(P(c, 0, 10)) } }, states: [{ name: 'RVI', a: st(b.length, (i) => sgn(r.rvi[i] - r.sig[i])) }] }; },
    kvo(c, b) { const r = t2.kvo(b); return { label: 'Klinger', pane: { defId: 'kvo', values: {} }, states: [{ name: 'KVO', a: st(b.length, (i) => sgn(r.kvo[i] - r.sig[i])) }] }; },
    wae(c, b) { const r = t2.wae(b, P(c, 0, 150)); return { label: 'Waddah Attar', pane: { defId: 'wae', values: { sens: P(c, 0, 150) } }, gates: [{ name: 'Explosion > dead zone', a: st(b.length, (i) => (r.exp[i] > r.dz[i] ? 1 : 0)) }], states: [{ name: 'WAE direction', a: st(b.length, (i) => (r.up[i] > r.exp[i] * 0.5 ? 1 : r.dn[i] > r.exp[i] * 0.5 ? -1 : 0)) }] }; },
    aroon(c, b) { const r = t2.aroon(b, int(P(c, 0, 14))); return { label: 'Aroon', pane: { defId: 'aroon', values: { len: int(P(c, 0, 14)) } }, states: [{ name: 'Aroon', a: st(b.length, (i) => sgn(r.up[i] - r.dn[i])) }] }; },
    obv(c, b) { const o = ta.obv(S(b, 'close'), S(b, 'volume')); const m = ta.ema(o, int(P(c, 0, 20))); return { label: 'OBV', pane: { defId: 'obv', values: {} }, states: [{ name: 'OBV vs EMA', a: st(b.length, (i) => sgn(o[i] - m[i])) }] }; },
    // ---------- second scan ----------
    lsma(c, b) { const p = int(P(c, 0, 25)); const v = t2.lsma(S(b, 'close'), p); return { label: `LSMA ${p}`, plots: [lineP(`LSMA ${p}`, v, '#ff9800', 2)], states: [{ name: 'LSMA slope', a: slope(b.length, v) }] }; },
    mahl(c, b) { const p = int(P(c, 0, 34)); const r = t2.maHL(b, p, 'EMA'); return { label: `EMA ${p} High/Low channel`, plots: [lineP(`EMA${p} high`, r.high, '#2962ff'), lineP(`EMA${p} low`, r.low, '#2962ff'), lineP(`EMA${p} close`, r.close, '#f0b90b')], states: [{ name: 'Close vs MA high/low', a: st(b.length, (i) => (b[i].close > r.high[i] ? 1 : b[i].close < r.low[i] ? -1 : 0)) }] }; },
    coral(c, b) { const v = t2.coral(S(b, 'close'), int(P(c, 0, 21)), P(c, 1, 0.4) < 1 ? P(c, 1, 0.4) : 0.4); return { label: 'THV Coral', plots: [lineP('Coral', v, '#ff4d8d', 2)], states: [{ name: 'Coral slope', a: slope(b.length, v) }] }; },
    gaussian(c, b) { const v = t2.gaussian(S(b, 'close'), int(P(c, 0, 20)), 4); return { label: 'Gaussian filter', plots: [lineP('Gaussian', v, '#ab47bc', 2)], states: [{ name: 'Gaussian slope', a: slope(b.length, v) }] }; },
    kalman(c, b) { const v = t2.kalman(S(b, 'close'), 0.01, 1); return { label: 'Kalman filter', plots: [lineP('Kalman', v, '#00bcd4', 2)], states: [{ name: 'Kalman slope', a: slope(b.length, v) }] }; },
    supersmoother(c, b) { const v = t2.supersmoother(S(b, 'close'), int(P(c, 0, 10))); return { label: 'Super Smoother', plots: [lineP('Super Smoother', v, '#e91e63', 2)], states: [{ name: 'SS slope', a: slope(b.length, v) }] }; },
    itrend(c, b) { const r = t2.itrend(b, P(c, 0, 0.07) < 1 ? P(c, 0, 0.07) : 0.07); return { label: 'Instantaneous Trendline', plots: [lineP('iTrend', r.it, '#2962ff'), lineP('Trigger', r.trigger, '#ff9800')], states: [{ name: 'Trigger vs iTrend', a: st(b.length, (i) => sgn(r.trigger[i] - r.it[i])) }] }; },
    mama(c, b) { const r = t2.mama(b, 0.5, 0.05); return { label: 'MAMA / FAMA', plots: [lineP('MAMA', r.mama, '#f0b90b'), lineP('FAMA', r.fama, '#2962ff')], states: [{ name: 'MAMA > FAMA', a: st(b.length, (i) => sgn(r.mama[i] - r.fama[i])) }] }; },
    alligator(c, b) { const r = t2.alligator(b); return { label: 'Alligator', plots: [lineP('Jaw', r.jaw, '#2962ff'), lineP('Teeth', r.teeth, DN), lineP('Lips', r.lips, UP)], states: [{ name: 'Alligator order', a: st(b.length, (i) => (r.lips[i] > r.teeth[i] && r.teeth[i] > r.jaw[i] ? 1 : r.lips[i] < r.teeth[i] && r.teeth[i] < r.jaw[i] ? -1 : 0)) }] }; },
    ...Object.fromEntries([['pivotst', 'Pivot SuperTrend', (b, c) => t2.pivotSupertrend(b, int(P(c, 0, 2)), P(c, 1, 3), int(P(c, 2, 10)))], ['trendenv', 'Trend Envelopes', (b, c) => t2.trendEnvelopes(b, int(P(c, 0, 14)), P(c, 1, 0.1))]].map(([k, name, fn]) => [k, (c, b) => { const r = fn(b, c); return { label: name, plots: [dirLine(name, r.line, r.dir)], states: [{ name, a: dirSt(b.length, r.dir) }] }; }])),
    silvertrend(c, b) { const d = t2.silvertrend(b, int(P(c, 0, 3)), int(P(c, 1, 9))); return { label: 'SHI SilverTrend', plots: [], states: [{ name: 'SilverTrend', a: dirSt(b.length, d) }] }; },
    hasmoothed(c, b) { const r = t2.haSmoothed(b, int(P(c, 0, 6)), int(P(c, 1, 2))); return { label: 'Heiken Ashi Smoothed', plots: [lineP('HAS', r.close, '#f0b90b', 2)], states: [{ name: 'HAS colour', a: st(b.length, (i) => sgn(r.close[i] - r.open[i])) }] }; },
    sweetspots(c, b) { return { label: 'Sweet Spots (round numbers)', plots: t2.sweetspots(b, 0, 3).map((x, k) => lineP('Level ' + k, x.values, '#f0b90b99')), states: [] }; },
    daylevels(c, b) { const r = t2.dailyLevels(b, 14); return { label: 'Daily open / prev H-L / ADR', plots: [lineP('Daily open', r.open, '#f0b90b', 1, 'step'), lineP('Prev high', r.pdh, DN, 1, 'step'), lineP('Prev low', r.pdl, UP, 1, 'step')], states: [] }; },
    structure(c, b) { const r = t2.structure(b, int(P(c, 0, 5))); const n = b.length; const a = new Int8Array(n); let d = 0, k = 0; for (let i = 0; i < n; i++) { while (k < r.ev.length && r.ev[k].i <= i) d = r.ev[k++].up ? 1 : -1; a[i] = d; } return { label: 'Market structure (BOS/CHoCH)', plots: [lineP('Swing high', r.lastH, DN, 1, 'step'), lineP('Swing low', r.lastL, UP, 1, 'step')], states: [{ name: 'Structure', a }] }; },
    dss(c, b) { const r = t2.dss(b, int(P(c, 0, 13)), int(P(c, 1, 8))); return { label: 'DSS Bressert', pane: { defId: 'dss', values: { len: int(P(c, 0, 13)), ema: int(P(c, 1, 8)) } }, states: [{ name: 'DSS', a: st(b.length, (i) => sgn(r.dss[i] - r.sig[i])) }] }; },
    stochrsi(c, b) { const r = t2.stochrsi(S(b, 'close')); return { label: 'Stochastic RSI', pane: { defId: 'stochrsi', values: {} }, states: [{ name: 'StochRSI K>D', a: st(b.length, (i) => sgn(r.k[i] - r.d[i])) }] }; },
    damiani(c, b) { const r = t2.damiani(b); return { label: 'Damiani Volameter', pane: { defId: 'damiani', values: {} }, gates: [{ name: 'Volatility on', a: st(b.length, (i) => (r.vol[i] > r.anti[i] ? 1 : 0)) }], states: [] }; },
    roc(c, b) { const v = t2.roc(S(b, 'close'), int(P(c, 0, 12))); return { label: 'ROC', pane: { defId: 'roc', values: { len: int(P(c, 0, 12)) } }, states: [{ name: 'ROC', a: st(b.length, (i) => sgn(v[i])) }] }; },
    bullsbears(c, b) { const r = t2.elderPower(b, int(P(c, 0, 13))); return { label: 'Bulls/Bears Power', pane: { defId: 'bullsbears', values: { len: int(P(c, 0, 13)) } }, states: [{ name: 'Bulls+Bears', a: st(b.length, (i) => sgn(r.bulls[i] + r.bears[i])) }] }; },
    bwmfi(c, b) { return { label: 'BW MFI', pane: { defId: 'bwmfi', values: {} }, states: [] }; },
    stddev(c, b) { return { label: 'Standard deviation', pane: { defId: 'stddev', values: { len: int(P(c, 0, 20)) } }, states: [] }; },
    cog(c, b) { const r = t2.cog(S(b, 'close'), int(P(c, 0, 10))); return { label: 'Center of Gravity', pane: { defId: 'cog', values: { len: int(P(c, 0, 10)) } }, states: [{ name: 'CoG', a: st(b.length, (i) => sgn(r.cog[i] - r.sig[i])) }] }; },
    cybercycle(c, b) { const r = t2.cybercycle(b, 0.07); return { label: 'Cyber Cycle', pane: { defId: 'cybercycle', values: {} }, states: [{ name: 'Cycle', a: st(b.length, (i) => sgn(r.cycle[i] - r.trigger[i])) }] }; },
    tmo(c, b) { const r = t2.tmo(b, int(P(c, 0, 14)), int(P(c, 1, 5)), int(P(c, 2, 3))); return { label: 'TMO', pane: { defId: 'tmo', values: { len: int(P(c, 0, 14)), calc: int(P(c, 1, 5)), smooth: int(P(c, 2, 3)) } }, states: [{ name: 'TMO', a: st(b.length, (i) => sgn(r.main[i] - r.sig[i])) }] }; },
    ash(c, b) { const r = t2.ash(S(b, 'close'), int(P(c, 0, 9)), int(P(c, 1, 3))); return { label: 'Absolute Strength', pane: { defId: 'ash', values: { len: int(P(c, 0, 9)), smooth: int(P(c, 1, 3)) } }, states: [{ name: 'ASH', a: st(b.length, (i) => sgn(r.bulls[i] - r.bears[i])) }] }; },
    vq(c, b) { const r = t2.vq(b, 9); return { label: 'Volatility Quality', pane: { defId: 'vq', values: {} }, states: [{ name: 'VQ', a: st(b.length, (i) => sgn(r.vq[i] - r.ma[i])) }] }; },
    tdfi(c, b) { const v = t2.tdfi(S(b, 'close'), int(P(c, 0, 13))); return { label: 'TDFI', pane: { defId: 'tdfi', values: { lb: int(P(c, 0, 13)) } }, states: [{ name: 'TDFI', a: st(b.length, (i) => (v[i] > 0.05 ? 1 : v[i] < -0.05 ? -1 : 0)) }] }; },
    tsi(c, b) { const r = t2.tsi(S(b, 'close')); return { label: 'TSI / Ergodic', pane: { defId: 'tsi', values: {} }, states: [{ name: 'TSI', a: st(b.length, (i) => sgn(r.tsi[i] - r.sig[i])) }] }; },
    bbpct(c, b) { return { label: 'Bollinger %B / Width', pane: { defId: 'bbpct', values: {} }, states: [] }; },
    maangle(c, b) { const v = t2.maAngle(b, int(P(c, 0, 34))); return { label: 'MA angle', pane: { defId: 'maangle', values: { len: int(P(c, 0, 34)) } }, states: [{ name: 'MA angle', a: st(b.length, (i) => (v[i] > 15 ? 1 : v[i] < -15 ? -1 : 0)) }] }; },
    ttf(c, b) { const v = t2.ttf(b, int(P(c, 0, 15))); return { label: 'TTF', pane: { defId: 'ttf', values: { len: int(P(c, 0, 15)) } }, states: [{ name: 'TTF', a: st(b.length, (i) => sgn(v[i])) }] }; },
    chop(c, b) { const v = t2.chop(b, int(P(c, 0, 14))); return { label: 'Choppiness < 50', pane: { defId: 'chop', values: { len: int(P(c, 0, 14)) } }, gates: [{ name: 'Trending (CHOP<50)', a: st(b.length, (i) => (v[i] < 50 ? 1 : 0)) }], states: [] }; },
    squeeze(c, b) { const r = t2.squeeze(b); return { label: 'Squeeze momentum', pane: { defId: 'squeeze', values: {} }, states: [{ name: 'Squeeze momentum', a: st(b.length, (i) => sgn(r.val[i])) }] }; },
    lorentzian(c, b) { const v = t2.lorentzian(b, 8, 1200); return { label: 'Lorentzian classification', pane: { defId: 'lorentzian', values: { lookback: 1200 } }, states: [{ name: 'Lorentzian', a: st(b.length, (i) => sgn(v[i])) }] }; },
    hama(c, b) { const r = t2.hama(b); return { label: 'HAMA candles', plots: [lineP('HAMA', r.close, '#f0b90b', 2)], states: [{ name: 'HAMA colour', a: st(b.length, (i) => sgn(r.close[i] - r.open[i])) }] }; },
    precisiontrend(c, b) { const r = t2.precisionTrend(b, int(P(c, 0, 14)), P(c, 1, 3)); return { label: 'Precision Trend', plots: [dirLine('Precision Trend', r.line, r.dir)], states: [{ name: 'Precision Trend', a: dirSt(b.length, r.dir) }] }; },
    spudfibo(c, b) { const r = t2.dailyFib(b); return { label: 'Daily Fibonacci (SpudFibo)', plots: [lineP('Prev high', r.hi, '#787b86', 1, 'step'), lineP('Prev low', r.lo, '#787b86', 1, 'step'), ...r.inner.map((v, k) => lineP('Fib ' + r.lv[k], v, '#f0b90b', 1, 'step'))], states: [] }; },
    autofib(c, b) { const r = t2.autoFib(b, int(P(c, 0, 10))); return { label: 'Auto Fibonacci', plots: r.out.map((v, k) => lineP('Fib ' + r.levels[k], v, '#f0b90b')), states: [] }; },
    barrysr(c, b) { const r = t2.barrySR(b, 2); return { label: 'Support & Resistance (fractals)', plots: [lineP('Resistance', r.res, DN, 1, 'step'), lineP('Support', r.sup, UP, 1, 'step')], states: [] }; },
    rvwap(c, b) { const v = t2.rvwap(b, int(P(c, 0, 20))); return { label: 'Rolling VWAP', plots: [lineP('Rolling VWAP', v, '#ff9800', 1.5)], states: [{ name: 'Price vs rolling VWAP', a: st(b.length, (i) => sgn(b[i].close - v[i])) }] }; },
    pdzone(c, b) { const r = t2.pdZone(b, int(P(c, 0, 100))); return { label: 'Premium/Discount', plots: [lineP('Top', r.top, DN), lineP('EQ', r.eq, '#787b86'), lineP('Bottom', r.bottom, UP)], states: [{ name: 'Discount=buy / Premium=sell', a: st(b.length, (i) => (b[i].close < r.eq[i] ? 1 : b[i].close > r.eq[i] ? -1 : 0)) }] }; },
    zlmacd(c, b) { const r = t2.zlmacd(S(b, 'close'), int(P(c, 0, 12)), int(P(c, 1, 26)), int(P(c, 2, 9))); return { label: 'Zero Lag MACD', pane: { defId: 'zlmacd', values: { fast: int(P(c, 0, 12)), slow: int(P(c, 1, 26)), sig: int(P(c, 2, 9)) } }, states: [{ name: 'ZL MACD', a: st(b.length, (i) => sgn(r.macd[i] - r.signal[i])) }] }; },
    stochhist(c, b) { const r = ta.stoch(S(b, 'high'), S(b, 'low'), S(b, 'close'), int(P(c, 0, 14)), int(P(c, 1, 3)), int(P(c, 2, 3))); return { label: 'Stochastic histogram', pane: { defId: 'stochhist', values: { k: int(P(c, 0, 14)), d: int(P(c, 1, 3)), smooth: int(P(c, 2, 3)) } }, states: [{ name: 'Stoch > 50', a: st(b.length, (i) => sgn(r.k[i] - 50)) }] }; },
    ac2: null,
  };
  delete COMP.ac2;
  const NAMES_AR = { ma: 'المتوسطات', bb: 'بولينجر', psar: 'بارابوليك سار', ha: 'هايكن آشي' };
  void NAMES_AR;

  const STATS = new Map();
  function byId(id) { return DATA().find((s) => s.id === id); }
  function coverage(s) { const comps = s.comps.filter((c) => COMP[c.k]); return { comps, n: comps.length, unk: s.unk || [] }; }

  // ---------- compute (indicator instance kind:'strategy') ----------
  function compute(inst, bars) {
    const s = byId(inst.stratId);
    const inputs = [
      { key: 'agree', label: AR() ? 'شرط الإشارة' : 'Signal condition', type: 'select', def: 'all', options: ['all', 'all-but-one'] },
      { key: 'lines', label: AR() ? 'إظهار خطوط المؤشرات' : 'Show indicator lines', type: 'bool', def: true },
      { key: 'arrows', label: AR() ? 'إظهار أسهم الشراء/البيع' : 'Show Buy/Sell arrows', type: 'bool', def: true },
      { key: 'gap', label: AR() ? 'أقل عدد شموع بين إشارتين' : 'Min bars between signals', type: 'int', def: 3, min: 0 },
      { key: 'zones', label: AR() ? 'إظهار مناطق الصفقة (الهدف/الوقف)' : 'Show trade zones (target / stop)', type: 'bool', def: true, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
      { key: 'nZones', label: AR() ? 'عدد آخر الصفقات المرسومة' : 'Zones for the last N signals', type: 'int', def: 12, min: 1, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
      { key: 'slAtr', label: AR() ? 'وقف الخسارة (× ATR)' : 'Stop loss (× ATR)', type: 'float', def: 1.5, step: 0.1, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
      { key: 'swing', label: AR() ? 'الوقف خلف آخر قمة/قاع' : 'Stop behind last swing', type: 'bool', def: true, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
      { key: 'rr1', label: AR() ? 'الهدف الأول (R)' : 'Target 1 (R)', type: 'float', def: 1, step: 0.5, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
      { key: 'rr2', label: AR() ? 'الهدف الثاني (R)' : 'Target 2 (R)', type: 'float', def: 2, step: 0.5, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
      { key: 'maxBars', label: AR() ? 'أقصى مدة للصفقة (شموع)' : 'Max bars in trade', type: 'int', def: 60, min: 5, group: AR() ? 'إدارة الصفقة' : 'TRADE' },
    ];
    if (!s) return { error: 'strategy missing', plots: [], hlines: [], markers: [], boxes: [], inputs };
    const v = { agree: 'all', lines: true, arrows: true, gap: 3, zones: true, nZones: 12, slAtr: 1.5, swing: true, rr1: 1, rr2: 2, maxBars: 60, ...(inst.values || {}) };
    const n = bars.length; const cx = { th: s.th || {}, mode: s.mode || {}, text: s.text || '' };
    const parts = []; for (const c of s.comps) { const f = COMP[c.k]; if (!f) continue; try { parts.push(f(c, bars, cx)); } catch (e) { console.warn('strategy comp', c.k, e); } }
    const states = parts.flatMap((p) => p.states || []), gates = parts.flatMap((p) => p.gates || []);
    const signals = (need) => {
      const out = []; let last = 0, lastI = -1e9;
      for (let i = 1; i < n; i++) {
        let up = 0, dn = 0; for (const x of states) { if (x.a[i] > 0) up++; else if (x.a[i] < 0) dn++; }
        const ok = gates.every((g) => g.a[i] > 0); const d = ok && up >= need && dn === 0 ? 1 : ok && dn >= need && up === 0 ? -1 : 0;
        if (d && d !== last && i - lastI > v.gap) { out.push({ i, d }); lastI = i; }
        if (d) last = d; else if (!ok || (!up && !dn)) last = 0;
      }
      return out;
    };
    let sigs = []; let relaxed = false;
    if (states.length && v.arrows) {
      sigs = signals(v.agree === 'all-but-one' && states.length >= 3 ? states.length - 1 : states.length);
      if (!sigs.length && v.agree === 'all' && states.length >= 3) { sigs = signals(states.length - 1); relaxed = sigs.length > 0; }
    }
    // ---- trade zones: entry, stop (ATR / last swing), two targets, outcome ----
    const markers = [], boxes = [];
    const atrA = ta.atr(S(bars, 'high'), S(bars, 'low'), S(bars, 'close'), 14);
    const fp = (x) => TDS.fmtPrice ? TDS.fmtPrice(x, Math.max(2, Math.min(5, (String(bars[n - 1] && bars[n - 1].close).split('.')[1] || '').length))) : x.toFixed(2);
    let wins = 0, losses = 0, tp2 = 0;
    sigs.forEach((sg, k) => {
      const { i, d } = sg; const e = bars[i].close; const a = atrA[i] || Math.abs(bars[i].high - bars[i].low) || e * 0.001;
      let sl = e - d * v.slAtr * a;
      if (v.swing) { let ext = d > 0 ? Infinity : -Infinity; for (let j = Math.max(0, i - 10); j <= i; j++) ext = d > 0 ? Math.min(ext, bars[j].low) : Math.max(ext, bars[j].high); const sw = ext - d * 0.2 * a; if (d > 0 ? sw < e - 0.5 * a && sw > e - 3 * a : sw > e + 0.5 * a && sw < e + 3 * a) sl = sw; }
      const R = Math.abs(e - sl); const t1 = e + d * v.rr1 * R, t2 = e + d * v.rr2 * R;
      const nextI = k + 1 < sigs.length ? sigs[k + 1].i : n; let end = Math.min(n - 1, i + v.maxBars, nextI), res = null, hit1 = false;
      for (let j = i + 1; j <= end; j++) { const b = bars[j]; const stop = hit1 ? e : sl; const slHit = d > 0 ? b.low <= stop : b.high >= stop; if (!hit1 && (d > 0 ? b.high >= t1 : b.low <= t1)) hit1 = true; if (d > 0 ? b.high >= t2 : b.low <= t2) { res = { j, k: 'tp2' }; break; } if (slHit) { res = { j, k: hit1 ? 'be' : 'sl' }; break; } }
      if (res) end = res.j; else if (hit1) res = { j: end, k: 'tp1' };
      if (res) { if (res.k === 'sl') losses++; else { wins++; if (res.k === 'tp2') tp2++; } }
      markers.push(d > 0 ? { time: bars[i].time, position: 'belowBar', shape: 'arrowUp', color: UP, size: 2, text: (AR() ? 'شراء ' : 'BUY ') + fp(e) } : { time: bars[i].time, position: 'aboveBar', shape: 'arrowDown', color: DN, size: 2, text: (AR() ? 'بيع ' : 'SELL ') + fp(e) });
      if (v.zones && k >= sigs.length - v.nZones) {
        const T1 = bars[i].time, T2 = bars[Math.max(end, Math.min(n - 1, i + 3))].time;
        boxes.push({ t1: T1, t2: T2, top: Math.max(e, t2), bottom: Math.min(e, t2), color: 'rgba(8,153,129,0.16)', border: 'rgba(8,153,129,0.55)', text: `TP2 ${fp(t2)} · TP1 ${fp(t1)}` });
        boxes.push({ t1: T1, t2: T2, top: Math.max(e, sl), bottom: Math.min(e, sl), color: 'rgba(242,54,69,0.15)', border: 'rgba(242,54,69,0.55)', text: `SL ${fp(sl)}` });
        if (res) markers.push({ time: bars[res.j].time, position: d > 0 ? (res.k === 'sl' ? 'belowBar' : 'aboveBar') : (res.k === 'sl' ? 'aboveBar' : 'belowBar'), shape: 'circle', color: res.k === 'sl' ? DN : res.k === 'be' ? '#f0b90b' : UP, text: res.k === 'sl' ? '✗ SL' : res.k === 'be' ? 'TP1 ✓ → BE' : res.k === 'tp2' ? '✓ TP2' : '✓ TP1' });
      }
    });
    markers.sort((x, y) => x.time - y.time);
    STATS.set(inst.id, sigs.length ? `${sigs.length} ${AR() ? 'إشارة' : 'signals'} · ${AR() ? 'نجاح' : 'win'} ${wins + losses ? Math.round((100 * wins) / (wins + losses)) : 0}% (${wins}/${wins + losses}) · TP2 ${tp2}` : (AR() ? 'لا إشارات' : 'no signals'));
    const plots = v.lines ? parts.flatMap((p) => p.plots || []).map((p) => ({ ...p, pane: 'overlay', values: p.values.map((x) => (isn(x) ? x : null)) })) : [];
    return { meta: { name: `#${s.id} ${s.title}`, overlay: true }, plots, hlines: [], markers, boxes, inputs, strategy: { parts: parts.map((p) => p.label), states: states.map((x) => x.name), gates: gates.map((x) => x.name), relaxed } };
  }

  // ---------- add to chart: the strategy (overlay + arrows) + its oscillators in their own panes ----------
  function addToChart(view, id) {
    const s = byId(id); if (!view || !s) return;
    const bars = view.bars || []; const cx = { th: s.th || {}, mode: s.mode || {}, text: s.text || '' };
    const sid = TDS.uid();
    view.addIndicator({ id: sid, kind: 'strategy', stratId: id, values: {} });
    for (const c of s.comps) { const f = COMP[c.k]; if (!f) continue; let r; try { r = f(c, bars.length ? bars : [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 0 }], cx); } catch { continue; } if (r && r.pane && TDS.indicators.BUILTIN.find((d) => d.id === r.pane.defId)) view.addIndicator({ kind: 'builtin', defId: r.pane.defId, values: r.pane.values, group: sid }); }
    if (s.comps.some((c) => c.k === 'ha')) TDS.toast(AR() ? 'هذه الاستراتيجية تستخدم شموع هايكن آشي — يمكنك تغيير نوع الشموع من الأعلى' : 'This strategy uses Heikin Ashi candles — switch the chart type at the top', 'info', 5000);
    TDS.toast('＋ #' + s.id + ' ' + s.title, 'ok', 1800);
  }
  function removeFromChart(view, id) {
    const insts = view.state.indicators.filter((i) => i.kind === 'strategy' && i.stratId === id);
    for (const i of insts) { view.state.indicators.filter((x) => x.group === i.id).forEach((x) => view.removeIndicator(x.id)); view.removeIndicator(i.id); }
  }

  // ---------- browser (inside the Indicators dialog) ----------
  function browser(view, close) {
    const { h } = TDS; const wrap = h('div.st-wrap'); const list = h('div.st-list'); const info = h('div.st-info');
    const q = h('input.inp', { placeholder: AR() ? 'ابحث برقم أو اسم أو مؤشر (مثال: gold, RSI, 103)…' : 'Search by number, name or indicator (e.g. gold, RSI, 103)…' });
    let filter = 'all'; let sel = null;
    const chips = h('div.st-chips', null, ...[['all', AR() ? 'الكل' : 'All'], ['signals', AR() ? 'بإشارات تلقائية' : 'Auto signals'], ['gold', AR() ? 'الذهب' : 'Gold'], ['1m', 'M1'], ['5m', 'M5'], ['15m', 'M15+'], ['rules', AR() ? 'قواعد فقط' : 'Rules only']].map(([k, l]) => h('button.chip' + (k === filter ? '.on' : ''), { onclick: (e) => { filter = k; chips.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); draw(); } }, l)));
    const tfOf = (s) => (s.tf || '').toLowerCase();
    const match = (s) => {
      const cv = coverage(s); const tf = tfOf(s) + ' ' + s.title.toLowerCase();
      if (filter === 'signals' && !cv.comps.some((c) => { const r = COMP[c.k]; return r; })) return false;
      if (filter === 'rules' && cv.n) return false;
      if (filter === 'gold' && !/gold|xau|ذهب/i.test(s.title + ' ' + (s.pairs || '') + ' ' + s.text.slice(0, 1500))) return false;
      if (filter === '1m' && !/\b1\s*m\b|m1\b|1 ?min|دقيقة واحدة|1 دقيقة/i.test(tf)) return false;
      if (filter === '5m' && !/\b5\s*m\b|m5\b|5 ?min|5 دقائق/i.test(tf)) return false;
      if (filter === '15m' && !/15|30|h1|h4|\b1h|ساعة|يومي|daily/i.test(tf)) return false;
      const t = q.value.trim().toLowerCase(); if (!t) return true;
      return (s.id + ' ' + s.title + ' ' + s.comps.map((c) => c.k).join(' ') + ' ' + (s.unk || []).join(' ') + ' ' + (s.tf || '') + ' ' + (s.pairs || '')).toLowerCase().includes(t) || s.text.toLowerCase().includes(t);
    };
    const onChart = () => new Set(((view && view.state.indicators) || []).filter((i) => i.kind === 'strategy').map((i) => i.stratId));
    function draw() {
      list.textContent = ''; const on = onChart(); let cnt = 0;
      for (const s of DATA()) {
        if (!match(s)) continue; cnt++; if (cnt > 450) break;
        const cv = coverage(s);
        list.append(h('div.st-row' + (sel === s.id ? '.on' : ''), { onclick: () => { sel = s.id; draw(); showInfo(s); } },
          h('span.st-num', null, s.id), h('span.st-title', null, s.title), h('span.flex'),
          s.tf ? h('span.st-tf', null, s.tf.slice(0, 14)) : null,
          h('span.st-cov' + (cv.n ? (cv.unk.length ? '.part' : '.full') : '.none'), { title: cv.n ? cv.comps.map((c) => c.k).join(', ') : '' }, cv.n ? (cv.unk.length ? '◐' : '●') : '○'),
          on.has(s.id) ? h('span.st-on', null, '✓') : null));
      }
      if (!cnt) list.append(h('div.muted.small', { style: { padding: '14px' } }, AR() ? 'لا نتائج' : 'No results'));
      cntEl.textContent = `${cnt} / ${DATA().length}`;
    }
    function showInfo(s) {
      info.textContent = ''; const cv = coverage(s); const on = onChart().has(s.id);
      const cx = { th: s.th || {}, mode: s.mode || {}, text: s.text };
      const fake = [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 0 }];
      const labels = cv.comps.map((c) => { try { return COMP[c.k](c, fake, cx).label; } catch { return c.k; } });
      info.append(
        h('div.st-ih', null, h('b', null, `#${s.id} ${s.title}`), null),
        h('div.st-meta', null, s.tf ? h('span.chip', null, '⏱ ' + s.tf) : null, s.pairs ? h('span.chip', null, s.pairs.slice(0, 40)) : null),
        h('div.st-box', null, h('div.st-sub', null, AR() ? 'ما سيُضاف للشارت' : 'Added to the chart'),
          cv.n ? h('ul', null, ...labels.map((l) => h('li', null, '✓ ' + l))) : h('div.muted.small', null, AR() ? 'لا يوجد مؤشر قياسي يمكن حسابه — القواعد فقط.' : 'No computable standard indicator — rules only.'),
          cv.unk.length ? h('div.st-unk', null, (AR() ? 'مؤشرات خاصة غير متوفرة (كود MT4 مغلق): ' : 'Proprietary indicators not available: ') + cv.unk.join('، ')) : null,
          cv.n ? h('div.muted.tiny', null, AR() ? 'أسهم الشراء/البيع تظهر عندما تتفق كل مؤشرات الاستراتيجية في نفس الشمعة — اقرأ القواعد أدناه للتفاصيل الدقيقة.' : 'Buy/Sell arrows appear when all strategy indicators agree on the same candle — read the rules below for the exact details.') : null),
        h('div.st-acts', null, on ? h('button.btn', { onclick: () => { removeFromChart(view, s.id); draw(); showInfo(s); } }, AR() ? '− إزالة من الشارت' : '− Remove from chart') : h('button.btn.primary', { onclick: () => { addToChart(view, s.id); draw(); showInfo(s); } }, AR() ? '＋ أضف إلى الشارت' : '＋ Add to chart')),
        h('div.st-text', { dir: 'auto' }, s.text));
    }
    const cntEl = h('span.muted.small');
    q.addEventListener('input', draw);
    wrap.append(h('div.st-top', null, q, cntEl), chips, h('div.st-body', null, list, info));
    draw(); info.append(h('div.st-empty', null, AR() ? 'اختر استراتيجية لعرض قواعدها وإضافتها إلى الشارت.' : 'Pick a strategy to see its rules and add it to the chart.'));
    void close; return wrap;
  }

  TDS.strategies = { statsText: (id) => (STATS.get(id) ? '\u2068' + STATS.get(id) + '\u2069' : ''), compute, addToChart, removeFromChart, browser, byId, COMP, coverage };
})();
