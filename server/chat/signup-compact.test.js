// signup-compact (docs/designs/signup-compact.md): the SIGNUP_COMPACT switch travels in features only while sign-in is
// available and is left out otherwise (default wire shape unchanged); every sign-in code_sent carries resendS and ttlS
// (the banned-address answer too, so it stays indistinguishable); what is recorded as consent does not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setup, capturingMailer, fakeClock } from './testkit.js';
import { openStore } from './store.js';
import { createChat } from './index.js';
import { createHub } from '../core/hub.js';
import { testConfig, LOOK, FakeWS } from '../core/testkit.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const TODAY_KEYS = ['auth', 'chat', 'pm', 'stream'];
const flush = () => new Promise((r) => setImmediate(r));

// The real core hub with the chat module attached the way server/core/server.js does it, no socket server.
async function realHub(t, env) {
  const now = fakeClock();
  const hub = createHub(testConfig());
  const store = openStore({ file: ':memory:', now, env: {} });
  const chat = createChat(hub, env, { now, store, mailer: capturingMailer(), secret: randomBytes(32), cfg: { pollMs: 60000 } });
  hub.attachChat(chat);
  t.after(() => { chat.close(); store.close(); });
  let n = 0;
  const welcome = async () => {
    const ws = new FakeWS();
    hub.accept(ws, { ip: `198.51.100.${++n}`, origin: 'http://127.0.0.1:5173' });
    ws.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: 1, look: LOOK })), false);
    for (let i = 0; i < 5; i++) await flush();
    const w = ws.json().find((m) => m.t === 'welcome');
    assert.ok(w, 'welcome sent');
    return { ws, w };
  };
  return { hub, chat, store, welcome };
}

test('SIGNUP_COMPACT unset: the welcome features have exactly today\'s keys, no signupCompact', async (t) => {
  for (const env of [{ CHAT_ENABLED: '1', PM_ENABLED: '1' }, {}, { AUTH_ENABLED: '1' }, { CHAT_ENABLED: '1', SIGNUP_COMPACT: '0' }]) {
    const r = await realHub(t, env);
    const { w } = await r.welcome();
    assert.deepEqual(Object.keys(w.features).sort(), TODAY_KEYS, JSON.stringify(env));
    assert.equal('signupCompact' in r.chat.features(), false, JSON.stringify(env));
    assert.equal(r.hub.auth.signupCompact, false);
  }
});

test('SIGNUP_COMPACT=1: advertised while sign-in is available (chat, or AUTH_ENABLED alone), left out when it is not', async (t) => {
  const on = await realHub(t, { CHAT_ENABLED: '1', SIGNUP_COMPACT: '1' });
  assert.equal((await on.welcome()).w.features.signupCompact, true);
  assert.equal(on.hub.auth.signupCompact, true);

  const authOnly = await realHub(t, { AUTH_ENABLED: '1', SIGNUP_COMPACT: '1' });
  const wa = (await authOnly.welcome()).w;
  assert.equal(wa.features.auth, true);
  assert.equal(wa.features.signupCompact, true);

  const off = await realHub(t, { SIGNUP_COMPACT: '1' });
  const wo = (await off.welcome()).w;
  assert.equal(wo.features.auth, false);
  assert.deepEqual(Object.keys(wo.features).sort(), TODAY_KEYS, 'chat, PMs and AUTH_ENABLED all off: not advertised');
});

test('SIGNUP_COMPACT=1: follows a runtime switch of chat, and is dropped (not kept from before) when sign-in goes away', async (t) => {
  const r = await realHub(t, { SIGNUP_COMPACT: '1' });
  const { ws } = await r.welcome();
  const featureFrames = () => ws.json().filter((m) => m.t === 'features');
  r.store.setSetting('chat_override', '1');
  r.chat._internals.poll();
  assert.equal(r.hub.features.signupCompact, true);
  assert.equal(featureFrames().at(-1).signupCompact, true);
  r.store.setSetting('chat_override', '0');
  r.chat._internals.poll();
  assert.equal('signupCompact' in r.hub.features, false);
  assert.deepEqual(Object.keys(featureFrames().at(-1)).sort(), ['t', ...TODAY_KEYS].sort());
});

test('code_sent carries resendS and ttlS from AUTH_RESEND_S / AUTH_CODE_TTL_S', async (t) => {
  const cases = [
    [{}, 60, 600],
    [{ AUTH_RESEND_S: '45', AUTH_CODE_TTL_S: '900' }, 45, 900],
    [{ AUTH_RESEND_S: '12.5', AUTH_CODE_TTL_S: '120' }, 13, 120], // whole seconds, rounded up
  ];
  for (const [extra, resendS, ttlS] of cases) {
    for (const compact of [{}, { SIGNUP_COMPACT: '1' }]) {
      const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', ...compact, ...extra });
      t.after(() => k.close());
      const c = k.connect();
      await k.send(c, { t: 'auth_start', email: 'timer@unr.edu', ...TERMS });
      assert.deepEqual(k.lastOf(c, 'auth'), { t: 'auth', state: 'code_sent', resendS, ttlS }, JSON.stringify({ ...compact, ...extra }));
    }
  }
});

test('the banned-address code_sent has exactly the keys and values of a normal one (dev echo code aside)', async (t) => {
  for (const echo of [{}, { AUTH_DEV_ECHO: '1' }]) {
    const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', AUTH_RESEND_S: '30', AUTH_CODE_TTL_S: '300', ...echo });
    t.after(() => k.close());
    const a = k.connect({ ip: '10.1.0.1' });
    const res = await k.signIn(a, 'banned@unr.edu');
    k.store.addSanction('ban', res.account.pid, k.now() + 86400000, 'test');
    k.now.advance(61000);
    const p = k.connect({ ip: '10.1.0.2' });
    await k.send(p, { t: 'auth_start', email: 'banned@unr.edu', ...TERMS });
    const banned = k.lastOf(p, 'auth');
    const q = k.connect({ ip: '10.1.0.3' });
    await k.send(q, { t: 'auth_start', email: 'fresh@unr.edu', ...TERMS });
    const normal = { ...k.lastOf(q, 'auth') };
    if (echo.AUTH_DEV_ECHO) { assert.match(normal.code, /^\d{6}$/); delete normal.code; }
    assert.deepEqual(banned, normal);
    assert.deepEqual(banned, { t: 'auth', state: 'code_sent', resendS: 30, ttlS: 300 });
  }
});

test('consent is unchanged by SIGNUP_COMPACT: terms and age still required, the same terms stored with a time', async (t) => {
  const stored = [];
  for (const compact of [{ SIGNUP_COMPACT: '1' }, {}]) {
    const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', ...compact });
    t.after(() => k.close());
    const c = k.connect();
    for (const extra of [{}, { terms: TERMS_VERSION }, { age: true }]) {
      k.now.advance(61000);
      await k.send(c, { t: 'auth_start', email: 'consent@unr.edu', ...extra });
      assert.equal(k.lastOf(c, 'auth').error, 'terms', JSON.stringify({ ...compact, ...extra }));
    }
    assert.equal(k.mailer.sent.length, 0, 'no code mailed before consent');
    await k.send(c, { t: 'auth_start', email: 'consent@unr.edu', ...TERMS });
    assert.equal(k.lastOf(c, 'auth').state, 'code_sent');
    const code = k.mailer.last().code;
    await k.send(c, { t: 'auth_code', email: 'consent@unr.edu', code });
    assert.equal(k.lastOf(c, 'auth').error, 'terms', 'the code step still needs the terms');
    await k.send(c, { t: 'auth_code', email: 'consent@unr.edu', code, terms: TERMS_VERSION });
    assert.equal(k.lastOf(c, 'auth').error, 'terms', 'and the age line');
    const signedAt = k.now();
    await k.send(c, { t: 'auth_code', email: 'consent@unr.edu', code, ...TERMS });
    const res = k.lastOf(c, 'auth');
    assert.equal(res.state, 'signed_in');
    assert.equal(res.account.terms, TERMS_VERSION);
    const row = k.store.q.accByPid.get(res.account.pid);
    assert.equal(row.terms_version, TERMS_VERSION);
    assert.equal(typeof row.terms_ts, 'number');
    assert.equal(row.terms_ts, signedAt);
    stored.push({ terms: row.terms_version, ts: row.terms_ts });
  }
  assert.deepEqual(stored[0], stored[1], 'switch on and off store the same consent');
});
