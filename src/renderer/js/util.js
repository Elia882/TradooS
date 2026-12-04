'use strict';
(function () {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  /** h('div.cls#id', {attrs}, children...) */
  function h(tag, attrs, ...children) {
    const m = tag.match(/^([a-z0-9]+)?([#.][^\s]*)?$/i);
    const el = document.createElement((m && m[1]) || 'div');
    if (m && m[2]) {
      for (const part of m[2].match(/[#.][^#.]+/g) || []) {
        if (part[0] === '#') el.id = part.slice(1); else el.classList.add(part.slice(1));
      }
    }
    let deferredValue;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'value') { deferredValue = v; continue; }
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'html') el.innerHTML = v;
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    if (deferredValue !== undefined) { el.value = deferredValue; if (el.tagName === 'INPUT') el.setAttribute('value', deferredValue); }
    return el;
  }

  const store = {
    get(k, d) { try { const v = localStorage.getItem('tds.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('tds.' + k, JSON.stringify(v)); } catch (e) { console.warn('store', e); } },
    del(k) { localStorage.removeItem('tds.' + k); },
  };

  class Emitter {
    constructor() { this._h = {}; }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return () => this.off(ev, fn); }
    off(ev, fn) { this._h[ev] = (this._h[ev] || []).filter((f) => f !== fn); }
    emit(ev, ...a) { (this._h[ev] || []).slice().forEach((f) => { try { f(...a); } catch (e) { console.error(e); } }); }
  }
  const bus = new Emitter();

  // ---------- timeframes ----------
  const TF_SEC = { s: 1, m: 60, h: 3600, D: 86400, W: 604800, M: 2592000 };
  function tfSeconds(tf) {
    const m = String(tf).match(/^(\d+)([smhDWM])$/);
    if (!m) return 60;
    return Number(m[1]) * TF_SEC[m[2]];
  }
  function tfLabel(tf) {
    const m = String(tf).match(/^(\d+)([smhDWM])$/);
    if (!m) return tf;
    return m[1] + m[2];
  }
  const STD_TF = ['1s', '5s', '10s', '15s', '30s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1D', '1W', '1M'];

  // ---------- formatting ----------
  function decimalsFor(p) {
    if (!isFinite(p) || p === 0) return 2;
    const a = Math.abs(p);
    if (a >= 1000) return 2;
    if (a >= 10) return 3;
    if (a >= 1) return 4;
    if (a >= 0.01) return 5;
    if (a >= 0.0001) return 7;
    return 9;
  }
  function fmtPrice(p, dec) {
    if (p == null || !isFinite(p)) return '—';
    return Number(p).toLocaleString('en-US', { minimumFractionDigits: dec ?? decimalsFor(p), maximumFractionDigits: dec ?? decimalsFor(p) });
  }
  function fmtVol(v) {
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
    return (+v).toFixed(2);
  }
  function fmtPct(v) { return (v > 0 ? '+' : '') + (v == null || !isFinite(v) ? '—' : v.toFixed(2)) + '%'; }

  // ---------- toast ----------
  function toast(msg, kind = 'info', ms = 3500) {
    let box = $('#toasts');
    if (!box) { box = h('div#toasts'); document.body.append(box); }
    const el = h('div.toast.' + kind, null, msg);
    box.append(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
  }

  // ---------- modal ----------
  function modal({ title, body, buttons = [], width = 520, onClose, cls = '' }) {
    const back = h('div.modal-back');
    const box = h('div.modal' + (cls ? '.' + cls : ''), { style: { width: width + 'px' } });
    const close = () => { back.remove(); document.removeEventListener('keydown', esc); onClose && onClose(); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    const head = h('div.modal-head', null, h('span', null, title || ''), h('button.icon-btn.x', { onclick: close, title: TDS.t('close') }, '✕'));
    const content = h('div.modal-body', null, body);
    const foot = h('div.modal-foot');
    for (const b of buttons) {
      foot.append(h('button.btn' + (b.primary ? '.primary' : '') + (b.danger ? '.danger' : ''), {
        onclick: async (e) => { const r = await (b.onClick && b.onClick(e)); if (r !== false) close(); },
      }, b.label));
    }
    box.append(head, content);
    if (buttons.length) box.append(foot);
    back.append(box);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.body.append(back);
    const first = box.querySelector('input,select,textarea');
    if (first) setTimeout(() => first.focus(), 30);
    return { close, box, content };
  }

  function confirmBox(msg, { title, danger } = {}) {
    return new Promise((res) => {
      let done = false;
      modal({
        title: title || TDS.t('deleteConfirm'), width: 420,
        body: h('div.pre', null, msg),
        buttons: [
          { label: TDS.t('cancel'), onClick: () => { done = true; res(false); } },
          { label: TDS.t('ok'), primary: !danger, danger, onClick: () => { done = true; res(true); } },
        ],
        onClose: () => { if (!done) res(false); },
      });
    });
  }

  function prompt(label, value = '') {
    return new Promise((res) => {
      const inp = h('input.inp', { value });
      let done = false;
      const m = modal({
        title: label, width: 380, body: inp,
        buttons: [
          { label: TDS.t('cancel'), onClick: () => { done = true; res(null); } },
          { label: TDS.t('ok'), primary: true, onClick: () => { done = true; res(inp.value.trim()); } },
        ],
        onClose: () => { if (!done) res(null); },
      });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { done = true; res(inp.value.trim()); m.close(); } });
    });
  }

  // ---------- context / dropdown menu ----------
  let openMenu = null;
  function menu(x, y, items) {
    if (openMenu) openMenu.remove();
    const el = h('div.menu');
    for (const it of items) {
      if (it === '-') { el.append(h('div.menu-sep')); continue; }
      if (it.header) { el.append(h('div.menu-head', null, it.header)); continue; }
      const row = h('div.menu-item' + (it.active ? '.active' : '') + (it.danger ? '.danger' : ''), {
        onclick: (e) => { e.stopPropagation(); close(); it.onClick && it.onClick(); },
      }, h('span.mi-icon', null, it.icon || ''), h('span.mi-label', null, it.label), it.right ? h('span.mi-right', null, it.right) : null,
        it.actions ? h('span.mi-actions', null, ...it.actions.map((a) => h('button.mi-act' + (a.danger ? '.danger' : ''), { title: a.title || '', onclick: (e) => { e.stopPropagation(); if (!a.keepOpen) close(); a.onClick(e.currentTarget); } }, a.icon))) : null);
      el.append(row);
    }
    document.body.append(el);
    const r = el.getBoundingClientRect();
    el.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
    el.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
    openMenu = el;
    const close = () => { el.remove(); if (openMenu === el) openMenu = null; document.removeEventListener('mousedown', outside, true); };
    const outside = (e) => { if (!el.contains(e.target)) close(); };
    setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
    return close;
  }
  function menuAt(anchor, items) {
    const r = anchor.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    return menu(rtl ? r.right - 220 : r.left, r.bottom + 4, items);
  }

  // ---------- misc ----------
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function beep(freq = 880, ms = 180) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
      const vol = Math.max(0, Math.min(100, (TDS.settings && TDS.settings.get().soundVolume != null) ? TDS.settings.get().soundVolume : 40)) / 100;
      if (vol <= 0) { ctx.close(); return; }
      g.gain.setValueAtTime(0.3 * vol * vol + 0.0002, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
      o.start(); o.stop(ctx.currentTime + ms / 1000 + 0.05); o.onended = () => { try { ctx.close(); } catch {} };
    } catch {}
  }

  async function ipc(promise) {
    const r = await promise;
    if (!r || !r.ok) { const e = new Error((r && r.error) || 'IPC_ERROR'); e.retryInMs = r && r.retryInMs; throw e; }
    return r.data;
  }

  Object.assign(TDS, { $, $$, h, store, Emitter, bus, tfSeconds, tfLabel, STD_TF, decimalsFor, fmtPrice, fmtVol, fmtPct, toast, modal, confirmBox, prompt, menu, menuAt, debounce, uid, clamp, beep, ipc });
})();
