// Wave 2, chat lane, after the review of #171 on 1bbe9a6e (Neon). Over real sockets and the real hub (the round before
// tested the chat module behind a stand-in hub and missed the hub's own gate):
// - a signed-in connection's sign-out passes the hub's gate: never "rate", never "disabled";
// - an account deleted by the admin tool and signed in again before chat's poll never meets the deleted hunt holder;
// - a guest bag is never merged into an account row that does not exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openHuntStore } from './store.js';
import { openStore } from '../chat/store.js';
import { run } from '../admin/cli.js';
import { huntServer, player, sleep } from './testkit.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const count = (store, sql, ...a) => Number(store.db.prepare(sql).get(...a).n);
async function signIn(c, email) {
  const n = c.frames.length;
  c.send({ t: 'auth_start', email, ...TERMS });
  const sent = await c.nextAfter(n, (f) => f.t === 'auth' && (f.state === 'code_sent' || f.state === 'error'));
  if (sent.state !== 'code_sent') throw new Error('auth_start: ' + JSON.stringify(sent));
  const m = c.frames.length;
  c.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
  const ok = await c.nextAfter(m, (f) => f.t === 'auth' && (f.state === 'signed_in' || f.state === 'error'));
  if (ok.state !== 'signed_in') throw new Error('auth_code: ' + JSON.stringify(ok));
  return ok;
}
// the admin tool is a second process: its own handles on the two files
function tool(srv, args) {
  const store = openStore({ env: { DATA_DIR: srv.dataDir } });
  const huntStore = openHuntStore({ file: path.join(srv.dataDir, 'hunt.sqlite') });
  const out = [];
  try { return { code: run(args, { store, huntStore, out: (l) => out.push(l), env: { USER: 'tester' } }), text: out.join('\n') }; } finally { store.close(); huntStore.close(); }
}

test('sign-out right after a burst of chat messages passes the hub\'s rate gate: the session is revoked after single-session takeover', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', PM_ENABLED: '1' } });
  const cs = srv.hub.chat._internals.store;
  const a1 = await player(srv);
  const ra = await signIn(a1, 'burst@unr.edu');
  const pid = ra.account.pid;
  const a2 = await player(srv, { auth: ra.token });
  await a2.next((f) => f.t === 'auth' && f.state === 'signed_in', 3000);
  assert.deepEqual(await a1.next((f) => f.t === 'session_replaced', 3000), { t: 'session_replaced' });
  assert.equal(await a1.closedP, 4001);
  assert.equal(count(cs, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', pid), 1);
  const n = a2.frames.length;
  for (let i = 0; i < 14; i++) a2.send({ t: 'history', ch: 'campus' }); // the hub's bucket for chat messages holds 10
  a2.send({ t: 'auth_logout' });
  const out = await a2.nextAfter(n, (f) => f.t === 'auth' && f.state === 'signed_out', 3000);
  assert.ok(out, 'signed out');
  assert.ok(a2.frames.slice(n).some((f) => f.t === 'err' && f.code === 'rate'), 'the burst itself was refused (the gate was full)');
  assert.equal(count(cs, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', pid), 0, 'the session is revoked');
  // a guest's sign-out is gated like any other message
  const m = a2.frames.length;
  for (let i = 0; i < 14; i++) a2.send({ t: 'auth_logout' });
  await sleep(150);
  assert.ok(a2.frames.slice(m).some((f) => f.t === 'err' && f.code === 'rate'));
});

test('everything switched off at run time: a connection still signed in can sign out through the hub\'s gate', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', AUTH_ENABLED: '', AMBIENT: '0' } });
  const cs = srv.hub.chat._internals.store;
  const a = await player(srv);
  const ra = await signIn(a, 'late@unr.edu');
  assert.equal(tool(srv, ['chat', 'off']).code, 0);
  const until = Date.now() + 3000;
  while (Object.values(srv.hub.features).some(Boolean) && Date.now() < until) await sleep(50);
  assert.deepEqual({ ...srv.hub.features }, { chat: false, pm: false, stream: false, auth: false }, 'nothing is on');
  const n = a.frames.length;
  a.send({ t: 'auth_logout' });
  await a.nextAfter(n, (f) => f.t === 'auth' && f.state === 'signed_out', 3000);
  assert.equal(a.frames.slice(n).some((f) => f.t === 'err'), false, 'no refusal');
  assert.equal(count(cs, 'SELECT COUNT(*) n FROM sessions WHERE pid = ?', ra.account.pid), 0, 'the session is revoked');
  // as a guest it is "disabled" again, named in `m` (the client knows both shapes)
  const m = a.frames.length;
  a.send({ t: 'auth_logout' });
  const e = await a.nextAfter(m, (f) => f.t === 'err', 3000);
  assert.equal(e.code, 'disabled'); assert.equal(e.m, 'auth_logout');
});

test('the tool deletes a muted account; the same address signs in on another tab before the poll: the old tab is signed out first and the account gets a holder that exists', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', PM_ENABLED: '1', CHAT_SETTINGS_POLL_MS: '600000' } }); // no poll during the test
  const hunt = srv.hub.hunt, cs = srv.hub.chat._internals.store;
  const a1 = await player(srv);
  const ra = await signIn(a1, 'revive@unr.edu');
  const pid = ra.account.pid;
  await sleep(50);
  const old = hunt.store.q.byPid.get(pid);
  assert.ok(old && hunt._internals.holders.get(`a:${pid}`)?.id === Number(old.id), 'the account holder is cached');
  hunt.store.q.itemAdd.run(old.id, 'leaf', 3);
  const a2 = await player(srv); // a guest tab
  assert.equal(tool(srv, ['mute', pid, '2h', 'test']).code, 0);
  const del = tool(srv, ['delete-account', pid, '--yes']);
  assert.equal(del.code, 0, del.text);
  assert.ok(cs.q.accByPid.get(pid)?.deleted, 'chat keeps a mark (the mute)');
  assert.equal(hunt.store.q.byPid.get(pid), undefined, 'the tool removed the hunt record');
  assert.ok(hunt._internals.holders.has(`a:${pid}`), 'the running server has not looked yet');
  const n1 = a1.frames.length;
  const rb = await signIn(a2, 'revive@unr.edu');
  assert.equal(rb.account.pid, pid, 'the mark is revived: the same pid');
  assert.ok(a1.frames.slice(n1).some((f) => f.t === 'auth' && f.state === 'signed_out' && f.reason === 'deleted'), 'the old tab was signed out by the sign-in itself');
  await sleep(50);
  const row = hunt.store.q.byPid.get(pid), live = hunt._internals.holders.get(`a:${pid}`);
  assert.ok(row, 'the account has a hunt row');
  assert.notEqual(Number(row.id), Number(old.id), 'a new one');
  assert.equal(live.id, Number(row.id), 'and the live holder is that row');
  assert.equal(count(hunt.store, 'SELECT COUNT(*) n FROM items WHERE holder = ?', old.id), 0, 'nothing under the deleted holder');
  assert.equal(count(hunt.store, 'SELECT COUNT(*) n FROM items WHERE holder = ?', row.id), 0, 'nothing of the deleted record came back');
  for (const tb of ['items', 'unlocks', 'pieces', 'sets_done', 'taken', 'finds', 'pickups', 'scores']) {
    assert.equal(count(hunt.store, `SELECT COUNT(*) n FROM ${tb} WHERE holder NOT IN (SELECT id FROM holders)`), 0, `no ${tb} row without a holder`);
  }
});

test('a cached account holder whose row is gone is not handed to the next sign-in (the hunt half deleted, chat unchanged)', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_SETTINGS_POLL_MS: '600000' } });
  const hunt = srv.hub.hunt;
  const a1 = await player(srv);
  const ra = await signIn(a1, 'cache@unr.edu');
  const pid = ra.account.pid;
  await sleep(50);
  const old = hunt.store.q.byPid.get(pid);
  assert.ok(hunt._internals.holders.get(`a:${pid}`)?.id === Number(old.id));
  // a second handle removes the hunt record only: chat's moderation sequence does not move, so nothing tells the server
  const hs = openHuntStore({ file: path.join(srv.dataDir, 'hunt.sqlite') });
  hs.forgetAccount(pid); hs.close();
  assert.equal(hunt.store.q.byPid.get(pid), undefined);
  const a2 = await player(srv);
  await signIn(a2, 'cache@unr.edu');
  await sleep(50);
  const row = hunt.store.q.byPid.get(pid), live = hunt._internals.holders.get(`a:${pid}`);
  assert.ok(row, 'a row again');
  assert.equal(live.id, Number(row.id), 'the live holder is the row that exists');
  assert.equal(a2.frames.some((f) => f.t === 'err' && f.code === 'server'), false);
});

test('merge: a guest bag is not emptied into an account row that does not exist, or into another guest bag', () => {
  const hs = openHuntStore({ file: ':memory:' });
  try {
    const g = hs.createGuest('tok-g'), g2 = hs.createGuest('tok-g2');
    hs.q.itemAdd.run(g.id, 'leaf', 3); hs.q.unlockAdd.run(g.id, 'hat-x', 1000);
    assert.equal(hs.merge(g.id, 99999, () => false), false, 'no such account');
    assert.equal(hs.merge(g.id, g2.id, () => false), false, 'a guest bag is no account');
    assert.equal(hs.q.holder.get(g.id).merged_into, null, 'the bag is still its own');
    assert.equal(count(hs, 'SELECT COUNT(*) n FROM items WHERE holder = ?', g.id), 1);
    assert.equal(count(hs, 'SELECT COUNT(*) n FROM unlocks WHERE holder = ?', g.id), 1);
    assert.equal(count(hs, 'SELECT COUNT(*) n FROM items WHERE holder = 99999'), 0);
    const a = hs.account('AAAAAAAAAAAA', 'Calm Otter 11');
    assert.equal(hs.merge(g.id, a.id, () => false), true, 'into a real account as before');
    assert.equal(count(hs, 'SELECT COUNT(*) n FROM items WHERE holder = ?', a.id), 1);
  } finally { hs.close(); }
});

test('the automatic flood mute over real sockets: refused lines within a minute mute the account, the tool lists it', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', PM_ENABLED: '1', CHAT_RATE_BURST: '1', CHAT_FLOOD_MUTE_AFTER: '3' } });
  const cs = srv.hub.chat._internals.store;
  const a = await player(srv);
  const ra = await signIn(a, 'flood2@unr.edu');
  const n = a.frames.length;
  for (let i = 0; i < 6; i++) { a.send({ t: 'chat', ch: 'campus', text: `flood line ${i}` }); await sleep(120); }
  const e = await a.nextAfter(n, (f) => f.t === 'err' && f.code === 'muted', 3000);
  assert.ok(e, 'told it is muted');
  assert.ok(cs.activeSanction('mute', ra.account.pid), 'the mute is stored');
  assert.equal(count(cs, "SELECT COUNT(*) n FROM audit WHERE action = 'auto_mute'"), 1);
  assert.match(tool(srv, ['bans']).text, new RegExp(ra.account.pid));
});
