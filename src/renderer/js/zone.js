'use strict';
/* AI Zone Analysis: the user drags over candles (or presses "Example"), picks a method, and TradooS draws
   the analysis inside that zone + two dashed scenarios, an explanation and a list of every drawn object
   (each with its own checkbox). "Keep drawings" turns them into normal editable drawings.
   Methods: Support/Resistance, Fibonacci, ICT, SMC, Wyckoff (accumulation & distribution), Elliott. */
(function () {
  const { h, t: tr, store, toast, fmtPrice } = TDS;
  const ta = TDS.ta;
  const AR = () => TDS.i18n.lang === 'ar';
  const C = { res: '#f0b90b', sup: '#7c6cff', white: '#e6e6e6', blue: '#7c8cff', red: '#f23645', green: '#089981', pink: '#ff4d8d', gold: '#d4af37', gray: '#9aa0ad' };
  const METHODS = [
    { id: 'sr', en: 'Support & Resistance', ar: 'الدعوم والمقاومات' },
    { id: 'fib', en: 'Fibonacci', ar: 'فيبوناتشي' },
    { id: 'ict', en: 'ICT', ar: 'ICT' },
    { id: 'smc', en: 'SMC', ar: 'SMC' },
    { id: 'wyckoff', en: 'Wyckoff', ar: 'وايكوف' },
    { id: 'elliott', en: 'Elliott', ar: 'إليوت' },
  ];
  const L = (en, ar) => (AR() ? ar : en);

  // ---------------- helpers ----------------
  function zigzag(bars, k) { return TDS.analysis.zigzag(bars, k); }
  function atrOf(bars) { const a = ta.atr(bars.map((b) => b.high), bars.map((b) => b.low), bars.map((b) => b.close), 14); return a[a.length - 1] || bars[bars.length - 1].close * 0.005; }
  function cluster(levels, tol) {
    const out = [];
    for (const p of [...levels].sort((a, b) => a.p - b.p)) {
      const c = out.find((x) => Math.abs(x.p - p.p) <= tol);
      if (c) { c.p = (c.p * c.n + p.p) / (c.n + 1); c.n++; c.t = Math.min(c.t, p.t); } else out.push({ p: p.p, n: 1, t: p.t });
    }
    return out;
  }
  function path(ctx, targets, bars = 6) {
    const pts = [{ t: ctx.lastT, p: ctx.price }]; let t = ctx.lastT;
    for (const p of targets) { t += ctx.step * bars; pts.push({ t, p }); }
    return pts;
  }
  function fvgs(zb) {
    const out = [];
    for (let i = 2; i < zb.length; i++) {
      if (zb[i].low > zb[i - 2].high) out.push({ bull: true, i, top: zb[i].low, bottom: zb[i - 2].high, t: zb[i - 2].time });
      if (zb[i].high < zb[i - 2].low) out.push({ bull: false, i, top: zb[i - 2].low, bottom: zb[i].high, t: zb[i - 2].time });
    }
    return out;
  }
  const P = (ctx, p) => fmtPrice(p, ctx.prec);

  // ---------------- methods ----------------
  const RUN = {
    sr(ctx) {
      const { zb, atr, price } = ctx; const piv = zigzag(zb, 1.6);
      const highs = piv.filter((p) => p.type === 'H').map((p) => ({ p: p.p, t: p.t })), lows = piv.filter((p) => p.type === 'L').map((p) => ({ p: p.p, t: p.t }));
      const lv = cluster([...highs, ...lows], atr * 0.6);
      const res = lv.filter((x) => x.p > price).sort((a, b) => (b.n - a.n) || (a.p - b.p)).slice(0, 2).sort((a, b) => a.p - b.p);
      const sup = lv.filter((x) => x.p < price).sort((a, b) => (b.n - a.n) || (b.p - a.p)).slice(0, 2).sort((a, b) => b.p - a.p);
      const items = [];
      for (const r of res.slice().reverse()) items.push({ kind: 'level', name: L(`Resistance ×${r.n}`, `مقاومة ×${r.n}`), value: P(ctx, r.p), color: C.res, t1: r.t, p: r.p, band: atr * 0.12 });
      for (const s of sup) items.push({ kind: 'level', name: L(`Support ×${s.n}`, `دعم ×${s.n}`), value: P(ctx, s.p), color: C.sup, t1: s.t, p: s.p, band: atr * 0.12 });
      // trend line through the main swing points
      const down = piv.length > 2 && piv[piv.length - 1].p < piv[0].p;
      const sw = piv.filter((p) => p.type === (down ? 'H' : 'L'));
      if (sw.length >= 2) {
        const a = down ? sw.reduce((m, p) => (p.p > m.p ? p : m), sw[0]) : sw.reduce((m, p) => (p.p < m.p ? p : m), sw[0]);
        const later = sw.filter((p) => p.t > a.t); const b = later[later.length - 1] || sw[sw.length - 1];
        if (b && b.t > a.t) items.push({ kind: 'line', name: L('Trend line', 'خط الاتجاه'), value: `${P(ctx, a.p)} → ${P(ctx, b.p)}`, color: C.white, t1: a.t, p1: a.p, t2: b.t, p2: b.p, extend: true, text: L('Trend line', 'خط الاتجاه') });
      }
      const r1 = res[0], s1 = sup[0];
      const up = ctx.momentum >= 0;
      const s1p = up ? [r1 ? r1.p : price + atr * 2, (r1 ? r1.p : price) - atr] : [s1 ? s1.p : price - atr * 2, (s1 ? s1.p : price) + atr];
      const s2p = up ? [price + atr * 0.4, s1 ? s1.p : price - atr * 2] : [price - atr * 0.4, r1 ? r1.p : price + atr * 2];
      const text = L(
        `Nearest resistance ${r1 ? P(ctx, r1.p) : '—'} and nearest support ${s1 ? P(ctx, s1.p) : '—'}. Levels marked ×2 or more were touched several times, so they are stronger.\n\nThe trend line shows the direction of the swing highs/lows inside the zone; a candle closing beyond it is the first sign of a change.\n\nWhite dashed = scenario 1, blue = scenario 2.`,
        `أقرب مقاومة عند ${r1 ? P(ctx, r1.p) : '—'} وأقرب دعم عند ${s1 ? P(ctx, s1.p) : '—'}. المستويات التي بجانبها ×2 أو أكثر لمسها السعر أكثر من مرة، فهي أقوى.\n\nيوضح خط الاتجاه اتجاه القمم والقيعان داخل المنطقة التي حددتها، وكسره بإغلاق شمعة هو أول تنبيه لتغيّر الاتجاه.\n\nالخط الأبيض المتقطع = السيناريو الأول، والأزرق = السيناريو الثاني.`);
      return { items, s1: path(ctx, s1p), s2: path(ctx, s2p), dir: up ? 1 : -1, text };
    },

    fib(ctx) {
      const { zb, price } = ctx;
      let hi = 0, lo = 0; zb.forEach((b, i) => { if (b.high > zb[hi].high) hi = i; if (b.low < zb[lo].low) lo = i; });
      const H = zb[hi].high, Lw = zb[lo].low, downMove = hi < lo; // high came first → the move was down → measure retracement up
      const lvAt = (l) => (downMove ? Lw + (H - Lw) * l : H - (H - Lw) * l);
      const LV = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
      const items = LV.map((l) => ({ kind: 'level', name: l.toFixed(3), value: P(ctx, lvAt(l)), color: l === 0.5 || l === 0.618 ? C.gold : C.gray, t1: zb[Math.min(hi, lo)].time, p: lvAt(l), dash: !(l === 0 || l === 1), text: l.toFixed(3), noLabelRight: true }));
      const gz = [lvAt(0.5), lvAt(0.618)];
      items.push({ kind: 'box', name: 'Golden Zone', value: `${P(ctx, Math.min(...gz))} – ${P(ctx, Math.max(...gz))}`, color: C.gold, t1: zb[Math.max(hi, lo)].time, top: Math.max(...gz), bottom: Math.min(...gz), alpha: 0.16, text: 'Golden Zone' });
      const inGz = price >= Math.min(...gz) && price <= Math.max(...gz);
      const cont = downMove ? -1 : 1; // continuation direction of the main move
      const s1p = [inGz ? price : (gz[0] + gz[1]) / 2, lvAt(0.236), lvAt(0)];
      const s2p = [price + (cont > 0 ? -1 : 1) * ctx.atr * 0.5, lvAt(0.786), lvAt(1)];
      const text = L(
        `Fibonacci is drawn from the ${downMove ? 'high to the low' : 'low to the high'} inside the zone. The Golden Zone (${P(ctx, Math.min(...gz))} – ${P(ctx, Math.max(...gz))}) is the most important reaction area.\n\nIf price is rejected there, the main move usually continues (scenario 1). A close beyond 0.618 opens the way to 0.786 and 1.0 (scenario 2).`,
        `الفيبوناتشي مرسوم من ${downMove ? 'القمة إلى القاع' : 'القاع إلى القمة'} داخل المنطقة. الـ Golden Zone (${P(ctx, Math.min(...gz))} – ${P(ctx, Math.max(...gz))}) هي أهم منطقة ارتداد.\n\nإذا رُفض السعر منها يستمر الاتجاه الأساسي غالبا (السيناريو الأول)، وإذا أغلق بعد 0.618 يفتح الطريق إلى 0.786 ثم 1.0 (السيناريو الثاني).`);
      return { items, s1: path(ctx, s1p), s2: path(ctx, s2p), dir: inGz ? cont : 0, text, fib: { t1: zb[Math.min(hi, lo)].time, p1: downMove ? Lw : H, t2: zb[Math.max(hi, lo)].time, p2: downMove ? H : Lw } };
    },

    ict(ctx) {
      const { zb, price, atr } = ctx; const piv = zigzag(zb, 1.6);
      let H = -Infinity, Lw = Infinity, hiT, loT; for (const b of zb) { if (b.high > H) { H = b.high; hiT = b.time; } if (b.low < Lw) { Lw = b.low; loT = b.time; } }
      const eq = (H + Lw) / 2; const t0 = zb[0].time;
      const items = [
        { kind: 'box', name: 'Premium', value: `${P(ctx, eq)} – ${P(ctx, H)}`, color: C.res, t1: t0, top: H, bottom: eq, alpha: 0.08, text: 'Premium' },
        { kind: 'box', name: 'Discount', value: `${P(ctx, Lw)} – ${P(ctx, eq)}`, color: C.sup, t1: t0, top: eq, bottom: Lw, alpha: 0.08, text: 'Discount' },
        { kind: 'level', name: 'EQ 50%', value: P(ctx, eq), color: C.white, t1: t0, p: eq, dash: true, text: 'EQ 50%' },
      ];
      // market structure shift: last swing broken by a close
      let mss = null;
      for (let k = piv.length - 2; k >= 0 && !mss; k--) {
        const sp = piv[k]; const after = zb.filter((b) => b.time > sp.t);
        const br = sp.type === 'H' ? after.find((b) => b.close > sp.p) : after.find((b) => b.close < sp.p);
        if (br) mss = { p: sp.p, t: br.time, bull: sp.type === 'H' };
      }
      if (mss) items.push({ kind: 'tag', name: 'MSS', value: P(ctx, mss.p), color: C.white, t: mss.t, p: mss.p, text: 'MSS', box: true });
      const fv = fvgs(zb).filter((f) => !zb.slice(f.i + 1).some((b) => (f.bull ? b.low <= f.bottom : b.high >= f.top)));
      const f = fv[fv.length - 1];
      if (f) items.push({ kind: 'box', name: 'FVG', value: `${P(ctx, f.bottom)} – ${P(ctx, f.top)}`, color: C.pink, t1: f.t, top: f.top, bottom: f.bottom, alpha: 0.25, text: 'FVG' });
      const ssl = { p: Lw, t: loT }, bsl = { p: H, t: hiT };
      items.push({ kind: 'level', name: 'SSL', value: P(ctx, ssl.p), color: C.sup, t1: ssl.t, p: ssl.p, dash: true, text: 'SSL' });
      const inPrem = price > eq;
      const s1p = inPrem ? [price + atr * 0.6, eq, ssl.p] : [price - atr * 0.6, eq, bsl.p];
      const s2p = inPrem ? [f && f.top > price ? f.bottom : price + atr * 1.5, bsl.p] : [f && f.bottom < price ? f.top : price - atr * 1.5, ssl.p];
      const text = L(
        `The range is split into Premium above ${P(ctx, eq)} and Discount below; price is now in ${inPrem ? 'Premium (expensive: favour sells)' : 'Discount (cheap: favour buys)'}.\n\n${mss ? `There is a Market Structure Shift at ${P(ctx, mss.p)} (${mss.bull ? 'bullish' : 'bearish'}). ` : ''}Sell-side liquidity (SSL) at ${P(ctx, ssl.p)} is a likely target if the move continues.`,
        `النطاق مقسوم إلى Premium فوق الـ ${P(ctx, eq)} و Discount تحتها، والسعر الآن في منطقة الـ ${inPrem ? 'Premium (غالية: يُفضَّل البيع)' : 'Discount (رخيصة: يُفضَّل الشراء)'}.\n\n${mss ? `هناك Market Structure Shift عند ${P(ctx, mss.p)} (${mss.bull ? 'صاعد' : 'هابط'}). ` : ''}والسيولة المتجمعة (SSL) عند ${P(ctx, ssl.p)} هدف محتمل إذا استمر الاتجاه.`);
      return { items, s1: path(ctx, s1p), s2: path(ctx, s2p), dir: inPrem ? -1 : 1, text };
    },

    smc(ctx) {
      const { zb, price, atr } = ctx; const piv = zigzag(zb, 1.6);
      // last break of structure (close beyond the previous swing)
      let bos = null;
      for (let k = piv.length - 2; k >= 1 && !bos; k--) {
        const sp = piv[k]; const after = zb.filter((b) => b.time > sp.t);
        const br = sp.type === 'L' ? after.find((b) => b.close < sp.p) : after.find((b) => b.close > sp.p);
        if (br) bos = { p: sp.p, t: br.time, bear: sp.type === 'L', brI: zb.indexOf(br), from: piv[k - 1] };
      }
      const items = []; let ob = null, ote = null, liq = null;
      if (bos) {
        items.push({ kind: 'tag', name: 'BOS', value: P(ctx, bos.p), color: C.white, t: bos.t, p: bos.p, text: 'BOS', box: true });
        // order block: last opposite candle before the impulsive leg that broke structure
        const startI = Math.max(0, zb.findIndex((b) => b.time >= bos.from.t));
        for (let i = bos.brI; i >= startI; i--) { const b = zb[i]; if (bos.bear ? b.close > b.open : b.close < b.open) { ob = b; break; } }
        if (!ob) ob = zb[startI];
        items.push({ kind: 'box', name: 'Order Block', value: `${P(ctx, ob.low)} – ${P(ctx, ob.high)}`, color: C.res, t1: ob.time, top: ob.high, bottom: ob.low, alpha: 0.22, text: 'Order Block' });
        // OTE 0.62–0.79 of the leg that made the BOS
        const legHi = bos.bear ? bos.from.p : Math.max(...zb.slice(bos.brI).map((b) => b.high));
        const legLo = bos.bear ? Math.min(...zb.slice(bos.brI).map((b) => b.low)) : bos.from.p;
        const r = legHi - legLo; ote = bos.bear ? [legLo + r * 0.62, legLo + r * 0.79] : [legHi - r * 0.79, legHi - r * 0.62];
        items.push({ kind: 'box', name: 'OTE 0.62–0.79', value: `${P(ctx, ote[0])} – ${P(ctx, ote[1])}`, color: C.gold, t1: bos.t, top: Math.max(...ote), bottom: Math.min(...ote), alpha: 0.12, dashBorder: true, text: 'OTE 0.62–0.79' });
        liq = bos.bear ? legLo : legHi;
      }
      const fv = fvgs(zb); const f = fv.filter((x) => !bos || x.bull === !bos.bear).pop();
      if (f) items.push({ kind: 'box', name: 'FVG', value: `${P(ctx, f.bottom)} – ${P(ctx, f.top)}`, color: C.pink, t1: f.t, top: f.top, bottom: f.bottom, alpha: 0.25, text: 'FVG' });
      if (liq == null) { liq = Math.min(...zb.map((b) => b.low)); }
      items.push({ kind: 'level', name: L('Liquidity $$$', 'سيولة $$$'), value: P(ctx, liq), color: C.sup, t1: zb[Math.floor(zb.length * 0.6)].time, p: liq, dash: true, text: L('$$$ Liquidity', 'سيولة $$$') });
      const bear = bos ? bos.bear : ctx.momentum < 0;
      const back = ote ? (ote[0] + ote[1]) / 2 : price + (bear ? 1 : -1) * atr;
      const s1p = [back, (back + liq) / 2, liq];
      const s2p = [price + (bear ? -1 : 1) * atr * 0.3, liq];
      const text = L(
        bos ? `Price broke structure ${bos.bear ? 'down' : 'up'} at ${P(ctx, bos.p)}; the strong move started from the Order Block (${P(ctx, ob.low)} – ${P(ctx, ob.high)}).\n\nIf price returns to the OTE (${P(ctx, Math.min(...ote))} – ${P(ctx, Math.max(...ote))}) that is where a reaction may happen (scenario 1). Scenario 2: the move continues and takes the liquidity at ${P(ctx, liq)}.` : 'No clear break of structure inside this zone — try a wider zone.',
        bos ? `نفّذ السعر كسر هيكل ${bos.bear ? 'هبوطا' : 'صعودا'} عند ${P(ctx, bos.p)}، والحركة القوية بدأت من الـ Order Block (${P(ctx, ob.low)} – ${P(ctx, ob.high)}).\n\nإذا عاد السعر إلى منطقة الـ OTE (${P(ctx, Math.min(...ote))} – ${P(ctx, Math.max(...ote))}) فهذا هو المكان الذي قد يحدث فيه رد فعل (السيناريو الأول). والسيناريو الثاني أن يستمر ويسحب السيولة عند ${P(ctx, liq)}.` : 'لا يوجد كسر هيكل واضح داخل هذه المنطقة — جرّب منطقة أوسع.');
      return { items, s1: path(ctx, s1p), s2: path(ctx, s2p), dir: bear ? -1 : 1, text };
    },

    /* Wyckoff (Binance Square summary of the method):
       Accumulation after a downtrend — Phase A: PS, SC (panic low on high volume), AR (rally), ST (retest of SC);
       range = SC low … AR high. Phase B: tests of both edges. Phase C: Spring (brief break below support that closes back inside).
       Phase D: SOS (break above resistance), LPS (higher low). Phase E: markup.
       Distribution after an uptrend is the mirror: PSY, BC, AR, ST, UT/UTAD, SOW, LPSY.
       Volume = effort, price = result. Cause & effect: range height ≈ size of the following move. */
    wyckoff(ctx) {
      const { zb, before, atr, price } = ctx;
      const n = zb.length; const vol = zb.map((b) => b.volume || 0); const vAvg = vol.reduce((a, b) => a + b, 0) / Math.max(1, n);
      const firstPart = zb.slice(0, Math.max(5, Math.floor(n * 0.6)));
      let fHi = 0, fLo = 0; firstPart.forEach((b, i) => { if (b.high > firstPart[fHi].high) fHi = i; if (b.low < firstPart[fLo].low) fLo = i; });
      const acc = before.length > 10 ? before[0].close > zb[0].close : fHi < fLo; // accumulation follows a decline, distribution follows a rise
      const idx = (b) => zb.indexOf(b);
      let climax = acc ? firstPart.reduce((m, b) => (b.low < m.low ? b : m), firstPart[0]) : firstPart.reduce((m, b) => (b.high > m.high ? b : m), firstPart[0]);
      const ci = idx(climax);
      const afterC = zb.slice(ci + 1);
      if (afterC.length < 5) return { items: [], s1: [], s2: [], dir: 0, text: L('Zone too short for Wyckoff — include more candles after the climax.', 'المنطقة قصيرة لوايكوف — حدّد شموعا أكثر بعد الذروة.') };
      const arWin = afterC.slice(0, Math.max(5, Math.floor(afterC.length * 0.5)));
      const ar = acc ? arWin.reduce((m, b) => (b.high > m.high ? b : m), arWin[0]) : arWin.reduce((m, b) => (b.low < m.low ? b : m), arWin[0]);
      const ai = idx(ar);
      const top = acc ? ar.high : climax.high, bot = acc ? climax.low : ar.low, rng = top - bot;
      const after = zb.slice(ai + 1);
      const tol = Math.max(atr * 0.6, rng * 0.12);
      // ST: retest of the climax area
      const st = acc ? after.filter((b) => Math.abs(b.low - bot) <= tol && b.low >= bot - tol * 0.3).sort((a, b) => a.low - b.low)[0] : after.filter((b) => Math.abs(b.high - top) <= tol && b.high <= top + tol * 0.3).sort((a, b) => b.high - a.high)[0];
      // Spring / UTAD: break beyond the range that closes back inside
      const spring = acc ? [...after].reverse().find((b) => b.low < bot && b.close > bot) : [...after].reverse().find((b) => b.high > top && b.close < top);
      const fromI = spring ? idx(spring) : st ? idx(st) : ai;
      const sos = acc ? zb.slice(fromI + 1).find((b) => b.close > top) : zb.slice(fromI + 1).find((b) => b.close < bot);
      let lps = null;
      if (sos) { const aft = zb.slice(idx(sos) + 1); if (aft.length) lps = acc ? aft.reduce((m, b) => (b.low < m.low ? b : m), aft[0]) : aft.reduce((m, b) => (b.high > m.high ? b : m), aft[0]); }
      // preliminary support/supply: last swing before the climax
      const piv = zigzag(zb.slice(0, ci + 1), 1.2); const ps = piv.filter((p) => p.type === (acc ? 'L' : 'H') && p.t < climax.time).pop();
      const phase = sos ? (acc ? price > top + rng * 0.5 : price < bot - rng * 0.5) ? 'E' : 'D' : spring ? 'C' : st ? 'B' : 'A';
      const target = acc ? top + rng : bot - rng; // cause & effect
      const t0 = zb[0].time;
      const items = [
        { kind: 'box', name: L(acc ? 'Accumulation range' : 'Distribution range', acc ? 'نطاق التجميع' : 'نطاق التصريف'), value: `${P(ctx, bot)} – ${P(ctx, top)}`, color: acc ? C.green : C.red, t1: climax.time, top, bottom: bot, alpha: 0.08, dashBorder: true, text: L(acc ? 'Accumulation' : 'Distribution', acc ? 'تجميع' : 'تصريف') + ` · Phase ${phase}` },
      ];
      const ev = (b, label, isLow, color, name) => b && items.push({ kind: 'tag', name: name || label, value: P(ctx, isLow ? b.low : b.high) + ((b.volume || 0) > vAvg * 1.5 ? L(' · high vol', ' · حجم عالٍ') : ''), color, t: b.time, p: isLow ? b.low : b.high, text: label, below: isLow, box: true });
      if (ps) items.push({ kind: 'tag', name: acc ? 'PS' : 'PSY', value: P(ctx, ps.p), color: C.gray, t: ps.t, p: ps.p, text: acc ? 'PS' : 'PSY', below: acc, box: true });
      ev(climax, acc ? 'SC' : 'BC', acc, acc ? C.red : C.green);
      ev(ar, 'AR', !acc, C.white);
      ev(st, 'ST', acc, C.gray);
      ev(spring, acc ? 'Spring' : 'UTAD', acc, C.gold);
      ev(sos, acc ? 'SOS' : 'SOW', !acc, acc ? C.green : C.red);
      ev(lps, acc ? 'LPS' : 'LPSY', acc, C.gold);
      // phase separators
      const marks = [['A', climax], ['B', ar], ['C', spring || st], ['D', sos], ['E', lps]].filter((x) => x[1]);
      marks.forEach(([ph, b]) => items.push({ kind: 'vline', name: L('Phase ', 'المرحلة ') + ph, value: '', color: C.gray, t: b.time, text: 'Phase ' + ph, hiddenInList: true }));
      items.push({ kind: 'level', name: L('Target (cause & effect)', 'الهدف (السبب والنتيجة)'), value: P(ctx, target), color: acc ? C.green : C.red, t1: (sos || ar).time, p: target, dash: true, text: L('Wyckoff target', 'هدف وايكوف') });
      const volClimax = (climax.volume || 0) > vAvg * 1.5;
      const dS = acc ? 1 : -1, edge = acc ? top : bot;
      let s1p, s2p;
      if (sos) {
        const reached = acc ? price >= target : price <= target;
        const tgt = reached ? target + dS * rng : target; // effect already done → next projection of the same cause
        s1p = [price - dS * atr * 0.6, tgt]; // shallow pullback then continuation
        s2p = [edge, (top + bot) / 2]; // failed breakout: back inside the range
      } else {
        s1p = acc ? [bot + rng * 0.25, top, target] : [top - rng * 0.25, bot, target];
        s2p = acc ? [price + atr * 0.3, bot + rng * 0.1, bot - rng * 0.2] : [price - atr * 0.3, top - rng * 0.1, top + rng * 0.2];
      }
      const phaseTxt = { A: L('stopping the trend', 'إيقاف الاتجاه'), B: L('building the cause (range tests)', 'بناء السبب (اختبارات النطاق)'), C: L('final shakeout (test)', 'الاختبار الأخير'), D: L('transition / strength shown', 'التحول وظهور القوة'), E: L('trend out of the range', 'الخروج من النطاق') }[phase];
      const text = L(
        `Wyckoff ${acc ? 'accumulation (after a downtrend)' : 'distribution (after an uptrend)'} — Phase ${phase}: ${phaseTxt}.\n\nRange ${P(ctx, bot)} – ${P(ctx, top)} drawn from the ${acc ? 'Selling Climax to the Automatic Rally' : 'Buying Climax to the Automatic Reaction'}. ${volClimax ? 'The climax came on high volume (effort), which supports the reading.' : 'The climax volume was not high — treat the reading with caution.'}\n\n${spring ? `${acc ? 'A Spring' : 'An UTAD'} at ${P(ctx, acc ? spring.low : spring.high)} trapped ${acc ? 'sellers' : 'buyers'}. ` : ''}${sos ? `${acc ? 'SOS' : 'SOW'} confirmed at ${P(ctx, acc ? sos.close : sos.close)}. ` : ''}Cause & effect target ≈ ${P(ctx, target)} (range height projected).\n\nSchematics describe context; they are not guaranteed signals.`,
        `وايكوف: ${acc ? 'تجميع (بعد اتجاه هابط)' : 'تصريف (بعد اتجاه صاعد)'} — المرحلة ${phase}: ${phaseTxt}.\n\nالنطاق ${P(ctx, bot)} – ${P(ctx, top)} مرسوم من ${acc ? 'ذروة البيع SC إلى الارتداد التلقائي AR' : 'ذروة الشراء BC إلى الهبوط التلقائي AR'}. ${volClimax ? 'الذروة جاءت بحجم تداول عالٍ (الجهد)، وهذا يدعم القراءة.' : 'حجم الذروة لم يكن عاليا — خذ القراءة بحذر.'}\n\n${spring ? `${acc ? 'الـ Spring' : 'الـ UTAD'} عند ${P(ctx, acc ? spring.low : spring.high)} أوقع ${acc ? 'البائعين' : 'المشترين'} في فخ. ` : ''}${sos ? `${acc ? 'إشارة القوة SOS' : 'إشارة الضعف SOW'} تأكدت. ` : ''}هدف السبب والنتيجة ≈ ${P(ctx, target)} (إسقاط ارتفاع النطاق).\n\nالمخططات وصف للسياق وليست إشارات مضمونة.`);
      return { items, s1: path(ctx, s1p, 5), s2: path(ctx, s2p, 5), dir: phase === 'A' || phase === 'B' ? 0 : acc ? 1 : -1, text };
    },

    elliott(ctx) {
      const m = TDS.analysis.modules.find((x) => x.id === 'elliott');
      const actx = { bars: ctx.zb, h: ctx.zb.map((b) => b.high), l: ctx.zb.map((b) => b.low), c: ctx.zb.map((b) => b.close), o: ctx.zb.map((b) => b.open), v: ctx.zb.map((b) => b.volume), t: ctx.zb.map((b) => b.time), ta, atr: ctx.atr, zigzag: (k) => zigzag(ctx.zb, k), precision: ctx.prec, step: ctx.step };
      let r = m.run(actx);
      for (const f of [0.6, 0.4]) { if ((r.draw.lines || []).length) break; actx.zigzag = (k) => zigzag(ctx.zb, k * f); r = m.run(actx); }
      const items = [];
      for (const l of (r.draw.lines || [])) items.push({ kind: 'line', name: L('Wave', 'موجة'), value: `${P(ctx, l.p1)} → ${P(ctx, l.p2)}`, color: C.gold, t1: l.t1, p1: l.p1, t2: l.t2, p2: l.p2, width: 2, hiddenInList: true });
      for (const b of (r.draw.labels || [])) items.push({ kind: 'tag', name: L('Wave ', 'الموجة ') + b.text, value: P(ctx, b.p), color: C.gold, t: b.t, p: b.p, text: b.text, below: b.pos === 'below', circle: true });
      for (const hl of (r.draw.hlines || [])) items.push({ kind: 'level', name: hl.label, value: P(ctx, hl.p), color: hl.color, t1: ctx.zb[0].time, p: hl.p, dash: true, text: hl.label });
      const d = r.verdict.dir || ctx.momentum || 1; const tgt = (r.verdict.targets || [])[0] ?? ctx.price + d * ctx.atr * 3;
      return { items, s1: path(ctx, [ctx.price + d * ctx.atr * 0.5, tgt]), s2: path(ctx, [ctx.price - d * ctx.atr * 0.8, ctx.price - d * ctx.atr * 2]), dir: r.verdict.dir, text: r.verdict.text + '\n\n' + L('White = expected wave path, blue = invalidation path.', 'الأبيض = مسار الموجة المتوقع، والأزرق = مسار إلغاء العدّ.') };
    },
  };

  // ---------------- state per chart ----------------
  // view._zone = { t1, t2, method, result, revealed, picking }
  function runZone(view, method) {
    const Z = view._zone; if (!Z || Z.t1 == null) return;
    const a = Math.min(Z.t1, Z.t2), b = Math.max(Z.t1, Z.t2);
    const zb = view.bars.filter((x) => x.time >= a && x.time <= b);
    if (zb.length < 12) { toast(L('Select at least 12 candles', 'حدّد 12 شمعة على الأقل'), 'warn'); return; }
    const i0 = view.bars.indexOf(zb[0]);
    const last = view.bars[view.bars.length - 1];
    const ctx = { zb, before: view.bars.slice(Math.max(0, i0 - 60), i0), atr: atrOf(view.bars.slice(Math.max(0, i0 - 20))), price: last.close, lastT: last.time, step: view.step, prec: view.precision,
      momentum: Math.sign(last.close - view.bars[Math.max(0, view.bars.length - 8)].close) };
    Z.method = method; Z.loading = true; Z.result = null; paint(view);
    setTimeout(() => {
      let res;
      try { res = RUN[method](ctx); } catch (e) { console.warn(e); res = { items: [], s1: [], s2: [], text: e.message }; }
      res.items.forEach((it, k) => { it.id = k; it.on = true; });
      Z.result = res; Z.loading = false; Z.revealed = 0; Z.bars = zb.length; paint(view);
      try { const ts = view.chart.timeScale(); if ((ts.options().rightOffset || 0) < 26) { ts.applyOptions({ rightOffset: 26 }); ts.scrollToRealTime(); } } catch {}
      const tick = () => { if (!view._zone || view._zone.result !== res) return; Z.revealed++; view.draw.render(); if (Z.revealed <= res.items.length + 2) setTimeout(tick, 110); };
      tick();
      if (store.get('zoneAiExplain', true)) aiExplain(view, res, method);
    }, 450);
  }
  async function aiExplain(view, res, method) {
    const accs = ((TDS.trading && TDS.trading.accounts()) || []).filter((a) => a.type === 'ai');
    if (!accs.length || !(TDS.trading.state().unlocked)) return; // local explanation already shown
    const accId = store.get('aiAcc', accs[0].id) || accs[0].id;
    const m = METHODS.find((x) => x.id === method);
    const facts = res.items.filter((i) => !i.hiddenInList).map((i) => `${i.name}: ${i.value}`).join('\n');
    try {
      const r = await TDS.ipc(window.tds.ai.chat(accId, [{ role: 'user', content: `${L('Explain briefly (4–6 sentences) this', 'اشرح باختصار (4–6 جمل) تحليل')} ${m.en} ${L('analysis of', 'على')} ${TDS.data.parse(view.state.symbol).sym} ${view.state.interval}. ${L('Mention the two scenarios. Not financial advice.', 'اذكر السيناريوهين. ليست نصيحة مالية.')}\n\n${facts}\n\n${res.text}` }], `You are TradooS AI. Reply in ${AR() ? 'Arabic' : 'English'}, concise, educational.`));
      if (view._zone && view._zone.result === res && r && r.text) { res.text = r.text; res.aiText = true; paint(view); }
    } catch {}
  }
  function dock() { try { TDS.sidebar.pin('ai'); } catch {} }
  function startPick(view) { dock();
    view._zone = { picking: true, method: store.get('zoneMethod', 'sr') };
    view.el.classList.add('zone-pick'); paint(view);
  }
  function example(view) { dock();
    const n = view.bars.length; if (n < 40) return;
    view._zone = { t1: view.bars[Math.max(0, n - 90)].time, t2: view.bars[n - 1].time, method: store.get('zoneMethod', 'sr') };
    runZone(view, view._zone.method);
  }
  function clearZone(view) { view._zone = null; view.el.classList.remove('zone-pick'); view.draw.render(); paint(view); }
  function keep(view) {
    const Z = view._zone; if (!Z || !Z.result) return;
    const d = view.draw; d.snapshot(); const add = (type, pts, style) => d.items.push({ id: TDS.uid(), type, pts, style: { ...d.styleFor(type), ...style } });
    const rEnd = view.bars[view.bars.length - 1].time + view.step * 20;
    if (Z.result.fib && Z.method === 'fib') add('fib', [{ t: Z.result.fib.t2, p: Z.result.fib.p2 }, { t: Z.result.fib.t1, p: Z.result.fib.p1 }], { extendR: true, extend: 'right' });
    for (const it of Z.result.items) {
      if (!it.on) continue;
      if (it.kind === 'level' && !(Z.method === 'fib')) add('hray', [{ t: it.t1, p: it.p }], { color: it.color, dash: it.dash ? 1 : 0, text: it.text || it.name, width: 1 });
      else if (it.kind === 'box') add('rect', [{ t: it.t1, p: it.top }, { t: rEnd, p: it.bottom }], { color: it.color, fill: true, fillColor: TDS.colorUtil.hexA(it.color, it.alpha || 0.15), text: it.text || it.name, width: 1, dash: it.dashBorder ? 1 : 0 });
      else if (it.kind === 'line') add('trend', [{ t: it.t1, p: it.p1 }, { t: it.t2, p: it.p2 }], { color: it.color, width: it.width || 1, extendR: !!it.extend });
      else if (it.kind === 'tag') add('text', [{ t: it.t, p: it.p }], { color: it.color, text: it.text, fontSize: 12, textColor: it.color });
    }
    for (const [pts, col] of [[Z.result.s1, '#e6e6e6'], [Z.result.s2, '#7c8cff']]) if (pts && pts.length > 1) add('path', pts.map((q) => ({ t: q.t, p: q.p })), { color: col, dash: 1, width: 1 });
    d.save(); clearZone(view); toast(L('Drawings kept — you can edit them now', 'تم حفظ الرسومات — يمكنك تعديلها الآن'), 'ok');
  }

  // ---------------- chart rendering ----------------
  const proto = TDS.DrawingLayer.prototype; const r0 = proto._render;
  proto._render = function () {
    r0.call(this);
    const Z = this.view._zone; if (!Z) return;
    const key = this.view.state.symbol + '|' + this.view.state.interval;
    if (!Z.key) Z.key = key; else if (Z.key !== key) { this.view._zone = null; this.view.el.classList.remove('zone-pick'); paint(this.view); return; }
    try { drawZone(this, Z); } catch (e) { console.warn('zone', e); }
  };
  function drawZone(L0, Z) {
    const ctx = L0.ctx; const g = L0.geom(); const W = g.left + g.width;
    ctx.save(); ctx.beginPath(); ctx.rect(g.left, 0, g.width, g.height); ctx.clip();
    if (Z.t1 != null) {
      const x1 = L0.tToX(Math.min(Z.t1, Z.t2)), x2 = L0.tToX(Math.max(Z.t1, Z.t2));
      if (x1 != null && x2 != null) { ctx.fillStyle = 'rgba(124,108,255,0.07)'; ctx.fillRect(x1, 0, x2 - x1, g.height); ctx.strokeStyle = 'rgba(124,108,255,0.55)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1; ctx.strokeRect(x1 + 0.5, 4, x2 - x1, g.height - 8); ctx.setLineDash([]); }
    }
    const R = Z.result;
    if (R) {
      const n = Z.revealed == null ? 1e9 : Z.revealed; L0._vxs = [];
      R.items.forEach((it, k) => { if (k < n && it.on) drawItem(L0, ctx, g, W, it); });
      const labYs = [];
      if (n > R.items.length) for (const [pts, col, lab] of [[R.s1, '#e6e6e6', L('Scenario 1', 'سيناريو ١')], [R.s2, '#7c8cff', L('Scenario 2', 'سيناريو ٢')]]) {
        if (!pts || pts.length < 2 || Z.hideScen) continue;
        const xy = pts.map((q) => ({ x: L0.tToX(q.t), y: L0.pToY(q.p) })); if (xy.some((q) => q.x == null || q.y == null)) continue;
        ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.beginPath(); xy.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); ctx.setLineDash([]);
        const e = xy[xy.length - 1]; let ly = e.y + 4; for (const y0 of labYs) if (Math.abs(ly - y0) < 14) ly = y0 + (ly >= y0 ? 14 : -14); labYs.push(ly);
        ctx.fillStyle = col; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(lab, Math.min(W - 74, e.x + 4), ly);
      }
    }
    ctx.restore();
  }
  function drawItem(L0, ctx, g, W, it) {
    const hexA = TDS.colorUtil.hexA; ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
    if (it.kind === 'level') {
      const y = L0.pToY(it.p), x = L0.tToX(it.t1); if (y == null) return;
      const x0 = x == null ? g.left : Math.max(g.left, x);
      if (it.band) { const y2 = L0.pToY(it.p + it.band), y3 = L0.pToY(it.p - it.band); ctx.fillStyle = hexA(it.color, 0.22); ctx.fillRect(x0, Math.min(y2, y3), W - x0, Math.abs(y3 - y2)); }
      ctx.strokeStyle = it.color; ctx.lineWidth = 1; ctx.setLineDash(it.dash ? [5, 4] : []); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = it.color; ctx.fillText(it.text || it.name, x0 + 4, y - 4);
      if (!it.noLabelRight) L0.axisLabel(ctx, g, y, TDS.fmtPrice(it.p, L0.view.precision), it.color);
    } else if (it.kind === 'box') {
      const x = L0.tToX(it.t1), y1 = L0.pToY(it.top), y2 = L0.pToY(it.bottom); if (y1 == null || y2 == null) return;
      const x0 = x == null ? g.left : Math.max(g.left, x);
      ctx.fillStyle = hexA(it.color, it.alpha || 0.15); ctx.fillRect(x0, Math.min(y1, y2), W - x0, Math.abs(y2 - y1));
      ctx.strokeStyle = hexA(it.color, 0.8); ctx.lineWidth = 1; ctx.setLineDash(it.dashBorder ? [4, 3] : []); ctx.strokeRect(x0, Math.min(y1, y2), W - x0, Math.abs(y2 - y1)); ctx.setLineDash([]);
      ctx.fillStyle = it.color; ctx.font = 'bold 11px sans-serif'; ctx.fillText(it.text || it.name, x0 + 4, Math.min(y1, y2) + 12);
    } else if (it.kind === 'line') {
      if (it.hidden) return;
      let a = { x: L0.tToX(it.t1), y: L0.pToY(it.p1) }, b = { x: L0.tToX(it.t2), y: L0.pToY(it.p2) }; if ([a.x, a.y, b.x, b.y].some((q) => q == null)) return;
      if (it.extend) { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1; const k = (W - a.x) / Math.max(1, b.x - a.x); b = { x: a.x + (b.x - a.x) * Math.max(1, k), y: a.y + (b.y - a.y) * Math.max(1, k) }; void d; }
      ctx.strokeStyle = it.color; ctx.lineWidth = it.width || 1.2; ctx.setLineDash(it.dash ? [5, 4] : []); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      if (it.text) { ctx.fillStyle = it.color; ctx.fillText(it.text, a.x + 6, a.y - 6); }
    } else if (it.kind === 'tag') {
      const x = L0.tToX(it.t), y = L0.pToY(it.p); if (x == null || y == null) return;
      const yy = it.below ? y + 16 : y - 14; ctx.font = 'bold 10.5px sans-serif'; const w = ctx.measureText(it.text).width + 10;
      if (it.circle) { ctx.beginPath(); ctx.arc(x, yy, 9, 0, Math.PI * 2); ctx.fillStyle = 'rgba(19,23,34,.9)'; ctx.fill(); ctx.strokeStyle = it.color; ctx.stroke(); ctx.fillStyle = it.color; ctx.textAlign = 'center'; ctx.fillText(it.text, x, yy + 4); return; }
      ctx.fillStyle = it.color === C.white ? '#e6e6e6' : it.color; TDS.drawGeom.roundRect(ctx, x - w / 2, yy - 9, w, 17, 4); ctx.fill();
      ctx.fillStyle = it.color === C.white || it.color === C.gold || it.color === C.gray ? '#111' : '#fff'; ctx.textAlign = 'center'; ctx.fillText(it.text, x, yy + 3.5);
    } else if (it.kind === 'vline') {
      const x = L0.tToX(it.t); if (x == null) return;
      ctx.strokeStyle = hexA(it.color, 0.6); ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(x, 18); ctx.lineTo(x, g.height); ctx.stroke(); ctx.setLineDash([]);
      const used = L0._vxs || (L0._vxs = []); let row = 0; while (used.some((u) => u.row === row && Math.abs(u.x - x) < 52)) row++; used.push({ x, row });
      ctx.fillStyle = it.color; ctx.font = '10px sans-serif'; ctx.fillText(it.text, x + 3, 26 + row * 12);
    }
  }

  // ---------------- drag to select the zone ----------------
  document.addEventListener('pointerdown', (e) => {
    const v = TDS.workspace && TDS.workspace.views.find((x) => x._zone && x._zone.picking && x.el.contains(e.target));
    if (!v || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const r = v.draw.canvas.getBoundingClientRect();
    const t0 = v.draw.snapTime(v.draw.xToT(e.clientX - r.left));
    v._zone.t1 = t0; v._zone.t2 = t0;
    const mv = (ev) => { v._zone.t2 = v.draw.snapTime(v.draw.xToT(ev.clientX - r.left)); v.draw.render(); ev.stopPropagation(); };
    const up = (ev) => { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); ev.stopPropagation(); v._zone.picking = false; v.el.classList.remove('zone-pick'); runZone(v, v._zone.method); };
    addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
  }, true);

  // ---------------- panel ----------------
  let root = null;
  function paint(view) {
    if (!root || (view && view !== TDS.activeView)) return;
    const v = TDS.activeView; root.textContent = '';
    const method = store.get('zoneMethod', 'sr');
    const Z = v && v._zone;
    const tabs = h('div.zn-methods', null, ...METHODS.map((m) => h('button' + (method === m.id ? '.on' : ''), { onclick: () => { store.set('zoneMethod', m.id); if (v && v._zone && v._zone.t1 != null && !v._zone.picking) runZone(v, m.id); else paint(); } }, AR() ? m.ar : m.en)));
    const aiCb = h('input', { type: 'checkbox', checked: store.get('zoneAiExplain', true) }); aiCb.addEventListener('change', () => store.set('zoneAiExplain', aiCb.checked));
    root.append(tabs, h('div.zn-acts', null,
      h('button.btn.primary', { onclick: () => v && startPick(v) }, '⛶ ' + L('Analyze zone', 'حلّل منطقة')),
      h('button.btn', { onclick: () => v && example(v) }, '▶ ' + L('Example', 'شغّل مثال')),
      h('label.is-check.small', null, aiCb, h('span', null, L('AI explanation', 'شرح بالذكاء الاصطناعي')))));
    const card = h('div.zn-card');
    const head = h('div.zn-head', null, h('b', null, '✦ ' + L('Zone analysis', 'تحليل المنطقة')),
      h('div.zn-chips', null, Z && Z.result ? [h('span.chip.on', null, (METHODS.find((m) => m.id === Z.method) || {})[AR() ? 'ar' : 'en']), h('span.chip', null, `${Z.bars} ${L('candles', 'شمعة')}`), h('span.chip', null, TDS.tfLabel(v.state.interval))] : h('span.chip', null, L('No zone selected', 'لا توجد منطقة محددة'))));
    card.append(head);
    if (!Z || (Z.t1 == null && !Z.picking)) card.append(h('div.zn-empty', null, h('div.zn-cursor', null, '➤'), L('Press "Analyze zone" and drag across the candles, or press "Example".', 'اضغط «حلّل منطقة» واسحب على الشارت، أو اضغط «شغّل مثال».')));
    else if (Z.picking) card.append(h('div.zn-empty', null, '⛶ ' + L('Drag across the candles you want to analyse', 'اسحب على الشموع التي تريد تحليلها')));
    else if (Z.loading) card.append(h('div.zn-empty', null, h('div.typing', null, h('i'), h('i'), h('i')), L('Analysing the zone…', 'جارٍ تحليل المنطقة…')));
    else if (Z.result) {
      const R = Z.result;
      card.append(h('div.zn-expl', { dir: 'auto' }, h('div.zn-expl-h', null, '✦ ' + L('AI explanation', 'شرح بالذكاء الاصطناعي') + ' · ' + (METHODS.find((m) => m.id === Z.method) || {})[AR() ? 'ar' : 'en'] + (R.aiText ? '' : L(' (local)', ' (محلي)'))), R.text));
      const list = h('div.zn-list', null, h('div.zn-sub', null, L('Drawn on the chart', 'ما رُسم على الشارت')));
      for (const it of R.items) {
        if (it.hiddenInList) continue;
        const cb = h('input', { type: 'checkbox', checked: it.on }); cb.addEventListener('change', () => { it.on = cb.checked; R.items.filter((x) => x.hiddenInList && x.name === it.name).forEach((x) => (x.on = cb.checked)); v.draw.render(); });
        list.append(h('label.zn-row', null, cb, h('i.zn-sw', { style: { background: it.color } }), h('span.zn-name', null, it.name), h('span.zn-val', null, it.value)));
      }
      const sc = h('input', { type: 'checkbox', checked: !Z.hideScen }); sc.addEventListener('change', () => { Z.hideScen = !sc.checked; v.draw.render(); });
      list.append(h('label.zn-row', null, sc, h('i.zn-sw', { style: { background: 'linear-gradient(90deg,#e6e6e6 50%,#7c8cff 50%)' } }), h('span.zn-name', null, L('Scenarios 1 & 2', 'السيناريو ١ و ٢')), h('span.zn-val', null, R.dir > 0 ? '▲' : R.dir < 0 ? '▼' : '◆')));
      card.append(list, h('div.zn-foot', null, h('button.btn.primary', { onclick: () => keep(v) }, L('Keep drawings', 'احتفظ بالرسومات')), h('button.btn', { onclick: () => clearZone(v) }, L('Clear zone', 'امسح المنطقة'))));
    }
    root.append(card, h('div.muted.tiny.zn-disc', null, L('Educational analysis, not a buy or sell signal.', 'تحليل تعليمي، وليس إشارة شراء أو بيع.')));
  }
  function renderPanel(el) { root = el; paint(); TDS.bus.on('activeView', () => paint()); TDS.i18n.onChange(() => paint()); return { refresh: () => paint() }; }

  // Wyckoff in the quick (whole-chart) analysis too: last 150 bars through the same engine
  TDS.analysis.register({ id: 'wyckoff', name: 'Wyckoff (any timeframe)', ar: 'وايكوف (أي فريم)', icon: 'W',
    run(actx) {
      const zb = actx.bars.slice(-150); const last = actx.bars[actx.bars.length - 1];
      const r = RUN.wyckoff({ zb, before: actx.bars.slice(-210, -150), atr: actx.atr, price: last.close, lastT: last.time, step: actx.step, prec: actx.precision, momentum: 0 });
      const draw = { zones: [], hlines: [], labels: [], vlines: [] };
      for (const it of r.items) {
        if (it.kind === 'box') draw.zones.push({ t1: it.t1, t2: last.time + actx.step * 30, top: it.top, bottom: it.bottom, color: TDS.colorUtil.hexA(it.color, 0.1), label: it.text });
        else if (it.kind === 'tag') draw.labels.push({ t: it.t, p: it.p, text: it.text, color: it.color, pos: it.below ? 'below' : 'above' });
        else if (it.kind === 'level') draw.hlines.push({ p: it.p, color: it.color, label: it.text, dash: true });
        else if (it.kind === 'vline') draw.vlines.push({ t: it.t, color: '#787b8688', label: it.text, dash: true });
      }
      return { draw, verdict: { dir: r.dir, score: 60, text: r.text.split('\n')[0], targets: r.items.filter((x) => x.kind === 'level').map((x) => x.p) } };
    } });

  TDS.zone = { renderPanel, runZone, startPick, example, clearZone, METHODS, RUN };
})();
