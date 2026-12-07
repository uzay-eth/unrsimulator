// Student/visitor gate (wave 3B CHATON, Can 2026-12-05): hub.auth is the one place other modules ask whether a player is
// a student (a live account signed in with a UNR address). STUDENT_GATE=1 makes canStudy refuse visitors and sends the
// player its own {t:'student', gate, student}. Booleans only: never an address or a domain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup } from './testkit.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const BASE = { CHAT_ENABLED: '1', PM_ENABLED: '1' };
const GATE = { ...BASE, STUDENT_GATE: '1' };
const noAddress = (frames) => {
  const s = JSON.stringify(frames);
  assert.ok(!/@|unr\.edu|example\.org/i.test(s), 'no address or domain in any frame: ' + s.slice(0, 300));
};
const studentFrames = (c) => c.inbox.filter((f) => f.t === 'student');
/** sign in like testkit's signIn, but keep the inbox (its student frames) */
async function signInKeep(k, conn, email) {
  await k.send(conn, { t: 'auth_start', email, terms: TERMS_VERSION, age: true });
  await k.send(conn, { t: 'auth_code', email, code: k.mailer.last().code, terms: TERMS_VERSION, age: true });
  const res = k.lastOf(conn, 'auth');
  assert.equal(res.state, 'signed_in');
  k.now.advance(5000);
  return res;
}

test('gate off (default): hub.auth answers, canStudy lets everyone study, no student frame is sent', async (t) => {
  const k = setup(BASE);
  t.after(() => k.close());
  const a = k.connect(), g = k.connect();
  assert.equal(typeof k.hub.auth?.isStudent, 'function');
  assert.equal(k.hub.auth.gate, false);
  assert.equal(k.hub.auth.canStudy(g), true, 'a guest studies while the gate is off (as today)');
  const ra = await k.signIn(a);
  assert.equal(k.hub.auth.isStudent(a), true, 'the status is known with the gate off too');
  assert.equal(k.hub.auth.isStudent(ra.account.pid), true);
  assert.equal(k.hub.auth.isStudent(g), false);
  assert.deepEqual([...studentFrames(a), ...studentFrames(g)], []);
});

test('gate on: a guest is a visitor, a UNR sign-in a student, sign-out and deletion make a visitor again', async (t) => {
  const k = setup(GATE);
  t.after(() => k.close());
  const a = k.connect(), g = k.connect();
  const seen = [];
  const off = k.hub.auth.onChange((c, st) => seen.push([c.id, st.student]));
  assert.equal(k.hub.auth.gate, true);
  assert.equal(k.hub.auth.canStudy(g), false);
  assert.equal(k.hub.auth.canStudy(a), false);
  const ra = await signInKeep(k, a, 'chaton.s@nevada.unr.edu');
  assert.equal(k.hub.auth.isStudent(a), true);
  assert.equal(k.hub.auth.canStudy(a), true);
  assert.deepEqual(studentFrames(a).at(-1), { t: 'student', gate: true, student: true });
  assert.deepEqual(seen, [[a.id, true]]);
  await k.send(a, { t: 'auth_logout' });
  assert.equal(k.hub.auth.canStudy(a), false);
  assert.deepEqual(studentFrames(a).at(-1), { t: 'student', gate: true, student: false });
  // the visitor frame comes before signed_out, so a page that drops frames while signing out still hears it
  const iStud = a.inbox.lastIndexOf(studentFrames(a).at(-1));
  const iOut = a.inbox.findIndex((f, i) => i > iStud && f.t === 'auth' && f.state === 'signed_out');
  assert.ok(iOut > iStud);
  await signInKeep(k, a, 'chaton.s@nevada.unr.edu');
  assert.equal(k.hub.auth.canStudy(a), true);
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  assert.equal(k.hub.auth.canStudy(a), false);
  assert.equal(k.hub.auth.isStudent(ra.account.pid), false, 'a deleted account is nobody');
  assert.deepEqual(seen, [[a.id, true], [a.id, false], [a.id, true], [a.id, false]]);
  off();
  noAddress([...a.inbox, ...g.inbox]);
});

test('gate on, another domain allowed: a non-UNR sign-in stays a visitor (it may chat, it may not study)', async (t) => {
  const k = setup({ ...GATE, AUTH_ALLOWED_DOMAINS: 'unr.edu,nevada.unr.edu,example.org' });
  t.after(() => k.close());
  const v = k.connect(), s = k.connect();
  await signInKeep(k, v, 'visitor@example.org'); await signInKeep(k, s, 'student@unr.edu');
  assert.equal(k.hub.auth.isStudent(v), false);
  assert.equal(k.hub.auth.canStudy(v), false);
  assert.equal(k.hub.auth.canStudy(s), true);
  assert.equal(studentFrames(v).length, 0, 'no change from a guest visitor: nothing to send (the join frame told it)');
  assert.deepEqual(studentFrames(s).at(-1), { t: 'student', gate: true, student: true });
  await k.send(v, { t: 'chat', ch: 'campus', text: 'visitors can still type' });
  assert.equal(k.lastOf(s, 'chat').text, 'visitors can still type');
  noAddress([...v.inbox, ...s.inbox]);
});

test('gate on: an account deleted outside the socket (admin tool) is no student at once and detached on the next poll', async (t) => {
  const k = setup(GATE);
  t.after(() => k.close());
  const a = k.connect();
  const ra = await k.signIn(a);
  assert.equal(k.hub.auth.canStudy(a), true);
  // the account row goes (as the admin tool's delete does); the next poll detaches every connection of it
  k.store.db.prepare('UPDATE accounts SET deleted = ? WHERE pid = ?').run(k.now(), ra.account.pid);
  k.store.bumpModSeq();
  assert.equal(k.hub.auth.isStudent(ra.account.pid), false);
  k.chat._internals.poll();
  assert.equal(k.hub.auth.canStudy(a), false);
});

test('gate on: a ban counts at once for isStudent and canStudy, before the poll kicks the connection', async (t) => {
  const k = setup(GATE);
  t.after(() => k.close());
  const a = k.connect();
  const ra = await k.signIn(a);
  assert.equal(k.hub.auth.canStudy(a), true);
  k.store.addSanction('ban', ra.account.pid, k.now() + 3600000, 'test');
  assert.equal(k.hub.auth.isStudent(ra.account.pid), false);
  assert.equal(k.hub.auth.isStudent(a), false);
  assert.equal(k.hub.auth.canStudy(a), false);
});

// over real sockets with the real hub: the guest hears {student:false} right after welcome, the sign-in {student:true}
const CORE = fileURLToPath(new URL('../core/testkit.js', import.meta.url));
const CHAT = fileURLToPath(new URL('./index.js', import.meta.url));
test('e2e: gate on, the student frame follows welcome and sign-in; gate off sends none', { timeout: 30000 }, async (t) => {
  const { startServer, client } = await import(CORE);
  for (const gate of [true, false]) {
    const dir = mkdtempSync(join(tmpdir(), 's2-student-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const env = { DATA_DIR: dir, CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', ...(gate ? GATE : BASE), AUTH_DEV_ECHO: '1' };
    const srv = await startServer(t, { env, chatEnabled: true, pmEnabled: true }, { chatModule: CHAT });
    const a = client(srv);
    await a.welcome;
    const T = { terms: TERMS_VERSION, age: true };
    if (gate) {
      const f0 = await a.next((f) => f.t === 'student');
      assert.deepEqual(f0, { t: 'student', gate: true, student: false });
    }
    a.send({ t: 'auth_start', ...T, email: 'chaton.gate@unr.edu' });
    const cs = await a.next((f) => f.t === 'auth' && f.state === 'code_sent');
    a.send({ t: 'auth_code', ...T, email: 'chaton.gate@unr.edu', code: cs.code });
    await a.next((f) => f.t === 'auth' && f.state === 'signed_in');
    if (gate) {
      const f1 = await a.next((f) => f.t === 'student' && f.student === true);
      assert.deepEqual(f1, { t: 'student', gate: true, student: true });
      assert.equal(srv.hub.auth.canStudy([...srv.hub.conns.values()][0]), true);
    } else {
      assert.equal(a.frames.filter((f) => f.t === 'student').length, 0);
      assert.equal(srv.hub.auth.gate, false);
    }
    noAddress(a.frames.filter((f) => f.t === 'student' || f.t === 'join'));
    await a.close();
  }
});

test('e2e: a resumed session (hello.auth) gets no onChange during hello; the student frame and join badge follow welcome', { timeout: 30000 }, async (t) => {
  const { startServer, client, LOOK } = await import(CORE);
  const dir = mkdtempSync(join(tmpdir(), 's2-student-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { DATA_DIR: dir, CHAT_SETTINGS_POLL_MS: '200', AMBIENT_WEATHER: '0', ...GATE, VERIFIED_BADGE: '1', AUTH_DEV_ECHO: '1' };
  const srv = await startServer(t, { env, chatEnabled: true, pmEnabled: true }, { chatModule: CHAT });
  const calls = [];
  srv.hub.auth.onChange((c, st) => calls.push({ live: srv.hub.conns.get(c.id) === c, id: c.id, student: st.student }));
  const a = client(srv);
  await a.welcome;
  const T = { terms: TERMS_VERSION, age: true };
  a.send({ t: 'auth_start', ...T, email: 'chaton.resume@unr.edu' });
  const cs = await a.next((f) => f.t === 'auth' && f.state === 'code_sent');
  a.send({ t: 'auth_code', ...T, email: 'chaton.resume@unr.edu', code: cs.code });
  const signed = await a.next((f) => f.t === 'auth' && f.state === 'signed_in');
  await a.next((f) => f.t === 'student' && f.student === true);
  await a.close();
  // a new socket resumes the session in hello
  const watcher = client(srv);
  const ww = await watcher.welcome;
  watcher.send({ t: 's', p: [140, 0, 507, 0, 0, 4], seq: 1 });
  const b = client(srv, { hello: false });
  await b.open;
  b.send({ t: 'hello', v: 1, look: LOOK, auth: signed.token });
  const wb = await b.type('welcome');
  b.send({ t: 's', p: [141, 0, 507, 0, 0, 4], seq: 1 });
  assert.deepEqual(await b.next((f) => f.t === 'student'), { t: 'student', gate: true, student: true });
  const j = await watcher.next((f) => f.t === 'join' && f.id === wb.id);
  assert.equal(j.verified, true, 'the watcher sees the badge on the resumed player');
  assert.ok(calls.every((c) => c.live), 'onChange only for live connections: ' + JSON.stringify(calls));
  assert.ok(ww.id > 0);
  await b.close(); await watcher.close();
});

