'use strict';
/* MT5-style trading on the chart:
   - one-click bar (SELL bid | lot | BUY ask) at the top of every chart
   - drop-down order menu: market / limit / stop, SL, multi-targets (price / R:R / Fibonacci), risk-based lot, trailing
   - click a position or order line on the chart to edit it (SL / TP / price / trailing / close)
   - trade notifications under the chart (filled, TP hit, SL hit, closed) */
(function () {
  const { h, t: tr, ipc, toast, store, fmtPrice, confirmBox } = TDS;
  const api = window.tds;

  // ---------- helpers ----------
  const accById = (id) => TDS.trading.accounts().find((a) => a.id === id);
  const brokerSym = (view) => TDS.data.parse(view.state.symbol).sym;
  const point = (view) => view._point || 10 ** -Math.max(0, view.precision || 2);
  function lastBar(view) { return view.bars[view.bars.length - 1]; }
  function roundStep(v, step) { if (!step) return +v.toFixed(2); return +(Math.floor(v / step + 1e-9) * step).toFixed(8); }

  // ---------- notifications under the chart ----------
  function notify(kind, title, body) {
    if (TDS.telegram && kind !== 'error') TDS.telegram.send(`📣 TradooS — ${title}\n${body || ''}`, 'trade');
    let box = document.getElementById('trade-notes');
    if (!box) { box = h('div#trade-notes'); document.getElementById('center').append(box); }
    const icon = { open: '⬆', fill: '✔', tp: '🎯', sl: '🛑', close: '✕', info: 'ℹ', error: '⚠' }[kind] || 'ℹ';
    const el = h('div.tn.' + kind, null, h('span.tn-ic', null, icon), h('div', null, h('b', null, title), body ? h('div.small', null, body) : null), h('button.tn-x', { onclick: () => el.remove() }, '✕'));
    box.append(el);
    if (TDS.settings.get().sound) TDS.beep(kind === 'sl' ? 330 : kind === 'tp' ? 990 : 720, 160);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, kind === 'error' ? 12000 : 9000);
  }
  TDS.tradeNotify = notify;

  // ---------- account quote ----------
  async function quote(view, accId) {
    const acc = accById(accId);
    const sym = brokerSym(view);
    if (acc && acc.type === 'mt5') { const t = await ipc(api.data.mt5Tick(accId, sym)); return { bid: t.bid, ask: t.ask }; }
    if (acc && acc.type === 'oanda') { const t = await ipc(api.data.oandaPrice(accId, sym)); return { bid: t.bid, ask: t.ask }; }
    const b = lastBar(view); return b ? { bid: b.close, ask: b.close } : null;
  }

  const symInfoCache = {};
  async function symInfo(view, accId) {
    const acc = accById(accId);
    const key = accId + ':' + brokerSym(view);
    if (symInfoCache[key]) return symInfoCache[key];
    let info = { point: point(view), vol_min: 0.01, vol_step: 0.01, contract: 1, tick_value: null, tick_size: null, digits: view.precision };
    if (acc && acc.type === 'mt5') { try { info = await ipc(api.broker.info(accId, brokerSym(view))); } catch {} }
    else if (acc && acc.type === 'oanda') info = { ...info, vol_min: 1, vol_step: 1 };
    else if (acc && acc.type === 'ccxt') info = { ...info, vol_min: 0, vol_step: 0 };
    symInfoCache[key] = info;
    if (info.point) view._point = info.point;
    return info;
  }

  // ---------- order engine ----------
  /** Turns the order-form state into one or more broker orders (one per target) and places them. */
  async function placeFromForm(view, f) {
    const acc = accById(f.accountId);
    if (!acc) throw new Error(tr('selectAccount'));
    const info = await symInfo(view, f.accountId);
    const legs = f.targets.length ? f.targets : [null];
    const step = info.vol_step || 0;
    const lots = [];
    let rest = f.amount;
    for (let i = 0; i < legs.length; i++) {
      let l = i === legs.length - 1 ? rest : roundStep(f.amount / legs.length, step);
      if (info.vol_min && l < info.vol_min) l = info.vol_min;
      lots.push(+l.toFixed(8)); rest = +(rest - l).toFixed(8);
    }
    const ids = [];
    for (let i = 0; i < legs.length; i++) {
      if (!(lots[i] > 0)) continue;
      const o = { symbol: brokerSym(view), side: f.side, type: f.type, amount: lots[i], price: f.type === 'market' ? null : f.price, sl: f.sl || null, tp: legs[i] || null };
      const r = await ipc(api.broker.place(acc.id, o));
      ids.push(r.id);
      if (f.trailing > 0 && f.type === 'market' && r.id) { try { await ipc(api.broker.trailing(acc.id, r.id, f.trailing)); } catch (e) { notify('error', tr('trailing'), e.message); } }
    }
    store.set('lot.' + acc.type, f.amount);
    notify('open', `${tr(f.side).toUpperCase()} ${f.amount} ${brokerSym(view)}`, `${tr(f.type)}${f.price ? ' @ ' + fmtPrice(f.price, view.precision) : ''}${legs.filter(Boolean).length ? ' · ' + legs.filter(Boolean).length + ' TP' : ''}${f.sl ? ' · SL ' + fmtPrice(f.sl, view.precision) : ''}`);
    TDS.tradePanel && TDS.tradePanel.poll(true);
    return ids;
  }

  // ---------- target calculators ----------
  function computeTargets(view, f, refPrice) {
    const n = f.tpCount;
    if (f.tpMode === 'price') return f.tpPrices.slice(0, n).map(Number).filter((x) => x > 0);
    if (f.tpMode === 'rr') {
      if (!f.sl) return [];
      const risk = Math.abs(refPrice - f.sl);
      return f.rr.slice(0, n).map((r) => (f.side === 'buy' ? refPrice + risk * r : refPrice - risk * r));
    }
    if (f.tpMode === 'fib') {
      const fb = fibAnchors(view, f);
      if (!fb) return [];
      return f.fibLevels.slice(0, n).map((L) => (f.side === 'buy' ? fb.a + (fb.b - fb.a) * L : fb.a - (fb.a - fb.b) * L));
    }
    return [];
  }
  /** Fibonacci drawn from the entry candle to the top (buy) or to the bottom (sell) of the last N bars. */
  function fibAnchors(view, f) {
    const bars = view.bars; if (bars.length < 3) return null;
    const N = Math.max(5, Math.min(1000, f.fibLookback || 50));
    const seg = bars.slice(-N);
    const entry = bars[bars.length - 1];
    if (f.side === 'buy') { const a = entry.low; const b = Math.max(...seg.map((x) => x.high)); return b > a ? { a, b, ta: entry.time, tb: seg.reduce((m, x) => (x.high > m.high ? x : m)).time } : null; }
    const a = entry.high; const b = Math.min(...seg.map((x) => x.low));
    return b < a ? { a, b, ta: entry.time, tb: seg.reduce((m, x) => (x.low < m.low ? x : m)).time } : null;
  }

  // ---------- the drop-down order menu ----------
  function defaultForm(view, side) {
    const saved = store.get('orderForm', {});
    const acc = accById(view.state.accountId);
    return {
      accountId: view.state.accountId || null, side: side || 'buy', type: 'market', price: null,
      amount: store.get('lot.' + (acc ? acc.type : ''), acc && acc.type === 'oanda' ? 1000 : 0.01),
      lotMode: saved.lotMode || 'lot', riskPct: saved.riskPct || 1,
      slMode: saved.slMode || 'points', sl: null, slPoints: saved.slPoints || 300,
      tpMode: saved.tpMode || 'rr', tpCount: saved.tpCount || 1, tpPrices: [null, null, null], rr: saved.rr || [1, 2, 3],
      fibLevels: saved.fibLevels || [0.618, 1, 1.618], fibLookback: saved.fibLookback || 50,
      trailingOn: false, trailingPoints: saved.trailingPoints || 200, trailing: 0,
    };
  }

  function orderMenu(view, side, opts = {}) {
    closeMenus();
    const f = { ...defaultForm(view, side), ...opts };
    const wrap = h('div.order-menu');
    view.el.append(wrap);
    view._orderMenu = wrap;
    const preview = () => {
      const lines = [];
      const b = lastBar(view); if (!b) return;
      const ref = f.type === 'market' ? (view._quote ? (f.side === 'buy' ? view._quote.ask : view._quote.bid) : b.close) : f.price;
      if (f.type !== 'market' && f.price) lines.push({ id: 'pv-entry', kind: 'order', price: f.price, color: '#ff9800', label: `${tr(f.type).toUpperCase()} ${f.side.toUpperCase()}`, draggable: true, onDrag: (p) => { f.price = +p.toFixed(view.precision); render(); } });
      const sl = resolveSL(view, f, ref); f.sl = sl;
      if (sl) lines.push({ id: 'pv-sl', kind: 'sl', price: sl, color: '#f23645', label: 'SL', draggable: true, onDrag: (p) => { f.slMode = 'price'; f.slPrice = +p.toFixed(view.precision); render(); } });
      const tps = ref ? computeTargets(view, f, ref) : [];
      f.targets = tps.map((x) => +x.toFixed(view.precision));
      tps.forEach((p, i) => lines.push({ id: 'pv-tp' + i, kind: 'tp', price: p, color: '#089981', label: 'TP' + (i + 1) + (f.tpMode === 'rr' ? ` (1:${f.rr[i]})` : f.tpMode === 'fib' ? ` (${f.fibLevels[i]})` : '') }));
      view.draw.extra.previewLines = lines;
      if (f.tpMode === 'fib') { const fb = fibAnchors(view, f); view.draw.extra.fibPreview = fb ? { ...fb, levels: f.fibLevels.slice(0, f.tpCount), side: f.side } : null; } else view.draw.extra.fibPreview = null;
      view.draw.render();
      return { ref, sl, tps };
    };
    const render = async () => {
      wrap.textContent = '';
      const accs = TDS.trading.accounts().filter((a) => a.type !== 'data');
      const acc = accById(f.accountId);
      const accSel = h('select.inp.sm', { onchange: (e) => { f.accountId = e.target.value || null; view.state.accountId = f.accountId; view.emit('state'); TDS.bus.emit('accountChanged', view); render(); } },
        h('option', { value: '' }, TDS.trading.state().unlocked ? (accs.length ? '— ' + tr('selectAccount') + ' —' : tr('noAccount')) : '🔒 ' + tr('vaultLocked')),
        ...accs.map((a) => h('option', { value: a.id, selected: a.id === f.accountId }, `${a.label} (${a.type === 'ccxt' ? a.exchange : a.type})`)));
      const seg = (key, opts2, cls = '') => h('div.seg' + cls, null, ...opts2.map(([v, l, c]) => h('button.seg-b' + (f[key] === v ? '.on' : '') + (c ? '.' + c : ''), { onclick: () => { f[key] = v; render(); } }, l)));
      const num = (key, step = 'any', ph = '') => { const el = h('input.inp.sm', { type: 'number', step, value: f[key] ?? '', placeholder: ph }); el.addEventListener('input', () => { f[key] = el.value === '' ? null : +el.value; pv(); }); return el; };
      const row = (l, ...c) => h('label.row.sm', null, h('span', null, l), ...c);
      const pv = () => { const r = preview(); if (r) summary(r); };
      const sumEl = h('div.om-sum');
      const summary = ({ ref, sl, tps }) => {
        sumEl.textContent = '';
        if (!ref) return;
        const pts = (a, b) => Math.round(Math.abs(a - b) / point(view));
        if (sl) sumEl.append(h('div', null, h('span.down', null, 'SL '), fmtPrice(sl, view.precision), h('span.muted', null, `  ${pts(ref, sl)} pts`)));
        tps.forEach((p, i) => sumEl.append(h('div', null, h('span.up', null, 'TP' + (i + 1) + ' '), fmtPrice(p, view.precision), h('span.muted', null, `  ${pts(ref, p)} pts${sl ? '  R:R 1:' + (Math.abs(p - ref) / Math.abs(ref - sl)).toFixed(2) : ''}`))));
      };
      if (!acc && TDS.trading.state().unlocked === false) { /* shows the lock hint in the select */ }
      wrap.append(...[
        h('div.om-head', null, h('b', null, tr('newOrder') + ' · ' + brokerSym(view)), h('span.flex'), h('button.icon-btn.sm', { onclick: closeMenus }, '✕')),
        row(tr('account'), accSel, !TDS.trading.state().unlocked ? h('button.btn.sm.primary', { onclick: async () => { if (await TDS.trading.vaultDialog()) render(); } }, '🔓') : null),
        seg('side', [['buy', tr('buy'), 'buy'], ['sell', tr('sell'), 'sell']]),
        seg('type', [['market', tr('market')], ['limit', tr('limit')], ['stop', tr('stop')]]),
        f.type !== 'market' ? row(tr('price'), num('price', 'any'), h('button.btn.sm', { title: tr('pickOnChart'), onclick: () => pick('price') }, '📍')) : null,
        row(tr('volume'), seg('lotMode', [['lot', tr('lots')], ['risk', tr('riskPct')]], '.mini'), f.lotMode === 'lot' ? num('amount', acc && acc.type === 'oanda' ? 1 : 0.01) : num('riskPct', 0.1, '%')),
        row(tr('sl'), seg('slMode', [['points', tr('points')], ['price', tr('price')], ['none', '—']], '.mini'), f.slMode === 'points' ? num('slPoints', 1) : f.slMode === 'price' ? (() => { const el = num('slPrice', 'any'); return el; })() : null, f.slMode === 'price' ? h('button.btn.sm', { onclick: () => pick('slPrice') }, '📍') : null),
        h('div.sub', null, tr('targets')),
        seg('tpMode', [['rr', 'R:R'], ['price', tr('price')], ['fib', tr('fibTargets')], ['none', '—']]),
        f.tpMode !== 'none' ? row(tr('tpCount'), seg('tpCount', [[1, '1'], [2, '2'], [3, '3']], '.mini')) : null,
        ...(f.tpMode === 'rr' ? f.rr.slice(0, f.tpCount).map((r, i) => row('TP' + (i + 1) + ' 1:', (() => { const el = h('input.inp.sm', { type: 'number', step: 0.1, value: r }); el.addEventListener('input', () => { f.rr[i] = +el.value; pv(); }); return el; })())) : []),
        ...(f.tpMode === 'price' ? Array.from({ length: f.tpCount }, (_, i) => row('TP' + (i + 1), (() => { const el = h('input.inp.sm', { type: 'number', step: 'any', value: f.tpPrices[i] ?? '' }); el.addEventListener('input', () => { f.tpPrices[i] = +el.value || null; pv(); }); return el; })(), h('button.btn.sm', { onclick: () => pick('tp' + i) }, '📍'))) : []),
        ...(f.tpMode === 'fib' ? [row(tr('fibLookback'), num('fibLookback', 1)), ...f.fibLevels.slice(0, f.tpCount).map((L, i) => row('TP' + (i + 1) + ' Fib', (() => { const el = h('input.inp.sm', { type: 'number', step: 0.001, value: L }); el.addEventListener('input', () => { f.fibLevels[i] = +el.value; pv(); }); return el; })())), h('div.muted.tiny', null, tr('fibHelp'))] : []),
        h('label.row.sm', null, h('span', null, tr('trailing')), (() => { const c = h('input', { type: 'checkbox', checked: f.trailingOn }); c.addEventListener('change', () => { f.trailingOn = c.checked; render(); }); return c; })(), f.trailingOn ? num('trailingPoints', 1, tr('points')) : null),
        sumEl,
        h('div.om-actions', null,
          h('button.btn.block.' + f.side, { disabled: !acc, onclick: submit }, `${tr(f.side)} ${tr(f.type)}`),
          h('button.btn', { onclick: closeMenus }, tr('cancel'))),
        acc && acc.type === 'ccxt' ? h('div.muted.tiny', null, tr('spotNote')) : null,
      ].filter((x) => x != null));
      pv();
    };
    const pick = (field) => {
      toast(tr('pickOnChart'), 'info', 2000);
      view.draw.pickPrice((p) => {
        p = +p.toFixed(view.precision);
        if (field === 'price') f.price = p;
        else if (field === 'slPrice') { f.slPrice = p; f.slMode = 'price'; }
        else if (field.startsWith('tp')) { f.tpPrices[+field.slice(2)] = p; f.tpMode = 'price'; }
        render();
      });
    };
    const submit = async () => {
      const acc = accById(f.accountId); if (!acc) return;
      const r = preview();
      if (f.type !== 'market' && !f.price) { toast(tr('price') + '?', 'error'); return; }
      if (f.lotMode === 'risk') {
        if (!r.sl) { toast(tr('riskNeedsSl'), 'error'); return; }
        try { f.amount = await lotFromRisk(view, f, r.ref, r.sl); } catch (e) { toast(e.message, 'error'); return; }
      }
      if (!(f.amount > 0)) { toast(tr('amount') + '?', 'error'); return; }
      f.trailing = f.trailingOn ? f.trailingPoints * point(view) : 0;
      const msg = `${tr(f.side).toUpperCase()} ${f.amount} ${brokerSym(view)} — ${tr(f.type)}${f.price ? ' @ ' + f.price : ''}\nSL: ${r.sl ? fmtPrice(r.sl, view.precision) : '—'}\nTP: ${f.targets.length ? f.targets.map((x) => fmtPrice(x, view.precision)).join(' / ') : '—'}${f.trailing ? '\nTrailing: ' + f.trailingPoints + ' pts' : ''}\n${tr('account')}: ${acc.label}`;
      if (TDS.settings.get().confirmOrders && !(await confirmBox(msg, { title: tr('confirmOrderTitle') }))) return;
      store.set('orderForm', { lotMode: f.lotMode, riskPct: f.riskPct, slMode: f.slMode, slPoints: f.slPoints, tpMode: f.tpMode, tpCount: f.tpCount, rr: f.rr, fibLevels: f.fibLevels, fibLookback: f.fibLookback, trailingPoints: f.trailingPoints });
      try { await placeFromForm(view, f); closeMenus(); }
      catch (e) { notify('error', tr('orderFail'), e.message); }
    };
    render();
  }
  function resolveSL(view, f, ref) {
    if (f.slMode === 'none' || !ref) return null;
    if (f.slMode === 'price') return f.slPrice || null;
    const d = (f.slPoints || 0) * point(view); if (!d) return null;
    return f.side === 'buy' ? ref - d : ref + d;
  }
  async function lotFromRisk(view, f, ref, sl) {
    const acc = accById(f.accountId);
    const a = await ipc(api.broker.account(f.accountId));
    const balance = a.kind === 'spot' ? (a.assets.find((x) => /USDT|USD/.test(x.asset)) || {}).free : a.equity || a.balance;
    if (!(balance > 0)) throw new Error(tr('balance') + '?');
    const riskMoney = balance * (f.riskPct / 100);
    const dist = Math.abs(ref - sl);
    const info = await symInfo(view, f.accountId);
    let lots;
    if (acc.type === 'mt5' && info.tick_value && info.tick_size) lots = riskMoney / ((dist / info.tick_size) * info.tick_value);
    else lots = riskMoney / dist; // units (OANDA / spot)
    lots = roundStep(lots, info.vol_step || (acc.type === 'mt5' ? 0.01 : 0));
    if (info.vol_min && lots < info.vol_min) lots = info.vol_min;
    return lots;
  }

  // ---------- edit an existing position / order ----------
  function editMenu(view, item, kind) {
    closeMenus();
    const accId = view.state.accountId; const acc = accById(accId);
    const wrap = h('div.order-menu'); view.el.append(wrap); view._orderMenu = wrap;
    const f = { sl: item.sl || null, tp: item.tp || null, price: item.price || null, trailingPoints: store.get('orderForm', {}).trailingPoints || 200, trailingOn: false, closePct: 100 };
    const num = (key) => { const el = h('input.inp.sm', { type: 'number', step: 'any', value: f[key] ?? '' }); el.addEventListener('input', () => { f[key] = el.value === '' ? null : +el.value; pv(); }); return el; };
    const pv = () => {
      const lines = [];
      if (f.sl) lines.push({ id: 'e-sl', kind: 'sl', price: f.sl, color: '#f23645', label: 'SL →', draggable: true, onDrag: (p) => { f.sl = +p.toFixed(view.precision); render(); } });
      if (f.tp) lines.push({ id: 'e-tp', kind: 'tp', price: f.tp, color: '#089981', label: 'TP →', draggable: true, onDrag: (p) => { f.tp = +p.toFixed(view.precision); render(); } });
      if (kind === 'order' && f.price) lines.push({ id: 'e-pr', kind: 'order', price: f.price, color: '#ff9800', label: tr('price') + ' →', draggable: true, onDrag: (p) => { f.price = +p.toFixed(view.precision); render(); } });
      view.draw.extra.previewLines = lines; view.draw.render();
    };
    const row = (l, ...c) => h('label.row.sm', null, h('span', null, l), ...c);
    const render = () => {
      wrap.textContent = '';
      wrap.append(...[
        h('div.om-head', null, h('b', null, `${kind === 'order' ? tr('editOrder') : tr('editPosition')} #${item.id}`), h('span.flex'), h('button.icon-btn.sm', { onclick: closeMenus }, '✕')),
        h('div.muted.small', null, `${item.side.toUpperCase()} ${item.amount} ${item.symbol} @ ${fmtPrice(item.price, view.precision)}${item.pl != null ? '   P/L ' + item.pl.toFixed(2) : ''}`),
        kind === 'order' ? row(tr('price'), num('price'), h('button.btn.sm', { onclick: () => view.draw.pickPrice((p) => { f.price = +p.toFixed(view.precision); render(); }) }, '📍')) : null,
        row(tr('sl'), num('sl'), h('button.btn.sm', { onclick: () => view.draw.pickPrice((p) => { f.sl = +p.toFixed(view.precision); render(); }) }, '📍')),
        row(tr('tp'), num('tp'), h('button.btn.sm', { onclick: () => view.draw.pickPrice((p) => { f.tp = +p.toFixed(view.precision); render(); }) }, '📍')),
        kind === 'position' && acc && acc.type !== 'ccxt' ? h('label.row.sm', null, h('span', null, tr('trailing')), (() => { const c = h('input', { type: 'checkbox', checked: f.trailingOn }); c.addEventListener('change', () => { f.trailingOn = c.checked; render(); }); return c; })(), f.trailingOn ? (() => { const el = h('input.inp.sm', { type: 'number', value: f.trailingPoints }); el.addEventListener('input', () => { f.trailingPoints = +el.value; }); return el; })() : null) : null,
        h('div.om-actions', null,
          h('button.btn.primary.block', { onclick: save }, tr('save')),
          kind === 'position' ? h('button.btn.danger', { onclick: () => closePos(100) }, tr('closePos')) : h('button.btn.danger', { onclick: cancel }, tr('cancelOrder'))),
        kind === 'position' ? h('div.om-actions', null, h('button.btn.sm', { onclick: () => closePos(50) }, tr('close50')), h('button.btn.sm', { onclick: breakeven }, tr('breakeven'))) : null,
      ].filter((x) => x != null));
      pv();
    };
    const save = async () => {
      try {
        await ipc(api.broker.modify(accId, item.id, f.sl || null, f.tp || null, kind === 'order' ? f.price : undefined));
        if (f.trailingOn) await ipc(api.broker.trailing(accId, item.id, f.trailingPoints * point(view)));
        notify('info', tr('modified') + ' #' + item.id, `SL ${f.sl ? fmtPrice(f.sl, view.precision) : '—'} · TP ${f.tp ? fmtPrice(f.tp, view.precision) : '—'}${f.trailingOn ? ' · trailing ' + f.trailingPoints + ' pts' : ''}`);
        closeMenus(); TDS.tradePanel.poll(true);
      } catch (e) { notify('error', tr('error'), e.message); }
    };
    const closePos = async (pct) => {
      if (TDS.settings.get().confirmOrders && !(await confirmBox(`${tr('closePos')} ${pct}% — ${item.symbol} ${item.amount}?`))) return;
      try { await ipc(api.broker.close(accId, item.id, pct < 100 ? { volume: roundStep(item.amount * pct / 100, 0.01) } : {})); closeMenus(); TDS.tradePanel.poll(true); } catch (e) { notify('error', tr('error'), e.message); }
    };
    const cancel = async () => { try { await ipc(api.broker.cancel(accId, item.id, item.symbol)); closeMenus(); TDS.tradePanel.poll(true); } catch (e) { notify('error', tr('error'), e.message); } };
    const breakeven = () => { f.sl = item.price; render(); };
    render();
  }

  function closeMenus() {
    for (const v of (TDS.workspace && TDS.workspace.views) || []) {
      if (v._orderMenu) { v._orderMenu.remove(); v._orderMenu = null; }
      v.draw.extra.previewLines = []; v.draw.extra.fibPreview = null; v.draw.render();
    }
  }

  // ---------- the one-click bar on every chart ----------
  class TradeBar {
    constructor(view) {
      this.view = view;
      this.el = h('div.tbar');
      view.el.append(this.el);
      view.el.classList.add('has-tbar');
      this.render();
      this._timer = setInterval(() => this.tick(), 1000);
      view.on('state', () => this.render());
      view.on('loaded', () => this.render());
      TDS.i18n.onChange(() => this.render());
      TDS.trading.onChange(() => this.render());
      this._place();
      new ResizeObserver(() => this._place()).observe(view.el);
    }
    _place() {
      const rtl = document.documentElement.dir === 'rtl';
      let scaleW = 60;
      try { scaleW = this.view.chart.priceScale(this.view.settings.scalePos === 'left' ? 'left' : 'right').width(); } catch {}
      this.el.style.left = rtl ? '' : (this.view.settings.scalePos === 'left' ? scaleW + 8 : 8) + 'px';
      this.el.style.right = rtl ? (this.view.settings.scalePos === 'left' ? 8 : scaleW + 8) + 'px' : '';
      this.view.el.classList.toggle('tbar-left', !rtl);
    }
    get accId() { const a = accById(this.view.state.accountId); return a ? a.id : null; }
    render() {
      const acc = accById(this.view.state.accountId);
      const lot = store.get('lot.' + (acc ? acc.type : ''), acc && acc.type === 'oanda' ? 1000 : 0.01);
      this.el.textContent = '';
      this.sellPx = h('b', null, '—'); this.buyPx = h('b', null, '—'); this.spread = h('span.tb-spread', null, '');
      this.lot = h('input.tb-lot', { type: 'number', step: acc && acc.type === 'oanda' ? 1 : 0.01, min: 0, value: lot });
      this.lot.addEventListener('change', () => store.set('lot.' + (acc ? acc.type : ''), +this.lot.value));
      const step = (d) => { const s = acc && acc.type === 'oanda' ? 1000 : 0.01; this.lot.value = Math.max(0, +(+this.lot.value + d * s).toFixed(4)); store.set('lot.' + (acc ? acc.type : ''), +this.lot.value); };
      this.el.append(
        h('button.tb-side.sell', { onclick: () => this.market('sell'), title: tr('sell') + ' ' + tr('market') }, h('small', null, tr('sell').toUpperCase()), this.sellPx),
        h('div.tb-mid', null, h('div.tb-lotrow', null, h('button.tb-step', { onclick: () => step(-1) }, '−'), this.lot, h('button.tb-step', { onclick: () => step(1) }, '+')), this.spread),
        h('button.tb-side.buy', { onclick: () => this.market('buy'), title: tr('buy') + ' ' + tr('market') }, h('small', null, tr('buy').toUpperCase()), this.buyPx),
        h('button.tb-menu', { title: tr('newOrder'), onclick: () => (this.view._orderMenu ? closeMenus() : orderMenu(this.view, 'buy')) }, '▾'),
        h('span.tb-acc' + (acc ? '' : '.none'), { onclick: () => orderMenu(this.view, 'buy'), title: tr('account') }, acc ? acc.label : tr('selectAccount')));
      this.tick();
      if (acc) symInfo(this.view, acc.id).catch(() => {});
    }
    async tick() {
      const v = this.view; if (!v.bars.length) return;
      let q = null;
      try { q = this.accId ? await quote(v, this.accId) : null; } catch { q = null; }
      if (!q) { const b = lastBar(v); q = { bid: b.close, ask: b.close }; }
      v._quote = q;
      this.sellPx.textContent = fmtPrice(q.bid, v.precision);
      this.buyPx.textContent = fmtPrice(q.ask, v.precision);
      const sp = Math.round((q.ask - q.bid) / point(v));
      this.spread.textContent = sp > 0 ? sp + ' pts' : '';
    }
    async market(side) {
      const acc = accById(this.view.state.accountId);
      if (!acc) { orderMenu(this.view, side); return; }
      const amount = +this.lot.value;
      if (!(amount > 0)) { toast(tr('amount') + '?', 'error'); return; }
      const s = TDS.settings.get();
      if (!s.oneClick) {
        const box = h('label.row', null, h('input', { type: 'checkbox' }), h('span', null, tr('oneClickAsk')));
        const ok = await new Promise((res) => {
          let done = false;
          TDS.modal({ title: tr('confirmOrderTitle'), width: 420, body: h('div', null, h('div.pre', null, `${tr(side).toUpperCase()} ${amount} ${brokerSym(this.view)} — ${tr('market')}\n${tr('account')}: ${acc.label}`), box),
            buttons: [{ label: tr('cancel'), onClick: () => { done = true; res(false); } }, { label: tr(side), primary: true, onClick: () => { done = true; res(true); } }], onClose: () => { if (!done) res(false); } });
        });
        if (!ok) return;
        if (box.querySelector('input').checked) TDS.settings.set({ oneClick: true });
      }
      try { await placeFromForm(this.view, { accountId: acc.id, side, type: 'market', amount, targets: [], sl: null, trailing: 0 }); }
      catch (e) { notify('error', tr('orderFail'), e.message); }
    }
    destroy() { clearInterval(this._timer); }
  }

  TDS.TradeBar = TradeBar;
  TDS.orderMenu = orderMenu;
  TDS.editMenu = editMenu;
  TDS.closeOrderMenus = closeMenus;
})();
