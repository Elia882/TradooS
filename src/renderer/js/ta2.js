'use strict';
/* Extended technical-analysis library (popular MT4 / TradingView indicators whose formulas are public).
   Used by the extra built-in indicators and by the strategy library. Arrays in, arrays out, NaN = no value. */
(function () {
  const ta = TDS.ta; const N = NaN; const isn = (v) => typeof v === 'number' && isFinite(v);
  const S = (bars, k) => bars.map((b) => b[k]);
  const hl2 = (b) => b.map((x) => (x.high + x.low) / 2);
  const hlc3 = (b) => b.map((x) => (x.high + x.low + x.close) / 3);
  const nz = (v, d = 0) => (isn(v) ? v : d);
  const sum = (a, p) => { const out = new Array(a.length).fill(N); let s = 0, c = 0; for (let i = 0; i < a.length; i++) { if (isn(a[i])) { s += a[i]; c++; } if (i >= p && isn(a[i - p])) { s -= a[i - p]; c--; } if (i >= p - 1 && c === p) out[i] = s; } return out; };
  const shift = (a, k) => a.map((_, i) => (i - k >= 0 ? a[i - k] : N));
  const swma = (a) => a.map((v, i) => (i >= 3 ? (a[i] + 2 * a[i - 1] + 2 * a[i - 2] + a[i - 3]) / 6 : N));

  // ---------- moving averages ----------
  function dema(a, p) { const e = ta.ema(a, p), e2 = ta.ema(e, p); return e.map((v, i) => 2 * v - e2[i]); }
  function t3(a, p = 8, v = 0.7) { const gd = (x) => { const e = ta.ema(x, p), e2 = ta.ema(e, p); return e.map((q, i) => q * (1 + v) - e2[i] * v); }; return gd(gd(gd(a))); }
  function zlema(a, p) { const lag = Math.floor((p - 1) / 2); return ta.ema(a.map((v, i) => (i >= lag ? 2 * v - a[i - lag] : N)), p); }
  function tma(a, p) { const p1 = Math.ceil((p + 1) / 2); return ta.sma(ta.sma(a, p1), Math.max(1, p + 1 - p1)); }
  function jma(a, p = 14, phase = 0, power = 2) {
    const beta = (0.45 * (p - 1)) / (0.45 * (p - 1) + 2); const alpha = Math.pow(beta, power);
    const pr = phase < -100 ? 0.5 : phase > 100 ? 2.5 : phase / 100 + 1.5;
    const out = new Array(a.length).fill(N); let e0 = N, e1 = 0, e2 = 0, j = N;
    for (let i = 0; i < a.length; i++) {
      const s = a[i]; if (!isn(s)) continue;
      if (!isn(e0)) { e0 = s; j = s; out[i] = s; continue; }
      e0 = (1 - alpha) * s + alpha * e0; e1 = (s - e0) * (1 - beta) + beta * e1;
      e2 = (e0 + pr * e1 - j) * (1 - alpha) ** 2 + alpha ** 2 * e2; j = e2 + j; out[i] = i >= p ? j : N;
    }
    return out;
  }
  function kama(a, p = 10, fast = 2, slow = 30) {
    const out = new Array(a.length).fill(N); const fs = 2 / (fast + 1), ss = 2 / (slow + 1); let prev = N;
    for (let i = 0; i < a.length; i++) {
      if (i < p) continue; const ch = Math.abs(a[i] - a[i - p]); let vol = 0; for (let k = i - p + 1; k <= i; k++) vol += Math.abs(a[k] - a[k - 1]);
      const er = vol ? ch / vol : 0; const sc = (er * (fs - ss) + ss) ** 2; prev = isn(prev) ? prev + sc * (a[i] - prev) : a[i]; out[i] = prev;
    }
    return out;
  }
  function alma(a, p = 21, off = 0.85, sig = 6) {
    const m = off * (p - 1), s = p / sig; const w = []; let ws = 0; for (let k = 0; k < p; k++) { const x = Math.exp(-((k - m) ** 2) / (2 * s * s)); w.push(x); ws += x; }
    return a.map((_, i) => { if (i < p - 1) return N; let v = 0; for (let k = 0; k < p; k++) v += a[i - p + 1 + k] * w[k]; return v / ws; });
  }
  function vidya(a, p = 14, cmoLen = 9) {
    const out = new Array(a.length).fill(N); const k = 2 / (p + 1); let prev = N;
    for (let i = 0; i < a.length; i++) {
      if (i < cmoLen) continue; let up = 0, dn = 0; for (let j = i - cmoLen + 1; j <= i; j++) { const d = a[j] - a[j - 1]; if (d > 0) up += d; else dn -= d; }
      const cmo = up + dn ? Math.abs((up - dn) / (up + dn)) : 0; prev = isn(prev) ? k * cmo * a[i] + (1 - k * cmo) * prev : a[i]; out[i] = prev;
    }
    return out;
  }
  function frama(h, l, c, p = 16) {
    p = p % 2 ? p + 1 : p; const half = p / 2; const out = new Array(c.length).fill(N); let prev = N;
    for (let i = 0; i < c.length; i++) {
      if (i < p) continue;
      const rng = (a, b) => { let hi = -Infinity, lo = Infinity; for (let k = a; k <= b; k++) { hi = Math.max(hi, h[k]); lo = Math.min(lo, l[k]); } return hi - lo; };
      const n1 = rng(i - half + 1, i) / half, n2 = rng(i - p + 1, i - half) / half, n3 = rng(i - p + 1, i) / p;
      const dim = n1 > 0 && n2 > 0 && n3 > 0 ? (Math.log(n1 + n2) - Math.log(n3)) / Math.log(2) : 1;
      const al = Math.min(1, Math.max(0.01, Math.exp(-4.6 * (dim - 1)))); prev = isn(prev) ? al * c[i] + (1 - al) * prev : c[i]; out[i] = prev;
    }
    return out;
  }
  function linreg(a, p = 50) {
    const val = new Array(a.length).fill(N), slope = new Array(a.length).fill(N), dev = new Array(a.length).fill(N);
    const sx = (p * (p - 1)) / 2, sxx = ((p - 1) * p * (2 * p - 1)) / 6;
    for (let i = p - 1; i < a.length; i++) {
      let sy = 0, sxy = 0; for (let k = 0; k < p; k++) { const y = a[i - p + 1 + k]; sy += y; sxy += k * y; }
      const m = (p * sxy - sx * sy) / (p * sxx - sx * sx); const b = (sy - m * sx) / p; val[i] = b + m * (p - 1); slope[i] = m;
      let d = 0; for (let k = 0; k < p; k++) d += (a[i - p + 1 + k] - (b + m * k)) ** 2; dev[i] = Math.sqrt(d / p);
    }
    return { val, slope, dev };
  }
  function nwe(c, h = 8, mult = 3, win = 100) {
    const w = []; let ws = 0; for (let j = 0; j < win; j++) { const x = Math.exp(-(j * j) / (2 * h * h)); w.push(x); ws += x; }
    const mid = c.map((_, i) => { if (i < win - 1) return N; let s = 0; for (let j = 0; j < win; j++) s += c[i - j] * w[j]; return s / ws; });
    const mae = ta.sma(c.map((v, i) => Math.abs(v - mid[i])), win).map((v) => v * mult);
    return { mid, upper: mid.map((v, i) => v + mae[i]), lower: mid.map((v, i) => v - mae[i]) };
  }

  // ---------- trailing stops / trend lines (dir: 1 up, -1 down) ----------
  function psar(bars, start = 0.02, inc = 0.02, max = 0.2) {
    const out = new Array(bars.length).fill(N), dir = new Array(bars.length).fill(0); if (bars.length < 3) return { line: out, dir };
    let up = bars[1].close >= bars[0].close, af = start, ep = up ? bars[0].high : bars[0].low, sar = up ? bars[0].low : bars[0].high;
    for (let k = 1; k < bars.length; k++) {
      sar = sar + af * (ep - sar);
      if (up) { sar = Math.min(sar, bars[k - 1].low, k > 1 ? bars[k - 2].low : bars[k - 1].low); if (bars[k].low < sar) { up = false; sar = ep; ep = bars[k].low; af = start; } else if (bars[k].high > ep) { ep = bars[k].high; af = Math.min(af + inc, max); } }
      else { sar = Math.max(sar, bars[k - 1].high, k > 1 ? bars[k - 2].high : bars[k - 1].high); if (bars[k].high > sar) { up = true; sar = ep; ep = bars[k].high; af = start; } else if (bars[k].low < ep) { ep = bars[k].low; af = Math.min(af + inc, max); } }
      out[k] = sar; dir[k] = up ? 1 : -1;
    }
    return { line: out, dir };
  }
  function halftrend(bars, amp = 2, dev = 2) {
    const n = bars.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0);
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const atr2 = ta.atr(h, l, c, 100).map((v) => v / 2);
    const hma = ta.sma(h, amp), lma = ta.sma(l, amp); const hh = ta.highest(h, amp), ll = ta.lowest(l, amp);
    let trend = 0, nextTrend = 0, maxLow = l[0], minHigh = h[0], up = 0, down = 0;
    for (let i = 1; i < n; i++) {
      if (!isn(hma[i])) continue;
      if (nextTrend === 1) { maxLow = Math.max(ll[i], maxLow); if (hma[i] < maxLow && c[i] < l[i - 1]) { trend = 1; nextTrend = 0; minHigh = hh[i]; } }
      else { minHigh = Math.min(hh[i], minHigh); if (lma[i] > minHigh && c[i] > h[i - 1]) { trend = 0; nextTrend = 1; maxLow = ll[i]; } }
      if (trend === 0) { up = dir[i - 1] === -1 ? down : Math.max(maxLow, up || maxLow); line[i] = up; dir[i] = 1; }
      else { down = dir[i - 1] === 1 ? up : Math.min(minHigh, down || minHigh); line[i] = down; dir[i] = -1; }
      void atr2; void dev;
    }
    return { line, dir };
  }
  function atrTrail(c, atrv, mult) {
    const n = c.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0); let stop = N;
    for (let i = 1; i < n; i++) {
      const nl = atrv[i] * mult; if (!isn(nl)) continue; const p = isn(stop) ? stop : c[i] - nl;
      if (c[i] > p && c[i - 1] > p) stop = Math.max(p, c[i] - nl); else if (c[i] < p && c[i - 1] < p) stop = Math.min(p, c[i] + nl); else stop = c[i] > p ? c[i] - nl : c[i] + nl;
      line[i] = stop; dir[i] = c[i] > stop ? 1 : -1;
    }
    return { line, dir };
  }
  function utbot(bars, key = 1, len = 10) { const c = S(bars, 'close'); return atrTrail(c, ta.atr(S(bars, 'high'), S(bars, 'low'), c, len), key); }
  function voltystop(bars, len = 10, mult = 4) { const c = S(bars, 'close'); return atrTrail(c, ta.atr(S(bars, 'high'), S(bars, 'low'), c, len), mult); }
  function ssl(bars, p = 10) {
    const sh = ta.sma(S(bars, 'high'), p), sl = ta.sma(S(bars, 'low'), p); const n = bars.length; const up = new Array(n).fill(N), dn = new Array(n).fill(N), dir = new Array(n).fill(0); let hlv = 0;
    for (let i = 0; i < n; i++) { if (!isn(sh[i])) continue; const c = bars[i].close; hlv = c > sh[i] ? 1 : c < sl[i] ? -1 : hlv; up[i] = hlv < 0 ? sl[i] : sh[i]; dn[i] = hlv < 0 ? sh[i] : sl[i]; dir[i] = hlv; }
    return { up, dn, dir, line: dn };
  }
  function gannhilo(bars, p = 10) {
    const sh = ta.sma(S(bars, 'high'), p), sl = ta.sma(S(bars, 'low'), p); const n = bars.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0); let d = 0;
    for (let i = 1; i < n; i++) { if (!isn(sh[i - 1])) continue; const c = bars[i].close; d = c > sh[i - 1] ? 1 : c < sl[i - 1] ? -1 : d; dir[i] = d; line[i] = d === 1 ? sl[i] : sh[i]; }
    return { line, dir };
  }
  function trendmagic(bars, cciLen = 20, m = 1, atrLen = 5) {
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const cc = ta.cci(h, l, c, cciLen), a = ta.atr(h, l, c, atrLen); const n = bars.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0); let tm = N;
    for (let i = 0; i < n; i++) { if (!isn(cc[i]) || !isn(a[i])) continue; if (cc[i] >= 0) { const u = l[i] - a[i] * m; tm = isn(tm) && u < tm ? tm : u; } else { const d = h[i] + a[i] * m; tm = isn(tm) && d > tm ? tm : d; } line[i] = tm; dir[i] = cc[i] >= 0 ? 1 : -1; }
    return { line, dir };
  }
  function rangefilter(bars, per = 100, mult = 3) {
    const c = S(bars, 'close'); const n = c.length; const d = c.map((v, i) => (i ? Math.abs(v - c[i - 1]) : N)); const smr = ta.ema(ta.ema(d, per), per * 2 - 1).map((v) => v * mult);
    const line = new Array(n).fill(N), dir = new Array(n).fill(0); let f = N, up = 0, dn = 0;
    for (let i = 0; i < n; i++) { if (!isn(smr[i])) continue; const r = smr[i]; const pf = isn(f) ? f : c[i]; f = c[i] > pf ? (c[i] - r < pf ? pf : c[i] - r) : c[i] + r > pf ? pf : c[i] + r; if (f > pf) { up++; dn = 0; } else if (f < pf) { dn++; up = 0; } line[i] = f; dir[i] = up > 0 ? 1 : dn > 0 ? -1 : (i ? dir[i - 1] : 0); }
    return { line, dir };
  }
  function alphatrend(bars, p = 14, coeff = 1) {
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'), v = S(bars, 'volume'); const a = ta.sma(ta.tr(h, l, c), p);
    const hasVol = v.some((x) => x > 0); const osc = hasVol ? mfi(bars, p) : ta.rsi(c, p); const n = c.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0); let at = N;
    for (let i = 0; i < n; i++) { if (!isn(a[i]) || !isn(osc[i])) continue; const up = l[i] - a[i] * coeff, dn = h[i] + a[i] * coeff; at = osc[i] >= 50 ? (isn(at) && up < at ? at : up) : (isn(at) && dn > at ? at : dn); line[i] = at; dir[i] = i >= 2 && isn(line[i - 2]) ? (at > line[i - 2] ? 1 : at < line[i - 2] ? -1 : dir[i - 1]) : 0; }
    return { line, dir };
  }
  function chandelier(bars, p = 22, m = 3) {
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const a = ta.atr(h, l, c, p); const hh = ta.highest(h, p), ll = ta.lowest(l, p); const n = c.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0);
    let ls = N, ss = N, d = 1;
    for (let i = 1; i < n; i++) { if (!isn(a[i]) || !isn(hh[i])) continue; let L = hh[i] - m * a[i], Sh = ll[i] + m * a[i]; if (isn(ls) && c[i - 1] > ls) L = Math.max(L, ls); if (isn(ss) && c[i - 1] < ss) Sh = Math.min(Sh, ss); if (isn(ss) && c[i] > ss) d = 1; else if (isn(ls) && c[i] < ls) d = -1; ls = L; ss = Sh; line[i] = d === 1 ? L : Sh; dir[i] = d; }
    return { line, dir };
  }
  function bbstop(bars, p = 20, dev = 2) {
    const c = S(bars, 'close'); const b = ta.bb(c, p, dev); const n = c.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0); let d = 0, st = N;
    for (let i = 0; i < n; i++) { if (!isn(b.upper[i])) continue; if (c[i] > b.upper[i]) d = 1; else if (c[i] < b.lower[i]) d = -1; if (d === 1) st = isn(st) && dir[i - 1] === 1 ? Math.max(st, b.lower[i]) : b.lower[i]; else if (d === -1) st = isn(st) && dir[i - 1] === -1 ? Math.min(st, b.upper[i]) : b.upper[i]; line[i] = d ? st : N; dir[i] = d; }
    return { line, dir };
  }

  // ---------- channels ----------
  function keltner(bars, p = 20, m = 2, atrLen = 10) { const c = S(bars, 'close'); const e = ta.ema(c, p), a = ta.atr(S(bars, 'high'), S(bars, 'low'), c, atrLen); return { mid: e, upper: e.map((v, i) => v + m * a[i]), lower: e.map((v, i) => v - m * a[i]) }; }
  function donchian(bars, p = 20) { const hh = ta.highest(S(bars, 'high'), p), ll = ta.lowest(S(bars, 'low'), p); return { mid: hh.map((v, i) => (v + ll[i]) / 2), upper: hh, lower: ll }; }
  function envelopes(bars, p = 14, pct = 0.1) { const m = ta.sma(S(bars, 'close'), p); return { mid: m, upper: m.map((v) => v * (1 + pct / 100)), lower: m.map((v) => v * (1 - pct / 100)) }; }
  function tmabands(bars, p = 20, m = 2) { const c = S(bars, 'close'); const t = tma(c, p), a = ta.atr(S(bars, 'high'), S(bars, 'low'), c, 100); return { mid: t, upper: t.map((v, i) => v + m * a[i]), lower: t.map((v, i) => v - m * a[i]) }; }
  function bands(bars, p = 20, d = 2) { const b = ta.bb(S(bars, 'close'), p, d); return { mid: b.basis, upper: b.upper, lower: b.lower }; }
  function pivots(bars) {
    const n = bars.length; const P = new Array(n).fill(N), R1 = [...P], S1 = [...P], R2 = [...P], S2 = [...P]; let day = null, H = -Infinity, L = Infinity, C = N, pv = null;
    for (let i = 0; i < n; i++) { const d = Math.floor(bars[i].time / 86400); if (d !== day) { if (day != null) { const p = (H + L + C) / 3; pv = { p, r1: 2 * p - L, s1: 2 * p - H, r2: p + (H - L), s2: p - (H - L) }; } day = d; H = -Infinity; L = Infinity; } H = Math.max(H, bars[i].high); L = Math.min(L, bars[i].low); C = bars[i].close; if (pv) { P[i] = pv.p; R1[i] = pv.r1; S1[i] = pv.s1; R2[i] = pv.r2; S2[i] = pv.s2; } }
    return { P, R1, S1, R2, S2 };
  }
  function fractals(bars, k = 2) {
    const n = bars.length; const up = new Array(n).fill(N), dn = new Array(n).fill(N);
    for (let i = k; i < n - k; i++) { let u = true, d = true; for (let j = 1; j <= k; j++) { if (!(bars[i].high > bars[i - j].high && bars[i].high >= bars[i + j].high)) u = false; if (!(bars[i].low < bars[i - j].low && bars[i].low <= bars[i + j].low)) d = false; } if (u) up[i] = bars[i].high; if (d) dn[i] = bars[i].low; }
    return { up, dn };
  }
  function zigzag(bars, depth = 12) {
    const n = bars.length; const piv = []; let dir = 0, lastI = 0;
    for (let i = depth; i < n; i++) {
      let isH = true, isL = true; for (let j = i - depth; j < i + 1; j++) { if (bars[j].high > bars[i].high) isH = false; if (bars[j].low < bars[i].low) isL = false; }
      if (isH && dir !== 1) { piv.push({ i, p: bars[i].high, t: 'H' }); dir = 1; lastI = i; } else if (isH && dir === 1 && bars[i].high > piv[piv.length - 1].p) { piv[piv.length - 1] = { i, p: bars[i].high, t: 'H' }; lastI = i; }
      else if (isL && dir !== -1) { piv.push({ i, p: bars[i].low, t: 'L' }); dir = -1; lastI = i; } else if (isL && dir === -1 && bars[i].low < piv[piv.length - 1].p) { piv[piv.length - 1] = { i, p: bars[i].low, t: 'L' }; lastI = i; }
    }
    void lastI; const line = new Array(n).fill(N);
    for (let k = 1; k < piv.length; k++) { const a = piv[k - 1], b = piv[k]; for (let i = a.i; i <= b.i; i++) line[i] = a.p + ((b.p - a.p) * (i - a.i)) / Math.max(1, b.i - a.i); }
    return { line, piv };
  }

  // ---------- oscillators ----------
  function mfi(bars, p = 14) { const tp = hlc3(bars); return tp.map((_, k) => { if (k < p) return N; let pp = 0, nn = 0; for (let j = k - p + 1; j <= k; j++) { const f = tp[j] * (bars[j].volume || 1); if (tp[j] > tp[j - 1]) pp += f; else if (tp[j] < tp[j - 1]) nn += f; } return nn ? 100 - 100 / (1 + pp / nn) : 100; }); }
  function williams(bars, p = 14) { const hh = ta.highest(S(bars, 'high'), p), ll = ta.lowest(S(bars, 'low'), p); return bars.map((b, k) => (hh[k] - ll[k] ? (100 * (b.close - hh[k])) / (hh[k] - ll[k]) : N)); }
  function rsioma(c, rsiLen = 14, maLen = 21) { const r = ta.rsi(ta.ema(c, rsiLen), rsiLen); return { rsi: r, sig: ta.ema(r, maLen) }; }
  function laguerre(c, g = 0.7) {
    const out = new Array(c.length).fill(N); let l0 = 0, l1 = 0, l2 = 0, l3 = 0;
    for (let i = 0; i < c.length; i++) { const p0 = l0, p1 = l1, p2 = l2; l0 = (1 - g) * c[i] + g * (i ? p0 : c[i]); l1 = -g * l0 + (i ? p0 : c[i]) + g * (i ? p1 : c[i]); l2 = -g * l1 + (i ? p1 : c[i]) + g * (i ? p2 : c[i]); l3 = -g * l2 + (i ? p2 : c[i]) + g * (i ? l3 : c[i]);
      let cu = 0, cd = 0; if (l0 >= l1) cu += l0 - l1; else cd += l1 - l0; if (l1 >= l2) cu += l1 - l2; else cd += l2 - l1; if (l2 >= l3) cu += l2 - l3; else cd += l3 - l2; out[i] = i > 4 && cu + cd ? cu / (cu + cd) : N; }
    return out;
  }
  function fisher(bars, p = 10) {
    const v = hl2(bars); const hh = ta.highest(v, p), ll = ta.lowest(v, p); const n = v.length; const f = new Array(n).fill(N); let val = 0, fi = 0;
    for (let i = 0; i < n; i++) { if (!isn(hh[i])) continue; const r = hh[i] - ll[i]; val = 0.66 * (r ? (v[i] - ll[i]) / r - 0.5 : 0) + 0.67 * val; val = Math.max(-0.999, Math.min(0.999, val)); fi = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * fi; f[i] = fi; }
    return { fisher: f, trigger: shift(f, 1) };
  }
  function stc(c, cycle = 10, fast = 23, slow = 50) {
    const es = ta.ema(c, slow); const m = ta.ema(c, fast).map((v, i) => v - es[i]); const n = c.length;
    const stochOf = (x, prevArr) => { const out = new Array(n).fill(N); const hh = ta.highest(x, cycle), ll = ta.lowest(x, cycle); let pf = N; for (let i = 0; i < n; i++) { if (!isn(hh[i])) continue; const raw = hh[i] - ll[i] > 0 ? ((x[i] - ll[i]) / (hh[i] - ll[i])) * 100 : isn(pf) ? pf : 0; pf = isn(pf) ? pf + 0.5 * (raw - pf) : raw; out[i] = pf; } void prevArr; return out; };
    return stochOf(stochOf(m));
  }
  function qqe(c, rsiLen = 14, sf = 5, q = 4.236) {
    const r = ta.ema(ta.rsi(c, rsiLen), sf); const wl = rsiLen * 2 - 1; const d = r.map((v, i) => (i ? Math.abs(v - r[i - 1]) : N)); const dar = ta.ema(ta.ema(d, wl), wl).map((v) => v * q);
    const n = c.length; const tr = new Array(n).fill(N); let lb = 0, sb = 0, t = 0;
    for (let i = 1; i < n; i++) { if (!isn(dar[i]) || !isn(r[i])) continue; const nl = r[i] - dar[i], ns = r[i] + dar[i]; lb = r[i - 1] > lb && r[i] > lb ? Math.max(lb, nl) : nl; sb = r[i - 1] < sb && r[i] < sb ? Math.min(sb, ns) : ns; if (r[i] > (i ? sb : 0) && r[i - 1] <= sb) t = 1; else if (r[i] < lb && r[i - 1] >= lb) t = -1; tr[i] = t === 1 ? lb : sb; }
    return { rsi: r, trail: tr };
  }
  function tdi(c, rsiLen = 13, pLen = 2, sLen = 7, band = 34) { const r = ta.rsi(c, rsiLen); const mid = ta.sma(r, band), sd = ta.stdev(r, band); return { green: ta.sma(r, pLen), red: ta.sma(r, sLen), mid, up: mid.map((v, i) => v + 1.6185 * sd[i]), dn: mid.map((v, i) => v - 1.6185 * sd[i]) }; }
  function wavetrend(bars, n1 = 10, n2 = 21) { const ap = hlc3(bars); const esa = ta.ema(ap, n1); const d = ta.ema(ap.map((v, i) => Math.abs(v - esa[i])), n1); const ci = ap.map((v, i) => (d[i] ? (v - esa[i]) / (0.015 * d[i]) : N)); const wt1 = ta.ema(ci, n2); return { wt1, wt2: ta.sma(wt1, 4) }; }
  function ao(bars, f = 5, sl = 34) { const m = hl2(bars); const a = ta.sma(m, f), b = ta.sma(m, sl); return a.map((v, i) => v - b[i]); }
  function ac(bars, f = 5, sl = 34, sg = 5) { const a = ao(bars, f, sl); const s = ta.sma(a, sg); return a.map((v, i) => v - s[i]); }
  function momentum(c, p = 14) { return c.map((v, i) => (i >= p ? v - c[i - p] : N)); }
  function trix(c, p = 14) { const e = ta.ema(ta.ema(ta.ema(c, p), p), p); const t = e.map((v, i) => (i && e[i - 1] ? (10000 * (v - e[i - 1])) / e[i - 1] : N)); return { trix: t, sig: ta.ema(t, 9) }; }
  function demarker(bars, p = 14) { const mx = bars.map((b, i) => (i && b.high > bars[i - 1].high ? b.high - bars[i - 1].high : 0)); const mn = bars.map((b, i) => (i && b.low < bars[i - 1].low ? bars[i - 1].low - b.low : 0)); const a = ta.sma(mx, p), b = ta.sma(mn, p); return a.map((v, i) => (v + b[i] ? v / (v + b[i]) : N)); }
  function rvi(bars, p = 10) { const num = swma(bars.map((b) => b.close - b.open)), den = swma(bars.map((b) => b.high - b.low)); const sn = sum(num, p), sd = sum(den, p); const r = sn.map((v, i) => (sd[i] ? v / sd[i] : N)); return { rvi: r, sig: swma(r) }; }
  function kvo(bars, f = 34, s = 55, sig = 13) {
    const tp = hlc3(bars); const vf = bars.map((b, i) => (i ? (tp[i] > tp[i - 1] ? 1 : -1) * (b.volume || 0) : 0)); const es = ta.ema(vf, s); const k = ta.ema(vf, f).map((v, i) => v - es[i]); return { kvo: k, sig: ta.ema(k, sig) };
  }
  function wae(bars, sens = 150, fast = 20, slow = 40, bbLen = 20, mult = 2) {
    const c = S(bars, 'close'); const m = ta.macd(c, fast, slow, 9).macd; const t1 = m.map((v, i) => (i ? (v - m[i - 1]) * sens : N)); const b = ta.bb(c, bbLen, mult); const e1 = b.upper.map((v, i) => v - b.lower[i]);
    const dz = ta.rma(ta.tr(S(bars, 'high'), S(bars, 'low'), c), 100).map((v) => v * 3.7);
    return { up: t1.map((v) => (v >= 0 ? v : 0)), dn: t1.map((v) => (v < 0 ? -v : 0)), exp: e1, dz };
  }
  function aroon(bars, p = 14) { const n = bars.length; const up = new Array(n).fill(N), dn = new Array(n).fill(N); for (let i = p; i < n; i++) { let hi = i, lo = i; for (let j = i - p; j <= i; j++) { if (bars[j].high >= bars[hi].high) hi = j; if (bars[j].low <= bars[lo].low) lo = j; } up[i] = (100 * (p - (i - hi))) / p; dn[i] = (100 * (p - (i - lo))) / p; } return { up, dn }; }
  function gmma(c) { const F = [3, 5, 8, 10, 12, 15].map((p) => ta.ema(c, p)), L = [30, 35, 40, 45, 50, 60].map((p) => ta.ema(c, p)); const avg = (G) => c.map((_, i) => G.reduce((s, a) => s + a[i], 0) / G.length); return { fast: avg(F), slow: avg(L), F, L }; }
  function rsx(c, p = 14) { return ta.rsi(ta.ema(c, Math.max(2, Math.round(p / 3))), p); }

  TDS.ta2 = { S, hl2, hlc3, nz, sum, shift, dema, t3, zlema, tma, jma, kama, alma, vidya, frama, linreg, nwe, psar, halftrend, atrTrail, utbot, voltystop, ssl, gannhilo, trendmagic, rangefilter, alphatrend, chandelier, bbstop, keltner, donchian, envelopes, tmabands, bands, pivots, fractals, zigzag, mfi, williams, rsioma, laguerre, fisher, stc, qqe, tdi, wavetrend, ao, ac, momentum, trix, demarker, rvi, kvo, wae, aroon, gmma, rsx };
})();
