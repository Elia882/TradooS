'use strict';
/* Technical analysis library. Works in the page (window.TDS.ta) and in the
   indicator Web Worker (self.ta). All functions take/return plain arrays with
   NaN for "no value yet". */
(function (root) {
  const N = NaN;
  const isn = (v) => typeof v === 'number' && isFinite(v);
  const src = (a) => (Array.isArray(a) || ArrayBuffer.isView(a) ? a : []);

  function sma(a, p) {
    a = src(a); const out = new Array(a.length).fill(N); let s = 0, c = 0;
    for (let i = 0; i < a.length; i++) {
      const v = a[i]; if (isn(v)) { s += v; c++; }
      if (i >= p) { const o = a[i - p]; if (isn(o)) { s -= o; c--; } }
      if (i >= p - 1 && c === p) out[i] = s / p;
    }
    return out;
  }
  function ema(a, p) {
    a = src(a); const out = new Array(a.length).fill(N); const k = 2 / (p + 1); let prev = N, seed = 0, n = 0;
    for (let i = 0; i < a.length; i++) {
      const v = a[i]; if (!isn(v)) continue;
      if (!isn(prev)) { seed += v; n++; if (n === p) { prev = seed / p; out[i] = prev; } continue; }
      prev = v * k + prev * (1 - k); out[i] = prev;
    }
    return out;
  }
  function rma(a, p) {
    a = src(a); const out = new Array(a.length).fill(N); let prev = N, seed = 0, n = 0;
    for (let i = 0; i < a.length; i++) {
      const v = a[i]; if (!isn(v)) continue;
      if (!isn(prev)) { seed += v; n++; if (n === p) { prev = seed / p; out[i] = prev; } continue; }
      prev = (prev * (p - 1) + v) / p; out[i] = prev;
    }
    return out;
  }
  function wma(a, p) {
    a = src(a); const out = new Array(a.length).fill(N); const d = (p * (p + 1)) / 2;
    for (let i = p - 1; i < a.length; i++) { let s = 0, ok = true; for (let j = 0; j < p; j++) { const v = a[i - j]; if (!isn(v)) { ok = false; break; } s += v * (p - j); } if (ok) out[i] = s / d; }
    return out;
  }
  function hma(a, p) { const h = wma(a, Math.max(1, Math.floor(p / 2))); const f = wma(a, p); const diff = h.map((v, i) => 2 * v - f[i]); return wma(diff, Math.max(1, Math.round(Math.sqrt(p)))); }
  function stdev(a, p) {
    a = src(a); const m = sma(a, p); const out = new Array(a.length).fill(N);
    for (let i = p - 1; i < a.length; i++) { if (!isn(m[i])) continue; let s = 0; for (let j = 0; j < p; j++) s += (a[i - j] - m[i]) ** 2; out[i] = Math.sqrt(s / p); }
    return out;
  }
  function highest(a, p) { a = src(a); const out = new Array(a.length).fill(N); for (let i = p - 1; i < a.length; i++) { let m = -Infinity; for (let j = 0; j < p; j++) m = Math.max(m, a[i - j]); out[i] = m; } return out; }
  function lowest(a, p) { a = src(a); const out = new Array(a.length).fill(N); for (let i = p - 1; i < a.length; i++) { let m = Infinity; for (let j = 0; j < p; j++) m = Math.min(m, a[i - j]); out[i] = m; } return out; }
  function change(a, p = 1) { a = src(a); return a.map((v, i) => (i >= p ? v - a[i - p] : N)); }
  function tr(h, l, c) { return h.map((v, i) => (i === 0 ? v - l[i] : Math.max(v - l[i], Math.abs(v - c[i - 1]), Math.abs(l[i] - c[i - 1])))); }
  function atr(h, l, c, p = 14) { return rma(tr(h, l, c), p); }
  function rsi(a, p = 14) {
    a = src(a); const up = [], dn = [];
    for (let i = 0; i < a.length; i++) { const d = i ? a[i] - a[i - 1] : N; up.push(i ? Math.max(d, 0) : N); dn.push(i ? Math.max(-d, 0) : N); }
    const ru = rma(up, p), rd = rma(dn, p);
    return ru.map((u, i) => (isn(u) && isn(rd[i]) ? (rd[i] === 0 ? 100 : 100 - 100 / (1 + u / rd[i])) : N));
  }
  function macd(a, f = 12, s = 26, sig = 9) {
    const fe = ema(a, f), se = ema(a, s); const m = fe.map((v, i) => v - se[i]); const sg = ema(m, sig);
    return { macd: m, signal: sg, hist: m.map((v, i) => v - sg[i]) };
  }
  function bb(a, p = 20, mult = 2) { const m = sma(a, p), sd = stdev(a, p); return { basis: m, upper: m.map((v, i) => v + mult * sd[i]), lower: m.map((v, i) => v - mult * sd[i]) }; }
  function stoch(h, l, c, k = 14, d = 3, smooth = 3) {
    const hh = highest(h, k), ll = lowest(l, k);
    const raw = c.map((v, i) => (isn(hh[i]) && hh[i] !== ll[i] ? (100 * (v - ll[i])) / (hh[i] - ll[i]) : N));
    const kk = sma(raw, smooth); return { k: kk, d: sma(kk, d) };
  }
  function vwap(h, l, c, v, t, anchor = 86400) {
    const out = []; let pv = 0, vv = 0, day = null;
    for (let i = 0; i < c.length; i++) { const d = Math.floor(t[i] / anchor); if (d !== day) { day = d; pv = 0; vv = 0; } const tp = (h[i] + l[i] + c[i]) / 3; pv += tp * (v[i] || 0); vv += v[i] || 0; out.push(vv ? pv / vv : tp); }
    return out;
  }
  function cci(h, l, c, p = 20) {
    const tp = c.map((v, i) => (h[i] + l[i] + v) / 3); const m = sma(tp, p); const out = new Array(c.length).fill(N);
    for (let i = p - 1; i < c.length; i++) { let md = 0; for (let j = 0; j < p; j++) md += Math.abs(tp[i - j] - m[i]); md /= p; out[i] = md ? (tp[i] - m[i]) / (0.015 * md) : 0; }
    return out;
  }
  function obv(c, v) { const out = []; let s = 0; for (let i = 0; i < c.length; i++) { if (i) s += c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0; out.push(s); } return out; }
  function dmi(h, l, c, p = 14) {
    const pdm = [], ndm = [];
    for (let i = 0; i < h.length; i++) { if (!i) { pdm.push(N); ndm.push(N); continue; } const u = h[i] - h[i - 1], d = l[i - 1] - l[i]; pdm.push(u > d && u > 0 ? u : 0); ndm.push(d > u && d > 0 ? d : 0); }
    const a = atr(h, l, c, p); const p1 = rma(pdm, p), n1 = rma(ndm, p);
    const plus = p1.map((v, i) => (100 * v) / a[i]), minus = n1.map((v, i) => (100 * v) / a[i]);
    const dx = plus.map((v, i) => (100 * Math.abs(v - minus[i])) / (v + minus[i] || 1));
    return { plus, minus, adx: rma(dx, p) };
  }
  function supertrend(h, l, c, p = 10, mult = 3) {
    const a = atr(h, l, c, p); const st = new Array(c.length).fill(N), dir = new Array(c.length).fill(1);
    let ub = N, lb = N;
    for (let i = 0; i < c.length; i++) {
      if (!isn(a[i])) continue; const hl = (h[i] + l[i]) / 2; let nu = hl + mult * a[i], nl = hl - mult * a[i];
      if (isn(ub) && (nu > ub && c[i - 1] <= ub)) nu = ub; if (isn(lb) && (nl < lb && c[i - 1] >= lb)) nl = lb;
      const pd = i ? dir[i - 1] : 1; let d = pd; if (pd === -1 && c[i] > ub) d = 1; else if (pd === 1 && c[i] < lb) d = -1;
      dir[i] = d; ub = nu; lb = nl; st[i] = d === 1 ? nl : nu;
    }
    return { line: st, dir };
  }
  function ichimoku(h, l, t = 9, k = 26, s = 52) {
    const mid = (p) => { const lo = lowest(l, p); return highest(h, p).map((v, i) => (v + lo[i]) / 2); };
    const tenkan = mid(t), kijun = mid(k); const spanA = tenkan.map((v, i) => (v + kijun[i]) / 2); const spanB = mid(s);
    return { tenkan, kijun, spanA, spanB };
  }
  function crossover(a, b) { return a.map((v, i) => i > 0 && v > (Array.isArray(b) ? b[i] : b) && a[i - 1] <= (Array.isArray(b) ? b[i - 1] : b)); }
  function crossunder(a, b) { return a.map((v, i) => i > 0 && v < (Array.isArray(b) ? b[i] : b) && a[i - 1] >= (Array.isArray(b) ? b[i - 1] : b)); }
  function heikin(bars) {
    const out = []; let po, pc;
    for (const b of bars) { const c = (b.open + b.high + b.low + b.close) / 4; const o = po == null ? (b.open + b.close) / 2 : (po + pc) / 2; out.push({ time: b.time, open: o, high: Math.max(b.high, o, c), low: Math.min(b.low, o, c), close: c, volume: b.volume }); po = o; pc = c; }
    return out;
  }
  const ta = { sma, ema, rma, wma, hma, stdev, highest, lowest, change, tr, atr, rsi, macd, bb, stoch, vwap, cci, obv, dmi, supertrend, ichimoku, crossover, crossunder, heikin, isn };
  if (root.TDS) root.TDS.ta = ta; else root.ta = ta;
})(typeof window !== 'undefined' ? window : self);
