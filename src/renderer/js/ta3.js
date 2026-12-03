'use strict';
/* More public-formula indicators found in the user's strategy files (second scan). Extends TDS.ta2. */
(function () {
  const ta = TDS.ta, t2 = TDS.ta2, S = t2.S, N = NaN; const isn = (v) => typeof v === 'number' && isFinite(v);
  const hl2 = t2.hl2, shift = t2.shift;
  const PI = Math.PI;

  const lsma = (a, p = 25, off = 0) => { const r = t2.linreg(a, p); return off ? r.val.map((v, i) => v + r.slope[i] * off) : r.val; };
  function dss(bars, p = 13, e = 8) {
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const hh = ta.highest(h, p), ll = ta.lowest(l, p);
    const s1 = ta.ema(c.map((v, i) => (hh[i] - ll[i] ? ((v - ll[i]) / (hh[i] - ll[i])) * 100 : N)), e);
    const h2 = ta.highest(s1, p), l2 = ta.lowest(s1, p); const d = ta.ema(s1.map((v, i) => (h2[i] - l2[i] ? ((v - l2[i]) / (h2[i] - l2[i])) * 100 : N)), e);
    return { dss: d, sig: shift(d, 1) };
  }
  function damiani(bars, va = 13, vs = 20, sa = 40, ss = 100, thr = 1.4) {
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const a1 = ta.atr(h, l, c, va), a2 = ta.atr(h, l, c, sa); const s1 = ta.stdev(c, vs), s2 = ta.stdev(c, ss);
    const vol = new Array(c.length).fill(N); for (let i = 0; i < c.length; i++) { if (!isn(a1[i]) || !isn(a2[i]) || !a2[i]) continue; vol[i] = a1[i] / a2[i] + 0.5 * ((isn(vol[i - 1]) ? vol[i - 1] : 0) - (isn(vol[i - 3]) ? vol[i - 3] : 0)); }
    return { vol, anti: s1.map((v, i) => (s2[i] ? thr - v / s2[i] : N)) };
  }
  function pivotsEx(bars, type = 'Classic', period = 'Daily') {
    const n = bars.length; const key = (t) => { const d = new Date(t * 1000); if (period === 'Weekly') return Math.floor((t / 86400 + 3) / 7); if (period === 'Monthly') return d.getUTCFullYear() * 12 + d.getUTCMonth(); return Math.floor(t / 86400); };
    const out = { P: [], R1: [], R2: [], R3: [], S1: [], S2: [], S3: [] }; Object.values(out).forEach((a) => (a.length = n, a.fill(N)));
    let k0 = null, H = -Infinity, L = Infinity, C = N, O = N, pv = null;
    for (let i = 0; i < n; i++) {
      const k = key(bars[i].time);
      if (k !== k0) {
        if (k0 != null) { const R = H - L; let p = (H + L + C) / 3;
          if (type === 'Fibonacci') pv = { P: p, R1: p + 0.382 * R, R2: p + 0.618 * R, R3: p + R, S1: p - 0.382 * R, S2: p - 0.618 * R, S3: p - R };
          else if (type === 'Camarilla') pv = { P: p, R1: C + (R * 1.1) / 12, R2: C + (R * 1.1) / 6, R3: C + (R * 1.1) / 4, S1: C - (R * 1.1) / 12, S2: C - (R * 1.1) / 6, S3: C - (R * 1.1) / 4 };
          else if (type === 'Woodie') { p = (H + L + 2 * bars[i].open) / 4; pv = { P: p, R1: 2 * p - L, R2: p + R, R3: H + 2 * (p - L), S1: 2 * p - H, S2: p - R, S3: L - 2 * (H - p) }; }
          else pv = { P: p, R1: 2 * p - L, R2: p + R, R3: H + 2 * (p - L), S1: 2 * p - H, S2: p - R, S3: L - 2 * (H - p) };
          void O; }
        k0 = k; H = -Infinity; L = Infinity; O = bars[i].open;
      }
      H = Math.max(H, bars[i].high); L = Math.min(L, bars[i].low); C = bars[i].close;
      if (pv) for (const kk in out) out[kk][i] = pv[kk];
    }
    return out;
  }
  function dailyLevels(bars, adrLen = 14) {
    const n = bars.length; const o = new Array(n).fill(N), pdh = [...o], pdl = [...o], adrU = [...o], adrD = [...o]; let day = null, dO = N, H = -Infinity, L = Infinity, ph = N, pl = N; const ranges = [];
    for (let i = 0; i < n; i++) { const d = Math.floor(bars[i].time / 86400); if (d !== day) { if (day != null) { ph = H; pl = L; ranges.push(H - L); if (ranges.length > adrLen) ranges.shift(); } day = d; dO = bars[i].open; H = -Infinity; L = Infinity; } H = Math.max(H, bars[i].high); L = Math.min(L, bars[i].low); const adr = ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : N; o[i] = dO; pdh[i] = ph; pdl[i] = pl; adrU[i] = dO + adr / 2; adrD[i] = dO - adr / 2; }
    return { open: o, pdh, pdl, adrU, adrD };
  }
  function sweetspots(bars, step = 0, count = 3) {
    const n = bars.length; if (!n) return []; const last = bars[n - 1].close; const st = step > 0 ? step : Math.pow(10, Math.floor(Math.log10(last)) - 1) * (last >= 1000 ? 1 : 0.5);
    const base = Math.round(last / st) * st; const out = []; for (let k = -count; k <= count; k++) out.push({ p: base + k * st, values: new Array(n).fill(base + k * st) }); return out;
  }
  function stochrsi(c, rl = 14, sl = 14, k = 3, d = 3) { const r = ta.rsi(c, rl); const hh = ta.highest(r, sl), ll = ta.lowest(r, sl); const raw = r.map((v, i) => (hh[i] - ll[i] ? ((v - ll[i]) / (hh[i] - ll[i])) * 100 : N)); const K = ta.sma(raw, k); return { k: K, d: ta.sma(K, d) }; }
  function pivotSupertrend(bars, prd = 2, factor = 3, atrPd = 10) {
    const n = bars.length; const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const a = ta.atr(h, l, c, atrPd); const line = new Array(n).fill(N), dir = new Array(n).fill(0);
    let center = N, tUp = N, tDn = N, trend = 1;
    for (let i = 2 * prd; i < n; i++) {
      const j = i - prd; let ph = true, pl = true; for (let k = 1; k <= prd; k++) { if (!(h[j] > h[j - k] && h[j] >= h[j + k])) ph = false; if (!(l[j] < l[j - k] && l[j] <= l[j + k])) pl = false; }
      const piv = ph ? h[j] : pl ? l[j] : N; if (isn(piv)) center = isn(center) ? (center * 2 + piv) / 3 : piv;
      if (!isn(center) || !isn(a[i])) continue; const up = center - factor * a[i], dn = center + factor * a[i];
      const pu = tUp, pd = tDn;
      tUp = isn(pu) && c[i - 1] > pu ? Math.max(up, pu) : up; tDn = isn(pd) && c[i - 1] < pd ? Math.min(dn, pd) : dn;
      if (isn(pd) && c[i] > pd) trend = 1; else if (isn(pu) && c[i] < pu) trend = -1;
      line[i] = trend === 1 ? tUp : tDn; dir[i] = trend;
    }
    return { line, dir };
  }
  const roc = (c, p = 12) => c.map((v, i) => (i >= p && c[i - p] ? (100 * (v - c[i - p])) / c[i - p] : N));
  function elderPower(bars, p = 13) { const e = ta.ema(S(bars, 'close'), p); return { bulls: bars.map((b, i) => b.high - e[i]), bears: bars.map((b, i) => b.low - e[i]) }; }
  function alligator(bars, jaw = 13, js = 8, teeth = 8, ts = 5, lips = 5, ls = 3) { const m = hl2(bars); return { jaw: shift(ta.rma(m, jaw), js), teeth: shift(ta.rma(m, teeth), ts), lips: shift(ta.rma(m, lips), ls) }; }
  function bwmfi(bars) { return bars.map((b) => (b.volume ? (b.high - b.low) / b.volume : N)); }
  function cog(c, p = 10) { const v = c.map((_, i) => { if (i < p - 1) return N; let num = 0, den = 0; for (let k = 0; k < p; k++) { num += (k + 1) * c[i - k]; den += c[i - k]; } return den ? -num / den : N; }); return { cog: v, sig: shift(v, 1) }; }
  function supersmoother(a, p = 10) { const a1 = Math.exp((-1.414 * PI) / p), b1 = 2 * a1 * Math.cos((1.414 * PI) / p); const c2 = b1, c3 = -a1 * a1, c1 = 1 - c2 - c3; const f = new Array(a.length).fill(N); for (let i = 0; i < a.length; i++) f[i] = i < 2 ? a[i] : (c1 * (a[i] + a[i - 1])) / 2 + c2 * f[i - 1] + c3 * f[i - 2]; return f; }
  function cybercycle(bars, alpha = 0.07) { const p = hl2(bars); const s = p.map((v, i) => (i >= 3 ? (v + 2 * p[i - 1] + 2 * p[i - 2] + p[i - 3]) / 6 : v)); const cy = new Array(p.length).fill(0); for (let i = 2; i < p.length; i++) cy[i] = i < 7 ? (p[i] - 2 * p[i - 1] + p[i - 2]) / 4 : (1 - 0.5 * alpha) ** 2 * (s[i] - 2 * s[i - 1] + s[i - 2]) + 2 * (1 - alpha) * cy[i - 1] - (1 - alpha) ** 2 * cy[i - 2]; return { cycle: cy, trigger: shift(cy, 1) }; }
  function itrend(bars, alpha = 0.07) { const p = hl2(bars); const it = new Array(p.length).fill(N); for (let i = 0; i < p.length; i++) it[i] = i < 7 ? (p[i] + 2 * (p[i - 1] ?? p[i]) + (p[i - 2] ?? p[i])) / 4 : (alpha - (alpha * alpha) / 4) * p[i] + 0.5 * alpha * alpha * p[i - 1] - (alpha - 0.75 * alpha * alpha) * p[i - 2] + 2 * (1 - alpha) * it[i - 1] - (1 - alpha) ** 2 * it[i - 2]; return { it, trigger: it.map((v, i) => (i >= 2 ? 2 * v - it[i - 2] : N)) }; }
  function mama(bars, fast = 0.5, slow = 0.05) {
    const p = hl2(bars); const n = p.length; const M = new Array(n).fill(N), F = new Array(n).fill(N);
    const sm = new Array(n).fill(0), dt = [...sm], i1 = [...sm], q1 = [...sm], jI = [...sm], jQ = [...sm], i2 = [...sm], q2 = [...sm], re = [...sm], im = [...sm], per = [...sm], sp = [...sm], ph = [...sm];
    for (let i = 0; i < n; i++) {
      if (i < 6) { M[i] = F[i] = p[i]; continue; }
      sm[i] = (4 * p[i] + 3 * p[i - 1] + 2 * p[i - 2] + p[i - 3]) / 10; const adj = 0.075 * per[i - 1] + 0.54;
      const hil = (x) => (0.0962 * x[i] + 0.5769 * x[i - 2] - 0.5769 * x[i - 4] - 0.0962 * x[i - 6]) * adj;
      dt[i] = hil(sm); q1[i] = hil(dt); i1[i] = dt[i - 3]; jI[i] = hil(i1); jQ[i] = hil(q1);
      i2[i] = i1[i] - jQ[i]; q2[i] = q1[i] + jI[i]; i2[i] = 0.2 * i2[i] + 0.8 * i2[i - 1]; q2[i] = 0.2 * q2[i] + 0.8 * q2[i - 1];
      re[i] = i2[i] * i2[i - 1] + q2[i] * q2[i - 1]; im[i] = i2[i] * q2[i - 1] - q2[i] * i2[i - 1]; re[i] = 0.2 * re[i] + 0.8 * re[i - 1]; im[i] = 0.2 * im[i] + 0.8 * im[i - 1];
      let P = im[i] && re[i] ? (2 * PI) / Math.atan(im[i] / re[i]) : per[i - 1]; P = Math.min(Math.max(P, 0.67 * per[i - 1] || 6, 6), 1.5 * per[i - 1] || 50, 50); per[i] = 0.2 * P + 0.8 * per[i - 1]; sp[i] = 0.33 * per[i] + 0.67 * sp[i - 1];
      ph[i] = i1[i] ? (Math.atan(q1[i] / i1[i]) * 180) / PI : ph[i - 1]; let dp = ph[i - 1] - ph[i]; if (dp < 1) dp = 1; let al = fast / dp; al = Math.max(slow, Math.min(fast, al));
      M[i] = al * p[i] + (1 - al) * M[i - 1]; F[i] = 0.5 * al * M[i] + (1 - 0.5 * al) * F[i - 1];
    }
    return { mama: M, fama: F };
  }
  function kalman(a, q = 0.01, r = 1) { const out = new Array(a.length).fill(N); let x = N, p = 1; for (let i = 0; i < a.length; i++) { if (!isn(a[i])) continue; if (!isn(x)) { x = a[i]; out[i] = x; continue; } p += q; const k = p / (p + r); x += k * (a[i] - x); p *= 1 - k; out[i] = x; } return out; }
  function tmo(bars, len = 14, calc = 5, sm = 3) { const n = bars.length; const d = new Array(n).fill(N); for (let i = len; i < n; i++) { let s = 0; for (let k = 0; k < len; k++) { const o = bars[i - k].open; s += bars[i].close > o ? 1 : bars[i].close < o ? -1 : 0; } d[i] = s; } const main = ta.ema(ta.ema(d, calc), sm); return { main, sig: ta.ema(main, sm), lim: len }; }
  function coral(c, p = 21, cd = 0.4) {
    const di = (p - 1) / 2 + 1, c1 = 2 / (di + 1), c2 = 1 - c1; const c3 = 3 * (cd * cd + cd ** 3), c4 = -3 * (2 * cd * cd + cd + cd ** 3), c5 = 3 * cd + 1 + cd ** 3 + 3 * cd * cd;
    const out = new Array(c.length).fill(N); let i1 = c[0], i2 = c[0], i3 = c[0], i4 = c[0], i5 = c[0], i6 = c[0];
    for (let i = 0; i < c.length; i++) { i1 = c1 * c[i] + c2 * i1; i2 = c1 * i1 + c2 * i2; i3 = c1 * i2 + c2 * i3; i4 = c1 * i3 + c2 * i4; i5 = c1 * i4 + c2 * i5; i6 = c1 * i5 + c2 * i6; out[i] = i > p ? -(cd ** 3) * i6 + c3 * i5 + c4 * i4 + c5 * i3 : N; }
    return out;
  }
  function ash(c, len = 9, sm = 3, mode = 'RSI') {
    const b = c.map((v, i) => (i ? (mode === 'RSI' ? 0.5 * (Math.abs(v - c[i - 1]) + (v - c[i - 1])) : N) : N)), r = c.map((v, i) => (i ? 0.5 * (Math.abs(v - c[i - 1]) - (v - c[i - 1])) : N));
    return { bulls: ta.ema(ta.ema(b, len), sm), bears: ta.ema(ta.ema(r, len), sm) };
  }
  function vq(bars, sm = 9) { const n = bars.length; const s = new Array(n).fill(N); let acc = 0; for (let i = 1; i < n; i++) { const b = bars[i], c1 = bars[i - 1].close; const tr = Math.max(b.high, c1) - Math.min(b.low, c1); const rng = b.high - b.low; if (!tr || !rng) { s[i] = acc; continue; } const v = Math.abs(((b.close - c1) / tr + (b.close - b.open) / rng) * 0.5) * ((b.close - c1 + (b.close - b.open)) * 0.5); acc += v; s[i] = acc; } return { vq: s, ma: ta.sma(s, sm) }; }
  function tdfi(c, lb = 13) { const m = ta.ema(c.map((v) => v * 1000), lb), sm = ta.ema(m, lb); const t = m.map((v, i) => (i ? Math.abs(v - sm[i]) * Math.pow(((v - m[i - 1]) + (sm[i] - sm[i - 1])) / 2, 3) : N)); const mx = ta.highest(t.map(Math.abs), lb * 3); return t.map((v, i) => (mx[i] ? v / mx[i] : N)); }
  function tsi(c, l = 25, s = 13, sig = 13) { const m = c.map((v, i) => (i ? v - c[i - 1] : N)); const a = ta.ema(ta.ema(m, l), s), b = ta.ema(ta.ema(m.map(Math.abs), l), s); const v = a.map((x, i) => (b[i] ? (100 * x) / b[i] : N)); return { tsi: v, sig: ta.ema(v, sig) }; }
  function gaussian(a, p = 20, poles = 4) { const beta = (1 - Math.cos((2 * PI) / p)) / (Math.pow(2, 1 / poles) - 1); const al = -beta + Math.sqrt(beta * beta + 2 * beta); let x = a; for (let k = 0; k < poles; k++) { const prev = x; const y = new Array(a.length).fill(N); let f = N; for (let i = 0; i < a.length; i++) { if (!isn(prev[i])) continue; f = isn(f) ? al * prev[i] + (1 - al) * f : prev[i]; y[i] = f; } x = y; } return x; }
  function trendEnvelopes(bars, p = 14, dev = 0.1) {
    const h = ta.ema(S(bars, 'high'), p), l = ta.ema(S(bars, 'low'), p); const n = bars.length; const line = new Array(n).fill(N), dir = new Array(n).fill(0); let tr = 0, smax = N, smin = N;
    for (let i = 1; i < n; i++) { if (!isn(h[i])) continue; let mx = h[i] * (1 + dev / 100), mn = l[i] * (1 - dev / 100); const c = bars[i].close; if (isn(smax) && c > smax) tr = 1; if (isn(smin) && c < smin) tr = -1; if (tr > 0 && isn(smin) && mn < smin) mn = smin; if (tr < 0 && isn(smax) && mx > smax) mx = smax; smax = mx; smin = mn; line[i] = tr > 0 ? mn : tr < 0 ? mx : N; dir[i] = tr; }
    return { line, dir };
  }
  function bbExtras(c, p = 20, d = 2) { const b = ta.bb(c, p, d); return { pctb: c.map((v, i) => (b.upper[i] - b.lower[i] ? (v - b.lower[i]) / (b.upper[i] - b.lower[i]) : N)), width: b.upper.map((v, i) => (b.basis[i] ? ((v - b.lower[i]) / b.basis[i]) * 100 : N)) }; }
  function maAngle(bars, p = 34, k = 6, type = 'EMA') { const c = S(bars, 'close'); const m = TDS.indicators.ma(type, c, p); const a = ta.atr(S(bars, 'high'), S(bars, 'low'), c, 100); return m.map((v, i) => (i >= k && a[i] ? (Math.atan((v - m[i - k]) / (k * a[i])) * 180) / PI : N)); }
  function ttf(bars, p = 15) { const hh = ta.highest(S(bars, 'high'), p), ll = ta.lowest(S(bars, 'low'), p); return bars.map((_, i) => { if (i < 2 * p) return N; const bp = hh[i] - ll[i - p], sp = hh[i - p] - ll[i]; return bp + sp ? (100 * (bp - sp)) / (0.5 * (bp + sp)) : 0; }); }
  function chop(bars, p = 14) { const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const tr = ta.tr(h, l, c); const s = t2.sum(tr, p); const hh = ta.highest(h, p), ll = ta.lowest(l, p); return s.map((v, i) => (hh[i] - ll[i] ? (100 * Math.log10(v / (hh[i] - ll[i]))) / Math.log10(p) : N)); }
  function squeeze(bars, bbLen = 20, bbMult = 2, kcLen = 20, kcMult = 1.5) {
    const h = S(bars, 'high'), l = S(bars, 'low'), c = S(bars, 'close'); const b = ta.bb(c, bbLen, bbMult); const ma = ta.sma(c, kcLen); const rng = ta.sma(ta.tr(h, l, c), kcLen);
    const on = c.map((_, i) => (b.lower[i] > ma[i] - rng[i] * kcMult && b.upper[i] < ma[i] + rng[i] * kcMult ? 1 : 0));
    const hh = ta.highest(h, kcLen), ll = ta.lowest(l, kcLen), sm = ta.sma(c, kcLen); const x = c.map((v, i) => v - ((hh[i] + ll[i]) / 2 + sm[i]) / 2); return { val: t2.linreg(x.map((v) => (isn(v) ? v : 0)), kcLen).val, on };
  }
  function maHL(bars, p = 34, type = 'EMA') { const ma = (k) => TDS.indicators.ma(type, S(bars, k), p); return { high: ma('high'), low: ma('low'), close: ma('close') }; }
  function silvertrend(bars, risk = 3, ssp = 9) {
    const n = bars.length; const dir = new Array(n).fill(0); const K = 33 - risk; let up = true;
    for (let i = ssp; i < n; i++) { let mx = -Infinity, mn = Infinity; for (let j = i - ssp + 1; j <= i; j++) { mx = Math.max(mx, bars[j].high); mn = Math.min(mn, bars[j].low); } const smin = mn + ((mx - mn) * K) / 100, smax = mx - ((mx - mn) * K) / 100; if (bars[i].close < smin) up = false; if (bars[i].close > smax) up = true; dir[i] = up ? 1 : -1; }
    return dir;
  }
  function haSmoothed(bars, m1 = 6, m2 = 2) {
    const sm = (k) => ta.ema(S(bars, k), m1); const o = sm('open'), h = sm('high'), l = sm('low'), c = sm('close'); const n = bars.length; const ho = new Array(n).fill(N), hc = new Array(n).fill(N);
    for (let i = 0; i < n; i++) { hc[i] = (o[i] + h[i] + l[i] + c[i]) / 4; ho[i] = i && isn(ho[i - 1]) ? (ho[i - 1] + hc[i - 1]) / 2 : (o[i] + c[i]) / 2; }
    return { open: ta.ema(ho, m2), close: ta.ema(hc, m2) };
  }
  function structure(bars, depth = 5) {
    const zz = t2.zigzag(bars, depth).piv; const n = bars.length; const lastH = new Array(n).fill(N), lastL = new Array(n).fill(N); const ev = [];
    let pi = 0, hi = N, lo = N, trend = 0, brokeH = false, brokeL = false;
    for (let i = 0; i < n; i++) {
      while (pi < zz.length && zz[pi].i + depth <= i) { const z = zz[pi++]; if (z.t === 'H') { hi = z.p; brokeH = false; } else { lo = z.p; brokeL = false; } }
      const c = bars[i].close;
      if (isn(hi) && !brokeH && c > hi) { ev.push({ i, up: true, kind: trend === -1 ? 'CHoCH' : 'BOS', p: hi }); trend = 1; brokeH = true; }
      if (isn(lo) && !brokeL && c < lo) { ev.push({ i, up: false, kind: trend === 1 ? 'CHoCH' : 'BOS', p: lo }); trend = -1; brokeL = true; }
      lastH[i] = hi; lastL[i] = lo;
    }
    return { lastH, lastL, ev };
  }
  // Lorentzian classification (simplified jdehorty approach): kNN on RSI/WT/CCI/ADX features, Lorentzian distance, 4-bar labels
  function lorentzian(bars, k = 8, lookback = 2000) {
    const c = S(bars, 'close'), h = S(bars, 'high'), l = S(bars, 'low'); const n = c.length;
    const norm = (a, lo, hi) => a.map((v) => (isn(v) ? (v - lo) / (hi - lo) : N));
    const f1 = norm(ta.rsi(c, 14), 0, 100), wt = t2.wavetrend(bars, 10, 11).wt1, f2 = norm(wt, -100, 100), f3 = norm(ta.cci(h, l, c, 20), -300, 300), f4 = norm(ta.dmi(h, l, c, 20).adx, 0, 100), f5 = norm(ta.rsi(c, 9), 0, 100);
    const F = [f1, f2, f3, f4, f5]; const pred = new Array(n).fill(N);
    for (let i = 50; i < n; i++) {
      if (F.some((f) => !isn(f[i]))) continue; const dists = [], labs = []; let last = -1;
      for (let j = Math.max(50, i - lookback); j < i - 4; j++) {
        if ((i - j) % 4) continue; if (F.some((f) => !isn(f[j]))) continue;
        let d = 0; for (const f of F) d += Math.log(1 + Math.abs(f[i] - f[j]));
        if (d >= last) { last = d; dists.push(d); labs.push(Math.sign(c[j + 4] - c[j])); if (dists.length > k) { dists.shift(); labs.shift(); last = dists[Math.round((k * 3) / 4)] ?? last; } }
      }
      pred[i] = labs.reduce((a, b) => a + b, 0);
    }
    return pred;
  }
  Object.assign(t2, { lsma, dss, damiani, pivotsEx, dailyLevels, sweetspots, stochrsi, pivotSupertrend, roc, elderPower, alligator, bwmfi, cog, supersmoother, cybercycle, itrend, mama, kalman, tmo, coral, ash, vq, tdfi, tsi, gaussian, trendEnvelopes, bbExtras, maAngle, ttf, chop, squeeze, maHL, silvertrend, haSmoothed, structure, lorentzian });
})();
(function () {
  const ta = TDS.ta, t2 = TDS.ta2, S = t2.S, N = NaN; const isn = (v) => typeof v === 'number' && isFinite(v);
  function hama(bars, oLen = 25, hlLen = 20, cLen = 20) {
    const so = bars.map((b, i) => (i ? (bars[i - 1].open + bars[i - 1].close) / 2 : (b.open + b.close) / 2)), sh = bars.map((b) => Math.max(b.high, b.close)), sl = bars.map((b) => Math.min(b.low, b.close)), sc = bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
    return { open: ta.ema(so, oLen), high: ta.ema(sh, hlLen), low: ta.ema(sl, hlLen), close: ta.wma(sc, cLen) };
  }
  function precisionTrend(bars, p = 14, sens = 3) {
    const n = bars.length; const rng = ta.sma(bars.map((b) => b.high - b.low), p).map((v) => v * sens); const dir = new Array(n).fill(0), line = new Array(n).fill(N); let tr = 0, mx = N, mn = N;
    for (let i = 0; i < n; i++) { const c = bars[i].close; if (!isn(rng[i])) continue; if (!tr) { tr = 1; mx = c; mn = c; }
      if (tr === 1) { mx = Math.max(mx, c); if (c < mx - rng[i]) { tr = -1; mn = c; } } else { mn = Math.min(mn, c); if (c > mn + rng[i]) { tr = 1; mx = c; } }
      dir[i] = tr; line[i] = tr === 1 ? mx - rng[i] : mn + rng[i]; }
    return { line, dir };
  }
  function zlmacd(c, f = 12, s = 26, g = 9) { const zf = t2.zlema(c, f), zs = t2.zlema(c, s); const m = zf.map((v, i) => v - zs[i]); const sig = t2.zlema(m, g); return { macd: m, signal: sig, hist: m.map((v, i) => v - sig[i]) }; }
  function dailyFib(bars) {
    const n = bars.length; const lv = [0.236, 0.382, 0.5, 0.618, 0.764]; const inner = lv.map(() => new Array(n).fill(N)); const hi = new Array(n).fill(N), lo = [...hi], ext1 = [...hi], ext2 = [...hi]; let day = null, H = -Infinity, L = Infinity, ph = N, pl = N;
    for (let i = 0; i < n; i++) { const d = Math.floor(bars[i].time / 86400); if (d !== day) { if (day != null) { ph = H; pl = L; } day = d; H = -Infinity; L = Infinity; } H = Math.max(H, bars[i].high); L = Math.min(L, bars[i].low); if (isn(ph)) { const R = ph - pl; lv.forEach((f, k) => (inner[k][i] = pl + R * f)); hi[i] = ph; lo[i] = pl; ext1[i] = ph + R * 0.618; ext2[i] = pl - R * 0.618; } }
    return { lv, inner, hi, lo, ext1, ext2 };
  }
  function autoFib(bars, depth = 10) {
    const z = t2.zigzag(bars, depth).piv; const n = bars.length; const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]; const out = levels.map(() => new Array(n).fill(N)); if (z.length < 2) return { levels, out };
    const a = z[z.length - 2], b = z[z.length - 1]; for (let i = a.i; i < n; i++) levels.forEach((f, k) => (out[k][i] = b.p + (a.p - b.p) * f)); return { levels, out, a, b };
  }
  function barrySR(bars, k = 2) { const f = t2.fractals(bars, k); const n = bars.length; const r = new Array(n).fill(N), s = [...r]; let lr = N, ls = N; for (let i = 0; i < n; i++) { const j = i - k; if (j >= 0) { if (isn(f.up[j])) lr = f.up[j]; if (isn(f.dn[j])) ls = f.dn[j]; } r[i] = lr; s[i] = ls; } return { res: r, sup: s }; }
  function median(a, p = 9) { return a.map((_, i) => { if (i < p - 1) return N; const w = a.slice(i - p + 1, i + 1).sort((x, y) => x - y); return p % 2 ? w[(p - 1) / 2] : (w[p / 2 - 1] + w[p / 2]) / 2; }); }
  function rvwap(bars, p = 20) { const pv = bars.map((b) => ((b.high + b.low + b.close) / 3) * (b.volume || 1)), v = bars.map((b) => b.volume || 1); const sp = t2.sum(pv, p), sv = t2.sum(v, p); return sp.map((x, i) => (sv[i] ? x / sv[i] : N)); }
  function pdZone(bars, p = 100) { const hh = ta.highest(S(bars, 'high'), p), ll = ta.lowest(S(bars, 'low'), p); return { top: hh, bottom: ll, eq: hh.map((v, i) => (v + ll[i]) / 2), prem: hh.map((v, i) => v - (v - ll[i]) * 0.05), disc: ll.map((v, i) => v + (hh[i] - v) * 0.05) }; }
  Object.assign(t2, { hama, precisionTrend, zlmacd, dailyFib, autoFib, barrySR, median, rvwap, pdZone });
})();
