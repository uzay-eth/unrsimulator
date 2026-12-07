// Wave 2, chat lane: the points left after the final review of #171 (issue #176) and the chat side of deleting an
// account together with its hunt record. The races are made exact: the second writer (a second handle on the same
// file, as the admin tool is a second process) runs at a fixed point between the server's steps; no sleeps, no clocks.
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
import { fakeSim } from '../ambient/talk/testkit.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { startServer, client } from '../core/testkit.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const ON = { CHAT_ENABLED: '1', PM_ENABLED: '1' };
const cli = (store, ...args) => { const out = []; const code = run(args, { store, out: (l) => out.push(l), env: { USER: 'tester' } }); return { code, text: out.join('\n') }; };
const count = (store, sql, ...a) => Number(store.db.prepare(sql).get(...a).n);

/**
 * A chat module on a database FILE, plus `admin`: a second handle on that file (the admin tool). Same helpers as
 * testkit.setup. opts.ambient: a fake simulation with the stream on (guests may block then).
 */
function kit(t, env = ON, { ambient = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-w2-'));
  const file = join(dir, 'chat.sqlite');
  const now = fakeClock();
  const hub = fakeHub();
  const store = openStore({ file, now, env: {} });
  const admin = openStore({ file, now, env: {} });
  const mailer = capturingMailer();
  const chat = createChat(hub, env, { now, store, mailer, secret: randomBytes(32), cfg: { pollMs: 60000 } });
  let sim = null;
  if (ambient) { sim = fakeSim({ n: 0, now }); chat.attachAmbient({ sim }); }
  let nextId = 1;
  const k = {
    now, hub, store, admin, chat, mailer, sim,
    connect({ ip = '10.0.0.1', x = 0, z = 0, auth } = {}) {
      const conn = { id: nextId++, name: `Guest ${nextId}`, ip, origin: 'http://127.0.0.1:5173', look: {}, pos: { x, y: 0, z }, account: null, meta: {}, inbox: [] };
      const res = chat.onHello(conn, { t: 'hello', v: 1, look: {}, ...(auth ? { auth } : {}) });
      if (res && res.code) return { refused: res.code, conn };
      hub.conns.set(conn.id, conn);
      return conn;
    },
    async send(conn, msg) { chat.onMessage(conn, msg); await tick(); await tick(); return conn.inbox; },
    take(conn, ty) { const out = conn.inbox.filter((m) => !ty || m.t === ty); conn.inbox.length = 0; return out; },
    lastOf(conn, ty) { const l = conn.inbox.filter((m) => m.t === ty); return l[l.length - 1]; },
    async code(conn, email) {
      k.now.advance(61000);
      await k.send(conn, { t: 'auth_start', email, ...TERMS });
      const st = k.lastOf(conn, 'auth');
      if (st.state !== 'code_sent') throw new Error(`auth_start: ${JSON.stringify(st)}`);
      return mailer.last().code;
    },
    async signIn(conn, email = `user${conn.id}@unr.edu`) {
      const code = await k.code(conn, email);
      await k.send(conn, { t: 'auth_code', email, code, ...TERMS });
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

/** run `fn` once, the first time `obj[name]` is called with arguments matching `when`, before (or after) the call */
function once(obj, name, when, fn, { after = false } = {}) {
  const orig = obj[name];
  let done = false;
  obj[name] = function (...a) {
    if (done || !when(...a)) return orig.apply(this, a);
    done = true;
    if (after) { const r = orig.apply(this, a); fn(...a); return r; }
    fn(...a);
    return orig.apply(this, a);
  };
  return () => done;
}

// ---- #176 point 2: after a return to guest state the connection gets its guest block list back ----
test('#176-2: own sign-out, a second tab of the same session, the admin tool and own deletion: blocked follows signed_out with the guest blocks', async (t) => {
  const k = kit(t, ON, { ambient: true });
  const bot = k.sim.add({ pos: { x: 0, y: 0, z: 0 } });
  const after = (conn) => {
    const i = conn.inbox.findIndex((m) => m.t === 'auth' && m.state === 'signed_out');
    assert.ok(i >= 0, 'signed_out sent');
    return conn.inbox[i + 1];
  };
  // own sign-out
  const a = k.connect();
  await k.send(a, { t: 'block', id: bot.pid });
  assert.deepEqual(k.lastOf(a, 'blocked').ids, [bot.pid], 'a guest block (kept on the connection)');
  await k.signIn(a, 'blocker@unr.edu');
  await k.send(a, { t: 'auth_logout' });
  assert.deepEqual(after(a), { t: 'blocked', ids: [bot.pid] }, 'own sign-out');
  // a second tab with the same token replaces the older tab, then signing out returns it to its guest list
  const b1 = k.connect(); const rb = await k.signIn(b1, 'two@unr.edu');
  const b2 = k.connect({ auth: rb.token }); await tick();
  assert.deepEqual(k.lastOf(b1, 'session_replaced'), { t: 'session_replaced' });
  assert.equal(b1.closed, 'session_replaced');
  await k.send(b2, { t: 'auth_logout' }); // b2 was never a guest before: its list is empty
  assert.deepEqual(after(b2), { t: 'blocked', ids: [] });
  // the admin tool deletes the account; the poll returns the socket to guest state
  const c = k.connect();
  await k.send(c, { t: 'block', id: bot.pid });
  const rc = await k.signIn(c, 'admindel@unr.edu');
  assert.equal(cli(k.admin, 'delete-account', rc.account.pid, '--yes').code, 0);
  k.chat._internals.poll();
  assert.equal(k.lastOf(c, 'auth').reason, 'deleted');
  assert.deepEqual(after(c), { t: 'blocked', ids: [bot.pid] }, 'admin deletion');
  // own deletion
  const d = k.connect();
  await k.send(d, { t: 'block', id: bot.pid });
  await k.signIn(d, 'selfdel@unr.edu');
  await k.send(d, { t: 'account_delete', confirm: 'delete' });
  assert.deepEqual(after(d), { t: 'blocked', ids: [bot.pid] }, 'own deletion');
  // and the server still filters exactly what the list says
  k.take(d);
  k.chat.ambientLine(bot, 'campus', 'still hidden');
  assert.equal(k.take(d, 'chat').length, 0);
});

// ---- #176 point 3: a ban landing at the moment of a sign-in never revives a deletion mark ----
test('#176-3: a ban written just before the sign-in takes the lock answers banned and leaves the mark intact', async (t) => {
  const k = kit(t);
  const a = k.connect();
  const ra = await k.signIn(a, 'markban@unr.edu');
  const pid = ra.account.pid;
  k.store.addSanction('mute', pid, k.now() + 3600000, 'test');
  await k.send(a, { t: 'account_delete', confirm: 'delete' });
  assert.ok(k.store.q.accByPid.get(pid).deleted, 'a mark (muted)');
  const c = k.connect();
  const code = await k.code(c, 'markban@unr.edu'); // the address is only muted: a code is sent
  // the moderator's ban commits after the server's own ban check, right before the write lock
  const landed = once(k.store.db, 'exec', (sql) => /BEGIN IMMEDIATE/.test(sql), () => {
    assert.equal(cli(k.admin, 'ban', pid, 'perm', 'raced').code, 0);
  });
  await k.send(c, { t: 'auth_code', email: 'markban@unr.edu', code, ...TERMS });
  assert.ok(landed(), 'the ban landed at that point');
  const res = k.lastOf(c, 'auth');
  assert.equal(res.state, 'error'); assert.equal(res.error, 'banned');
  const mark = k.store.q.accByPid.get(pid);
  assert.ok(mark.deleted, 'still a mark'); assert.equal(mark.name, 'Deleted account');
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', pid), 0, 'no session issued');
  assert.equal(c.meta.s2.account, null);
});

test('#176-3: eligibility and the session are one write: a ban cannot land between them (mark and normal sign-in)', async (t) => {
  const k = kit(t);
  k.admin.db.exec('PRAGMA busy_timeout = 0'); // the tool's write fails at once instead of waiting
  for (const kind of ['normal', 'mark']) {
    const email = `${kind}race@unr.edu`;
    const a = k.connect();
    const ra = await k.signIn(a, email);
    const pid = ra.account.pid;
    if (kind === 'mark') {
      k.store.addSanction('mute', pid, k.now() + 3600000, 'test');
      await k.send(a, { t: 'account_delete', confirm: 'delete' });
    } else await k.send(a, { t: 'auth_logout' });
    const c = k.connect();
    const code = await k.code(c, email);
    let blocked = null;
    // the tool tries to ban at the moment the session row is written
    once(k.store.q.sessInsert, 'run', (_th, p) => p === pid, () => {
      try { cli(k.admin, 'ban', pid, 'perm', 'raced'); blocked = false; } catch (e) { blocked = /locked|busy/i.test(String(e?.message)); }
    });
    await k.send(c, { t: 'auth_code', email, code, ...TERMS });
    assert.equal(blocked, true, `${kind}: the ban could not land inside the sign-in`);
    assert.equal(k.lastOf(c, 'auth').state, 'signed_in', `${kind}: signed in before the ban`);
    // the ban lands right after: it deletes the session, so no session of a banned account survives
    assert.equal(cli(k.admin, 'ban', pid, 'perm', 'after').code, 0);
    assert.equal(count(k.store, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', pid), 0, `${kind}: no session of a banned account`);
    k.chat._internals.poll();
    assert.ok(k.hub.kicked.some((x) => x.id === c.id && x.code === 'banned'), `${kind}: and the socket is kicked`);
  }
});

// ---- #176 point 4: a message in flight while the admin tool deletes the account is never stored ----
test('#176-4: a campus line in flight when the tool deletes the account: nothing stored, nothing delivered, signed out', async (t) => {
  const k = kit(t);
  const a = k.connect(), b = k.connect();
  const ra = await k.signIn(a, 'inflight@unr.edu'); await k.signIn(b);
  const pid = ra.account.pid;
  // the deletion commits after the server authorized from its cached account (the mute check), before the write
  once(k.store, 'activeSanction', (kind, key) => kind === 'mute' && key === pid, () => {
    assert.equal(cli(k.admin, 'delete-account', pid, '--yes').code, 0);
  });
  await k.send(a, { t: 'chat', ch: 'campus', text: 'last words' });
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM messages WHERE from_pid = ?', pid), 0, 'no line stored under the deleted account');
  assert.equal(k.take(b, 'chat').length, 0, 'nothing delivered');
  assert.equal(a.meta.s2.account, null, 'the socket is a guest now');
  assert.equal(k.lastOf(a, 'auth').reason, 'deleted');
});

test('#176-4: a PM in flight from a sender the tool deletes: no PM row, nothing delivered', async (t) => {
  const k = kit(t);
  const a = k.connect(), b = k.connect();
  const ra = await k.signIn(a, 'pmfrom@unr.edu'); const rb = await k.signIn(b, 'pmto@unr.edu');
  once(k.store, 'activeSanction', (kind, key) => kind === 'mute' && key === ra.account.pid, () => {
    assert.equal(cli(k.admin, 'delete-account', ra.account.pid, '--yes').code, 0);
  });
  await k.send(a, { t: 'pm', to: rb.account.pid, text: 'from a ghost' });
  assert.equal(count(k.store, "SELECT COUNT(*) n FROM messages WHERE ch = 'pm'"), 0);
  assert.equal(k.take(b, 'pm').length, 0);
  assert.equal(a.meta.s2.account, null);
});

test('#176-4: a PM in flight to a receiver the tool deletes after the sender\'s checks: no PM row against it', async (t) => {
  const k = kit(t);
  const c = k.connect(), d = k.connect();
  const rc = await k.signIn(c, 'pm2from@unr.edu'); const rd = await k.signIn(d, 'pm2to@unr.edu');
  once(k.store.q.blockHas, 'get', (owner) => owner === rd.account.pid, () => {
    assert.equal(cli(k.admin, 'delete-account', rd.account.pid, '--yes').code, 0);
  }, { after: true });
  await k.send(c, { t: 'pm', to: rd.account.pid, text: 'to a ghost' });
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM messages WHERE to_pid = ?', rd.account.pid), 0, 'no PM row against a deleted target');
  assert.equal(k.lastOf(c, 'err')?.code, 'pm_refused');
  assert.equal(k.take(d, 'pm').length, 0);
  assert.ok(c.meta.s2.account, 'the sender stays signed in');
});

test('#176-4: a PM in flight whose sender session was revoked meanwhile: not stored, the socket becomes a guest', async (t) => {
  const k = kit(t);
  const e = k.connect(), f = k.connect();
  const re = await k.signIn(e, 'pm3from@unr.edu'); const rf = await k.signIn(f, 'pm3to@unr.edu');
  once(k.store, 'activeSanction', (kind, key) => kind === 'mute' && key === re.account.pid, () => {
    k.admin.db.prepare('DELETE FROM sessions WHERE pid = ?').run(re.account.pid);
  });
  await k.send(e, { t: 'pm', to: rf.account.pid, text: 'old session' });
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM messages WHERE from_pid = ?', re.account.pid), 0);
  assert.equal(k.take(f, 'pm').length, 0);
  assert.equal(e.meta.s2.account, null, 'a socket whose session is gone is a guest');
});

test('#176-4: pm_pref and mute_self in flight: nothing is written onto the mark of an account the tool deletes', async (t) => {
  const k = kit(t);
  for (const [msg, col, want] of [[{ t: 'pm_pref', from: 'everyone' }, 'pm_pref', 'nobody'], [{ t: 'mute_self', on: false }, 'self_muted', 1]]) {
    const m = k.connect();
    const rm = await k.signIn(m, `set${col}@unr.edu`);
    k.store.addSanction('mute', rm.account.pid, k.now() + 3600000, 'test');
    once(k.store.q.accByPid, 'get', (p) => p === rm.account.pid, () => {
      assert.equal(cli(k.admin, 'delete-account', rm.account.pid, '--yes').code, 0);
    }, { after: true });
    await k.send(m, msg);
    assert.equal(k.store.q.accByPid.get(rm.account.pid)[col], want, `${msg.t}: the mark keeps its setting`);
    assert.equal(m.meta.s2.account, null);
  }
});

test('#176-4: terms_accept in flight: no terms on the mark', async (t) => {
  const k = kit(t);
  const tm = k.connect();
  const rt = await k.signIn(tm, 'terms@unr.edu');
  k.store.addSanction('mute', rt.account.pid, k.now() + 3600000, 'test');
  once(k.store.q.accByPid, 'get', (p) => p === rt.account.pid, () => {
    assert.equal(cli(k.admin, 'delete-account', rt.account.pid, '--yes').code, 0);
  }, { after: true });
  await k.send(tm, { t: 'terms_accept', ...TERMS });
  assert.equal(k.store.q.accByPid.get(rt.account.pid).terms_version, null, 'no terms on a mark');
});

test('#176-4: a block in flight by an account the tool deletes: no block row under it', async (t) => {
  const k = kit(t);
  const bl = k.connect(), other = k.connect();
  const rbl = await k.signIn(bl, 'blocker2@unr.edu'); const ro = await k.signIn(other, 'target2@unr.edu');
  once(k.store.q.msgAmbientByPid, 'get', () => true, () => {
    assert.equal(cli(k.admin, 'delete-account', rbl.account.pid, '--yes').code, 0);
  });
  await k.send(bl, { t: 'block', id: ro.account.pid });
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM blocks WHERE owner = ?', rbl.account.pid), 0, 'no block row under a deleted owner');
  assert.equal(bl.meta.s2.account, null);
});

test('#176-4: a report in flight by an account the tool deletes: no report or counter carries its pid; live accounts unaffected', async (t) => {
  const k = kit(t);
  const other = k.connect(); const ro = await k.signIn(other, 'bystander@unr.edu');
  const rp = k.connect(), tg = k.connect();
  const rrp = await k.signIn(rp, 'reporter@unr.edu'); const rtg = await k.signIn(tg, 'reported@unr.edu');
  once(k.store.q.accByPid, 'get', (p) => p === rtg.account.pid, () => {
    assert.equal(cli(k.admin, 'delete-account', rrp.account.pid, '--yes').code, 0);
  });
  await k.send(rp, { t: 'report', pid: rtg.account.pid, reason: 'spam' });
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM reports WHERE reporter_pid = ?', rrp.account.pid), 0, 'no report carries the deleted pid');
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM counters WHERE key = ?', `report:a:${rrp.account.pid}`), 0, 'nor its quota counter');
  assert.equal(rp.meta.s2.account, null);
  // and live accounts keep working
  k.now.advance(5000);
  await k.send(other, { t: 'pm_pref', from: 'nobody' });
  assert.equal(k.store.q.accByPid.get(ro.account.pid).pm_pref, 'nobody');
  await k.send(other, { t: 'block', id: rtg.account.pid });
  assert.equal(count(k.store, 'SELECT COUNT(*) n FROM blocks WHERE owner = ?', ro.account.pid), 1);
  await k.send(other, { t: 'chat', ch: 'campus', text: 'still here' });
  assert.equal(k.lastOf(tg, 'chat')?.text, 'still here');
});

// ---- the chat side of a deletion that keeps a hunt exclusion ----
test('deletion with a hold (hunt exclusion): the mark stays without a sanction, is revived at sign-in, retires once released', async (t) => {
  const k = kit(t);
  const a = k.connect();
  const ra = await k.signIn(a, 'excluded@unr.edu');
  const pid = ra.account.pid;
  const held = new Set([pid]);
  const res = k.store.deleteAccount(pid, 'self', { hold: (p) => held.has(p) });
  assert.equal(res.kept, true); assert.equal(res.held, true);
  assert.equal(k.store.accountStatus(pid), 'held');
  assert.equal(k.store.retireMarks(), 0, 'not retired while held');
  assert.equal(k.store.purge(30).marks, 0);
  // the same address signs in: the same pid comes back (as for a mute)
  const c = k.connect();
  const rc = await k.signIn(c, 'excluded@unr.edu');
  assert.equal(rc.account.pid, pid);
  assert.equal(k.store.accountStatus(pid), 'live');
  // deleted again, then the hold is released (hunt-include): the next purge retires the mark
  await k.send(c, { t: 'account_delete', confirm: 'delete' });
  assert.equal(k.store.accountStatus(pid), 'gone', 'without the hunt hook in this test, a plain deletion');
  const e = k.connect();
  const re = await k.signIn(e, 'excluded2@unr.edu');
  k.store.deleteAccount(re.account.pid, 'tester', { hold: () => true });
  assert.equal(k.store.accountStatus(re.account.pid), 'held');
  assert.equal(k.store.releaseMark(re.account.pid), 1);
  assert.equal(k.store.accountStatus(re.account.pid), 'gone', 'a released mark counts as deleted');
  assert.equal(k.store.purge(30).marks, 1, 'and is retired');
  assert.equal(k.store.q.accByPid.get(re.account.pid), undefined);
});

// ---- the hub's fallback list: a server without server/chat answers the types #171 added with 'disabled' ----
test('without the chat module, terms_accept and account_delete answer disabled (not a protocol violation)', async (t) => {
  const srv = await startServer(t);
  const c = client(srv);
  await c.welcome;
  for (const ty of ['terms_accept', 'account_delete']) {
    c.send({ t: ty, ...TERMS, confirm: 'delete' });
    await c.next((f) => f.t === 'err' && f.code === 'disabled' && f.m === ty, 2000);
  }
  assert.equal(c.closed, null, 'the socket stays open');
});
