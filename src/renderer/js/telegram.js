'use strict';
// Telegram alerts (renderer side). The bot token never comes back to this side: main only
// reports "saved ✓ …1234" and the bot's @name.
(function () {
  const { h, t: tr, toast, ipc } = TDS;
  const api = () => window.tds.tg;
  const errText = (e) => { const m = String(e && e.message || e); const k = m.replace(/^Error:\s*/, ''); const t = tr(k); return t && t !== k ? t : m; };

  let status = { hasToken: false, hint: '', bot: null };
  async function refresh() { try { status = await ipc(api().status()); } catch {} return status; }
  refresh();

  const chats = () => (TDS.settings.get().tgChats || []);
  const setChats = (list) => TDS.settings.set({ tgChats: list });

  async function send(text, kind = 'alert') {
    const s = TDS.settings.get();
    if (!status.hasToken || !chats().length) return;
    if (kind === 'alert' && !s.tgAlerts) return;
    if (kind === 'trade' && !s.tgTrades) return;
    try {
      const r = await ipc(api().send(chats().map((c) => c.id), text));
      if (r && r.errors && r.errors.length) TDS.toast('Telegram: ' + r.errors[0], 'error', 4000);
    } catch (e) { TDS.toast('Telegram: ' + errText(e), 'error', 4000); }
  }

  // UI block, used inside Chart settings → Telegram tab
  function render(pane) {
    const box = h('div.form.tg-form');
    pane.append(box);
    const draw = () => {
      box.textContent = '';
      const tokenRow = status.hasToken
        ? h('div.row', null, h('span', null, tr('tgToken')), h('span.row-inline', null, h('b.up', null, `✓ ${tr('tgTokenSet')} ${status.hint}`), status.bot ? h('span.muted', null, status.bot) : null,
            h('button.btn.sm.danger', { onclick: async () => { if (!(await TDS.confirmBox(tr('tgRemoveToken') + '?'))) return; status = await ipc(api().clear()); draw(); } }, '🗑')))
        : (() => {
            const inp = h('input.inp', { type: 'password', placeholder: '123456789:AA…', autocomplete: 'off', spellcheck: false });
            const save = async () => {
              const v = inp.value.trim(); inp.value = '';
              try { status = await ipc(api().setToken(v)); toast('✓ ' + (status.bot || ''), 'ok'); draw(); } catch (e) { toast(errText(e), 'error', 5000); }
            };
            inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
            return h('div.row', null, h('span', null, tr('tgToken')), h('span.row-inline', null, inp, h('button.btn.sm.primary', { onclick: save }, tr('tgSaveToken'))));
          })();

      const list = h('div.tg-chats');
      for (const c of chats()) {
        list.append(h('div.tg-chat', null, h('span', null, c.type === 'channel' ? '📢' : c.type === 'private' ? '👤' : '👥'), h('b', null, c.name || c.id), h('span.muted.small', null, c.username || c.id), h('span.flex'),
          h('button.btn.sm.danger', { onclick: () => { setChats(chats().filter((x) => x.id !== c.id)); draw(); } }, '✕')));
      }
      const add = h('input.inp', { placeholder: tr('tgAddChat'), spellcheck: false });
      const addChat = async () => {
        if (!add.value.trim()) return;
        try {
          const c = await ipc(api().resolve(add.value.trim()));
          if (!chats().some((x) => x.id === c.id)) setChats([...chats(), c]);
          add.value = ''; draw();
        } catch (e) { toast(errText(e), 'error', 6000); }
      };
      add.addEventListener('keydown', (e) => { if (e.key === 'Enter') addChat(); });
      const detect = async () => {
        try {
          const found = await ipc(api().detect());
          if (!found.length) { toast(tr('tgNone'), 'info', 4000); return; }
          TDS.menuAt(detBtn, found.map((c) => ({ label: `${c.name} ${c.username || ''} (${c.type})`, icon: c.type === 'channel' ? '📢' : c.type === 'private' ? '👤' : '👥', onClick: () => { if (!chats().some((x) => x.id === c.id)) setChats([...chats(), c]); draw(); } })));
        } catch (e) { toast(errText(e), 'error', 5000); }
      };
      const detBtn = h('button.btn.sm', { onclick: detect, disabled: !status.hasToken }, '🔎 ' + tr('tgDetect'));
      const s = TDS.settings.get();
      const chk = (k, label) => { const el = h('input', { type: 'checkbox', checked: !!s[k] }); el.addEventListener('change', () => TDS.settings.set({ [k]: el.checked })); return h('label.row', null, h('span', null, label), el); };

      box.append(
        h('div.note', null, tr('tgHelp')),
        tokenRow,
        h('div.sub', null, tr('tgChats')),
        list,
        h('div.row', null, add, h('button.btn.sm', { onclick: addChat, disabled: !status.hasToken }, '＋ ' + tr('tgAdd')), detBtn),
        chk('tgAlerts', tr('tgAlerts')), chk('tgTrades', tr('tgTrades')),
        h('button.btn.sm.primary', { disabled: !status.hasToken || !chats().length, onclick: async () => {
          try { const r = await ipc(api().send(chats().map((c) => c.id), '✅ TradooS — Telegram alerts are working / تنبيهات تيليجرام تعمل')); if (r.errors && r.errors.length) toast(r.errors[0], 'error', 6000); else toast(tr('tgSent'), 'ok'); } catch (e) { toast(errText(e), 'error', 5000); }
        } }, '📨 ' + tr('tgTest')));
    };
    refresh().then(draw); draw();
  }

  TDS.telegram = { send, render, refresh, get status() { return status; } };
})();
