'use strict';
(function () {
  const DARK = {
    theme: 'dark', bgType: 'solid', bg: '#0f1117', bg2: '#151924', textColor: '#b2b5be', gridColor: 'rgba(42,46,57,0.55)', crosshairColor: '#9598a1', scaleBorder: '#2a2e39',
  };
  const LIGHT = {
    theme: 'light', bgType: 'solid', bg: '#ffffff', bg2: '#f0f3fa', textColor: '#131722', gridColor: 'rgba(42,46,57,0.08)', crosshairColor: '#787b86', scaleBorder: '#e0e3eb',
  };
  const DEFAULTS = {
    ...DARK,
    upColor: '#26a69a', downColor: '#ef5350', borderUp: '#26a69a', borderDown: '#ef5350', wickUp: '#26a69a', wickDown: '#ef5350',
    body: true, borders: true, wick: true, colorBarsPrev: false, precision: 'auto',
    gridV: true, gridH: true, fontSize: 12, crosshairMode: 0,
    logScale: false, percentScale: false, autoScale: true, scalePos: 'right', lastPriceLine: true, priceLabel: true, countdown: true, highLow: false,
    marginTop: 10, marginBottom: 8, rightOffset: 10,
    showSymbol: true, showOHLC: true, showChange: true, showVolume: true, showIndTitles: true, showIndValues: true, volumeOverlay: true,
    watermark: true, watermarkOpacity: 0.07, timezone: 'local',
    showPositions: true, showOrders: true, confirmOrders: true, sound: true, oneClick: false,
    proxy: '',
    tbarZoom: 0.75, legendFontSize: 12, soundVolume: 40,
    tgChats: [], tgAlerts: true, tgTrades: true,
  };
  let cur = { ...DEFAULTS, ...(TDS.store.get('settings') || {}) };
  const em = new TDS.Emitter();

  TDS.settings = {
    DEFAULTS, DARK, LIGHT,
    get: () => cur,
    set(patch) { cur = { ...cur, ...patch }; TDS.store.set('settings', cur); em.emit('change', cur); applyTheme(); },
    reset() { cur = { ...DEFAULTS, ...(cur.theme === 'light' ? LIGHT : DARK) }; TDS.store.set('settings', cur); em.emit('change', cur); applyTheme(); },
    setTheme(t) { this.set(t === 'light' ? { ...LIGHT } : { ...DARK }); },
    onChange: (f) => em.on('change', f),
    templates() { return TDS.store.get('templates', {}); },
    saveTemplate(name) { const t = this.templates(); t[name] = { ...cur }; TDS.store.set('templates', t); },
    applyTemplate(name) { const t = this.templates()[name]; if (t) this.set(t); },
    // seconds east of UTC for the chart timezone (IANA zones follow DST at the given moment)
    tzOffset(tz = cur.timezone, atMs = Date.now()) {
      if (!tz || tz === 'utc' || tz === 'UTC') return 0;
      if (tz === 'local') return -new Date(atMs).getTimezoneOffset() * 60;
      const n = Number(tz); if (isFinite(n)) return n * 3600;
      try {
        const f = zoneFmt(tz); const p = {};
        for (const x of f.formatToParts(new Date(atMs))) p[x.type] = x.value;
        const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
        return Math.round((asUtc - Math.floor(atMs / 1000) * 1000) / 60000) * 60;
      } catch { return 0; }
    },
    tzLabel(tz = cur.timezone) {
      const o = this.tzOffset(tz) / 60; const sg = o < 0 ? '-' : '+'; const a = Math.abs(o);
      const gmt = 'UTC' + sg + String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0');
      const name = tz === 'local' ? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local') : tz === 'utc' ? 'UTC' : isFinite(Number(tz)) ? '' : tz.replace(/_/g, ' ');
      return { gmt, name, short: 'UTC' + (o === 0 ? '' : sg + (a % 60 ? Math.floor(a / 60) + ':' + String(a % 60).padStart(2, '0') : Math.floor(a / 60))) };
    },
    allZones() {
      let z = []; try { z = Intl.supportedValuesOf('timeZone'); } catch {}
      if (!z.length) z = POPULAR_TZ.map((x) => x[0]);
      return z.map((id) => ({ id, off: this.tzOffset(id) })).sort((a, b) => a.off - b.off || a.id.localeCompare(b.id));
    },
    POPULAR_TZ: null,
  };
  const fmtCache = {};
  function zoneFmt(tz) { return fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })); }
  const POPULAR_TZ = [['Pacific/Honolulu', 'Honolulu'], ['America/Los_Angeles', 'Los Angeles'], ['America/Denver', 'Denver'], ['America/Chicago', 'Chicago'], ['America/New_York', 'New York'], ['America/Toronto', 'Toronto'], ['America/Sao_Paulo', 'São Paulo'], ['Europe/London', 'London'], ['Europe/Berlin', 'Berlin / Paris'], ['Africa/Cairo', 'Cairo'], ['Africa/Johannesburg', 'Johannesburg'], ['Europe/Istanbul', 'Istanbul'], ['Europe/Moscow', 'Moscow'], ['Asia/Baghdad', 'Baghdad'], ['Asia/Riyadh', 'Riyadh'], ['Asia/Damascus', 'Damascus'], ['Asia/Amman', 'Amman'], ['Asia/Beirut', 'Beirut'], ['Asia/Tehran', 'Tehran'], ['Asia/Dubai', 'Dubai'], ['Asia/Karachi', 'Karachi'], ['Asia/Kolkata', 'Kolkata'], ['Asia/Bangkok', 'Bangkok'], ['Asia/Shanghai', 'Shanghai'], ['Asia/Hong_Kong', 'Hong Kong'], ['Asia/Singapore', 'Singapore'], ['Asia/Tokyo', 'Tokyo'], ['Australia/Sydney', 'Sydney'], ['Pacific/Auckland', 'Auckland']];
  TDS.settings.POPULAR_TZ = POPULAR_TZ;
  function applyTheme() {
    const r = document.documentElement; r.dataset.theme = cur.theme;
    r.style.setProperty('--tb-zoom', String(cur.tbarZoom || 0.75));
    r.style.setProperty('--lg-fs', (cur.legendFontSize || 12) + 'px');
  }
  applyTheme();
})();
