'use strict';
// AI chat through the user's own Claude (Anthropic) or OpenAI key, stored in the vault.
// The key is read in the main process only and never sent to the renderer.
const DEFAULTS = { anthropic: 'claude-sonnet-5-5', openai: 'gpt-4o-mini' };
const MAX_TOKENS = 1500;

async function chat(vault, fetchFn, accId, messages, system) {
  const acc = vault._getAccount(accId);
  if (!acc || acc.type !== 'ai') throw new Error('AI_NO_ACCOUNT');
  const key = acc.secrets && acc.secrets.apiKey; if (!key) throw new Error('AI_NO_KEY');
  const provider = acc.provider === 'openai' ? 'openai' : 'anthropic';
  const model = acc.model || DEFAULTS[provider];
  const msgs = (Array.isArray(messages) ? messages : []).slice(-20)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 60000) }));
  if (!msgs.length) throw new Error('AI_EMPTY');
  const sys = String(system || '').slice(0, 30000);
  let r, j;
  if (provider === 'anthropic') {
    r = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: MAX_TOKENS, system: sys, messages: msgs }),
    });
    j = await r.json().catch(() => null);
    if (!r.ok) throw new Error('AI: ' + ((j && j.error && j.error.message) || 'HTTP ' + r.status));
    return { text: (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'), model, provider };
  }
  r = await fetchFn('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({ model, max_tokens: MAX_TOKENS, messages: [{ role: 'system', content: sys }, ...msgs] }),
  });
  j = await r.json().catch(() => null);
  if (!r.ok) throw new Error('AI: ' + ((j && j.error && j.error.message) || 'HTTP ' + r.status));
  return { text: (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '', model, provider };
}
module.exports = { chat, DEFAULTS };
