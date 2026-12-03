'use strict';
/* TradooS AI Analysis.
   Each analysis is a module:  { id, name, ar, run(ctx) -> { draw, verdict } }
     ctx   = { bars, o,h,l,c,v,t, ta, zigzag(k), atr, precision, step }
     draw  = { lines:[{t1,p1,t2,p2,color,dash,width,extend,label}], hlines:[{p,color,label,dash}], zones:[{t1,t2,top,bottom,color,label}],
               vlines:[{t,color,label,dash}], labels:[{t,p,text,color,pos:'above'|'below'}] }
     verdict = { dir: 1 (up) | -1 (down) | 0, score: 0..100, text, targets:[prices] }
   New analysis types are added by registering more modules (TDS.analysis.register). */
(function () {
  const { h, t: tr, store, fmtPrice } = TDS;
  const ta = TDS.ta;
  const UP = '#26a69a', DN = '#ef5350', GOLD = '#d4af37', BLUE = '#2962ff', MUTED = '#787b86';

  // ---------- shared helpers ----------
  /** ZigZag pivots: a swing is confirmed when price reverses by k × ATR. */
  function zigzag(bars, k = 2.5) {
    const n = bars.length; if (n < 20) return [];
    const atr = ta.atr(bars.map((b) => b.high), bars.map((b) => b.low), bars.map((b) => b.close), 14);
    const firstAtr = atr.find((x) => isFinite(x)) || bars[n - 1].close * 0.01;
    const piv = []; let trend = 0, hiI = 0, loI = 0;
    for (let i = 1; i < n; i++) {
      if (bars[i].high >= bars[hiI].high) hiI = i;
      if (bars[i].low <= bars[loI].low) loI = i;
      const th = (isFinite(atr[i]) ? atr[i] : firstAtr) * k;
      if (trend >= 0 && hiI < i && bars[hiI].high - bars[i].low > th) { piv.push({ i: hiI, t: bars[hiI].time, p: bars[hiI].high, type: 'H' }); trend = -1; loI = i; hiI = i; continue; }
      if (trend <= 0 && loI < i && bars[i].high - bars[loI].low > th) { piv.push({ i: loI, t: bars[loI].time, p: bars[loI].low, type: 'L' }); trend = 1; hiI = i; loI = i; }
    }
    const e = trend === 1 ? { i: hiI, p: bars[hiI].high, type: 'H' } : { i: loI, p: bars[loI].low, type: 'L' };
    piv.push({ ...e, t: bars[e.i].time, live: true });
    const out = [];
    for (const p of piv) { if (out.length && out[out.length - 1].type === p.type) { const q = out[out.length - 1]; if ((p.type === 'H' && p.p >= q.p) || (p.type === 'L' && p.p <= q.p)) out[out.length - 1] = p; } else out.push(p); }
    return out;
  }

  // ---------- modules ----------
  const MODULES = [];
  function register(m) { const i = MODULES.findIndex((x) => x.id === m.id); if (i >= 0) MODULES[i] = m; else MODULES.push(m); }

  // 1. Price levels: support / resistance from clustered swing points
  register({
    id: 'levels', name: 'Support & resistance levels', ar: 'مستويات الدعم والمقاومة',
    run(ctx) {
      const piv = ctx.zigzag(1.5);
      const last = ctx.c[ctx.c.length - 1]; const tol = ctx.atr * 0.6;
      const clusters = [];
      for (const p of piv) {
        const c = clusters.find((x) => Math.abs(x.p - p.p) < tol);
        if (c) { c.p = (c.p * c.n + p.p) / (c.n + 1); c.n++; c.last = Math.max(c.last, p.t); } else clusters.push({ p: p.p, n: 1, last: p.t });
      }
      const strong = clusters.filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 8);
      const res = strong.filter((x) => x.p > last).sort((a, b) => a.p - b.p);
      const sup = strong.filter((x) => x.p <= last).sort((a, b) => b.p - a.p);
      const zones = strong.map((x) => ({ t1: x.last, t2: ctx.t[ctx.t.length - 1] + ctx.step * 30, top: x.p + tol / 2, bottom: x.p - tol / 2, color: x.p > last ? 'rgba(239,83,80,.13)' : 'rgba(38,166,154,.13)', label: `${x.p > last ? 'R' : 'S'} ×${x.n}` }));
      const dS = sup[0] ? last - sup[0].p : Infinity, dR = res[0] ? res[0].p - last : Infinity;
      const dir = dS < dR ? 1 : dR < dS ? -1 : 0;
      return {
        draw: { zones },
        verdict: { dir, score: Math.min(70, 40 + Math.abs(dS - dR) / ctx.atr * 5), text: `${tr('nearestSupport')}: ${sup[0] ? fmtPrice(sup[0].p, ctx.precision) : '—'} · ${tr('nearestResistance')}: ${res[0] ? fmtPrice(res[0].p, ctx.precision) : '—'}`, targets: dir > 0 && res[0] ? [res[0].p] : dir < 0 && sup[0] ? [sup[0].p] : [] },
      };
    },
  });

  // 2. Trend structure: HH/HL vs LH/LL + trendlines
  register({
    id: 'structure', name: 'Market structure (HH/HL)', ar: 'هيكل السوق (قمم وقيعان)',
    run(ctx) {
      const piv = ctx.zigzag(2.5).slice(-8);
      const H = piv.filter((p) => p.type === 'H'), L = piv.filter((p) => p.type === 'L');
      const labels = []; let up = 0, dn = 0;
      for (let i = 1; i < H.length; i++) { const hh = H[i].p > H[i - 1].p; hh ? up++ : dn++; labels.push({ t: H[i].t, p: H[i].p, text: hh ? 'HH' : 'LH', color: hh ? UP : DN, pos: 'above' }); }
      for (let i = 1; i < L.length; i++) { const hl = L[i].p > L[i - 1].p; hl ? up++ : dn++; labels.push({ t: L[i].t, p: L[i].p, text: hl ? 'HL' : 'LL', color: hl ? UP : DN, pos: 'below' }); }
      const lines = [];
      if (L.length >= 2) lines.push({ t1: L[L.length - 2].t, p1: L[L.length - 2].p, t2: L[L.length - 1].t, p2: L[L.length - 1].p, color: UP, width: 2, extend: true, label: tr('trendSupport') });
      if (H.length >= 2) lines.push({ t1: H[H.length - 2].t, p1: H[H.length - 2].p, t2: H[H.length - 1].t, p2: H[H.length - 1].p, color: DN, width: 2, extend: true, label: tr('trendResistance') });
      const zz = piv.map((p, i) => (i ? { t1: piv[i - 1].t, p1: piv[i - 1].p, t2: p.t, p2: p.p, color: MUTED, width: 1, dash: true } : null)).filter(Boolean);
      const dir = up > dn ? 1 : dn > up ? -1 : 0;
      return { draw: { lines: [...zz, ...lines], labels }, verdict: { dir, score: Math.round(50 + 50 * Math.abs(up - dn) / Math.max(1, up + dn)), text: `${tr('structure')}: ${up} ↑ / ${dn} ↓` } };
    },
  });

  // 3. Auto Fibonacci on the last major swing (retracements + extension targets)
  register({
    id: 'fib', name: 'Auto Fibonacci', ar: 'فيبوناتشي تلقائي',
    run(ctx) {
      const piv = ctx.zigzag(3);
      if (piv.length < 3) return { draw: {}, verdict: { dir: 0, score: 0, text: tr('notEnoughData') } };
      const a = piv[piv.length - 3], b = piv[piv.length - 2];
      const upMove = b.p > a.p; const range = Math.abs(b.p - a.p);
      const last = ctx.c[ctx.c.length - 1];
      const lv = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
      const ext = [1.272, 1.618, 2.618];
      const at = (L) => (upMove ? b.p - range * L : b.p + range * L);
      const ex = (L) => (upMove ? a.p + range * L : a.p - range * L);
      const hl = lv.map((L) => ({ p: at(L), color: L === 0.618 || L === 0.5 ? GOLD : MUTED, label: 'Fib ' + L, dash: L !== 0.618 }));
      const tg = ext.map((L) => ({ p: ex(L), color: upMove ? UP : DN, label: 'Ext ' + L, dash: true }));
      const retr = Math.abs(b.p - last) / range;
      const holding = retr <= 0.618;
      const dir = holding ? (upMove ? 1 : -1) : (upMove ? -1 : 1);
      return {
        draw: { hlines: [...hl, ...tg], lines: [{ t1: a.t, p1: a.p, t2: b.t, p2: b.p, color: GOLD, width: 1, dash: true }] },
        verdict: { dir, score: Math.round(holding ? 70 - retr * 30 : 55), text: `${tr('retracement')} ${(retr * 100).toFixed(1)}% — ${holding ? tr('fibHolding') : tr('fibBroken')}`, targets: holding ? ext.slice(0, 2).map(ex) : [at(1)] },
      };
    },
  });

  // 4. Time cycles: project the average swing duration forward (Fibonacci time ratios)
  register({
    id: 'time', name: 'Time cycles', ar: 'الدورات الزمنية',
    run(ctx) {
      const piv = ctx.zigzag(2.5);
      if (piv.length < 4) return { draw: {}, verdict: { dir: 0, score: 0, text: tr('notEnoughData') } };
      const d = []; for (let i = 1; i < piv.length; i++) d.push(piv[i].t - piv[i - 1].t);
      const recent = d.slice(-6); const avg = recent.reduce((s, x) => s + x, 0) / recent.length;
      const lastP = piv[piv.length - 2];
      const vlines = [0.618, 1, 1.618, 2].map((r) => ({ t: lastP.t + avg * r, color: r === 1 ? GOLD : BLUE, label: `T ${r}`, dash: r !== 1 }));
      const now = ctx.t[ctx.t.length - 1];
      const next = vlines.map((v) => v.t).find((x) => x > now);
      const bars = next ? Math.round((next - now) / ctx.step) : null;
      return { draw: { vlines }, verdict: { dir: 0, score: 0, text: `${tr('avgCycle')}: ${Math.round(avg / ctx.step)} ${tr('bars')} · ${tr('nextTimeWindow')}: ${bars != null ? bars + ' ' + tr('bars') : '—'}` } };
    },
  });

  // 5. Gann angles (price/time fan from the last major pivot)
  register({
    id: 'gann', name: 'Gann angles', ar: 'زوايا جان السعرية',
    run(ctx) {
      const piv = ctx.zigzag(3);
      if (piv.length < 2) return { draw: {}, verdict: { dir: 0, score: 0, text: tr('notEnoughData') } };
      const p0 = piv[piv.length - 2]; const fromLow = p0.type === 'L';
      const unit = ctx.atr; // 1×1 = one ATR per bar
      const ratios = [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]];
      const t2 = p0.t + ctx.step * 60;
      const lines = ratios.map(([pr, tm]) => {
        const slope = (unit * pr) / tm; const p2 = fromLow ? p0.p + slope * 60 : p0.p - slope * 60;
        return { t1: p0.t, p1: p0.p, t2, p2, color: pr === tm ? GOLD : MUTED, width: pr === tm ? 2 : 1, dash: pr !== tm, extend: true, label: `${pr}×${tm}` };
      });
      const last = ctx.c[ctx.c.length - 1]; const barsSince = (ctx.t[ctx.t.length - 1] - p0.t) / ctx.step;
      const line11 = fromLow ? p0.p + unit * barsSince : p0.p - unit * barsSince;
      const above = last > line11;
      const dir = fromLow ? (above ? 1 : -1) : (above ? 1 : -1);
      return { draw: { lines }, verdict: { dir, score: 55, text: `${tr('price')} ${above ? tr('above') : tr('below')} 1×1 (${fmtPrice(line11, ctx.precision)})` } };
    },
  });

  // 6. Elliott waves (basic impulse 1-5 detection on zigzag with the 3 core rules)
  register({
    id: 'elliott', name: 'Elliott waves (basic)', ar: 'موجات إليوت (أساسي)',
    run(ctx) {
      const piv = ctx.zigzag(2);
      let best = null;
      for (let s = Math.max(0, piv.length - 12); s + 5 < piv.length + 1; s++) {
        const w = piv.slice(s, s + 6); if (w.length < 6) break;
        const up = w[1].p > w[0].p;
        const len = (i) => Math.abs(w[i + 1].p - w[i].p);
        const r2 = up ? w[2].p > w[0].p : w[2].p < w[0].p;                       // wave 2 does not retrace beyond start of 1
        const r3 = len(2) > Math.min(len(0), len(4));                             // wave 3 is not the shortest
        const r4 = up ? w[4].p > w[1].p : w[4].p < w[1].p;                        // wave 4 does not overlap wave 1
        const dirOk = up ? (w[1].type === 'H' && w[3].type === 'H' && w[5].type === 'H') : (w[1].type === 'L' && w[3].type === 'L' && w[5].type === 'L');
        if (r2 && r3 && r4 && dirOk) best = { w, up };
      }
      if (!best) return { draw: {}, verdict: { dir: 0, score: 0, text: tr('noImpulse') } };
      const { w, up } = best;
      const labels = w.slice(1).map((p, i) => ({ t: p.t, p: p.p, text: String(i + 1), color: GOLD, pos: p.type === 'H' ? 'above' : 'below' }));
      const lines = w.slice(1).map((p, i) => ({ t1: w[i].t, p1: w[i].p, t2: p.t, p2: p.p, color: GOLD, width: 2 }));
      const done = w[5].live ? false : true;
      const range = Math.abs(w[5].p - w[0].p);
      const abcA = up ? w[5].p - range * 0.382 : w[5].p + range * 0.382;
      return {
        draw: { lines, labels, hlines: done ? [{ p: abcA, color: up ? DN : UP, label: 'ABC 0.382', dash: true }] : [] },
        verdict: { dir: done ? (up ? -1 : 1) : (up ? 1 : -1), score: 55, text: done ? tr('impulseDone') : tr('impulseRunning'), targets: done ? [abcA] : [] },
      };
    },
  });

  // ---------- running & UI ----------
  function context(view) {
    const bars = view.bars.slice(-Math.min(view.bars.length, 600));
    const o = bars.map((b) => b.open), hi = bars.map((b) => b.high), lo = bars.map((b) => b.low), c = bars.map((b) => b.close);
    const atrA = ta.atr(hi, lo, c, 14); const atr = atrA[atrA.length - 1] || c[c.length - 1] * 0.01;
    return { bars, o, h: hi, l: lo, c, v: bars.map((b) => b.volume), t: bars.map((b) => b.time), ta, atr, zigzag: (k) => zigzag(bars, k), precision: view.precision, step: view.step };
  }
  // Placeholder until the user supplies the exact method; shown in the list as "awaiting method"
  const ICONS = { levels: '☰', structure: '⋀⋁', fib: 'φ', time: '⏱', gann: '∠', elliott: '〰', wyckoff: 'W' };

  // ---------- projected (ghost) candles from the reversal zone ----------
  function seeded(seed) { let x = Math.abs(Math.floor(seed)) % 2147483647 || 1; return () => (x = (x * 48271) % 2147483647) / 2147483647; }
  function ghostCandles(ctx, dir, rz, target) {
    const bars = ctx.bars; const last = bars[bars.length - 1]; const atr = ctx.atr || (last.high - last.low) || last.close * 0.002;
    const rnd = seeded(last.time);
    const out = []; let p = last.close; let t = last.time;
    const leg = (to, n) => {
      for (let i = 1; i <= n; i++) {
        const target = p + (to - p) / (n - i + 1);
        const noise = (rnd() - 0.5) * atr * 0.35;
        const o = p, c = target + (i < n ? noise : 0);
        const hi = Math.max(o, c) + rnd() * atr * 0.3, lo = Math.min(o, c) - rnd() * atr * 0.3;
        t += ctx.step; out.push({ t, o, h: hi, l: lo, c }); p = c;
      }
    };
    if (rz) {
      const mid = (rz.top + rz.bottom) / 2;
      const inside = p <= rz.top && p >= rz.bottom;
      if (!inside) leg(dir > 0 ? rz.top - (rz.top - rz.bottom) * 0.3 : rz.bottom + (rz.top - rz.bottom) * 0.3, Math.max(3, Math.min(8, Math.round(Math.abs(p - mid) / atr))));
    }
    const tgt = target != null && (dir > 0 ? target > p : target < p) ? target : p + dir * atr * 4;
    leg(tgt, Math.max(5, Math.min(14, Math.round(Math.abs(tgt - p) / atr) + 3)));
    return out;
  }

  function run(view, ids) {
    if (view.bars.length < 50) throw new Error(tr('notEnoughData'));
    const ctx = context(view);
    const draw = { lines: [], hlines: [], zones: [], vlines: [], labels: [] };
    const results = [];
    for (const id of ids) {
      const m = MODULES.find((x) => x.id === id); if (!m) continue;
      try {
        const r = m.run(ctx);
        for (const k of Object.keys(draw)) if (r.draw && r.draw[k]) draw[k].push(...r.draw[k]);
        results.push({ m, v: r.verdict });
      } catch (e) { results.push({ m, v: { dir: 0, score: 0, text: '⚠ ' + e.message } }); }
    }
    // combined direction: score-weighted vote
    let sum = 0, w = 0;
    for (const r of results) if (r.v.dir) { sum += r.v.dir * r.v.score; w += r.v.score; }
    const bias = w ? sum / w : 0;
    const overall = { dir: bias > 0.15 ? 1 : bias < -0.15 ? -1 : 0, conf: Math.round(Math.abs(bias) * 100) };
    // reversal zone: from a module that defines one (verdict.rz), else around the nearest level in the opposite side
    if (overall.dir) {
      const last = ctx.bars[ctx.bars.length - 1]; const atr = ctx.atr || last.close * 0.002;
      let rz = null; let target = null;
      for (const r of results) if (r.v.rz && r.v.dir === overall.dir) { rz = r.v.rz; break; }
      if (!rz) {
        const lv = draw.hlines.map((x) => x.p).filter((p) => (overall.dir > 0 ? p <= last.close && p >= last.close - atr * 4 : p >= last.close && p <= last.close + atr * 4));
        const near = lv.sort((a, b) => Math.abs(a - last.close) - Math.abs(b - last.close))[0];
        const c = near != null ? near : last.close;
        rz = { top: c + atr * 0.5, bottom: c - atr * 0.5 };
      }
      const tg = []; for (const r of results) if (r.v.dir === overall.dir && r.v.targets) tg.push(...r.v.targets);
      target = tg.filter((x) => (overall.dir > 0 ? x > last.close : x < last.close)).sort((a, b) => Math.abs(a - last.close) - Math.abs(b - last.close))[0];
      const ghosts = ghostCandles(ctx, overall.dir, rz, target);
      draw.ghost = { dir: overall.dir, candles: ghosts, rz: { ...rz, t1: last.time, t2: ghosts[ghosts.length - 1].t }, label: (overall.dir > 0 ? '▲ ' : '▼ ') + tr('reversalZone') };
      overall.rz = rz; overall.target = target;
    }
    view.draw.extra.analysis = draw; view.draw.render();
    return { results, overall };
  }

  function panel(view) {
    view = view || TDS.activeView; if (!view) return;
    const sel = new Set(store.get('aiModules', MODULES.map((m) => m.id)));
    const ar = TDS.i18n.lang === 'ar';
    const out = h('div.ai-out');
    const list = h('div.ai-list', null, ...MODULES.map((m) => { const c = h('input', { type: 'checkbox', checked: sel.has(m.id) }); c.addEventListener('change', () => { c.checked ? sel.add(m.id) : sel.delete(m.id); store.set('aiModules', [...sel]); }); return h('label.ai-mod', null, c, h('span', null, ar ? m.ar : m.name)); }));
    const go = () => {
      out.textContent = '';
      try {
        const { results, overall } = run(view, [...sel]);
        const arrow = overall.dir > 0 ? '▲' : overall.dir < 0 ? '▼' : '◆';
        out.append(h('div.ai-verdict.' + (overall.dir > 0 ? 'up' : overall.dir < 0 ? 'down' : 'flat'), null, h('span.ai-arrow', null, arrow), h('div', null, h('b', null, overall.dir > 0 ? tr('probUp') : overall.dir < 0 ? tr('probDown') : tr('probFlat')), h('div.small', null, `${tr('confidence')}: ${overall.conf}% · ${TDS.data.parse(view.state.symbol).sym} ${view.state.interval}`))));
        for (const r of results) {
          const d = r.v.dir > 0 ? '▲' : r.v.dir < 0 ? '▼' : '•';
          out.append(h('div.ai-row', null, h('span.' + (r.v.dir > 0 ? 'up' : r.v.dir < 0 ? 'down' : 'muted'), null, d), h('div', null, h('b', null, ar ? r.m.ar : r.m.name), h('div.small.muted', null, r.v.text), r.v.targets && r.v.targets.length ? h('div.small', null, tr('targets') + ': ' + r.v.targets.map((x) => fmtPrice(x, view.precision)).join(' / ')) : null)));
        }
        out.append(h('div.muted.tiny', null, tr('riskNote')));
      } catch (e) { out.append(h('div.err', null, e.message)); }
    };
    const box = TDS.modal({
      title: '🤖 ' + tr('aiAnalysis'), width: 420, cls: 'ai-modal',
      body: h('div', null, h('div.muted.small', null, tr('aiHelp')), list, h('div.om-actions', null, h('button.btn.primary.block', { onclick: go }, tr('analyze')), h('button.btn', { onclick: () => { view.draw.extra.analysis = null; view.draw.render(); out.textContent = ''; } }, tr('clear'))), out),
    });
    go();
    return box;
  }

  // ---------------- right-side drawer ----------------
  function renderPanel(root) {
    const ar = () => TDS.i18n.lang === 'ar';
    const sel = new Set(store.get('aiModules', MODULES.filter((m) => !m.pending).map((m) => m.id)));
    const out = h('div.ai-out');
    const head = h('div.ai-sym.muted.small');
    const showResult = (view, ids) => {
      out.textContent = '';
      try {
        const { results, overall } = run(view, ids);
        const G = view.draw.extra.analysis && view.draw.extra.analysis.ghost;
        const ts = view.chart.timeScale();
        ts.applyOptions({ rightOffset: G ? Math.max(view.settings.rightOffset, G.candles.length + 6) : view.settings.rightOffset });
        if (G) ts.scrollToRealTime();
        TDS.bus.emit('aiRan');
        const arrow = overall.dir > 0 ? '▲' : overall.dir < 0 ? '▼' : '◆';
        out.append(h('div.ai-verdict.' + (overall.dir > 0 ? 'up' : overall.dir < 0 ? 'down' : 'flat'), null, h('span.ai-arrow', null, arrow),
          h('div', null, h('b', null, overall.dir > 0 ? tr('probUp') : overall.dir < 0 ? tr('probDown') : tr('probFlat')),
            h('div.small', null, `${tr('confidence')}: ${overall.conf}%`),
            overall.rz ? h('div.small', null, `${tr('reversalZone')}: ${fmtPrice(overall.rz.bottom, view.precision)} – ${fmtPrice(overall.rz.top, view.precision)}`) : null,
            overall.target != null ? h('div.small', null, `${tr('targets')}: ${fmtPrice(overall.target, view.precision)}`) : null)));
        for (const r of results) {
          const d = r.v.dir > 0 ? '▲' : r.v.dir < 0 ? '▼' : '•';
          out.append(h('div.ai-row', null, h('span.' + (r.v.dir > 0 ? 'up' : r.v.dir < 0 ? 'down' : 'muted'), null, d), h('div', null, h('b', null, ar() ? r.m.ar : r.m.name), h('div.small.muted', null, r.v.text), r.v.targets && r.v.targets.length ? h('div.small', null, tr('targets') + ': ' + r.v.targets.map((x) => fmtPrice(x, view.precision)).join(' / ')) : null)));
        }
        out.append(h('div.muted.tiny', null, tr('riskNote')));
      } catch (e) { out.append(h('div.err', null, e.message)); }
    };
    const draw = () => {
      root.textContent = '';
      const v = TDS.activeView;
      head.textContent = v ? `${TDS.data.parse(v.state.symbol).sym} · ${TDS.tfLabel(v.state.interval)}` : '';
      const cards = h('div.ai-cards');
      for (const m of MODULES) {
        const cb = h('input', { type: 'checkbox', checked: sel.has(m.id), disabled: !!m.pending, title: tr('includeInCombined') });
        cb.addEventListener('click', (e) => e.stopPropagation());
        cb.addEventListener('change', () => { cb.checked ? sel.add(m.id) : sel.delete(m.id); store.set('aiModules', [...sel]); });
        cards.append(h('div.ai-card' + (m.pending ? '.pending' : ''), {
          title: m.pending ? tr('awaitingMethod') : tr('runThis'),
          onclick: () => { const vv = TDS.activeView; if (!vv) return; if (m.pending) { TDS.toast(tr('awaitingMethod'), 'info', 2500); return; } showResult(vv, [m.id]); },
        }, h('span.ai-ic', null, m.icon || ICONS[m.id] || '◇'), h('span.ai-nm', null, ar() ? m.ar : m.name), m.pending ? h('span.ai-badge', null, tr('soon')) : cb));
      }
      root.append(
        h('div.panel-head', null, h('span', null, '🤖 ' + tr('aiAnalysis')), h('span.flex'), head),
        h('div.muted.small.ai-help', null, tr('aiPickHelp')),
        cards,
        h('div.om-actions', null,
          h('button.btn.primary.block', { onclick: () => TDS.activeView && showResult(TDS.activeView, [...sel]) }, '⚡ ' + tr('combinedAnalysis')),
          h('button.btn', { onclick: () => { const vv = TDS.activeView; if (vv) { vv.draw.extra.analysis = null; vv.chart.timeScale().applyOptions({ rightOffset: vv.settings.rightOffset }); vv.draw.render(); } out.textContent = ''; } }, '🧹 ' + tr('clear'))),
        out);
    };
    draw();
    TDS.i18n.onChange(draw);
    TDS.bus.on('activeView', () => { const v = TDS.activeView; head.textContent = v ? `${TDS.data.parse(v.state.symbol).sym} · ${TDS.tfLabel(v.state.interval)}` : ''; });
    return { refresh: draw };
  }

  TDS.analysis = { register, modules: MODULES, run, panel, renderPanel, zigzag, ghostCandles };
})();
