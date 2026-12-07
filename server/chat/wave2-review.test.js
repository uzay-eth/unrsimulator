// Wave 2, chat lane, after the review of #171 on 2d0d9476 (Opus): a signed-in connection's sign-out is never refused
// for speed, and the player's own "delete my account" is an account write like every other (issue #176 point 4):
// nothing happens unless the account is live and the asking connection's own session exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fakeClock, fakeHub, capturingMailer, tick } from './testkit.js';
import { openStore } from './store.js';
import { createChat } from './index.js';
import { run } from '../admin/cli.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const cli = (store, ...args) => { const out = []; const code = run(args, { store, out: (l) => out.push(l), env: { USER: 'tester' } }); return { code, text: out.join('\n') }; };
const count = (store, sql, ...a) => Number(store.db.prepare(sql).get(...a).n);

// a chat module on a database file, plus `admin`: a second handle on that file (the admin tool is a second process)
function kit(t, env = { CHAT_ENABLED: '1', PM_ENABLED: '1' }) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-w2r-'));
  const file = join(dir, 'chat.sqlite');
  const now = fakeClock();
  const hub = fakeHub();
  const store = openStore({ file, now, env: {} });
  const admin = openStore({ file, now, env: {} });
  const mailer = capturingMailer();
  const chat = createChat(hub, env, { now, store, mailer, secret: randomBytes(32), cfg: { pollMs: 60000 } });
  let nextId = 1;
  const k = {
    now, hub, store, admin, chat,
    connect({ auth } = {}) {
      const conn = { id: nextId++, name: `Guest ${nextId}`, ip: '10.0.0.1', origin: 'http://127.0.0.1:5173', look: {}, pos: { x: 0, y: 0, z: 0 }, account: null, meta: {}, inbox: [] };
      chat.onHello(conn, { t: 'hello', v: 1, look: {}, ...(auth ? { auth } : {}) });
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

test('a sign-out sent right after a burst is not refused for speed: the session is revoked and the connection is a guest', async (t) => {
  const k = kit(t);
  const a = k.connect(), b = k.connect();
  const ra = await k.signIn(a, 'fast@unr.edu');
  await k.signIn(b, 'other@unr.edu');
  // use up the connection's bucket (no time passes on the fake clock): the next ordinary message is refused
  let refused = 0;
  for (let i = 0; i < 14; i++) { a.inbox.length = 0; await k.send(a, { t: 'history', ch: 'campus' }); if (k.lastOf(a, 'err')?.code === 'rate') refused++; }
  assert.ok(refused >= 3, `the bucket is empty (refused ${refused})`);
  a.inbox.length = 0;
  await k.send(a, { t: 'auth_logout' });
  assert.equal(k.lastOf(a, 'err'), undefined, 'no refusal');
  assert.equal(k.lastOf(a, 'auth')?.state, 'signed_out');
  assert.deepEqual(k.lastOf(a, 'blocked')?.ids, [], 'the guest block list follows');
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', ra.account.pid), 0, 'the session is revoked');
  assert.equal(a.meta.s2.account, null);
  // nothing for the account reaches this connection any more
  a.inbox.length = 0;
  k.now.advance(60000);
  await k.send(b, { t: 'pm', to: ra.account.pid, text: 'are you there' });
  await k.send(b, { t: 'chat', ch: 'campus', text: 'a line for signed-in people' });
  assert.deepEqual(a.inbox.filter((m) => m.t === 'pm' || m.t === 'chat'), []);
  // once it is a guest, more sign-outs are rate-limited like anything else (the bucket was not refilled by the first)
  const g = k.connect();
  let guestRefused = 0;
  for (let i = 0; i < 14; i++) { g.inbox.length = 0; await k.send(g, { t: 'auth_logout' }); if (k.lastOf(g, 'err')?.code === 'rate') guestRefused++; }
  assert.ok(guestRefused >= 3, `a guest's sign-outs draw on the bucket (refused ${guestRefused})`);
});

test('with accounts switched off at run time, a connection that is still signed in can sign out', async (t) => {
  const k = kit(t);
  const a = k.connect();
  const ra = await k.signIn(a, 'late@unr.edu');
  assert.equal(cli(k.admin, 'chat', 'off').code, 0);
  assert.equal(cli(k.admin, 'pm', 'off').code, 0);
  k.chat._internals.poll(); // the running server applies the switch
  assert.equal(k.chat.features().chat, false); assert.equal(k.chat.features().pm, false);
  assert.ok(a.meta.s2.account, 'the connection keeps its account while the switches are off (it comes back with them)');
  a.inbox.length = 0;
  await k.send(a, { t: 'auth_start', email: 'x@unr.edu', ...TERMS });
  assert.equal(k.lastOf(a, 'err')?.code, 'disabled', 'sign-in itself is off');
  a.inbox.length = 0;
  await k.send(a, { t: 'auth_logout' });
  assert.equal(k.lastOf(a, 'err'), undefined, 'the sign-out is not answered "disabled"');
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', ra.account.pid), 0, 'the session is revoked');
  assert.equal(a.meta.s2.account, null);
  // a guest's sign-out with accounts off is still "disabled", as before
  const g = k.connect();
  await k.send(g, { t: 'auth_logout' });
  assert.equal(k.lastOf(g, 'err')?.code, 'disabled');
});

test('"delete my account" from a connection whose account the tool already deleted (a mark kept) changes nothing', async (t) => {
  const k = kit(t);
  const a = k.connect();
  const ra = await k.signIn(a, 'muted@unr.edu');
  const pid = ra.account.pid;
  assert.equal(cli(k.admin, 'mute', pid, '2h', 'test').code, 0);
  // the tool deletes the account; the mute keeps a deletion mark. The server's poll has not run: `a` still looks signed in
  assert.equal(cli(k.admin, 'delete-account', pid, '--yes').code, 0);
  assert.ok(k.store.q.accByPid.get(pid)?.deleted, 'a mark');
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM audit WHERE action = 'account_delete'"), 1);
  const seq = k.store.modSeq?.() ?? null;
  const mark = JSON.stringify(k.store.q.accByPid.get(pid));
  a.inbox.length = 0;
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM audit WHERE action = 'account_delete'"), 1, 'no second audit row');
  assert.equal(JSON.stringify(k.store.q.accByPid.get(pid)), mark, 'the mark is untouched');
  if (seq !== null) assert.equal(k.store.modSeq(), seq, 'no moderation sequence bump');
  assert.equal(k.lastOf(a, 'auth')?.state, 'signed_out', 'and the connection is a guest now');
  assert.equal(a.meta.s2.account, null);
});

test('the player\'s own deletion still works, and a second request on the same connection does nothing', async (t) => {
  const k = kit(t);
  const a = k.connect();
  const ra = await k.signIn(a, 'gone@unr.edu');
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  assert.equal(k.store.q.accByPid.get(ra.account.pid), undefined);
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM audit WHERE action = 'account_delete'"), 1);
  a.inbox.length = 0;
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  assert.equal(k.lastOf(a, 'err')?.code, 'auth_required');
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM audit WHERE action = 'account_delete'"), 1);
  // the store itself: live '' (a connection without a session token) deletes nothing
  const b = k.connect();
  const rb = await k.signIn(b, 'kept@unr.edu');
  assert.equal(k.store.deleteAccount(rb.account.pid, 'self', { live: '' }), null);
  assert.equal(k.store.deleteAccount(rb.account.pid, 'self', { live: 'not-its-session' }), null);
  assert.ok(k.store.q.accByPid.get(rb.account.pid));
});

// review of #171 on 1bbe9a6e (Neon, minor): the automatic flood mute is an account write like every other
test('a flood line in flight after the tool deleted the account writes no mute and no audit row for the deleted pid', async (t) => {
  const k = kit(t);
  const a = k.connect();
  const ra = await k.signIn(a, 'flood@unr.edu');
  const pid = ra.account.pid;
  // empty the account's chat bucket, then nine refusals within the minute (the tenth would mute)
  let refused = 0;
  for (let i = 0; i < 40 && refused < 9; i++) { k.now.advance(500); a.inbox.length = 0; await k.send(a, { t: 'chat', ch: 'campus', text: `line number ${i}` }); if (k.lastOf(a, 'err')?.code === 'rate') refused++; }
  assert.equal(refused, 9);
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM sanctions WHERE key = ?", pid), 0, 'not muted yet');
  assert.equal(cli(k.admin, 'delete-account', pid, '--yes').code, 0);
  assert.equal(k.store.q.accByPid.get(pid), undefined, 'the account is gone (no sanction held a mark)');
  k.now.advance(500); a.inbox.length = 0;
  await k.send(a, { t: 'chat', ch: 'campus', text: 'the tenth' });
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM sanctions WHERE key = ?", pid), 0, 'no mute for a deleted account');
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM audit WHERE action = 'auto_mute'"), 0, 'no audit row');
  assert.equal(k.lastOf(a, 'auth')?.state, 'signed_out', 'the connection is a guest now');
  assert.equal(k.lastOf(a, 'err'), undefined, 'and is not told it was muted');
});
