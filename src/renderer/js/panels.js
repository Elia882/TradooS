'use strict';
/* Right-rail panels: AI (analysis + chat), Object tree, Code studio, Scanner. */
(function () {
  const { h, t: tr, store, toast, ipc, fmtPrice } = TDS;
  const ar = () => TDS.i18n.lang === 'ar';
  const V = () => TDS.activeView;
  const head = (icon, title, ...extra) => h('div.rp-head', null, h('span.rp-ic', null, icon), h('span.rp-title', null, title), h('span.flex'), ...extra);
  const fmtVol = (v) => (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : String(Math.round(v || 0)));

  // ======================= AI: analysis + chat =======================
  function aiPanel(root) {
    let mode = store.get('aiMode', 'zone');
    const seg = h('div.rp-seg');
    const anaBox = h('div.ai-ana'), chatBox = h('div.ai-chat'), zoneBox = h('div.ai-zone');
    const zone = TDS.zone.renderPanel(zoneBox);
    const ana = TDS.analysis.renderPanel(anaBox);
    const chat = chatPanel(chatBox);
    const draw = () => {
      seg.textContent = '';
      for (const [k, l] of [['zone', tr('aiTabZone')], ['analysis', tr('aiTabAnalysis')], ['chat', tr('aiTabChat')]]) seg.append(h('button' + (mode === k ? '.on' : ''), { onclick: () => { mode = k; store.set('aiMode', k); draw(); } }, l));
      anaBox.style.display = mode === 'analysis' ? '' : 'none'; zoneBox.style.display = mode === 'zone' ? '' : 'none'; chatBox.style.display = mode === 'chat' ? '' : 'none';
      if (mode === 'chat') chat.focus();
    };
    root.append(seg, zoneBox, anaBox, chatBox); draw();
    TDS.i18n.onChange(draw);
    return { refresh: () => { ana.refresh(); zone.refresh(); draw(); }, ask: (text) => { mode = 'chat'; draw(); chat.ask(text); } };
  }

  const API_HELP = `TradooS script API (JavaScript, runs per full series):
indicator({ name, overlay: true|false })
input(name, default, {options:[...]}) -> value
plot(title, series, {color, width, type:'line'|'histogram'|'area'|'step', pane:'overlay'|'own'})
hist(title, series, {color}); hline(price, {color, title})
marker(i, {position:'aboveBar'|'belowBar', shape:'arrowUp'|'arrowDown'|'circle'|'square', color, text})
box(i1, top, i2, bottom, {color, border, text})
Series arrays: open high low close volume time (length n); bars[i] = {time, open, high, low, close, volume}
ta.sma ema wma hma rma rsi macd bb stoch atr vwap cci obv dmi supertrend ichimoku highest lowest stdev change crossover crossunder (all return arrays)`;

  function chartContext(view) {
    if (!view || !view.bars.length) return 'No chart loaded.';
    const { sym, ex } = TDS.data.parse(view.state.symbol);
    const bars = view.bars.slice(-160);
    const p = view.precision;
    const rows = bars.map((b) => [new Date(b.time * 1000).toISOString().slice(0, 16), +b.open.toFixed(p), +b.high.toFixed(p), +b.low.toFixed(p), +b.close.toFixed(p), Math.round(b.volume || 0)].join(','));
    const inds = view.indicatorColumns ? view.indicatorColumns().map((c) => `${c.name}: ${c.values[c.values.length - 1] == null ? '-' : (+c.values[c.values.length - 1]).toFixed(p)}`) : [];
    let local = '';
    try {
      const keep = view.draw.extra.analysis;
      const { results, overall } = TDS.analysis.run(view, TDS.analysis.modules.filter((m) => !m.pending).map((m) => m.id));
      view.draw.extra.analysis = keep; view.draw.render();
      local = `Local TradooS analysis: direction ${overall.dir > 0 ? 'UP' : overall.dir < 0 ? 'DOWN' : 'NEUTRAL'} (${overall.conf}%)` + (overall.rz ? `, reversal zone ${overall.rz.bottom.toFixed(p)}-${overall.rz.top.toFixed(p)}` : '') + '\n' + results.map((r) => `- ${r.m.name}: ${r.v.text}`).join('\n');
    } catch {}
    return `Symbol: ${sym} (${ex}) · timeframe ${view.state.interval} · times are UTC\nIndicators on chart: ${inds.join('; ') || 'none'}\n${local}\nLast ${bars.length} bars (time,open,high,low,close,volume):\n${rows.join('\n')}`;
  }

  function mdLite(text, onCode) {
    const box = h('div.msg-body');
    const parts = String(text).split(/```(\w+)?\n?([\s\S]*?)```/g);
    for (let i = 0; i < parts.length; i += 3) {
      const plain = parts[i];
      if (plain) for (const para of plain.split(/\n{2,}/)) {
        const p = h('p');
        para.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).forEach((seg) => {
          if (/^\*\*.+\*\*$/.test(seg)) p.append(h('b', null, seg.slice(2, -2)));
          else if (/^`.+`$/.test(seg)) p.append(h('code', null, seg.slice(1, -1)));
          else seg.split('\n').forEach((l, k) => { if (k) p.append(h('br')); p.append(l); });
        });
        box.append(p);
      }
      if (parts[i + 2] != null) {
        const code = parts[i + 2];
        const isInd = /indicator\s*\(/.test(code);
        box.append(h('div.msg-code', null, h('pre', null, code),
          h('div.msg-code-bar', null,
            h('button.btn.sm', { onclick: () => { navigator.clipboard.writeText(code); toast(tr('copied'), 'ok', 1000); } }, '⧉ ' + tr('copy')),
            isInd ? h('button.btn.sm', { onclick: () => onCode(code, 'edit') }, '✎ ' + tr('openInStudio')) : null,
            isInd ? h('button.btn.sm.primary', { onclick: () => onCode(code, 'run') }, '▶ ' + tr('addToChart')) : null)));
      }
    }
    return box;
  }

  function chatPanel(root) {
    const log = h('div.chat-log');
    const input = h('textarea.chat-in', { rows: 2, placeholder: tr('chatPlaceholder') });
    const accSel = h('select.inp.sm');
    const msgs = store.get('aiChat', []);
    let busy = false;
    const accs = () => (TDS.trading.accounts() || []).filter((a) => a.type === 'ai');
    const fillAcc = () => {
      const list = accs(); const cur = store.get('aiAcc', null); accSel.textContent = '';
      accSel.append(h('option', { value: '' }, '⚡ ' + tr('localAi')));
      for (const a of list) accSel.append(h('option', { value: a.id, selected: a.id === cur }, '✦ ' + a.label));
      if (!list.find((a) => a.id === cur)) accSel.value = list[0] ? list[0].id : '';
    };
    accSel.addEventListener('change', () => store.set('aiAcc', accSel.value));
    const onCode = async (code, how) => {
      const name = (code.match(/name\s*:\s*['"]([^'"]+)/) || [, 'AI indicator'])[1];
      const s = { id: 'u-' + Math.random().toString(36).slice(2, 10), name, code };
      if (how === 'edit') { TDS.ui.editor(V(), s); return; }
      const r = await TDS.indicators.runScript(code, V().bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })), {});
      if (r.error) { toast('⚠ ' + r.error, 'error', 6000); TDS.ui.editor(V(), s); return; }
      TDS.indicators.scripts.upsert(s); V().addIndicator({ kind: 'script', scriptId: s.id, values: {} }); toast('✓ ' + name, 'ok');
    };
    const paint = () => {
      log.textContent = '';
      if (!msgs.length) {
        log.append(h('div.chat-empty', null, h('div.chat-logo', null, '✦'), h('b', null, tr('chatHello')), h('div.muted.small', null, accs().length ? tr('chatHelpKey') : tr('chatHelpNoKey')),
          !accs().length ? h('button.btn.sm', { onclick: () => TDS.trading.addAccountDialog ? TDS.trading.addAccountDialog() : TDS.sidebar.open('accounts') }, '＋ ' + tr('addAiKey')) : null));
      }
      for (const m of msgs) log.append(h('div.msg.' + m.role, null, m.role === 'assistant' ? mdLite(m.content, onCode) : h('div.msg-body', null, m.content)));
      if (busy) log.append(h('div.msg.assistant', null, h('div.msg-body.typing', null, h('i'), h('i'), h('i'))));
      log.scrollTop = log.scrollHeight;
    };
    const localReply = (q) => {
      const v = V(); if (!v) return tr('noChart');
      if (/indicator|مؤشر|كود|code/i.test(q)) return tr('localIndicatorHint') + '\n\n```js\nindicator({ name: \'EMA cross\', overlay: true });\nconst f = input(\'Fast\', 9), s = input(\'Slow\', 21);\nconst a = ta.ema(close, f), b = ta.ema(close, s);\nplot(\'Fast\', a, { color: \'#f0b90b\' }); plot(\'Slow\', b, { color: \'#2962ff\' });\nfor (let i = 1; i < n; i++) { if (ta.crossover(a, b)[i]) marker(i, { position: \'belowBar\', shape: \'arrowUp\', color: \'#089981\' }); if (ta.crossunder(a, b)[i]) marker(i, { position: \'aboveBar\', shape: \'arrowDown\', color: \'#f23645\' }); }\n```';
      try {
        const { results, overall } = TDS.analysis.run(v, TDS.analysis.modules.filter((m) => !m.pending).map((m) => m.id));
        const p = v.precision; const sym = TDS.data.parse(v.state.symbol).sym;
        const dir = overall.dir > 0 ? tr('probUp') : overall.dir < 0 ? tr('probDown') : tr('probFlat');
        return `**${sym} · ${TDS.tfLabel(v.state.interval)}** — ${dir} (${overall.conf}%)\n` + (overall.rz ? `${tr('reversalZone')}: ${fmtPrice(overall.rz.bottom, p)} – ${fmtPrice(overall.rz.top, p)}\n` : '') + (overall.target != null ? `${tr('targets')}: ${fmtPrice(overall.target, p)}\n` : '') + '\n' + results.map((r) => `• ${ar() ? r.m.ar : r.m.name}: ${r.v.text}`).join('\n') + '\n\n' + tr('localAiNote');
      } catch (e) { return e.message; }
    };
    const send = async (text) => {
      text = (text || input.value).trim(); if (!text || busy) return;
      input.value = ''; msgs.push({ role: 'user', content: text }); busy = true; paint();
      let reply;
      try {
        if (!accSel.value) { await new Promise((r) => setTimeout(r, 250)); reply = localReply(text); }
        else {
          if (!TDS.trading.state().unlocked) throw new Error(tr('needVault'));
          const system = `You are TradooS AI, the assistant inside the TradooS charting & trading desktop app. Reply in the user's language (Arabic or English), concise and practical, using price levels from the data. You are not a financial advisor: give analysis, not instructions to trade, and mention risk briefly when giving direction. When the user asks for an indicator or script, answer with ONE \`\`\`js code block that uses only this API:\n${API_HELP}\n\nCurrent chart context:\n${chartContext(V())}`;
          const r = await ipc(window.tds.ai.chat(accSel.value, msgs.slice(-12), system));
          reply = r.text || '…';
        }
      } catch (e) { reply = '⚠ ' + (e.message || e); }
      busy = false; msgs.push({ role: 'assistant', content: reply }); store.set('aiChat', msgs.slice(-40)); paint();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    const chips = h('div.chat-chips', null, ...[tr('chipAnalyze'), tr('chipLevels'), tr('chipIndicator'), tr('chipRisk')].map((c) => h('button', { onclick: () => send(c) }, c)));
    root.append(
      h('div.chat-top', null, accSel, h('button.btn.sm', { title: tr('clearChat'), onclick: () => { msgs.length = 0; store.set('aiChat', []); paint(); } }, '🧹')),
      log, chips,
      h('div.chat-bar', null, input, h('button.chat-send', { onclick: () => send(), title: tr('send') }, '➤')));
    fillAcc(); paint();
    TDS.trading.onChange(() => { fillAcc(); paint(); });
    return { focus: () => { fillAcc(); setTimeout(() => input.focus(), 30); }, ask: (t) => { fillAcc(); send(t); } };
  }

  // ======================= Object tree =======================
  function objectTree(root) {
    const body = h('div.ot-body');
    root.append(head('⌗', tr('objectTree')), body);
    const icon = (k) => TDS.toolCatalog.iconEl(k);
    const btn = (ic, title, fn, on) => h('button.ot-btn' + (on ? '.on' : ''), { title, onclick: (e) => { e.stopPropagation(); fn(); } }, ic);
    const draw = () => {
      body.textContent = '';
      const v = V(); if (!v) return;
      const { sym, ex } = TDS.data.parse(v.state.symbol);
      body.append(h('div.ot-sec', null, tr('mainSeries')), h('div.ot-row', null, h('span.ot-ic', null, TDS.ui.typeIcon(v.state.type)), h('span.ot-name', null, `${sym} · ${TDS.tfLabel(v.state.interval)} · ${ex}`)));
      body.append(h('div.ot-sec', null, `${tr('indicators')} (${v.state.indicators.length})`, h('button.ot-add', { onclick: () => TDS.ui.indicatorsDialog(v), title: tr('addIndicator') }, '＋')));
      for (const inst of v.state.indicators) {
        body.append(h('div.ot-row' + (inst.hidden ? '.off' : '') + (v.selInd === inst.id ? '.sel' : ''), { onclick: () => v.selectIndicator && v.selectIndicator(inst.id) },
          h('span.ot-ic', null, 'ƒx'), h('span.ot-name', null, TDS.indName(inst)),
          btn('⚙', tr('settings'), () => TDS.ui.indicatorSettings(v, inst)),
          btn(inst.hidden ? '◌' : '◉', inst.hidden ? tr('show') : tr('hide'), () => v.updateIndicator(inst.id, { hidden: !inst.hidden })),
          btn('✕', tr('remove'), () => v.removeIndicator(inst.id))));
      }
      if (v.volSeries) body.append(h('div.ot-row', { onclick: () => v.selectVolume() }, h('span.ot-ic', null, '▮'), h('span.ot-name', null, 'Volume'), btn('✕', tr('remove'), () => { v.setVolume(false); draw(); })));
      else if (!v.state.indicators.some((i) => i.defId === 'volume')) body.append(h('div.ot-row.off', { onclick: () => { v.setVolume(true); draw(); } }, h('span.ot-ic', null, '▮'), h('span.ot-name', null, tr('showVolume'))));
      const d = v.draw;
      body.append(h('div.ot-sec', null, `${tr('drawings')} (${d.items.length})`,
        d.items.length ? h('button.ot-add', { title: tr('removeAllDrawings'), onclick: async () => { if (await TDS.confirmBox(tr('removeAllDrawings') + '?', { danger: true })) d.removeAll(); } }, '🗑') : null));
      if (!d.items.length) body.append(h('div.ot-empty', null, tr('noDrawings')));
      for (const it of [...d.items].reverse()) {
        const name = TDS.toolCatalog.nameOf(it.type) + (it.style && it.style.text ? ' — ' + it.style.text.slice(0, 18) : '');
        body.append(h('div.ot-row' + (it.hidden ? '.off' : '') + (d.sel === it.id ? '.sel' : ''), { onclick: () => { d.sel = it.id; d.render(); draw(); }, ondblclick: () => d.openSettings(it) },
          h('span.ot-ic', null, icon(it.type)), h('span.ot-name', null, name),
          btn(it.locked ? '🔒' : '🔓', tr('lockD'), () => { it.locked = !it.locked; d.save(); draw(); }, it.locked),
          btn(it.hidden ? '◌' : '◉', it.hidden ? tr('show') : tr('hide'), () => { it.hidden = !it.hidden; d.save(); d.render(); draw(); }),
          btn('✕', tr('remove'), () => d.removeItem(it.id))));
      }
    };
    TDS.bus.on('activeView', draw); TDS.bus.on('drawings:changed', draw); TDS.i18n.onChange(draw);
    return { refresh: draw };
  }

  // ======================= Code studio =======================
  function codeStudio(root) {
    const body = h('div.cs-body');
    root.append(head('{ }', tr('codeStudio'), h('button.btn.sm.primary', { onclick: () => TDS.ui.editor(V()) }, '＋ ' + tr('newIndicator'))), body);
    const draw = () => {
      body.textContent = '';
      body.append(h('div.cs-hero', null,
        h('div', null, h('b', null, tr('csTitle')), h('div.muted.small', null, tr('csSub'))),
        h('div.cs-hero-acts', null,
          h('button.btn.sm', { onclick: () => { TDS.sidebar.open('ai'); setTimeout(() => TDS.aiPanelApi && TDS.aiPanelApi.ask(tr('chipIndicator')), 150); } }, '✦ ' + tr('askAiToWrite')),
          h('button.btn.sm', { onclick: async () => { const txt = await ipc(window.tds.file.openText()); if (!txt) return; const name = (txt.match(/name\s*:\s*['"]([^'"]+)/) || [, 'Imported'])[1]; TDS.ui.editor(V(), { id: 'u-' + Math.random().toString(36).slice(2, 10), name, code: txt }); } }, '⇩ ' + tr('import')))));
      const list = TDS.indicators.scripts.list();
      const onChart = new Set((V() ? V().state.indicators : []).filter((i) => i.kind === 'script').map((i) => i.scriptId));
      body.append(h('div.ot-sec', null, `${tr('myScripts')} (${list.length})`));
      for (const s of list) {
        const lines = s.code.split('\n').length;
        body.append(h('div.cs-card' + (onChart.has(s.id) ? '.on' : ''), null,
          h('div.cs-top', null, h('span.cs-badge', null, /overlay\s*:\s*false/.test(s.code) ? 'PANE' : 'OVERLAY'), h('b.cs-name', null, s.name), h('span.flex'), h('span.muted.tiny', null, lines + ' ' + tr('linesN'))),
          h('div.cs-acts', null,
            h('button.btn.sm' + (onChart.has(s.id) ? '' : '.primary'), { onclick: () => { const v = V(); if (!v) return; if (onChart.has(s.id)) { v.state.indicators.filter((i) => i.scriptId === s.id).forEach((i) => v.removeIndicator(i.id)); } else v.addIndicator({ kind: 'script', scriptId: s.id, values: {} }); setTimeout(draw, 300); } }, onChart.has(s.id) ? '− ' + tr('removeFromChart') : '▶ ' + tr('addToChart')),
            h('button.btn.sm', { onclick: () => TDS.ui.editor(V(), s) }, '✎'),
            h('button.btn.sm', { title: tr('duplicate'), onclick: () => { TDS.indicators.scripts.upsert({ ...s, id: 'u-' + Math.random().toString(36).slice(2, 10), name: s.name + ' (copy)' }); draw(); } }, '⎘'),
            h('button.btn.sm', { title: tr('export'), onclick: () => ipc(window.tds.file.saveText(s.name.replace(/[\\/:*?"<>|]/g, '_') + '.txt', s.code)) }, '⇪'))));
      }
    };
    TDS.bus.on('activeView', draw); TDS.bus.on('scriptsChanged', draw); TDS.i18n.onChange(draw);
    return { refresh: draw };
  }

  // ======================= Scanner =======================
  function scanner(root) {
    let ex = store.get('scanEx', 'BINANCE'), preset = store.get('scanPreset', 'gainers'), q = '', quote = store.get('scanQuote', 'USDT');
    let tech = null; let techBusy = false; let techTf = store.get('scanTf', '1h');
    const body = h('div.sc-body'); const ctrl = h('div.sc-ctrl'); const tableBox = h('div.sc-table');
    root.append(head('◎', tr('scanner')), ctrl, tableBox);
    const PRESETS = [['gainers', tr('scGainers')], ['losers', tr('scLosers')], ['volume', tr('scVolume')], ['nearHigh', tr('scNearHigh')], ['nearLow', tr('scNearLow')], ['volatile', tr('scVolatile')], ['rsiLow', 'RSI < 30'], ['rsiHigh', 'RSI > 70']];
    const rows = () => {
      const out = [];
      for (const [k, t] of TDS.data.tickers) {
        if (!k.startsWith(ex + ':')) continue; const s = k.slice(ex.length + 1);
        if (quote && !s.endsWith(quote)) continue; if (q && !s.includes(q)) continue;
        if (!(t.last > 0) || !(t.vol > 0)) continue;
        const pos = t.high > t.low ? (t.last - t.low) / (t.high - t.low) : 0.5;
        out.push({ k, s, ...t, pos, range: t.low > 0 ? ((t.high - t.low) / t.low) * 100 : 0, rsi: tech && tech[k] });
      }
      const minVol = ex === 'BINANCE' ? 200000 : 100000;
      const liquid = out.filter((r) => r.vol >= minVol);
      const by = (f, d = -1) => (a, b) => d * (f(a) - f(b));
      switch (preset) {
        case 'gainers': return liquid.sort(by((r) => r.chgp));
        case 'losers': return liquid.sort(by((r) => r.chgp, 1));
        case 'volume': return out.sort(by((r) => r.vol));
        case 'nearHigh': return liquid.filter((r) => r.pos > 0.9).sort(by((r) => r.pos));
        case 'nearLow': return liquid.filter((r) => r.pos < 0.1).sort(by((r) => r.pos, 1));
        case 'volatile': return liquid.sort(by((r) => r.range));
        case 'rsiLow': return out.filter((r) => r.rsi != null && r.rsi < 30).sort(by((r) => r.rsi, 1));
        case 'rsiHigh': return out.filter((r) => r.rsi != null && r.rsi > 70).sort(by((r) => r.rsi));
      }
      return out;
    };
    const runTech = async () => {
      if (techBusy) return; techBusy = true; tech = tech || {}; paintTable();
      const ta = TDS.ta; const list = [...TDS.data.tickers].filter(([k]) => k.startsWith(ex + ':') && k.endsWith(quote)).sort((a, b) => b[1].vol - a[1].vol).slice(0, 80).map(([k]) => k);
      let i = 0; let done = 0;
      const worker = async () => { while (i < list.length) { const k = list[i++]; try { const bars = await TDS.data.history(k, techTf, { count: 120 }); const r = ta.rsi(bars.map((b) => b.close), 14); tech[k] = r[r.length - 1]; } catch {} done++; if (done % 8 === 0) paintTable(); } };
      await Promise.all([1, 2, 3, 4, 5].map(worker));
      techBusy = false; paintTable(); toast(`RSI ${techTf}: ${done}/${list.length}`, 'ok', 1500);
    };
    const paintCtrl = () => {
      ctrl.textContent = '';
      const search = h('input.inp.sm', { placeholder: tr('search'), value: q }); search.addEventListener('input', () => { q = search.value.toUpperCase().trim(); paintTable(); });
      const tf = h('select.inp.sm', null, ...['15m', '1h', '4h', '1D'].map((x) => h('option', { value: x, selected: x === techTf }, x))); tf.addEventListener('change', () => { techTf = tf.value; store.set('scanTf', techTf); tech = null; paintTable(); });
      ctrl.append(...[
        h('div.sc-row', null,
          h('div.rp-seg.sm', null, ...['BINANCE', 'OKX'].map((x) => h('button' + (ex === x ? '.on' : ''), { onclick: () => { ex = x; store.set('scanEx', x); tech = null; paintCtrl(); paintTable(); } }, x))),
          h('div.rp-seg.sm', null, ...['USDT', 'USDC', 'BTC'].map((x) => h('button' + (quote === x ? '.on' : ''), { onclick: () => { quote = x; store.set('scanQuote', x); paintCtrl(); paintTable(); } }, x))),
          search),
        h('div.sc-chips', null, ...PRESETS.map(([k, l]) => h('button' + (preset === k ? '.on' : ''), { onclick: () => { preset = k; store.set('scanPreset', k); paintCtrl(); paintTable(); if (/^rsi/.test(k) && !tech) runTech(); } }, l))),
        /^rsi/.test(preset) || tech ? h('div.sc-row', null, h('span.muted.small', null, 'RSI(14)'), tf, h('button.btn.sm', { onclick: () => { tech = null; runTech(); } }, techBusy ? '…' : '↻ ' + tr('scanNow'))) : null].filter(Boolean));
    };
    const paintTable = () => {
      if (root.offsetParent === null) return;
      const list = rows().slice(0, 150);
      tableBox.textContent = '';
      tableBox.append(h('div.sc-th', null, h('span', null, tr('symbol')), h('span', null, tr('price')), h('span', null, '24h %'), h('span', null, tr('scRange')), h('span', null, tech ? 'RSI' : 'Vol')));
      if (!list.length) tableBox.append(h('div.ot-empty', null, techBusy ? tr('loading') : tr('noResults')));
      for (const r of list) {
        const up = r.chgp >= 0;
        tableBox.append(h('div.sc-tr', { onclick: () => { if (V()) { V().setSymbol(r.k); TDS.bus.emit('symbolPicked', r.k); } } },
          h('span.sc-sym', null, r.s.replace(new RegExp(quote + '$'), ''), h('i', null, '/' + quote)),
          h('span.sc-num', null, fmtPrice(r.last, r.last < 1 ? 6 : r.last < 100 ? 4 : 2)),
          h('span.sc-chg.' + (up ? 'up' : 'down'), null, (up ? '+' : '') + r.chgp.toFixed(2) + '%'),
          h('span.sc-range', { title: `L ${r.low} · H ${r.high}` }, h('span.sc-bar', null, h('i', { style: { insetInlineStart: (r.pos * 100).toFixed(1) + '%' } }))),
          h('span.sc-num.muted', null, tech ? (r.rsi != null ? h('b.' + (r.rsi < 30 ? 'up' : r.rsi > 70 ? 'down' : 'muted'), null, r.rsi.toFixed(1)) : '·') : fmtVol(r.vol))));
      }
    };
    let t = null;
    TDS.data.onTickers(() => { if (t) return; t = setTimeout(() => { t = null; paintTable(); }, 1200); });
    TDS.i18n.onChange(() => { paintCtrl(); paintTable(); });
    paintCtrl();
    return { refresh: () => { TDS.data.startTickers(); paintCtrl(); paintTable(); } };
  }

  TDS.panels = { aiPanel, objectTree, codeStudio, scanner };
})();
