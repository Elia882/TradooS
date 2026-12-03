'use strict';
(function () {
  const { h, store, uid, t: tr, toast, modal, fmtPrice, beep } = TDS;
  let alerts = store.get('alerts', []);
  const last = new Map(); // symbol -> last price
  const em = new TDS.Emitter();
  const save = () => { store.set('alerts', alerts); em.emit('change'); };

  function levelOf(a, nowSec) {
    if (a.line) { const [p1, p2] = a.line; if (p2.t === p1.t) return p1.p; return p1.p + ((p2.p - p1.p) * (nowSec - p1.t)) / (p2.t - p1.t); }
    return a.price;
  }
  function check(symbol, price) {
    const prev = last.get(symbol); last.set(symbol, price);
    if (prev == null) return;
    const now = Date.now() / 1000;
    for (const a of alerts) {
      if (!a.active || a.symbol !== symbol) continue;
      const L = levelOf(a, now);
      let hit = false;
      if (a.cond === 'cross') hit = (prev < L && price >= L) || (prev > L && price <= L);
      else if (a.cond === 'crossUp') hit = prev < L && price >= L;
      else if (a.cond === 'crossDown') hit = prev > L && price <= L;
      else if (a.cond === 'gt') hit = price > L && prev <= L;
      else if (a.cond === 'lt') hit = price < L && prev >= L;
      if (!hit) continue;
      a.triggeredAt = Date.now(); a.count = (a.count || 0) + 1;
      if (a.mode !== 'every') a.active = false;
      fire(a, price);
    }
    save();
  }
  function fire(a, price) {
    const { sym } = TDS.data.parse(a.symbol);
    const msg = `${sym}: ${a.message || condText(a.cond)} ${fmtPrice(levelOf(a, Date.now() / 1000))} — ${fmtPrice(price)}`;
    popup(sym, a, price);
    if (TDS.settings.get().sound) { beep(988, 160); setTimeout(() => beep(1318, 220), 180); }
    try { new Notification('TradooS — ' + tr('alertFired'), { body: msg, icon: 'img/logo.png' }); } catch {}
    if (a.tg !== false && TDS.telegram) TDS.telegram.send(`⏰ TradooS ${tr('alertFired')}\n${a.symbol} (${TDS.data.parse(a.symbol).sym})\n${a.message || condText(a.cond)} ${fmtPrice(levelOf(a, Date.now() / 1000))}\n${tr('price')}: ${fmtPrice(price)}\n${new Date().toLocaleString()}`, 'alert');
  }
  function popup(sym, a, price) {
    let box = document.getElementById('alert-pops');
    if (!box) { box = h('div#alert-pops'); document.body.append(box); }
    const el = h('div.alert-pop', null,
      h('div.ap-head', null, h('span', null, '⏰ ' + tr('alertFired')), h('span.flex'), h('button.tn-x', { onclick: () => el.remove() }, '✕')),
      h('div.ap-sym', null, sym), h('div', null, a.message || condText(a.cond), ' ', h('b', null, fmtPrice(levelOf(a, Date.now() / 1000)))),
      h('div.muted.small', null, tr('price') + ': ' + fmtPrice(price) + ' · ' + new Date().toLocaleTimeString()),
      h('button.btn.sm', { onclick: () => { el.remove(); const v = TDS.activeView; if (v) v.setSymbol(a.symbol); } }, '📈 ' + tr('openChart')));
    box.prepend(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 500); }, 30000);
  }
  function condText(c) { return { cross: tr('crossing'), crossUp: tr('crossUp'), crossDown: tr('crossDown'), gt: tr('greater'), lt: tr('less') }[c] || c; }

  TDS.bus.on('price', (sym, p) => check(sym, p));
  TDS.data.onTickers((keys) => {
    const syms = new Set(alerts.filter((a) => a.active).map((a) => a.symbol));
    for (const s of syms) { const t = TDS.data.tickers.get(s); if (t && t.last != null) check(s, t.last); }
  });

  function dialog(pre = {}) {
    const sym = h('input.inp', { value: pre.symbol || (TDS.activeView && TDS.activeView.state.symbol) || '' });
    const cond = h('select.inp', null, ['cross', 'crossUp', 'crossDown', 'gt', 'lt'].map((c) => h('option', { value: c, selected: c === (pre.cond || 'cross') }, condText(c))));
    const price = h('input.inp', { type: 'number', step: 'any', value: pre.price != null ? +(+pre.price).toPrecision(10) : '' });
    const msg = h('input.inp', { value: pre.message || '' });
    const mode = h('select.inp', null, h('option', { value: 'once' }, tr('once')), h('option', { value: 'every' }, tr('every')));
    const tg = h('input', { type: 'checkbox', checked: pre.tg !== false });
    const row = (l, c) => h('label.row', null, h('span', null, l), c);
    modal({
      title: tr('createAlert'), width: 420,
      body: h('div.form', null, row(tr('symbol'), sym), row(tr('condition'), cond), pre.line ? h('div.note', null, tr('trendline')) : row(tr('value'), price), row(tr('message'), msg), row('', mode), row('✈ ' + tr('sendTelegram') + (TDS.telegram && TDS.telegram.status.hasToken && (TDS.settings.get().tgChats || []).length ? '' : ' (' + tr('chartSettings') + ' → ' + tr('telegram') + ')'), tg)),
      buttons: [{ label: tr('cancel') }, {
        label: tr('create'), primary: true, onClick: () => {
          const s = TDS.watchlistUtil.normalize(sym.value); const p = +price.value;
          if (!s || (!pre.line && !isFinite(p))) { toast(tr('error'), 'error'); return false; }
          alerts.push({ id: uid(), symbol: s, cond: cond.value, price: pre.line ? null : p, line: pre.line || null, message: msg.value, mode: mode.value, tg: tg.checked, active: true, createdAt: Date.now() });
          save(); toast('⏰ ' + tr('createAlert') + ' ✓', 'ok');
          try { Notification.requestPermission(); } catch {}
        },
      }],
    });
  }
  function createFromDrawing(view, it) {
    if (it.type === 'trend') dialog({ symbol: view.state.symbol, line: [it.pts[0], it.pts[1]] });
    else dialog({ symbol: view.state.symbol, price: it.pts[0].p });
  }

  function renderPanel(root) {
    const draw = () => {
      root.textContent = '';
      root.append(h('div.panel-head', null, h('span', null, tr('alerts')), h('span.flex'), h('button.btn.sm.primary', { onclick: () => dialog() }, '＋ ' + tr('createAlert'))));
      if (!alerts.length) { root.append(h('div.empty', null, tr('noAlerts'))); return; }
      const list = h('div.alert-list');
      for (const a of alerts.slice().reverse()) {
        const { sym } = TDS.data.parse(a.symbol);
        list.append(h('div.alert-row' + (a.active ? '' : '.off'), null,
          h('div', null, h('b', null, sym), ' ', h('span.muted', null, condText(a.cond)), ' ', a.line ? '↗ ' + tr('trendline') : fmtPrice(a.price)),
          h('div.muted.small', null, a.message || '', a.triggeredAt ? ` · ${tr('triggered')} ${new Date(a.triggeredAt).toLocaleTimeString()}` : ''),
          h('div.alert-actions', null,
            h('button.btn.sm', { onclick: () => { a.active = !a.active; save(); } }, a.active ? '⏸' : '▶'),
            h('button.btn.sm.danger', { onclick: () => { alerts = alerts.filter((x) => x !== a); save(); } }, '🗑'))));
      }
      root.append(list);
    };
    em.on('change', draw); draw();
  }

  TDS.alerts = { dialog, createFromDrawing, renderPanel, list: () => alerts, onChange: (f) => em.on('change', f) };
})();
