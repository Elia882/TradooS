'use strict';
/* News from public Telegram channels (t.me/s/<name>, no bot or login needed):
   - polls each channel, detects new posts
   - finds the currencies / pairs mentioned, impact and a simple sentiment (Arabic + English keywords)
   - shows a countdown banner on the charts it concerns (default: N minutes after the post),
     a vertical line on the chart at news time, a sound, a desktop notification,
     and can forward to the user's own Telegram. */
(function () {
  const { h, t: tr, store, toast, ipc } = TDS;
  const DEF = { poll: 20, minutes: 5, countdownAll: true, chartMode: 'relevant', sound: true, forwardTg: false };
  const cfg = () => ({ ...DEF, ...store.get('newsSettings', {}) });
  const channels = () => store.get('newsChannels', []);
  let posts = store.get('newsPosts', []);
  const status = {}; // per channel: {ok, at, err}
  const em = new TDS.Emitter();

  // ---------- text analysis ----------
  const CCY = {
    USD: /\bUSD\b|دولار|الفيدرالي|الفدرالي|\bFED\b|FOMC|\bNFP\b|\bADP\b|باول|Powell|الوظائف غير الزراعية|Non-?Farm|U\.?S\.? /i,
    EUR: /\bEUR\b|يورو|اليورو|\bECB\b|لاغارد|Lagarde|المركزي الأوروبي|منطقة اليورو|Euro ?zone/i,
    GBP: /\bGBP\b|استرليني|الإسترليني|الاسترليني|\bBOE\b|بنك إنجلترا|بنك انجلترا|Sterling|\bUK\b/i,
    JPY: /\bJPY\b|الين|\bBOJ\b|بنك اليابان|Japan/i,
    CHF: /\bCHF\b|الفرنك|\bSNB\b|Swiss/i,
    CAD: /\bCAD\b|الكندي|\bBOC\b|Canada/i,
    AUD: /\bAUD\b|الأسترالي|الاسترالي|\bRBA\b|Australia/i,
    NZD: /\bNZD\b|النيوزلندي|النيوزيلندي|\bRBNZ\b|New Zealand/i,
    XAU: /\bXAU|\bGOLD\b|ذهب|الذهب/i,
    XAG: /\bXAG|\bSILVER\b|الفضة/i,
    OIL: /\bWTI\b|\bOIL\b|النفط|برنت|Brent|\bOPEC\b|أوبك/i,
    BTC: /\bBTC\b|بيتكوين|بتكوين|Bitcoin|\bCRYPTO\b|الكريبتو|العملات الرقمية/i,
    IDX: /NASDAQ|ناسداك|\bUS30\b|داو جونز|Dow Jones|S&P|SPX|\bDAX\b/i,
  };
  const PAIR_RE = /\b(EUR|GBP|USD|JPY|CHF|CAD|AUD|NZD|XAU|XAG)\s*[\/\-]?\s*(EUR|GBP|USD|JPY|CHF|CAD|AUD|NZD)\b/gi;
  const UP = /ارتفاع|صعود|يرتفع|إيجابي|ايجابي|أعلى من المتوقع|اعلى من المتوقع|أفضل من المتوقع|شراء|قوة|تشديد|رفع الفائدة|bullish|\bbuy\b|\blong\b|hawkish|\bbeat\b|better than expected|higher than expected|strong|rises?|surge|rally|🟢|📈|⬆/i;
  const DOWN = /انخفاض|هبوط|ينخفض|سلبي|أقل من المتوقع|اقل من المتوقع|أسوأ من المتوقع|بيع|ضعف|تيسير|خفض الفائدة|bearish|\bsell\b|\bshort\b|dovish|\bmiss\b|worse than expected|lower than expected|weak|falls?|drop|plunge|🔴|📉|⬇/i;
  const HIGH = /عاجل|هام|مهم جدا|قوي|🔴|🚨|high impact|\bNFP\b|\bCPI\b|FOMC|الفائدة|interest rate|Non-?Farm|التضخم|inflation|\bGDP\b|الناتج المحلي|البطالة|unemployment|باول|Powell/i;
  const MED = /🟠|متوسط|medium|PMI|مبيعات التجزئة|retail sales|ISM|ADP/i;
  function analyse(text) {
    const ccys = Object.keys(CCY).filter((k) => CCY[k].test(text));
    const pairs = [...new Set([...text.toUpperCase().matchAll(PAIR_RE)].map((m) => m[1] + m[2]))];
    for (const p of pairs) for (const c of [p.slice(0, 3), p.slice(3)]) if (!ccys.includes(c)) ccys.push(c);
    const u = (text.match(new RegExp(UP.source, 'gi')) || []).length, d = (text.match(new RegExp(DOWN.source, 'gi')) || []).length;
    const sentiment = u > d ? 1 : d > u ? -1 : 0;
    const impact = HIGH.test(text) ? 'high' : MED.test(text) ? 'medium' : 'low';
    // explicit "in N minutes" / "بعد N دقائق"
    let mins = null; const m = text.match(/(?:بعد|خلال|in|within)\s*(\d{1,3})\s*(?:دقائق|دقيقة|د\b|min|mins|minutes)/i) || text.match(/(\d{1,3})\s*(?:دقائق|دقيقة|minutes|mins)\s*(?:على|until|to|قبل)/i);
    if (m) mins = Math.min(240, +m[1]);
    return { ccys, pairs, sentiment, impact, mins };
  }
  function relevantTo(post, symbol, strict) {
    let sym = TDS.data.parse(symbol).sym.toUpperCase();
    const map = { PAXGUSDT: 'XAU', XAUTUSDT: 'XAU', GOLD: 'XAU', 'XAUUSD=X': 'XAU', 'GC=F': 'XAU', 'MGC=F': 'XAU', GLD: 'XAU', 'XAGUSD=X': 'XAG', 'SI=F': 'XAG' };
    if (map[sym]) sym = map[sym] === 'XAU' ? 'XAUUSD' : 'XAGUSD';
    if (post.pairs.includes(sym)) return true;
    // strict: only news about the asset itself (gold chart → gold news, not every USD headline)
    const parts = strict ? [sym.slice(0, 3)] : [sym.slice(0, 3), sym.slice(3, 6)];
    if (/BTC|ETH|USDT$/.test(sym) && post.ccys.includes('BTC')) return true;
    if (/US30|NAS|SPX|GER|DJI|NDX/.test(sym) && post.ccys.includes('IDX')) return true;
    return post.ccys.some((c) => parts.includes(c));
  }

  // ---------- fetch & parse ----------
  function textOf(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
    return c.textContent.replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }
  function parse(html, name) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const title = (doc.querySelector('.tgme_channel_info_header_title') || doc.querySelector('meta[property="og:title"]') || {});
    const chTitle = title.textContent || title.content || name;
    const out = [];
    for (const m of doc.querySelectorAll('.tgme_widget_message[data-post]')) {
      const key = m.getAttribute('data-post'); const id = +key.split('/')[1];
      const tEl = m.querySelector('.tgme_widget_message_text'); const time = m.querySelector('time[datetime]');
      const text = tEl ? textOf(tEl) : '';
      if (!text) continue;
      out.push({ key, ch: name, chTitle: chTitle.trim(), id, text, ts: time ? Date.parse(time.getAttribute('datetime')) : Date.now(), link: 'https://t.me/' + key });
    }
    return { title: chTitle.trim(), posts: out };
  }
  async function pollChannel(c) {
    try {
      const html = await ipc(window.tds.news.tgChannel(c.name));
      const { title, posts: got } = parse(html, c.name);
      status[c.name] = { ok: true, at: Date.now(), count: got.length };
      if (title && title !== c.title) { const all = channels(); const x = all.find((q) => q.name === c.name); if (x) { x.title = title; store.set('newsChannels', all); } }
      const lastKey = 'newsLast.' + c.name; const last = store.get(lastKey, null);
      const fresh = got.filter((p) => last == null || p.id > last);
      if (got.length) store.set(lastKey, Math.max(last || 0, ...got.map((p) => p.id)));
      const S = cfg();
      for (const p of fresh) {
        if (posts.some((q) => q.key === p.key)) continue;
        Object.assign(p, analyse(p.text));
        const mins = p.mins != null ? p.mins : S.countdownAll ? S.minutes : null;
        p.at = mins != null ? p.ts + mins * 60000 : null; // expected news time
        posts.unshift(p);
        // first sync of a channel: don't spam old posts, but keep the ones whose countdown is still running
        if (last == null && !(p.at && p.at > Date.now())) continue;
        announce(p);
      }
      posts = posts.sort((a, b) => b.ts - a.ts).slice(0, 300); store.set('newsPosts', posts);
      if (fresh.length) em.emit('change');
    } catch (e) { status[c.name] = { ok: false, at: Date.now(), err: e.message }; em.emit('change'); }
  }
  let pollTimer = null;
  function startPolling() {
    clearInterval(pollTimer);
    const run = () => { for (const c of channels()) if (c.on !== false) pollChannel(c); };
    run(); pollTimer = setInterval(run, Math.max(10, cfg().poll) * 1000);
  }

  // ---------- alerts ----------
  function announce(p) {
    const S = cfg();
    const short = p.text.replace(/\s+/g, ' ').slice(0, 140);
    toast(`📰 ${p.chTitle}: ${short}`, p.impact === 'high' ? 'warn' : 'info', 8000);
    if (S.sound) { TDS.beep(p.impact === 'high' ? 1046 : 880, 180); setTimeout(() => TDS.beep(1318, 160), 230); }
    try { new Notification('TradooS — ' + p.chTitle, { body: short, icon: 'img/logo.png' }); } catch {}
    if (S.forwardTg && TDS.telegram) TDS.telegram.send(`📰 ${p.chTitle}\n${p.text.slice(0, 1500)}\n${p.link}`, 'alert');
    paintBanners();
  }

  // ---------- chart banners & lines ----------
  const fmtCd = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function bannerPostFor(v) {
    const mode = cfg().chartMode; if (mode === 'off') return null;
    const now = Date.now();
    return posts.find((p) => p.at && now < p.at + 120000 && now - p.ts < 3 * 3600e3 && !p.dismissed && (mode === 'all' || relevantTo(p, v.state.symbol, mode === 'symbol'))) || null;
  }
  function paintBanners() {
    for (const v of (TDS.workspace && TDS.workspace.views) || []) {
      const p = bannerPostFor(v);
      if (!p) { if (v._newsBanner) { v._newsBanner.remove(); v._newsBanner = null; } continue; }
      let b = v._newsBanner;
      if (!b || b.dataset.key !== p.key) {
        if (b) b.remove();
        b = h('div.news-banner.' + p.impact, { dataset: { key: p.key } },
          h('span.nb-ic', null, '📰'),
          h('div.nb-body', { onclick: () => openPost(p) }, h('div.nb-ch', null, p.chTitle + (p.pairs.length ? ' · ' + p.pairs.join(', ') : p.ccys.length ? ' · ' + p.ccys.join(', ') : '')), h('div.nb-txt', { dir: 'auto' }, p.text.replace(/\s+/g, ' ').slice(0, 160))),
          h('div.nb-cd'),
          h('button.nb-x', { title: tr('close'), onclick: (e) => { e.stopPropagation(); p.dismissed = true; store.set('newsPosts', posts); paintBanners(); } }, '✕'));
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        v.el.append(b); v._newsBanner = b;
      }
      const left = p.at - Date.now();
      const cd = b.querySelector('.nb-cd');
      cd.textContent = left > 0 ? '⏱ ' + fmtCd(left) : '● ' + tr('newsNow');
      b.classList.toggle('now', left <= 0);
      if (left <= 0 && !p.fired) { p.fired = true; if (cfg().sound) { TDS.beep(1318, 200); setTimeout(() => TDS.beep(1568, 260), 260); } }
    }
  }
  // vertical line at the expected news time on matching charts
  const proto = TDS.DrawingLayer.prototype; const r0 = proto._render;
  proto._render = function () {
    r0.call(this);
    try {
      if (cfg().chartMode === 'off' || !posts.length) return;
      const v = this.view; const g = this.geom(); const ctx = this.ctx;
      ctx.save(); ctx.beginPath(); ctx.rect(g.left, 0, g.width, g.height); ctx.clip();
      for (const p of posts) {
        if (!p.at || Date.now() - p.at > 24 * 3600e3) continue;
        if (cfg().chartMode !== 'all' && !relevantTo(p, v.state.symbol, cfg().chartMode === 'symbol')) continue;
        const x = this.tToX(Math.floor(p.at / 1000)); if (x == null || x < g.left || x > g.left + g.width) continue;
        const col = p.impact === 'high' ? '#f23645' : p.impact === 'medium' ? '#ff9800' : '#d4af37';
        ctx.globalAlpha = 1; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, g.height - 12, 9, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(p.sentiment > 0 ? '▲' : p.sentiment < 0 ? '▼' : 'N', x, g.height - 8.5);
      }
      ctx.restore();
    } catch {}
  };

  // ---------- panel ----------
  function openPost(p) {
    TDS.modal({ title: '📰 ' + p.chTitle, width: 520, body: h('div.news-full', null,
      h('div.muted.small', null, new Date(p.ts).toLocaleString() + (p.at ? ' · ' + tr('newsAt') + ' ' + new Date(p.at).toLocaleTimeString() : '')),
      h('div.news-badges', null, ...badges(p)), h('div.news-text', { dir: 'auto' }, p.text)),
    buttons: [{ label: '↗ Telegram', onClick: () => { ipc(window.tds.news.open(p.link)); return false; } }, { label: tr('close'), primary: true }] });
  }
  function badges(p) {
    const out = [h('span.nbadge.' + p.impact, null, p.impact === 'high' ? tr('impactHigh') : p.impact === 'medium' ? tr('impactMed') : tr('impactLow'))];
    out.push(h('span.nbadge.' + (p.sentiment > 0 ? 'pos' : p.sentiment < 0 ? 'neg' : 'neu'), null, p.sentiment > 0 ? '▲ ' + tr('positive') : p.sentiment < 0 ? '▼ ' + tr('negative') : '◆ ' + tr('neutral')));
    for (const x of (p.pairs.length ? p.pairs : p.ccys).slice(0, 6)) out.push(h('span.nbadge.sym', { title: tr('openChart'), onclick: (e) => { e.stopPropagation(); const s = /^[A-Z]{6}$/.test(x) ? 'FX:' + x : x === 'XAU' ? 'FX:XAUUSD' : x === 'BTC' ? 'BINANCE:BTCUSDT' : null; if (s && TDS.activeView) TDS.activeView.setSymbol(s); } }, x));
    return out;
  }
  function renderPanel(root) {
    let tab = 'feed';
    const body = h('div.news-body'); const seg = h('div.rp-seg');
    root.append(h('div.rp-head', null, h('span.rp-ic', null, '📰'), h('span.rp-title', null, tr('news'))), seg, body);
    const draw = () => {
      seg.textContent = '';
      for (const [k, l] of [['feed', tr('newsFeed')], ['channels', tr('newsChannels')]]) seg.append(h('button' + (tab === k ? '.on' : ''), { onclick: () => { tab = k; draw(); } }, l));
      body.textContent = '';
      if (tab === 'feed') {
        if (!channels().length) { body.append(h('div.chat-empty', null, h('div.chat-logo', null, '📰'), h('b', null, tr('newsEmpty')), h('div.muted.small', null, tr('newsHelp')), h('button.btn.sm.primary', { onclick: () => { tab = 'channels'; draw(); } }, '＋ ' + tr('addChannel')))); return; }
        if (!posts.length) body.append(h('div.ot-empty', null, tr('loading')));
        for (const p of posts.slice(0, 120)) {
          const left = p.at ? p.at - Date.now() : null;
          body.append(h('div.news-card.' + p.impact, { onclick: () => openPost(p) },
            h('div.nc-top', null, h('b', null, p.chTitle), h('span.flex'), left != null && left > -120000 && left < 3600e3 ? h('span.nc-cd' + (left <= 0 ? '.now' : ''), { dataset: { at: p.at } }, left > 0 ? '⏱ ' + fmtCd(left) : tr('newsNow')) : null, h('span.muted.tiny', null, ago(p.ts))),
            h('div.nc-txt', { dir: 'auto' }, p.text.length > 260 ? p.text.slice(0, 260) + '…' : p.text),
            h('div.news-badges', null, ...badges(p))));
        }
      } else {
        const S = cfg();
        const inp = h('input.inp', { placeholder: 't.me/channel  ·  @channel', spellcheck: false, dir: 'ltr' });
        const add = () => {
          const v = inp.value.trim(); const m = v.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?([A-Za-z0-9_]{4,64})\/?$/i) || v.match(/^@?([A-Za-z0-9_]{4,64})$/);
          if (!m) { toast(tr('TG_BAD_CHAT'), 'error'); return; }
          const all = channels(); if (!all.some((c) => c.name.toLowerCase() === m[1].toLowerCase())) all.push({ name: m[1], title: m[1], on: true });
          store.set('newsChannels', all); inp.value = ''; startPolling(); setTimeout(draw, 1500); draw();
        };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
        body.append(h('div.note', null, tr('newsHelp')), h('div.sc-row', null, inp, h('button.btn.sm.primary', { onclick: add }, '＋')));
        for (const c of channels()) {
          const st = status[c.name];
          const cb = h('input', { type: 'checkbox', checked: c.on !== false }); cb.addEventListener('change', () => { const all = channels(); all.find((x) => x.name === c.name).on = cb.checked; store.set('newsChannels', all); });
          body.append(h('div.tg-chat', null, cb, h('span', null, '📢'), h('div', null, h('b', null, c.title || c.name), h('div.muted.tiny', null, '@' + c.name + (st ? (st.ok ? ` · ✓ ${st.count} · ${ago(st.at)}` : ' · ⚠ ' + st.err) : ''))), h('span.flex'),
            h('button.btn.sm.danger', { onclick: () => { store.set('newsChannels', channels().filter((x) => x.name !== c.name)); posts = posts.filter((p) => p.ch !== c.name); store.set('newsPosts', posts); draw(); } }, '✕')));
        }
        const set = (k, v) => { store.set('newsSettings', { ...cfg(), [k]: v }); if (k === 'poll') startPolling(); paintBanners(); };
        const num = (k, label, min, max) => { const el = h('input.inp.sm.w-s', { type: 'number', min, max, value: S[k] }); el.addEventListener('change', () => set(k, Math.max(min, Math.min(max, +el.value || S[k])))); return h('label.is-row', null, h('span', null, label), el); };
        const chk = (k, label) => { const el = h('input', { type: 'checkbox', checked: !!S[k] }); el.addEventListener('change', () => set(k, el.checked)); return h('label.is-check', null, el, h('span', null, label)); };
        const mode = h('select.inp.sm', null, [['symbol', tr('newsSymbolOnly')], ['relevant', tr('newsRelevant')], ['all', tr('newsAll')], ['off', tr('off')]].map(([v, l]) => h('option', { value: v, selected: S.chartMode === v }, l))); mode.addEventListener('change', () => set('chartMode', mode.value));
        body.append(h('div.is-group', null, tr('settings')), h('div.is-grid', null,
          num('poll', tr('newsPoll'), 10, 300), num('minutes', tr('newsMinutes'), 0, 120), chk('countdownAll', tr('newsCountdownAll')),
          h('label.is-row', null, h('span', null, tr('newsOnChart')), mode), chk('sound', tr('soundOn')), chk('forwardTg', tr('newsForward'))));
      }
    };
    const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? tr('justNow') : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
    em.on('change', () => { if (root.offsetParent !== null) draw(); });
    TDS.i18n.onChange(draw);
    draw();
    return { refresh: draw, tick: () => { for (const el of root.querySelectorAll('.nc-cd[data-at]')) { const left = +el.dataset.at - Date.now(); el.textContent = left > 0 ? '⏱ ' + fmtCd(left) : tr('newsNow'); el.classList.toggle('now', left <= 0); } } };
  }

  let panelApi = null;
  setInterval(() => { paintBanners(); if (panelApi) panelApi.tick(); }, 1000);
  setTimeout(startPolling, 2500);
  TDS.news = { renderPanel: (root) => (panelApi = renderPanel(root)), analyse, parse, startPolling, posts: () => posts, onChange: (f) => em.on('change', f) };
})();
