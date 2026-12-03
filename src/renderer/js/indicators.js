'use strict';
(function () {
  const ta = TDS.ta;
  const S = (a, k) => a.map((b) => b[k]);
  const srcOf = (bars, s) => {
    if (s === 'hl2') return bars.map((b) => (b.high + b.low) / 2);
    if (s === 'hlc3') return bars.map((b) => (b.high + b.low + b.close) / 3);
    if (s === 'ohlc4') return bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
    return S(bars, s || 'close');
  };
  const SRC_OPTS = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4'];
  const SRC = (def = 'close', group) => ({ key: 'src', label: 'Source', type: 'select', options: SRC_OPTS, def, group });
  const L = (key, def, label, group) => ({ key, label: label || key, type: 'int', def, min: 1, group });
  const F = (key, def, label, group, step = 0.1) => ({ key, label: label || key, type: 'float', def, step, group });
  const B = (key, def, label, group) => ({ key, label, type: 'bool', def, group });
  const SEL = (key, def, label, options, group) => ({ key, label, type: 'select', def, options, group });
  const OFFSET = (group) => ({ key: 'offset', label: 'Offset', type: 'int', def: 0, min: -500, group });
  const MA_TYPES = ['SMA', 'EMA', 'SMMA (RMA)', 'WMA', 'VWMA'];
  const SMOOTH = [
    SEL('smType', 'None', 'Type', ['None', 'SMA', 'SMA + Bollinger Bands', 'EMA', 'SMMA (RMA)', 'WMA', 'VWMA'], 'SMOOTHING'),
    { key: 'smLen', label: 'Length', type: 'int', def: 14, min: 1, group: 'SMOOTHING', disabledIf: (v) => v.smType === 'None' },
    { key: 'smBB', label: 'BB StdDev', type: 'float', def: 2, step: 0.1, group: 'SMOOTHING', disabledIf: (v) => v.smType !== 'SMA + Bollinger Bands' },
  ];
  const srcX = (bars, s) => (s === 'hlcc4' ? bars.map((b) => (b.high + b.low + 2 * b.close) / 4) : srcOf(bars, s));
  const vwma = (a, v, p) => { const pv = a.map((x, i) => x * (v[i] || 0)); const sp = ta.sma(pv, p), sv = ta.sma(v, p); return sp.map((x, i) => (sv[i] ? x / sv[i] : NaN)); };
  function ma(type, a, p, vol) {
    p = Math.max(1, Math.round(p));
    switch (type) {
      case 'EMA': return ta.ema(a, p);
      case 'SMMA (RMA)': case 'RMA': return ta.rma(a, p);
      case 'WMA': return ta.wma(a, p);
      case 'VWMA': return vwma(a, vol || a.map(() => 1), p);
      case 'HMA': return ta.hma(a, p);
      default: return ta.sma(a, p);
    }
  }
  /** Smoothing block shared by MA-like indicators (TradingView "Smoothing" group) */
  function smoothing(base, i, bars, colors) {
    if (!i.smType || i.smType === 'None') return [];
    const t = i.smType === 'SMA + Bollinger Bands' ? 'SMA' : i.smType;
    const m = ma(t, base, i.smLen, S(bars, 'volume'));
    const out = [{ title: 'Smoothing MA', values: m, color: colors[1] || '#f9a825', width: 1 }];
    if (i.smType === 'SMA + Bollinger Bands') {
      const sd = ta.stdev(base.map((x) => (isFinite(x) ? x : NaN)), Math.round(i.smLen));
      out.push({ title: 'Upper Bollinger Band', values: m.map((x, k) => x + i.smBB * sd[k]), color: colors[2] || '#43a047', width: 1 },
        { title: 'Lower Bollinger Band', values: m.map((x, k) => x - i.smBB * sd[k]), color: colors[2] || '#43a047', width: 1 });
    }
    return out;
  }
  const maDef = (id, name, ar, type, len, color) => ({
    id, name, ar, overlay: true, colors: [color, '#f9a825', '#43a047'], offset: true,
    inputs: [L('length', len, 'Length'), SRC(), OFFSET(), ...SMOOTH],
    calc: (b, i, c) => { const v = ma(type, srcX(b, i.src), i.length, S(b, 'volume')); return { plots: [{ title: id.toUpperCase(), values: v, color: c[0] }, ...smoothing(v, i, b, c)] }; },
  });

  function vwapAnchored(bars, i) {
    const anchorKey = (t) => {
      const d = new Date(t * 1000);
      switch (i.anchor) {
        case 'Week': { const day = (d.getUTCDay() + 6) % 7; return Math.floor((t - day * 86400) / 86400); }
        case 'Month': return d.getUTCFullYear() * 12 + d.getUTCMonth();
        case 'Quarter': return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
        case 'Year': return d.getUTCFullYear();
        case 'Decade': return Math.floor(d.getUTCFullYear() / 10);
        default: return Math.floor(t / 86400); // Session (UTC day)
      }
    };
    const src = srcX(bars, i.src); const vw = [], sd = [];
    let key = null, sPV = 0, sV = 0, sPV2 = 0;
    for (let k = 0; k < bars.length; k++) {
      const ak = anchorKey(bars[k].time); const v = bars[k].volume || 1;
      if (ak !== key) { key = ak; sPV = 0; sV = 0; sPV2 = 0; }
      sPV += src[k] * v; sV += v; sPV2 += src[k] * src[k] * v;
      const m = sPV / sV; vw.push(m); sd.push(Math.sqrt(Math.max(0, sPV2 / sV - m * m)));
    }
    return { vw, sd };
  }

  /** Built-in indicators. calc() returns { plots:[{title,values,color,width,type,pane}], hlines:[] } */
  const BUILTIN = [
    maDef('sma', 'Moving Average (SMA)', 'المتوسط المتحرك البسيط', 'SMA', 20, '#2962ff'),
    maDef('ema', 'Exponential MA (EMA)', 'المتوسط المتحرك الأسي', 'EMA', 9, '#f0b90b'),
    maDef('wma', 'Weighted MA (WMA)', 'المتوسط المرجّح', 'WMA', 20, '#ab47bc'),
    maDef('hma', 'Hull MA', 'متوسط هال', 'HMA', 21, '#26c6da'),
    maDef('smma', 'Smoothed MA (SMMA)', 'المتوسط الممهّد', 'SMMA (RMA)', 7, '#ff7043'),
    maDef('vwma', 'Volume Weighted MA (VWMA)', 'المتوسط المرجح بالحجم', 'VWMA', 20, '#8d6e63'),
    { id: 'bb', name: 'Bollinger Bands', ar: 'بولنجر باند', overlay: true, offset: true, colors: ['#2962ff', '#f23645', '#089981'],
      inputs: [L('length', 20, 'Length'), SEL('maType', 'SMA', 'Basis MA Type', MA_TYPES), SRC(), F('mult', 2, 'StdDev'), OFFSET()],
      calc: (b, i, c) => { const x = srcX(b, i.src); const m = ma(i.maType, x, i.length, S(b, 'volume')); const sd = ta.stdev(x, i.length); return { plots: [{ title: 'Basis', values: m, color: c[0], width: 1 }, { title: 'Upper', values: m.map((v, k) => v + i.mult * sd[k]), color: c[1], width: 1 }, { title: 'Lower', values: m.map((v, k) => v - i.mult * sd[k]), color: c[2], width: 1 }] }; } },
    { id: 'vwap', name: 'VWAP', ar: 'متوسط السعر المرجح بالحجم', overlay: true, offset: true, colors: ['#2962ff', '#089981', '#808000', '#00897b'],
      inputs: [B('hideDaily', false, 'Hide VWAP on 1D or Above', 'VWAP SETTINGS'), SEL('anchor', 'Session', 'Anchor Period', ['Session', 'Week', 'Month', 'Quarter', 'Year', 'Decade'], 'VWAP SETTINGS'), SRC('hlc3', 'VWAP SETTINGS'), OFFSET('VWAP SETTINGS'),
        SEL('bandMode', 'Standard Deviation', 'Bands Calculation Mode', ['Standard Deviation', 'Percentage'], 'BANDS SETTINGS'),
        B('b1', true, 'Bands Multiplier #1', 'BANDS SETTINGS'), { key: 'm1', label: 'Multiplier #1', type: 'float', def: 1, step: 0.1, group: 'BANDS SETTINGS', disabledIf: (v) => !v.b1 },
        B('b2', false, 'Bands Multiplier #2', 'BANDS SETTINGS'), { key: 'm2', label: 'Multiplier #2', type: 'float', def: 2, step: 0.1, group: 'BANDS SETTINGS', disabledIf: (v) => !v.b2 },
        B('b3', false, 'Bands Multiplier #3', 'BANDS SETTINGS'), { key: 'm3', label: 'Multiplier #3', type: 'float', def: 3, step: 0.1, group: 'BANDS SETTINGS', disabledIf: (v) => !v.b3 }],
      calc: (b, i, c, ctx) => {
        if (i.hideDaily && ctx && TDS.tfSeconds(ctx.interval) >= 86400) return { plots: [] };
        const { vw, sd } = vwapAnchored(b, i); const plots = [{ title: 'VWAP', values: vw, color: c[0] }];
        [['b1', 'm1', 1], ['b2', 'm2', 2], ['b3', 'm3', 3]].forEach(([on, mk, n]) => {
          if (!i[on]) return; const k = i[mk]; const d = (x, j) => (i.bandMode === 'Percentage' ? (x * k) / 100 : sd[j] * k);
          plots.push({ title: `Upper Band #${n}`, values: vw.map((x, j) => x + d(x, j)), color: c[n] || '#089981', width: 1 }, { title: `Lower Band #${n}`, values: vw.map((x, j) => x - d(x, j)), color: c[n] || '#089981', width: 1 });
        });
        return { plots };
      } },
    { id: 'supertrend', name: 'Supertrend', ar: 'سوبر ترند', overlay: true, colors: ['#089981', '#f23645'],
      inputs: [L('length', 10, 'ATR Length'), F('mult', 3, 'Factor')],
      calc: (b, i, c) => { const r = ta.supertrend(S(b, 'high'), S(b, 'low'), S(b, 'close'), i.length, i.mult); return { plots: [{ title: 'Trend', values: r.line, color: c[0], width: 2, colors: r.dir.map((d, k) => (k + 1 < r.dir.length && r.dir[k + 1] !== d ? 'rgba(0,0,0,0)' : d === -1 ? c[1] : c[0])) }] }; } },
    { id: 'ichimoku', name: 'Ichimoku Cloud', ar: 'سحابة إيشيموكو', overlay: true, colors: ['#2962ff', '#b71c1c', '#43a047', '#f23645', '#43a047'],
      inputs: [L('tenkan', 9, 'Conversion Line Length'), L('kijun', 26, 'Base Line Length'), L('senkou', 52, 'Leading Span B Length'), L('disp', 26, 'Lagging Span (displacement)')],
      calc: (b, i, c) => { const r = ta.ichimoku(S(b, 'high'), S(b, 'low'), i.tenkan, i.kijun, i.senkou); const sh = (a, k) => a.map((_, x) => (x - k >= 0 && x - k < a.length ? a[x - k] : NaN)); const cl = S(b, 'close'); return { plots: [{ title: 'Conversion Line', values: r.tenkan, color: c[0], width: 1 }, { title: 'Base Line', values: r.kijun, color: c[1], width: 1 }, { title: 'Lagging Span', values: cl.map((_, x) => (x + i.disp - 1 < cl.length ? cl[x + i.disp - 1] : NaN)), color: c[4], width: 1 }, { title: 'Leading Span A', values: sh(r.spanA, i.disp - 1), color: c[2], width: 1 }, { title: 'Leading Span B', values: sh(r.spanB, i.disp - 1), color: c[3], width: 1 }] }; } },
    { id: 'volume', name: 'Volume', ar: 'الحجم', overlay: false, colors: ['#089981', '#f23645', '#2962ff'],
      inputs: [B('showMa', true, 'Show MA'), L('ma', 20, 'MA Length'), B('prevClose', false, 'Color based on previous close')],
      calc: (b, i, c) => ({ plots: [{ title: 'Volume', values: S(b, 'volume'), type: 'histogram', colors: b.map((x, k) => ((i.prevClose ? x.close >= (k ? b[k - 1].close : x.open) : x.close >= x.open) ? c[0] + '99' : c[1] + '99')) }, ...(i.showMa ? [{ title: 'Volume MA', values: ta.sma(S(b, 'volume'), i.ma), color: c[2], width: 1 }] : [])] }) },
    { id: 'rsi', name: 'Relative Strength Index (RSI)', ar: 'مؤشر القوة النسبية', overlay: false, colors: ['#7e57c2', '#f9a825', '#43a047'],
      inputs: [L('length', 14, 'RSI Length', 'RSI SETTINGS'), SRC('close', 'RSI SETTINGS'), L('ob', 70, 'Upper Band', 'LEVELS'), L('mid', 50, 'Middle Band', 'LEVELS'), L('os', 30, 'Lower Band', 'LEVELS'), ...SMOOTH],
      calc: (b, i, c) => { const r = ta.rsi(srcX(b, i.src), i.length); return { plots: [{ title: 'RSI', values: r, color: c[0] }, ...smoothing(r, i, b, c)], hlines: [{ title: 'Upper Band', price: i.ob, color: '#787b86' }, { title: 'Middle Band', price: i.mid, color: '#787b8666' }, { title: 'Lower Band', price: i.os, color: '#787b86' }] }; } },
    { id: 'macd', name: 'MACD', ar: 'الماكد', overlay: false, colors: ['#2962ff', '#ff6d00', '#26a69a', '#ef5350'],
      inputs: [L('fast', 12, 'Fast Length'), L('slow', 26, 'Slow Length'), SRC(), L('signal', 9, 'Signal Smoothing'), SEL('oscMa', 'EMA', 'Oscillator MA Type', ['EMA', 'SMA']), SEL('sigMa', 'EMA', 'Signal Line MA Type', ['EMA', 'SMA'])],
      calc: (b, i, c) => { const x = srcX(b, i.src); const f = ma(i.oscMa, x, i.fast), sl = ma(i.oscMa, x, i.slow); const m = f.map((v, k) => v - sl[k]); const sg = ma(i.sigMa, m, i.signal); const hs = m.map((v, k) => v - sg[k]); return { plots: [{ title: 'Histogram', values: hs, type: 'histogram', colors: hs.map((v, k) => (v >= 0 ? (k && hs[k - 1] > v ? '#b2dfdb' : c[2]) : (k && hs[k - 1] < v ? '#ffcdd2' : c[3]))) }, { title: 'MACD', values: m, color: c[0] }, { title: 'Signal', values: sg, color: c[1] }], hlines: [{ title: 'Zero Line', price: 0, color: '#787b8666' }] }; } },
    { id: 'stoch', name: 'Stochastic', ar: 'ستوكاستك', overlay: false, colors: ['#2962ff', '#ff6d00'],
      inputs: [L('k', 14, '%K Length'), L('smooth', 1, '%K Smoothing'), L('d', 3, '%D Smoothing'), L('ob', 80, 'Upper Band', 'LEVELS'), L('os', 20, 'Lower Band', 'LEVELS')],
      calc: (b, i, c) => { const r = ta.stoch(S(b, 'high'), S(b, 'low'), S(b, 'close'), i.k, i.d, i.smooth); return { plots: [{ title: '%K', values: r.k, color: c[0] }, { title: '%D', values: r.d, color: c[1] }], hlines: [{ title: 'Upper Band', price: i.ob, color: '#787b86' }, { title: 'Middle Band', price: 50, color: '#787b8655' }, { title: 'Lower Band', price: i.os, color: '#787b86' }] }; } },
    { id: 'atr', name: 'Average True Range (ATR)', ar: 'متوسط المدى الحقيقي', overlay: false, colors: ['#f23645'],
      inputs: [L('length', 14, 'Length'), SEL('smoothing', 'RMA', 'Smoothing', ['RMA', 'SMA', 'EMA', 'WMA'])],
      calc: (b, i, c) => ({ plots: [{ title: 'ATR', values: ma(i.smoothing, ta.tr(S(b, 'high'), S(b, 'low'), S(b, 'close')), i.length), color: c[0] }] }) },
    { id: 'cci', name: 'Commodity Channel Index (CCI)', ar: 'مؤشر قناة السلع', overlay: false, colors: ['#2962ff', '#f9a825', '#43a047'],
      inputs: [L('length', 20, 'Length'), SRC('hlc3'), ...SMOOTH],
      calc: (b, i, c) => { const x = srcX(b, i.src); const m = ta.sma(x, i.length); const out = x.map((v, k) => { if (!isFinite(m[k])) return NaN; let d = 0; for (let j = 0; j < i.length; j++) d += Math.abs(x[k - j] - m[k]); d /= i.length; return d ? (v - m[k]) / (0.015 * d) : 0; }); return { plots: [{ title: 'CCI', values: out, color: c[0] }, ...smoothing(out, i, b, c)], hlines: [{ title: 'Upper Band', price: 100, color: '#787b86' }, { title: 'Middle Band', price: 0, color: '#787b8655' }, { title: 'Lower Band', price: -100, color: '#787b86' }] }; } },
    { id: 'adx', name: 'Directional Movement Index (DMI / ADX)', ar: 'مؤشر الاتجاه ADX', overlay: false, colors: ['#f23645', '#2962ff', '#ff6d00'],
      inputs: [L('smoothingLen', 14, 'ADX Smoothing'), L('length', 14, 'DI Length')],
      calc: (b, i, c) => { const r = ta.dmi(S(b, 'high'), S(b, 'low'), S(b, 'close'), i.length); const dx = r.plus.map((p, k) => { const s2 = p + r.minus[k]; return s2 ? (100 * Math.abs(p - r.minus[k])) / s2 : NaN; }); return { plots: [{ title: 'ADX', values: ta.rma(dx, i.smoothingLen), color: c[0] }, { title: '+DI', values: r.plus, color: c[1], width: 1 }, { title: '-DI', values: r.minus, color: c[2], width: 1 }] }; } },
    { id: 'obv', name: 'On Balance Volume', ar: 'حجم التوازن OBV', overlay: false, colors: ['#2962ff', '#f9a825', '#43a047'],
      inputs: [...SMOOTH],
      calc: (b, i, c) => { const o = ta.obv(S(b, 'close'), S(b, 'volume')); return { plots: [{ title: 'OBV', values: o, color: c[0] }, ...smoothing(o, i, b, c)] }; } },
    { id: 'mfi', name: 'Money Flow Index (MFI)', ar: 'مؤشر تدفق الأموال', overlay: false, colors: ['#7e57c2'],
      inputs: [L('length', 14, 'Length'), L('ob', 80, 'Overbought', 'LEVELS'), L('os', 20, 'Oversold', 'LEVELS')],
      calc: (b, i, c) => { const tp = srcX(b, 'hlc3'); const out = tp.map((_, k) => { if (k < i.length) return NaN; let p = 0, n = 0; for (let j = k - i.length + 1; j <= k; j++) { const f = tp[j] * (b[j].volume || 0); if (tp[j] > tp[j - 1]) p += f; else if (tp[j] < tp[j - 1]) n += f; } return n ? 100 - 100 / (1 + p / n) : 100; }); return { plots: [{ title: 'MF', values: out, color: c[0] }], hlines: [{ title: 'Overbought', price: i.ob, color: '#787b86' }, { title: 'Oversold', price: i.os, color: '#787b86' }] }; } },
    { id: 'williams', name: 'Williams %R', ar: 'وليامز %R', overlay: false, colors: ['#7e57c2'],
      inputs: [L('length', 14, 'Length'), SRC()],
      calc: (b, i, c) => { const hh = ta.highest(S(b, 'high'), i.length), ll = ta.lowest(S(b, 'low'), i.length); const x = srcX(b, i.src); return { plots: [{ title: '%R', values: x.map((v, k) => (hh[k] - ll[k] ? (100 * (v - hh[k])) / (hh[k] - ll[k]) : NaN)), color: c[0] }], hlines: [{ title: 'Upper Band', price: -20, color: '#787b86' }, { title: 'Lower Band', price: -80, color: '#787b86' }] }; } },
    { id: 'donchian', name: 'Donchian Channels', ar: 'قنوات دونشيان', overlay: true, offset: true, colors: ['#ff6d00', '#2962ff', '#2962ff'],
      inputs: [L('length', 20, 'Length'), OFFSET()],
      calc: (b, i, c) => { const hh = ta.highest(S(b, 'high'), i.length), ll = ta.lowest(S(b, 'low'), i.length); return { plots: [{ title: 'Basis', values: hh.map((v, k) => (v + ll[k]) / 2), color: c[0], width: 1 }, { title: 'Upper', values: hh, color: c[1], width: 1 }, { title: 'Lower', values: ll, color: c[2], width: 1 }] }; } },
    { id: 'keltner', name: 'Keltner Channels', ar: 'قنوات كيلتنر', overlay: true, colors: ['#2962ff', '#2962ff', '#2962ff'],
      inputs: [L('length', 20, 'Length'), F('mult', 2, 'Multiplier'), SRC(), B('useEma', true, 'Use Exponential MA'), SEL('bandStyle', 'Average True Range', 'Bands Style', ['Average True Range', 'True Range', 'Range']), L('atrLen', 10, 'ATR Length')],
      calc: (b, i, c) => { const x = srcX(b, i.src); const m = i.useEma ? ta.ema(x, i.length) : ta.sma(x, i.length); const tr = ta.tr(S(b, 'high'), S(b, 'low'), S(b, 'close')); const rng = i.bandStyle === 'True Range' ? tr : i.bandStyle === 'Range' ? ta.ema(b.map((q) => q.high - q.low), i.length) : ta.atr(S(b, 'high'), S(b, 'low'), S(b, 'close'), i.atrLen); return { plots: [{ title: 'Basis', values: m, color: c[0], width: 1 }, { title: 'Upper', values: m.map((v, k) => v + i.mult * rng[k]), color: c[1], width: 1 }, { title: 'Lower', values: m.map((v, k) => v - i.mult * rng[k]), color: c[2], width: 1 }] }; } },
    { id: 'psar', name: 'Parabolic SAR', ar: 'بارابوليك سار', overlay: true, colors: ['#2962ff'],
      inputs: [F('start', 0.02, 'Start', undefined, 0.01), F('inc', 0.02, 'Increment', undefined, 0.01), F('max', 0.2, 'Max Value', undefined, 0.01)],
      calc: (b, i, c) => { const out = new Array(b.length).fill(NaN); if (b.length < 3) return { plots: [] }; let up = b[1].close >= b[0].close, af = i.start, ep = up ? b[0].high : b[0].low, sar = up ? b[0].low : b[0].high; for (let k = 1; k < b.length; k++) { sar = sar + af * (ep - sar); if (up) { sar = Math.min(sar, b[k - 1].low, k > 1 ? b[k - 2].low : b[k - 1].low); if (b[k].low < sar) { up = false; sar = ep; ep = b[k].low; af = i.start; } else if (b[k].high > ep) { ep = b[k].high; af = Math.min(af + i.inc, i.max); } } else { sar = Math.max(sar, b[k - 1].high, k > 1 ? b[k - 2].high : b[k - 1].high); if (b[k].high > sar) { up = true; sar = ep; ep = b[k].high; af = i.start; } else if (b[k].low < ep) { ep = b[k].low; af = Math.min(af + i.inc, i.max); } } out[k] = sar; } return { plots: [{ title: 'ParabolicSAR', values: out, color: c[0], type: 'points', width: 2 }] }; } },
  ];
  // shared trailing "CALCULATION" group for every built-in (TradingView: Timeframe + Wait for timeframe closes)
  const TF_OPTS = ['Chart', '1m', '3m', '5m', '15m', '30m', '45m', '1h', '2h', '3h', '4h', '1D', '1W', '1M'];
  for (const d of BUILTIN) d.inputs.push(SEL('tf', 'Chart', 'Timeframe', TF_OPTS, 'CALCULATION'), B('waitClose', true, 'Wait for timeframe closes', 'CALCULATION'));

  // ---------- sample custom scripts ----------
  const SAMPLES = [
    {
      id: 'sample-fvg', name: 'FVG — Fair Value Gaps',
      code: `indicator({ name: 'FVG', overlay: true });
const lookback = input('Bars to scan', 300);
const minGap   = input('Min gap (% of price)', 0.02);
const bull     = input('Bullish color', '#26a69a');
const bear     = input('Bearish color', '#ef5350');
const extend   = input('Extend boxes (bars)', 20);
for (let i = Math.max(2, n - lookback); i < n; i++) {
  // bullish FVG: low of candle i is above high of candle i-2
  if (low[i] > high[i - 2] && (low[i] - high[i - 2]) / close[i] * 100 >= minGap)
    box(i - 2, low[i], i + extend, high[i - 2], { color: bull + '33', border: bull, text: 'FVG' });
  // bearish FVG: high of candle i is below low of candle i-2
  if (high[i] < low[i - 2] && (low[i - 2] - high[i]) / close[i] * 100 >= minGap)
    box(i - 2, low[i - 2], i + extend, high[i], { color: bear + '33', border: bear, text: 'FVG' });
}`,
    },
    {
      id: 'sample-engulf', name: 'Engulfing candles — الشمعة الابتلاعية',
      code: `indicator({ name: 'Engulfing', overlay: true });
const useBody = input('Body only', true);
for (let i = 1; i < n; i++) {
  const pO = open[i-1], pC = close[i-1], o = open[i], c = close[i];
  const pTop = useBody ? Math.max(pO, pC) : high[i-1], pBot = useBody ? Math.min(pO, pC) : low[i-1];
  if (pC < pO && c > o && c >= pTop && o <= pBot) marker(i, { position: 'belowBar', shape: 'arrowUp', color: '#26a69a', text: 'BE' });
  if (pC > pO && c < o && o >= pTop && c <= pBot) marker(i, { position: 'aboveBar', shape: 'arrowDown', color: '#ef5350', text: 'SE' });
}`,
    },
    {
      id: 'sample-emacross', name: 'EMA Cross',
      code: `indicator({ name: 'EMA Cross', overlay: true });
const fast = ta.ema(close, input('Fast', 9));
const slow = ta.ema(close, input('Slow', 21));
plot('Fast', fast, { color: '#f0b90b' });
plot('Slow', slow, { color: '#2962ff' });
const up = ta.crossover(fast, slow), dn = ta.crossunder(fast, slow);
for (let i = 0; i < n; i++) {
  if (up[i]) marker(i, { position: 'belowBar', shape: 'arrowUp', color: '#26a69a', text: 'Buy' });
  if (dn[i]) marker(i, { position: 'aboveBar', shape: 'arrowDown', color: '#ef5350', text: 'Sell' });
}`,
    },
    {
      id: 'sample-rsi-div', name: 'RSI with zones (separate pane)',
      code: `indicator({ name: 'RSI zones', overlay: false });
const len = input('Length', 14);
const r = ta.rsi(close, len);
plot('RSI', r, { color: '#7e57c2' });
hline(70, { color: '#ef5350' });
hline(30, { color: '#26a69a' });`,
    },
  ];

  // ---------- script runner ----------
  let worker = null, seq = 0;
  const pending = new Map();
  function getWorker() {
    if (worker) return worker;
    worker = new Worker('js/indicator-worker.js');
    worker.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); clearTimeout(p.to); p.res(e.data); } };
    worker.onerror = (e) => { console.error('worker', e); };
    return worker;
  }
  function runScript(code, bars, values) {
    return new Promise((res) => {
      const id = ++seq;
      const to = setTimeout(() => {
        // runaway script: kill worker
        pending.delete(id);
        try { worker.terminate(); } catch {}
        worker = null;
        res({ error: 'Timeout (5s) — infinite loop?', plots: [], hlines: [], markers: [], boxes: [], inputs: [], meta: {} });
      }, 5000);
      pending.set(id, { res, to });
      getWorker().postMessage({ id, code, bars, values });
    });
  }

  const scripts = {
    list() { return TDS.store.get('scripts', null) || SAMPLES.map((s) => ({ ...s })); },
    save(list) { TDS.store.set('scripts', list); TDS.bus && TDS.bus.emit('scriptsChanged'); },
    get(id) { return this.list().find((s) => s.id === id); },
    upsert(s) { const l = this.list(); const i = l.findIndex((x) => x.id === s.id); if (i >= 0) l[i] = s; else l.push(s); this.save(l); },
    remove(id) { this.save(this.list().filter((s) => s.id !== id)); },
  };

  /** Compute an indicator instance -> normalized result */
  // higher-timeframe bars cache (symbol|tf -> {at, bars})
  const htfCache = new Map();
  async function htfBars(symbol, tf) {
    const k = symbol + '|' + tf; const c = htfCache.get(k);
    if (c && Date.now() - c.at < 30000) return c.bars;
    const bars = await TDS.data.history(symbol, tf, { count: 1500 });
    htfCache.set(k, { at: Date.now(), bars }); return bars;
  }
  function shift(arr, n) { if (!n) return arr; const out = new Array(arr.length).fill(null); for (let k = 0; k < arr.length; k++) { const j = k - n; if (j >= 0 && j < arr.length) out[k] = arr[j]; } return out; }

  /** Compute an indicator instance -> normalized result. ctx = { symbol, interval } */
  async function compute(inst, bars, ctx = {}) {
    if (inst.kind === 'builtin') {
      const def = BUILTIN.find((d) => d.id === inst.defId);
      if (!def) return { error: 'missing', plots: [] };
      const vals = {}; for (const i of def.inputs) vals[i.key] = inst.values && inst.values[i.key] != null ? inst.values[i.key] : i.def;
      const colors = inst.colors || def.colors;
      let r, hr0 = false;
      const chartSec = ctx.interval ? TDS.tfSeconds(ctx.interval) : 0;
      if (vals.tf && vals.tf !== 'Chart' && ctx.symbol && TDS.tfSeconds(vals.tf) > chartSec) {
        // calculate on the higher timeframe, then project onto the chart bars
        const hb = await htfBars(ctx.symbol, vals.tf); const hs = TDS.tfSeconds(vals.tf);
        const hr = def.calc(hb, vals, colors, { ...ctx, interval: vals.tf });
        const idx = []; let j = 0;
        for (const b of bars) {
          while (j + 1 < hb.length && hb[j + 1].time <= b.time) j++;
          let k = hb[j] && hb[j].time <= b.time ? j : -1;
          if (k >= 0 && vals.waitClose && b.time + chartSec < hb[k].time + hs) k--; // current HTF bar not closed yet
          idx.push(k);
        }
        hr0 = true; r = { ...hr, plots: hr.plots.map((p) => ({ ...p, values: idx.map((k) => (k >= 0 ? p.values[k] : NaN)), colors: p.colors ? idx.map((k) => (k >= 0 ? p.colors[k] : undefined)) : undefined })) };
      } else r = def.calc(bars, vals, colors, ctx);
      const off = def.offset ? vals.offset | 0 : 0;
      return { meta: { name: def.name, overlay: def.overlay }, plots: r.plots.map((p) => ({ pane: def.overlay ? 'overlay' : 'own', width: 2, type: 'line', ...p, values: shift(p.values.map((v) => (isFinite(v) ? v : null)), off) })), hlines: r.hlines || [], markers: hr0 ? [] : (r.markers || []), boxes: [], inputs: def.inputs };
    }
    if (inst.kind === 'strategy') return TDS.strategies.compute(inst, bars, ctx);
    const s = scripts.get(inst.scriptId);
    if (!s) return { error: 'Script not found', plots: [], hlines: [], markers: [], boxes: [] };
    const r = await runScript(s.code, bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })), inst.values || {});
    r.meta = r.meta || {}; r.meta.name = r.meta.name || s.name;
    return r;
  }

  TDS.indicators = { BUILTIN, SAMPLES, scripts, compute, runScript, ma };
})();
