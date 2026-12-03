'use strict';
/* Runs user indicator scripts isolated from the app: no DOM, no access to
   window.tds (accounts/trading), no network (fetch/XHR/WebSocket removed). */
importScripts('ta.js');
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'indexedDB', 'caches', 'importScripts', 'Worker', 'BroadcastChannel']) {
  try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); } catch (e) { /* ignore */ }
}

self.onmessage = (ev) => {
  const { id, code, bars, values } = ev.data;
  const out = { id, meta: { name: null, overlay: true }, inputs: [], plots: [], hlines: [], markers: [], boxes: [], error: null };
  try {
    const open = bars.map((b) => b.open), high = bars.map((b) => b.high), low = bars.map((b) => b.low), close = bars.map((b) => b.close);
    const volume = bars.map((b) => b.volume || 0), time = bars.map((b) => b.time);
    const hl2 = high.map((h, i) => (h + low[i]) / 2), hlc3 = high.map((h, i) => (h + low[i] + close[i]) / 3), ohlc4 = open.map((o, i) => (o + high[i] + low[i] + close[i]) / 4);
    const vals = values || {};
    const indicator = (o) => { Object.assign(out.meta, o || {}); };
    const input = (name, def, opts = {}) => {
      out.inputs.push({ key: name, def, ...opts, type: opts.type || (typeof def === 'boolean' ? 'bool' : typeof def === 'number' ? (Number.isInteger(def) ? 'int' : 'float') : opts.options ? 'select' : typeof def === 'string' && /^#/.test(def) ? 'color' : 'text') });
      return name in vals ? vals[name] : def;
    };
    const norm = (v) => Array.from(v, (x) => (typeof x === 'number' && isFinite(x) ? x : null));
    const plot = (title, values, o = {}) => { out.plots.push({ title: String(title), values: norm(values), color: o.color || null, width: o.width || 2, type: o.type || 'line', pane: o.pane || (out.meta.overlay ? 'overlay' : 'own'), colors: o.colors || null }); };
    const hist = (title, values, o = {}) => plot(title, values, { ...o, type: 'histogram' });
    const hline = (price, o = {}) => out.hlines.push({ price, color: o.color || '#787b86', title: o.title || '', style: o.style || 'dashed' });
    const marker = (i, o = {}) => { if (i >= 0 && i < bars.length) out.markers.push({ time: bars[i].time, position: o.position || 'aboveBar', shape: o.shape || 'circle', color: o.color || '#f0b90b', text: o.text || '' }); };
    const box = (i1, top, i2, bottom, o = {}) => {
      const t1 = bars[Math.max(0, Math.min(bars.length - 1, i1))].time;
      const last = bars[bars.length - 1].time, step = bars.length > 1 ? bars[1].time - bars[0].time : 60;
      const t2 = i2 < bars.length ? bars[i2].time : last + (i2 - bars.length + 1) * step;
      out.boxes.push({ t1, t2, top, bottom, color: o.color || 'rgba(240,185,11,0.18)', border: o.border || null, text: o.text || '' });
    };
    const n = bars.length;
    // eslint-disable-next-line no-new-func
    const fn = new Function('open', 'high', 'low', 'close', 'volume', 'time', 'hl2', 'hlc3', 'ohlc4', 'n', 'bars', 'ta', 'input', 'plot', 'hist', 'hline', 'marker', 'box', 'indicator', 'Math',
      '"use strict";\n' + code);
    fn(open, high, low, close, volume, time, hl2, hlc3, ohlc4, n, bars.map((b) => ({ ...b })), self.ta, input, plot, hist, hline, marker, box, indicator, Math);
    if (out.markers.length > 3000) out.markers = out.markers.slice(-3000);
    if (out.boxes.length > 500) out.boxes = out.boxes.slice(-500);
  } catch (e) {
    out.error = String(e && e.message ? e.message : e);
  }
  self.postMessage(out);
};
