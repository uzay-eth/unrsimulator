// Issue #267 (final reviews of #171). The sign-in's own look at pending deletions:
// - costs one sweep for one moderation change, however many code frames arrive before the poll;
// - never signs in a connection that its ban check has just closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { fakeClock, fakeHub, capturingMailer, tick } from './testkit.js';
import { startServer, client, until } from '../core/testkit.js';
import { openStore } from './store.js';
import { createChat } from './index.js';
import { run } from '../admin/cli.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const CHAT_MODULE = join(dirname(fileURLToPath(import.meta.url)), 'index.js');

const TERMS = { terms: TERMS_VERSION, age: true };
const cli = (store, ...args) => { const out = []; const code = run(args, { store, out: (l) => out.push(l), env: { USER: 'tester' } }); return { code, text: out.join('\n') }; };
const count = (store, sql, ...a) => Number(store.db.prepare(sql).get(...a).n);

// a chat module on a database file, plus `admin`: a second handle on that file (the admin tool is a second process).
// The poll is 60 s away, so nothing but the code under test looks at the moderation sequence.
function kit(t) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-267-'));
  const file = join(dir, 'chat.sqlite');
  const now = fakeClock();
  const hub = fakeHub();
  const store = openStore({ file, now, env: {} });
  const admin = openStore({ file, now, env: {} });
  const mailer = capturingMailer();
  const chat = createChat(hub, { CHAT_ENABLED: '1', PM_ENABLED: '1' }, { now, store, mailer, secret: randomBytes(32), cfg: { pollMs: 60000 } });
  let nextId = 1;
  const k = {
    now, hub, store, admin, chat, mailer,
    connect(ip = '10.0.0.1') {
      const conn = { id: nextId++, name: `Guest ${nextId}`, ip, origin: 'http://127.0.0.1:5173', look: {}, pos: { x: 0, y: 0, z: 0 }, account: null, meta: {}, inbox: [] };
      chat.onHello(conn, { t: 'hello', v: 1, look: {} });
      hub.conns.set(conn.id, conn);
      return conn;
    },
    async send(conn, msg) { chat.onMessage(conn, msg); await tick(); await tick(); return conn.inbox; },
    lastOf(conn, ty) { const l = conn.inbox.filter((m) => m.t === ty); return l[l.length - 1]; },
    async signIn(conn, email) {
      now.advance(61000);
      await k.send(conn, { t: 'auth_start', email, ...TERMS });
      await k.send(conn, { t: 'auth_code', email, code: mailer.last().code, ...TERMS });
      const res = k.lastOf(conn, 'auth');
      if (res.state !== 'signed_in') throw new Error(`auth_code: ${JSON.stringify(res)}`);
      now.advance(5000);
      conn.inbox.length = 0;
      return res;
    },
  };
  t.after(() => { chat.close(); store.close(); admin.close(); rmSync(dir, { recursive: true, force: true }); });
  return k;
}

test('after a moderation action, code frames before the poll cost one sweep, not one each; a later change is still acted on', async (t) => {
  const k = kit(t);
  const conns = [k.connect('10.0.0.1'), k.connect('10.0.0.2'), k.connect('10.0.0.3')];
  const pids = [];
  for (let i = 0; i < conns.length; i++) pids.push((await k.signIn(conns[i], `sweep${i}@unr.edu`)).account.pid);
  // the sweep asks for every signed-in connection's session: counted here
  const auth = k.chat._internals.auth, resolve = auth.resolve;
  let looked = 0;
  auth.resolve = (...a) => { looked++; return resolve.apply(auth, a); };
  t.after(() => { auth.resolve = resolve; });
  const bogus = { t: 'auth_code', email: 'notunr@example.com', code: '000000', ...TERMS };
  const guests = [];
  for (let i = 0; i < 6; i++) guests.push(k.connect(`10.0.1.${i + 1}`));

  // nothing changed: a code frame sweeps nothing
  await k.send(guests[0], bogus);
  assert.equal(looked, 0, 'no moderation change, no sweep');

  assert.equal(cli(k.admin, 'mute', pids[0], '10m', 'test').code, 0);
  await k.send(guests[0], bogus);
  const one = looked;
  assert.equal(one, conns.length, 'the first code frame after the change sweeps once');
  for (const g of guests) for (let i = 0; i < 4; i++) await k.send(g, bogus);
  assert.equal(looked, one, '24 more code frames before the poll: no further sweep');
  assert.equal(k.lastOf(guests[1], 'auth')?.error, 'invalid', 'the frames were handled (refused as invalid), not dropped');

  // a deletion after that is a new change: the next code frame acts on it before the poll does
  assert.equal(cli(k.admin, 'delete-account', pids[1], '--yes').code, 0);
  k.now.advance(2000);
  await k.send(guests[2], bogus);
  assert.equal(k.lastOf(conns[1], 'auth')?.state, 'signed_out', 'the deleted account\'s connection is a guest');
  assert.equal(k.lastOf(conns[1], 'auth')?.reason, 'deleted');
  assert.equal(conns[2].account?.pid, pids[2], 'the others stay signed in');
  const two = looked;
  await k.send(guests[3], bogus);
  assert.equal(looked, two, 'and again only one sweep for it');
  // the poll itself has nothing left to do, and does it without error
  k.chat._internals.poll();
  assert.equal(conns[2].account?.pid, pids[2]);
});

test('a ban that lands as the code arrives closes the connection: no sign-in on it, no session, the code not used up', async (t) => {
  const k = kit(t);
  const a = k.connect('10.0.0.1');
  const ra = await k.signIn(a, 'first@unr.edu');
  const pid = ra.account.pid;
  // the same connection asks for a code for another address
  k.now.advance(61000);
  await k.send(a, { t: 'auth_start', email: 'second@unr.edu', ...TERMS });
  assert.equal(k.lastOf(a, 'auth')?.state, 'code_sent');
  const code = k.mailer.last().code;
  const accounts = count(k.store, 'SELECT COUNT(*) n FROM accounts'), sessions = count(k.store, 'SELECT COUNT(*) n FROM sessions');
  // as the real hub does on a kick: the connection leaves (the stand-in hub only notes the kick)
  const kick = k.hub.kick;
  k.hub.kick = (c, why) => { kick(c, why); k.chat.onLeave(c); };
  // the ban of the connection's account is committed by the tool exactly when the sign-in reads the sequence
  const getSetting = k.store.getSetting;
  let armed = true;
  k.store.getSetting = (key) => {
    if (armed && key === 'mod_seq') { armed = false; assert.equal(cli(k.admin, 'ban', pid, '10m', 'test').code, 0); }
    return getSetting.call(k.store, key);
  };
  t.after(() => { k.store.getSetting = getSetting; });
  a.inbox.length = 0;
  await k.send(a, { t: 'auth_code', email: 'second@unr.edu', code, ...TERMS });
  assert.equal(armed, false, 'the ban landed inside the sign-in');
  assert.ok(k.hub.kicked.some((x) => x.id === a.id && x.code === 'banned'), 'the connection was closed as banned');
  assert.equal(k.lastOf(a, 'auth')?.state === 'signed_in', false, 'no sign-in on the closed connection');
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM accounts'), accounts, 'no account was made for the second address');
  assert.ok(count(k.store, 'SELECT COUNT(*) n FROM sessions') < sessions + 1, 'no new session');
  for (const set of k.chat._internals.byPid.values()) assert.equal([...set].includes(a), false, 'the closed connection is in no account\'s list');
  // the code was not used up: the address can still sign in with it from a connection that is open
  const b = k.connect('10.0.0.9');
  await k.send(b, { t: 'auth_code', email: 'second@unr.edu', code, ...TERMS });
  assert.equal(k.lastOf(b, 'auth')?.state, 'signed_in');
});

test('a moderation change committed during the sweep is not skipped by the next code frame or poll', async (t) => {
  const k = kit(t);
  const forgotten = [];
  k.hub.hunt = { accountGone: (pid) => forgotten.push(pid) };
  const c1 = k.connect('10.0.0.1'), c2 = k.connect('10.0.0.2'), g = k.connect('10.0.1.1');
  const p1 = (await k.signIn(c1, 'mid1@unr.edu')).account.pid;
  const p2 = (await k.signIn(c2, 'mid2@unr.edu')).account.pid;
  assert.equal(cli(k.admin, 'mute', p1, '10m', 'first').code, 0);
  // fire p2's deletion AFTER the last resolve of sweep 1 (both c1 and c2 already checked in sweep 1),
  // so only a second sweep on the next frame can notice mod_seq moved again, sign c2 out, and call hunt.accountGone
  const auth = k.chat._internals.auth, resolve = auth.resolve;
  let resolves = 0, midFired = false;
  auth.resolve = (...a) => {
    const r = resolve.apply(auth, a);
    resolves++;
    if (!midFired && resolves === 2) { midFired = true; assert.equal(cli(k.admin, 'delete-account', p2, '--yes').code, 0); }
    return r;
  };
  t.after(() => { auth.resolve = resolve; });
  const bogus = { t: 'auth_code', email: 'notunr@example.com', code: '000000', ...TERMS };
  await k.send(g, bogus);
  assert.equal(midFired, true);
  assert.equal(resolves, 2, 'sweep 1 resolved both live connections');
  assert.equal(c2.account?.pid, p2, 'c2 was still signed in when sweep 1 checked it');
  assert.deepEqual(forgotten, [], 'sweep 1 did not see p2 deletion yet');
  // the next code frame sees the newer mod_seq (recorded pre-sweep seq is stale) and sweeps again
  await k.send(g, bogus);
  assert.equal(resolves, 4, 'frame 2 ran a second sweep for the mid-sweep change');
  assert.equal(c2.account, null, 'c2 is now signed out');
  assert.equal(k.lastOf(c2, 'auth')?.state, 'signed_out');
  assert.equal(k.lastOf(c2, 'auth')?.reason, 'deleted');
  assert.deepEqual(forgotten, [p2], 'hunt.accountGone received p2');
});

test('over real sockets and the real hub: guest code bursts after a mute sweep once, and a real-hub kick stops sign-in', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-267-live-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const srv = await startServer(t, {
    maxPerIp: 100,
    env: {
      DATA_DIR: dir,
      CHAT_ENABLED: '1',
      PM_ENABLED: '1',
      MAIL_MODE: 'dev',
      AUTH_DEV_ECHO: '1',
      CHAT_SETTINGS_POLL_MS: '60000',
      AUTH_MAX_SENDS_IP_H: '500',
      AMBIENT_CHAT: '0',
    },
  }, { chatModule: CHAT_MODULE });
  const chat = srv.hub.chat;
  const admin = openStore({ file: join(dir, 'chat.sqlite'), env: {} });
  t.after(() => admin.close());

  async function wsSignIn(c, email) {
    const n = c.frames.length;
    c.send({ t: 'auth_start', email, ...TERMS });
    const sent = await c.next((f) => c.frames.indexOf(f) >= n && f.t === 'auth' && (f.state === 'code_sent' || f.state === 'error'), 3000);
    assert.equal(sent.state, 'code_sent');
    const m = c.frames.length;
    c.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
    const ok = await c.next((f) => c.frames.indexOf(f) >= m && f.t === 'auth' && (f.state === 'signed_in' || f.state === 'error'), 3000);
    assert.equal(ok.state, 'signed_in');
    return ok;
  }

  // 12 signed-in players
  const users = [];
  for (let i = 0; i < 12; i++) {
    const c = client(srv);
    await c.type('welcome');
    const r = await wsSignIn(c, `live${i}@unr.edu`);
    users.push({ c, pid: r.account.pid });
  }
  const auth = chat._internals.auth, resolve = auth.resolve;
  let resolved = 0;
  auth.resolve = (...a) => { resolved++; return resolve.apply(auth, a); };
  t.after(() => { auth.resolve = resolve; });

  // 10 guests send 8 bogus auth_code frames each after a mute (80 frames before the 60 s poll)
  const guests = [];
  for (let i = 0; i < 10; i++) { const g = client(srv); await g.type('welcome'); guests.push(g); }
  assert.equal(cli(admin, 'mute', users[0].pid, '10m', 'live-test').code, 0);
  const bogus = { t: 'auth_code', email: 'notunr@example.com', code: '000000', ...TERMS };
  const before = new Map(guests.map((g) => [g, g.frames.length]));
  for (const g of guests) for (let i = 0; i < 8; i++) g.send(bogus);
  // wait until every one of the 80 frames has its answer (one 'auth' or 'err' frame each), not a fixed 150 ms: on a
  // loaded machine the server answers late (issue #44); the count below is then read after all 80 were handled
  const answers = (g) => g.frames.slice(before.get(g)).filter((f) => f.t === 'auth' || f.t === 'err').length;
  await until(() => guests.every((g) => answers(g) >= 8), 'an answer to each of the 80 guest frames');
  for (const g of guests) assert.ok(g.frames.some((f) => f.t === 'auth' && f.error === 'invalid'));
  assert.equal(resolved, users.length, '80 guest frames cost exactly one sweep of the 12 signed-in players');

  // real-hub ban landing inside onAuthCode closes the connection and aborts sign-in
  const victim = users[1];
  const n0 = victim.c.frames.length;
  victim.c.send({ t: 'auth_start', email: 'fresh@unr.edu', ...TERMS });
  const sent = await victim.c.next((f) => victim.c.frames.indexOf(f) >= n0 && f.t === 'auth' && f.state === 'code_sent', 3000);
  const store = chat._internals.store, getSetting = store.getSetting;
  let armed = true;
  store.getSetting = (key) => {
    if (armed && key === 'mod_seq') { armed = false; assert.equal(cli(admin, 'ban', victim.pid, '10m', 'live-ban').code, 0); }
    return getSetting.call(store, key);
  };
  t.after(() => { store.getSetting = getSetting; });
  const accBefore = count(store, 'SELECT COUNT(*) n FROM accounts');
  victim.c.send({ t: 'auth_code', email: 'fresh@unr.edu', code: sent.code, ...TERMS });
  await victim.c.closedP;
  assert.equal(armed, false);
  assert.ok(victim.c.frames.some((f) => f.t === 'err' && f.code === 'banned'), 'real hub kicked with banned');
  assert.equal(count(store, 'SELECT COUNT(*) n FROM accounts'), accBefore, 'no account created on kicked real socket');
  assert.equal(chat._internals.byPid.get(victim.pid), undefined, 'kicked real socket detached from byPid');
  // original code is still valid (was not consumed by the kicked socket)
  const gFresh = client(srv);
  await gFresh.type('welcome');
  const mFresh = gFresh.frames.length;
  gFresh.send({ t: 'auth_code', email: 'fresh@unr.edu', code: sent.code, ...TERMS });
  const ok = await gFresh.next((f) => gFresh.frames.indexOf(f) >= mFresh && f.t === 'auth' && (f.state === 'signed_in' || f.state === 'error'), 3000);
  assert.equal(ok.state, 'signed_in');
  assert.ok(ok.account.pid);
});
