// server/campusguide: the cg_cfg switch frame and the rate-limited scripted Campus Guide replies, on the chat module's
// fake hub (server/chat/testkit.js) and once on the real presence server over WebSockets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from '../chat/testkit.js';
import { attachCampusGuide, newHoursOf } from './index.js';
import { CG_LIMITS } from '../../shared/campus-guide.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const Q = 'where do i go for my first class';
const HOUR = 3_600_000;

function rig({ env = {}, attach = true } = {}) {
  const kit = setup();
  const hooks = [];
  const sent = []; // every frame hub.send was given, as JSON
  const baseSend = kit.hub.send;
  kit.hub.send = (c, o) => { sent.push(JSON.stringify(o)); return baseSend(c, o); };
  kit.hub.onJoin = (fn) => { hooks.push(fn); return () => { const i = hooks.indexOf(fn); if (i >= 0) hooks.splice(i, 1); }; };
  const leaveHooks = [];
  kit.hub.onLeave = (fn) => { leaveHooks.push(fn); return () => { const i = leaveHooks.indexOf(fn); if (i >= 0) leaveHooks.splice(i, 1); }; };
  const baseLeave = kit.leave;
  kit.leave = (c) => { baseLeave(c); for (const f of [...leaveHooks]) f(c); };
  const guideReplies = [];
  kit.hub.funnel = { onGuideReply: (c) => guideReplies.push(c.id) };
  kit.hub.now = kit.now;
  kit.hub.chat = kit.chat;
  const pending = [];
  const st = (fn, ms) => { const h = { fn, ms, unref() {} }; pending.push(h); return h; };
  const ct = (h) => { const i = pending.indexOf(h); if (i >= 0) pending.splice(i, 1); };
  const r = { kit, hooks, leaveHooks, sent, pending, guideReplies };
  r.cg = attach ? attachCampusGuide(kit.hub, env, { now: kit.now, setTimeout: st, clearTimeout: ct }) : null;
  let ip = 1;
  r.join = (opts = {}) => { const n = ip++; const c = kit.connect({ ip: `10.1.${n >> 8}.${n & 255}`, ...opts }); for (const f of [...hooks]) f(c); return c; };
  r.user = async () => { const c = r.join(); await kit.signIn(c); c.inbox.length = 0; return c; };
  r.say = (conn, text, ch = 'campus') => kit.send(conn, { t: 'chat', ch, text });
  r.flush = () => {
    assert.ok(pending.every((p) => p.ms === CG_LIMITS.replyDelayMs));
    kit.now.advance(CG_LIMITS.replyDelayMs);
    while (pending.length) pending.shift().fn();
  };
  r.cgOf = (c) => c.inbox.filter((m) => typeof m.t === 'string' && m.t.startsWith('cg_'));
  r.replies = (c) => c.inbox.filter((m) => m.t === 'cg_reply');
  r.ask = async (c, text, ch) => { c.inbox.length = 0; await r.say(c, text, ch); r.flush(); return r.replies(c); };
  r.close = () => { r.cg?.close(); kit.close(); };
  r.signInAs = async (c, email) => { await kit.signIn(c, email); c.inbox.length = 0; };
  return r;
}

test('newHoursOf: CAMPUS_GUIDE_NEW_HOURS in (0, 720], else 24', () => {
  assert.equal(newHoursOf({}), 24);
  assert.equal(newHoursOf(undefined), 24);
  assert.equal(newHoursOf({ CAMPUS_GUIDE_NEW_HOURS: '2' }), 2);
  assert.equal(newHoursOf({ CAMPUS_GUIDE_NEW_HOURS: ' 0.5 ' }), 0.5);
  assert.equal(newHoursOf({ CAMPUS_GUIDE_NEW_HOURS: '720' }), 720);
  for (const bad of ['0', '-1', '721', 'abc', '', 'Infinity', 'NaN', '1e9']) assert.equal(newHoursOf({ CAMPUS_GUIDE_NEW_HOURS: bad }), 24, bad);
});

test('cg_cfg on join and at attach; none after close; hub.campusGuide set and removed', async () => {
  const kit = setup();
  const hooks = [];
  kit.hub.onJoin = (fn) => { hooks.push(fn); return () => { const i = hooks.indexOf(fn); if (i >= 0) hooks.splice(i, 1); }; };
  kit.hub.now = kit.now;
  kit.hub.chat = kit.chat;
  const early = kit.connect();
  const cg = attachCampusGuide(kit.hub, {}, { now: kit.now });
  assert.equal(kit.hub.campusGuide, cg);
  assert.equal(cg.advertised, true);
  assert.deepEqual(early.inbox.filter((m) => m.t === 'cg_cfg'), [{ t: 'cg_cfg', on: true, v: 1 }]);
  const late = kit.connect();
  for (const f of [...hooks]) f(late);
  assert.deepEqual(late.inbox.filter((m) => m.t === 'cg_cfg'), [{ t: 'cg_cfg', on: true, v: 1 }]);
  cg.close();
  assert.equal(hooks.length, 0);
  assert.equal('campusGuide' in kit.hub, false);
  const after = kit.connect();
  for (const f of [...hooks]) f(after);
  assert.equal(after.inbox.filter((m) => m.t === 'cg_cfg').length, 0);
  cg.close(); // idempotent
  kit.close();
});

test('a new account asking for its first class gets exactly one reply, after its own line; nobody else gets anything', async () => {
  const r = rig();
  const a = await r.user();
  const b = await r.user();
  const guest = r.join();
  for (const c of [a, b, guest]) c.inbox.length = 0;
  await r.say(a, Q);
  assert.equal(r.replies(a).length, 0, 'nothing before the delay');
  assert.equal(r.pending.length, 1);
  r.flush();
  const iEcho = a.inbox.findIndex((m) => m.t === 'chat' && m.text === Q);
  const iCg = a.inbox.findIndex((m) => m.t === 'cg_reply');
  assert.ok(iEcho >= 0 && iCg > iEcho, 'own chat echo first');
  assert.deepEqual(r.replies(a), [{ t: 'cg_reply', topic: 'first_class', ch: 'campus' }]);
  assert.deepEqual(Object.keys(r.replies(a)[0]), ['t', 'topic', 'ch']);
  assert.ok(b.inbox.some((m) => m.t === 'chat' && m.text === Q), 'b sees the chat line');
  assert.equal(r.cgOf(b).length, 0);
  assert.equal(r.cgOf(guest).length, 0);
  assert.deepEqual(r.kit.hub.logs.filter(([e]) => e === 'cg_reply'), [['cg_reply', { topic: 'first_class', ch: 'campus' }]]);
  assert.deepEqual(r.guideReplies, [a.id], 'the funnel is told once, for the asker');
  r.close();
});

test('limits: same topic once in 5 min, 10 s between replies, 6 in 30 min; refused lines get nothing', async () => {
  const r = rig();
  const a = await r.user();
  assert.equal((await r.ask(a, Q)).length, 1);
  r.kit.now.advance(40_000); // past chat's own 30 s duplicate window
  assert.equal((await r.ask(a, Q)).length, 0, 'same topic inside 5 min');
  r.kit.now.advance(4 * 60_000);
  assert.equal((await r.ask(a, 'Where is my first class?')).length, 0, 'still inside 5 min');
  r.kit.now.advance(25_000); // 5:05 after the first reply
  assert.deepEqual(await r.ask(a, Q), [{ t: 'cg_reply', topic: 'first_class', ch: 'campus' }]);
  r.kit.now.advance(3_000);
  assert.equal((await r.ask(a, 'how do i fly')).length, 0, 'a different topic inside 10 s');
  r.kit.now.advance(8_000);
  assert.deepEqual(await r.ask(a, 'how to fly'), [{ t: 'cg_reply', topic: 'fly', ch: 'campus' }]);
  r.close();
});

test('limits: the 7th reply in 30 minutes is refused, and comes back once the window has passed', async () => {
  const r = rig();
  const a = await r.user();
  const plan = [Q, 'how do i fly', 'what is there to do', 'help'];
  let got = 0;
  for (const text of plan) { got += (await r.ask(a, text)).length; r.kit.now.advance(11_000); }
  assert.equal(got, 4);
  r.kit.now.advance(5 * 60_000);
  const again = ['where is my first class', 'how to fly', 'what can i do here'];
  const res = [];
  for (const text of again) { res.push((await r.ask(a, text)).length); r.kit.now.advance(11_000); }
  assert.deepEqual(res, [1, 1, 0], '5th, 6th, then the 7th refused');
  r.kit.now.advance(CG_LIMITS.windowMs);
  assert.equal((await r.ask(a, 'whats there to do')).length, 1);
  r.close();
});

test('limits: at most 300 replies a minute server-wide', async () => {
  const r = rig();
  const users = [];
  for (let i = 0; i < CG_LIMITS.globalPerMin + 1; i++) users.push(await r.user());
  // the sign-ins took time on the fake clock; every account is still minutes old
  for (const u of users) { u.inbox.length = 0; await r.say(u, Q); } // within one minute of the fake clock
  r.flush();
  const replied = users.reduce((n, u) => n + r.replies(u).length, 0);
  assert.equal(replied, CG_LIMITS.globalPerMin);
  assert.equal(r.cg.stats.refused, 1);
  r.kit.now.advance(61_000);
  assert.equal((await r.ask(users[users.length - 1], 'how do i fly')).length, 1);
  r.close();
});

test('take(): the global cap, unit level', () => {
  const r = rig();
  const t = r.kit.now();
  for (let i = 0; i < CG_LIMITS.globalPerMin; i++) assert.equal(r.cg._internals.take(`p${i}`, 'fly', t), true);
  assert.equal(r.cg._internals.take('pX', 'fly', t), false);
  assert.equal(r.cg._internals.take('pX', 'fly', t + 60_000), true);
  r.close();
});

test('not help, old accounts, CAMPUS_GUIDE_NEW_HOURS, the near channel', async () => {
  {
    const r = rig();
    const a = await r.user();
    assert.equal((await r.ask(a, 'nice weather today')).length, 0);
    assert.equal(r.pending.length, 0);
    assert.deepEqual(await r.ask(a, 'how do i fly', 'near'), [{ t: 'cg_reply', topic: 'fly', ch: 'near' }]);
    r.kit.now.advance(25 * HOUR);
    assert.equal((await r.ask(a, Q)).length, 0, 'older than 24 h');
    r.close();
  }
  {
    const r = rig({ env: { CAMPUS_GUIDE_NEW_HOURS: '1' } });
    const a = await r.user();
    r.kit.now.advance(30 * 60_000);
    assert.equal((await r.ask(a, Q)).length, 1, '30 min old, window 1 h');
    r.kit.now.advance(31 * 60_000);
    assert.equal((await r.ask(a, 'how do i fly')).length, 0, '61 min old');
    r.close();
  }
  {
    const r = rig({ env: { CAMPUS_GUIDE_NEW_HOURS: '48' } });
    const a = await r.user();
    r.kit.now.advance(30 * HOUR);
    assert.equal((await r.ask(a, Q)).length, 1, '30 h old, window 48 h');
    r.close();
  }
});

test('an account whose creation time is unknown gets nothing', async () => {
  const r = rig();
  const a = await r.user();
  r.cg._internals.createdByPid.clear();
  r.kit.hub.chat = { onEvent: r.kit.chat.onEvent }; // no store to read
  assert.equal((await r.ask(a, Q)).length, 0);
  r.close();
});

test('the reply is dropped if the asker left or signed out during the delay', async () => {
  const r = rig();
  const a = await r.user();
  const b = await r.user();
  a.inbox.length = 0;
  await r.say(a, Q);
  r.kit.leave(a);
  r.flush();
  assert.equal(r.replies(a).length, 0);
  b.inbox.length = 0;
  await r.say(b, Q);
  await r.kit.send(b, { t: 'auth_logout' });
  assert.equal(b.account, null, 'signed out');
  r.flush();
  assert.equal(r.replies(b).length, 0);
  assert.equal(r.kit.hub.logs.filter(([e]) => e === 'cg_reply').length, 0);
  assert.equal(r.guideReplies.length, 0);
  r.close();
});

test('timers: leaving clears them at once; a different account signing in on the same connection gets nothing', async () => {
  const r = rig();
  const a = await r.user();
  await r.say(a, Q);
  assert.equal(r.pending.length, 1);
  r.kit.leave(a);
  assert.equal(r.pending.length, 0, 'onLeave cleared the timer');
  assert.equal(r.cg._internals.timers.size, 0);
  assert.equal(r.cg._internals.timersByConn.size, 0);

  const b = await r.user();
  await r.say(b, Q);
  assert.equal(r.pending.length, 1);
  await r.kit.send(b, { t: 'auth_logout' });
  await r.signInAs(b, 'someone-else@unr.edu');
  assert.ok(b.account?.pid, 'signed in again');
  r.flush();
  assert.equal(r.replies(b).length, 0, 'the other account never gets the first one\'s reply');

  // the same check when the auth event did not clear the timer: the send-time guard alone
  const c = await r.user();
  await r.say(c, Q);
  const realPid = c.account.pid;
  c.account = { ...c.account, pid: 'SomeoneElse01' };
  r.flush();
  assert.equal(r.replies(c).length, 0);
  c.account = { ...c.account, pid: realPid };
  r.close();
});

test('close during the delay: nothing is sent', async () => {
  const r = rig();
  const a = await r.user();
  await r.say(a, Q);
  const [p] = r.pending;
  r.cg.close();
  assert.equal(r.pending.length, 0);
  p.fn(); // even a timer that fires anyway
  assert.equal(r.replies(a).length, 0);
  r.kit.close();
});

test('sign-out drops the cached creation time; the sweep keeps it only for signed-in accounts', async () => {
  const r = rig();
  const a = await r.user();
  const pid = a.account.pid;
  assert.ok(r.cg._internals.createdByPid.has(pid), 'cached from the auth event');
  await r.kit.send(a, { t: 'auth_logout' });
  assert.equal(r.cg._internals.createdByPid.has(pid), false);
  const b = await r.user();
  const pb = b.account.pid;
  b.closing = true; // as the hub marks a closing socket before its leave hooks run (no sign_out event then)
  r.kit.leave(b);
  assert.ok(r.cg._internals.createdByPid.has(pb));
  r.cg._internals.sweep(r.kit.now() + 61_000);
  assert.equal(r.cg._internals.createdByPid.has(pb), false, 'no live connection: pruned');
  const c = await r.user();
  r.cg._internals.sweep(r.kit.now() + 122_000);
  assert.ok(r.cg._internals.createdByPid.has(c.account.pid), 'live: kept');
  r.close();
});

test('a creation time of 0 or less is never eligible (fail closed)', async () => {
  const r = rig();
  const a = await r.user();
  const pid = a.account.pid;
  r.cg._internals.createdByPid.clear();
  r.kit.store.db.prepare('UPDATE accounts SET created = 0 WHERE pid = ?').run(pid);
  assert.equal((await r.ask(a, Q)).length, 0);
  r.cg._internals.onChatEvent('auth', { conn: a, pid, created: -5 });
  assert.equal((await r.ask(a, 'how do i fly')).length, 0);
  r.close();
});

test('privacy: no player text or pid in anything the guide sends or logs', async () => {
  const r = rig();
  const a = await r.user();
  const marker = 'QZMARKERQZ';
  const before = r.sent.length;
  a.inbox.length = 0;
  await r.say(a, `${Q} ${marker}`);
  r.flush();
  assert.deepEqual(r.replies(a), [{ t: 'cg_reply', topic: 'first_class', ch: 'campus' }]);
  const cgFrames = r.sent.slice(before).filter((s) => s.startsWith('{"t":"cg_'));
  assert.equal(cgFrames.length, 1);
  for (const s of r.sent.filter((x) => x.startsWith('{"t":"cg_'))) { assert.ok(!s.includes(marker)); assert.ok(!s.includes(a.account?.pid || 'x')); }
  const pid = a.account.pid;
  for (const [ev, d] of r.kit.hub.logs) {
    const line = JSON.stringify([ev, d]);
    assert.ok(!line.includes(marker), line);
    if (/^(cg_|campusguide)/.test(ev)) assert.ok(!line.includes(pid), line);
  }
  // nothing about the line is kept by the guide: only pid -> numbers
  for (const e of r.cg._internals.perPid.values()) assert.ok(!JSON.stringify([...e.topics, e.times, e.lastAt]).includes(marker));
  r.close();
});

test('a throwing hub.send never breaks chat', async () => {
  const r = rig();
  const a = await r.user();
  const b = await r.user();
  const send = r.kit.hub.send;
  r.kit.hub.send = (c, o) => { if (String(o?.t).startsWith('cg_')) throw new Error('boom'); return send(c, o); };
  a.inbox.length = 0; b.inbox.length = 0;
  await r.say(a, Q);
  assert.doesNotThrow(() => r.flush());
  assert.equal(r.replies(a).length, 0);
  assert.ok(b.inbox.some((m) => m.t === 'chat' && m.text === Q));
  r.kit.now.advance(11_000);
  await r.say(a, 'hello everyone');
  assert.ok(b.inbox.some((m) => m.t === 'chat' && m.text === 'hello everyone'), 'chat keeps working');
  r.close();
});

test('a throwing listener body never breaks chat (event with odd data)', () => {
  const r = rig();
  assert.doesNotThrow(() => r.cg._internals.onChatEvent('chat', { conn: { get account() { throw new Error('x'); } }, text: Q, ch: 'campus' }));
  assert.ok(r.kit.hub.logs.some(([e]) => e === 'campusguide_error'));
  for (const d of [null, undefined, {}, { text: 5 }, { text: Q }, { text: Q, conn: {} }]) assert.doesNotThrow(() => r.cg._internals.onChatEvent('chat', d));
  r.close();
});

test('module not attached: no cg_ frame at all; close clears pending replies', async () => {
  const r = rig({ attach: false });
  const a = await r.user();
  await r.say(a, Q);
  r.kit.now.advance(5000);
  assert.equal(r.cgOf(a).length, 0);
  assert.equal(r.pending.length, 0);
  r.close();

  const r2 = rig();
  const b = await r2.user();
  await r2.say(b, Q);
  assert.equal(r2.pending.length, 1);
  r2.cg.close();
  assert.equal(r2.pending.length, 0, 'the timer was cleared');
  r2.kit.close();
});

test('the per-pid table is bounded', () => {
  const r = rig();
  const { take, perPid } = r.cg._internals;
  let t = r.kit.now();
  for (let i = 0; i < 5100; i++) { take(`p${i}`, 'fly', t); t += 2_001; } // 30 a minute
  assert.ok(perPid.size <= 5000, `size ${perPid.size}`);
  t += CG_LIMITS.windowMs + 60_001;
  take('late', 'fly', t);
  assert.equal(perPid.size, 1, 'old entries swept');
  r.close();
});

// ---- the real presence server with the real chat module over WebSockets ----
const CORE = fileURLToPath(new URL('../core/testkit.js', import.meta.url));
const CHAT = fileURLToPath(new URL('../chat/index.js', import.meta.url));

test('e2e: cg_cfg after welcome; a new account asking in chat gets one cg_reply, the others none', { timeout: 30_000 }, async (t) => {
  const { startServer, client, sleep } = await import(CORE);
  const dir = mkdtempSync(join(tmpdir(), 'cg-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { DATA_DIR: dir, CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', CHAT_ENABLED: '1', PM_ENABLED: '1', AUTH_DEV_ECHO: '1' };
  const srv = await startServer(t, { env, chatEnabled: true, pmEnabled: true }, { chatModule: CHAT });
  const early = client(srv);
  await early.welcome;
  const cg = attachCampusGuide(srv.hub, env);
  t.after(() => cg.close());
  assert.deepEqual(await early.type('cg_cfg'), { t: 'cg_cfg', on: true, v: 1 }, 'at attach');
  const a = client(srv); const b = client(srv);
  await a.welcome; await b.welcome;
  assert.deepEqual(await a.type('cg_cfg'), { t: 'cg_cfg', on: true, v: 1 }, 'after welcome');
  const signIn = async (c, email) => {
    c.send({ t: 'auth_start', terms: TERMS_VERSION, age: true, email });
    const st = await c.next((f) => f.t === 'auth' && f.state === 'code_sent');
    c.send({ t: 'auth_code', terms: TERMS_VERSION, age: true, email, code: st.code });
    await c.next((f) => f.t === 'auth' && f.state === 'signed_in');
  };
  await signIn(a, 'newbie@unr.edu');
  await signIn(b, 'other@unr.edu');
  const marker = 'E2EMARKER';
  a.send({ t: 'chat', ch: 'campus', text: `Hey! Where do I go for my first class? ${marker}` });
  const reply = await a.type('cg_reply');
  assert.deepEqual(reply, { t: 'cg_reply', topic: 'first_class', ch: 'campus' });
  const iEcho = a.frames.findIndex((f) => f.t === 'chat' && String(f.text).includes(marker));
  assert.ok(iEcho >= 0 && iEcho < a.frames.indexOf(reply), 'own line first');
  await b.next((f) => f.t === 'chat' && String(f.text).includes(marker));
  await sleep(1200);
  for (const c of [a, b, early]) {
    const cgs = c.frames.filter((f) => typeof f.t === 'string' && f.t.startsWith('cg_'));
    assert.deepEqual(cgs.map((f) => f.t), c === a ? ['cg_cfg', 'cg_reply'] : ['cg_cfg']);
    for (const f of cgs) assert.ok(!JSON.stringify(f).includes(marker));
  }
  a.close(); b.close(); early.close();
});
