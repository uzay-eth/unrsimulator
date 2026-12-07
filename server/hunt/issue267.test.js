// Issue #267 (final reviews of #171), the hunt's side:
// - a guest bag whose merge the store refused (the account's row went in that instant) stays the live bag of its tabs,
//   while an already-merged or purged guest row still retires in memory;
// - the admin tool forgets the hunt record by the deletion it committed, also when a sign-in revives the mark in the
//   milliseconds after (both a muted mark and a hunt-excluded mark).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { openHuntStore } from './store.js';
import { openStore } from '../chat/store.js';
import { run } from '../admin/cli.js';
import { huntServer, player, sleep } from './testkit.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const count = (store, sql, ...a) => Number(store.db.prepare(sql).get(...a).n);

test('a merge the store refuses leaves the guest bag live: its tabs keep the bag and its token', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_SETTINGS_POLL_MS: '600000' } });
  const hunt = srv.hub.hunt;
  const g1 = await player(srv);
  const token = g1.w.bagToken;
  assert.ok(token, 'a guest gets a bag token');
  const g2 = await player(srv, { bag: token }); // a second tab on the same bag
  await sleep(50);
  const guest = [...hunt._internals.holders.values()].find((h) => h.kind === 'guest' && h.conns.size === 2);
  assert.ok(guest, 'both tabs hold one guest bag');
  // a guest holder row is created in the store on its first pickup
  guest.id = Number(hunt.store.createGuest(guest.th).id);
  hunt.store.q.itemAdd.run(guest.id, 'leaf', 5);
  // the account's row is gone by the time the bag is merged (deleted by the tool in between): the store refuses
  const n1 = g1.frames.length, n2 = g2.frames.length;
  assert.equal(hunt._internals.mergeInto(guest, { id: 987654, pid: 'ZZZZZZZZZZZZ', kind: 'account' }), false);
  await sleep(80);
  assert.equal(hunt.store.q.holder.get(guest.id).merged_into, null, 'the bag is not merged in the store');
  assert.equal(Number(hunt.store.q.itemGet.get(guest.id, 'leaf').n), 5, 'and keeps what it held');
  assert.notEqual(guest.retired, true, 'it is not retired in memory');
  assert.equal(hunt._internals.holders.get(guest.key), guest, 'it is still the live holder');
  assert.equal(guest.conns.size, 2, 'with both tabs on it');
  assert.equal(g1.frames.slice(n1).some((f) => f.t === 'hunt' && f.bagToken), false, 'no tab was handed another bag');
  assert.equal(g2.frames.slice(n2).some((f) => f.t === 'hunt' && f.bagToken), false);
});

test('a guest row already merged (or gone) in the store still retires in memory and moves sibling tabs to fresh bags', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_SETTINGS_POLL_MS: '600000' } });
  const hunt = srv.hub.hunt;
  // case A: already merged in SQLite (another process/call merged it first)
  const g1 = await player(srv);
  const g2 = await player(srv, { bag: g1.w.bagToken });
  await sleep(50);
  const guestA = [...hunt._internals.holders.values()].find((h) => h.kind === 'guest' && h.conns.size === 2);
  assert.ok(guestA);
  guestA.id = Number(hunt.store.createGuest(guestA.th).id);
  const acct = hunt.store.account('AAAAAAAAAAAA', 'Calm Otter 10');
  assert.equal(hunt.store.merge(guestA.id, acct.id, () => false), true);
  const n1 = g1.frames.length, n2 = g2.frames.length;
  assert.equal(hunt._internals.mergeInto(guestA, { id: Number(acct.id), pid: acct.pid, kind: 'account' }), false);
  await sleep(80);
  assert.equal(guestA.retired, true, 'already-merged guest holder retires in memory');
  assert.equal(hunt._internals.holders.get(guestA.key), undefined);
  assert.equal(g1.frames.slice(n1).some((f) => f.t === 'hunt' && typeof f.bagToken === 'string'), true, 'tab 1 moved to a fresh guest bag');
  assert.equal(g2.frames.slice(n2).some((f) => f.t === 'hunt' && typeof f.bagToken === 'string'), true, 'tab 2 moved to a fresh guest bag');

  // case B: guest row purged from SQLite
  const beforeB = new Set(hunt._internals.holders.values());
  const g3 = await player(srv);
  await sleep(50);
  const guestB = [...hunt._internals.holders.values()].find((h) => !beforeB.has(h) && h.kind === 'guest');
  assert.ok(guestB);
  guestB.id = Number(hunt.store.createGuest(guestB.th).id);
  hunt.store.db.prepare('DELETE FROM holders WHERE id = ?').run(guestB.id);
  const n3 = g3.frames.length;
  assert.equal(hunt._internals.mergeInto(guestB, { id: Number(acct.id), pid: acct.pid, kind: 'account' }), false);
  await sleep(80);
  assert.equal(guestB.retired, true, 'purged guest holder retires in memory instead of staying broken');
  assert.equal(hunt._internals.holders.get(guestB.key), undefined);
  assert.equal(g3.frames.slice(n3).some((f) => f.t === 'hunt' && typeof f.bagToken === 'string'), true, 'tab moved to a fresh guest bag');
});

test('the tool forgets the hunt record of the account it deleted, also when a sign-in revives a muted mark right after its commit', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hunt-267-'));
  const file = path.join(dir, 'chat.sqlite');
  const server = openStore({ file, env: {} }); // the running server's handle
  const toolStore = openStore({ file, env: {} }); // the admin tool's (a second process)
  const hs = openHuntStore({ file: path.join(dir, 'hunt.sqlite') });
  t.after(() => { server.close(); toolStore.close(); hs.close(); rmSync(dir, { recursive: true, force: true }); });
  const signIn = (tokenHash) => server.signIn({ emailHash: 'eh-267', name: () => 'Calm Otter 11', ipHash: 'ip-267', terms: null, tokenHash, sessionMs: 3600000 });
  const first = signIn('tok-1');
  assert.equal(first.state, 'signed_in');
  const pid = first.row.pid;
  server.addSanction('mute', pid, Date.now() + 3600000, 'test'); // a mute keeps the row as a mark, which a sign-in revives
  const holder = hs.account(pid, 'Calm Otter 11');
  hs.q.itemAdd.run(holder.id, 'leaf', 3);
  // the owner's code is accepted by the server in the instant after the tool's deletion is committed
  const deleteAccount = toolStore.deleteAccount;
  let revived = null;
  toolStore.deleteAccount = (...a) => { const r = deleteAccount.apply(toolStore, a); revived = signIn('tok-2'); return r; };
  const out = [];
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: hs, out: (l) => out.push(l), env: { USER: 'tester' } }), 0, out.join('\n'));
  assert.equal(revived?.event, 'revived', 'the mark was revived under the same pid');
  assert.equal(revived.row.pid, pid);
  assert.equal(server.accountStatus(pid), 'live');
  assert.equal(count(hs, 'SELECT COUNT(*) n FROM items WHERE holder = ?', holder.id), 0, 'the deleted account\'s finds are gone');
  assert.equal(hs.q.byPid.get(pid), undefined, 'and its hunt row: the revived account starts a new record');
  assert.match(out.join('\n'), /hunt: holders=1/);
});

test('the tool strips a hunt-excluded account even when a sign-in revives the held mark right after its commit', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hunt-267-ex-'));
  const file = path.join(dir, 'chat.sqlite');
  const server = openStore({ file, env: {} });
  const toolStore = openStore({ file, env: {} });
  const hs = openHuntStore({ file: path.join(dir, 'hunt.sqlite') });
  t.after(() => { server.close(); toolStore.close(); hs.close(); rmSync(dir, { recursive: true, force: true }); });
  const signIn = (tokenHash) => server.signIn({ emailHash: 'eh-267-ex', name: () => 'Calm Otter 12', ipHash: 'ip-267', terms: null, tokenHash, sessionMs: 3600000 });
  const first = signIn('tok-ex-1');
  assert.equal(first.state, 'signed_in');
  const pid = first.row.pid;
  const holder = hs.account(pid, 'Calm Otter 12');
  hs.q.itemAdd.run(holder.id, 'leaf', 4);
  hs.q.addPoints.run(50, holder.id);
  hs.db.prepare('UPDATE holders SET excluded = ? WHERE id = ?').run('cheating', holder.id);
  const deleteAccount = toolStore.deleteAccount;
  let revived = null;
  toolStore.deleteAccount = (...a) => { const r = deleteAccount.apply(toolStore, a); revived = signIn('tok-ex-2'); return r; };
  const out = [];
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: hs, out: (l) => out.push(l), env: { USER: 'tester' } }), 0, out.join('\n'));
  assert.equal(revived?.event, 'revived', 'the held mark was revived under the same pid');
  assert.equal(server.accountStatus(pid), 'live');
  assert.equal(count(hs, 'SELECT COUNT(*) n FROM items WHERE holder = ?', holder.id), 0, 'the deleted account\'s items are gone');
  const row = hs.q.byPid.get(pid);
  assert.ok(row, 'the excluded holder row stays as a stripped mark');
  assert.equal(row.excluded, 'cheating', 'the hunt exclusion survives');
  assert.equal(row.name, null, 'its name was stripped');
  assert.equal(Number(row.points), 0, 'its points were cleared');
  assert.notEqual(Number(row.id), Number(holder.id), 'the stripped row gets a new AUTOINCREMENT id');
  assert.match(out.join('\n'), /the hunt exclusion holds/);
});

test('live server: cli delete-account does not wipe a muted account already forgotten and revived with a merged guest bag', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', PM_ENABLED: '1', CHAT_SETTINGS_POLL_MS: '60000' } });
  const hunt = srv.hub.hunt, chat = srv.hub.chat;
  const email = 'live-muted-267@unr.edu';
  // initial signed-in account with a hunt record (7 leaves, 70 pts) and a mute
  const c1 = await player(srv);
  const r1 = await (async () => {
    const n = c1.frames.length;
    c1.send({ t: 'auth_start', email, ...TERMS });
    const sent = await c1.nextAfter(n, (f) => f.t === 'auth' && f.state === 'code_sent');
    const m = c1.frames.length;
    c1.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
    return c1.nextAfter(m, (f) => f.t === 'auth' && f.state === 'signed_in');
  })();
  const pid = r1.account.pid;
  await sleep(50);
  const oldHolder = hunt.store.q.byPid.get(pid);
  assert.ok(oldHolder);
  hunt.store.q.itemAdd.run(oldHolder.id, 'leaf', 7);
  hunt.store.q.addPoints.run(70, oldHolder.id);
  chat._internals.store.addSanction('mute', pid, Date.now() + 3600000, 'test');

  // second guest tab holds a guest bag (5 acorns, 25 pts) and requests a fresh sign-in code
  const g = await player(srv);
  await sleep(50);
  const guestHolder = [...hunt._internals.holders.values()].find((h) => h.kind === 'guest');
  assert.ok(guestHolder);
  guestHolder.id = Number(hunt.store.createGuest(guestHolder.th).id);
  hunt.store.q.itemAdd.run(guestHolder.id, 'acorn', 5);
  hunt.store.q.addPoints.run(25, guestHolder.id);
  const nCode = g.frames.length;
  g.send({ t: 'auth_start', email, ...TERMS });
  const sent2 = await g.nextAfter(nCode, (f) => f.t === 'auth' && f.state === 'code_sent');

  // find the server's live conn for g so we can drive chat.onMessage('auth_code') synchronously inside the CLI window
  const gConn = [...srv.hub.conns.values()].find((c) => c.meta?.hunt?.holder === guestHolder);
  assert.ok(gConn);

  const toolStore = openStore({ file: path.join(srv.dataDir, 'chat.sqlite'), env: {} });
  const toolHunt = openHuntStore({ file: path.join(srv.dataDir, 'hunt.sqlite') });
  t.after(() => { toolStore.close(); toolHunt.close(); });
  const origDel = toolStore.deleteAccount;
  toolStore.deleteAccount = (...a) => {
    const res = origDel.apply(toolStore, a);
    // in the milliseconds between chat commit and cli's forgetAccount, the live server handles auth_code:
    // dropDeleted() forgets oldHolder, auth.verify revives pid, hunt.onAccount creates a new holder and merges guestHolder
    chat.onMessage(gConn, { t: 'auth_code', email, code: sent2.code, ...TERMS });
    return res;
  };
  const out = [];
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: toolHunt, out: (l) => out.push(l), env: { USER: 'tester' } }), 0, out.join('\n'));
  const liveRow = hunt.store.q.byPid.get(pid);
  assert.ok(liveRow, 'revived account holder survives cli.js forgetAccount');
  assert.notEqual(Number(liveRow.id), Number(oldHolder.id), 'it is a brand-new AUTOINCREMENT holder id');
  assert.equal(count(hunt.store, 'SELECT COUNT(*) n FROM items WHERE holder = ? AND kind = ?', liveRow.id, 'leaf'), 0, 'old leaves were forgotten');
  assert.equal(Number(hunt.store.q.itemGet.get(liveRow.id, 'acorn')?.n), 5, 'merged guest bag acorns survived');
  assert.equal(Number(liveRow.points), 25, 'merged guest bag points survived');
  assert.equal(hunt._internals.holders.get(`a:${pid}`)?.id, Number(liveRow.id), 'live server holder points at the existing SQLite row');
  // a subsequent pickup into the revived holder succeeds instead of failing with retired:true
  const pick = hunt.store.pickup({
    holder: Number(liveRow.id), signedIn: true, spot: { id: 'spot-267-m', kind: 'leaf', tier: 'common', place: 'Quad' },
    at: Date.now(), pos: { x: 0, y: 0, z: 0 }, season: { key: '', scoring: false }, conn: 'c', ipHash: 'ip', session: 's', path: {},
    points: 10, setIds: [], rareKinds: [], unlockOf: () => null, everythingUnlock: null, bonus: { set: 0, everything: 0 }, available: () => true,
  });
  assert.equal(pick.ok, true, 'subsequent pickup on revived holder succeeds');
});

test('live server: cli delete-account does not re-strip a hunt-excluded account already stripped and revived with a merged guest bag', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', PM_ENABLED: '1', CHAT_SETTINGS_POLL_MS: '60000' } });
  const hunt = srv.hub.hunt, chat = srv.hub.chat;
  const email = 'live-excl-267@unr.edu';
  const c1 = await player(srv);
  const r1 = await (async () => {
    const n = c1.frames.length;
    c1.send({ t: 'auth_start', email, ...TERMS });
    const sent = await c1.nextAfter(n, (f) => f.t === 'auth' && f.state === 'code_sent');
    const m = c1.frames.length;
    c1.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
    return c1.nextAfter(m, (f) => f.t === 'auth' && f.state === 'signed_in');
  })();
  const pid = r1.account.pid;
  await sleep(50);
  const oldHolder = hunt.store.q.byPid.get(pid);
  assert.ok(oldHolder);
  hunt.store.q.itemAdd.run(oldHolder.id, 'leaf', 7);
  hunt.store.q.addPoints.run(70, oldHolder.id);
  hunt.store.db.prepare('UPDATE holders SET excluded = ? WHERE id = ?').run('cheating', oldHolder.id);

  const g = await player(srv);
  await sleep(50);
  const guestHolder = [...hunt._internals.holders.values()].find((h) => h.kind === 'guest');
  assert.ok(guestHolder);
  guestHolder.id = Number(hunt.store.createGuest(guestHolder.th).id);
  hunt.store.q.itemAdd.run(guestHolder.id, 'acorn', 5);
  hunt.store.q.addPoints.run(25, guestHolder.id);
  const nCode = g.frames.length;
  g.send({ t: 'auth_start', email, ...TERMS });
  const sent2 = await g.nextAfter(nCode, (f) => f.t === 'auth' && f.state === 'code_sent');
  const gConn = [...srv.hub.conns.values()].find((c) => c.meta?.hunt?.holder === guestHolder);
  assert.ok(gConn);

  const toolStore = openStore({ file: path.join(srv.dataDir, 'chat.sqlite'), env: {} });
  const toolHunt = openHuntStore({ file: path.join(srv.dataDir, 'hunt.sqlite') });
  t.after(() => { toolStore.close(); toolHunt.close(); });
  const origDel = toolStore.deleteAccount;
  toolStore.deleteAccount = (...a) => {
    const res = origDel.apply(toolStore, a);
    chat.onMessage(gConn, { t: 'auth_code', email, code: sent2.code, ...TERMS });
    return res;
  };
  const out = [];
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: toolHunt, out: (l) => out.push(l), env: { USER: 'tester' } }), 0, out.join('\n'));
  const liveRow = hunt.store.q.byPid.get(pid);
  assert.ok(liveRow, 'revived excluded holder survives');
  assert.notEqual(Number(liveRow.id), Number(oldHolder.id), 'stripping replaced the row with a strictly greater id');
  assert.equal(liveRow.excluded, 'cheating', 'exclusion still holds');
  assert.ok(liveRow.name && liveRow.name.length > 0, 'revived account name was not re-stripped');
  assert.equal(count(hunt.store, 'SELECT COUNT(*) n FROM items WHERE holder = ? AND kind = ?', liveRow.id, 'leaf'), 0, 'old leaves were forgotten');
  assert.equal(Number(hunt.store.q.itemGet.get(liveRow.id, 'acorn')?.n), 5, 'merged guest bag acorns survived');
  assert.equal(Number(liveRow.points), 25, 'merged guest bag points survived');
  assert.equal(hunt._internals.holders.get(`a:${pid}`)?.id, Number(liveRow.id), 'live server holder matches the replaced row');
});

test('cli delete-account on an account with no prior hunt record or an already-stripped mark does not wipe a concurrently revived holder', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hunt-267-edge-'));
  const file = path.join(dir, 'chat.sqlite');
  const server = openStore({ file, env: {} });
  const toolStore = openStore({ file, env: {} });
  const hs = openHuntStore({ file: path.join(dir, 'hunt.sqlite') });
  t.after(() => { server.close(); toolStore.close(); hs.close(); rmSync(dir, { recursive: true, force: true }); });

  // case A: muted account with NO prior hunt record; revived + gets a brand-new holder (the CLI must not read
  // accountStatus or call forgetAccount at all when beforeHunt was null)
  const a1 = server.signIn({ emailHash: 'eh-nohunt', name: () => 'Calm Otter 13', ipHash: 'ip', terms: null, tokenHash: 't-nh-1', sessionMs: 3600000 });
  const pidA = a1.row.pid;
  server.addSanction('mute', pidA, Date.now() + 3600000, 'test');
  let statusReads = 0, forgetCalls = 0;
  const origStatus = toolStore.accountStatus, origForget = hs.forgetAccount;
  toolStore.accountStatus = (...a) => { statusReads++; return origStatus.apply(toolStore, a); };
  hs.forgetAccount = (...a) => { forgetCalls++; return origForget.apply(hs, a); };
  const origDel = toolStore.deleteAccount;
  toolStore.deleteAccount = (...a) => {
    const r = origDel.apply(toolStore, a);
    server.signIn({ emailHash: 'eh-nohunt', name: () => 'Fresh Hawk 14', ipHash: 'ip', terms: null, tokenHash: 't-nh-2', sessionMs: 3600000 });
    const nh = hs.account(pidA, 'Fresh Hawk 14');
    hs.q.itemAdd.run(nh.id, 'acorn', 2);
    return r;
  };
  const outA = [];
  assert.equal(run(['delete-account', pidA, '--yes'], { store: toolStore, huntStore: hs, out: (l) => outA.push(l), env: { USER: 'tester' } }), 0);
  assert.equal(statusReads, 0, 'no post-commit accountStatus read when no hunt row existed before deletion');
  assert.equal(forgetCalls, 0, 'no forgetAccount call when no hunt row existed before deletion');
  const rowA = hs.q.byPid.get(pidA);
  assert.ok(rowA, 'new holder of revived account with no prior hunt record survives');
  assert.equal(Number(hs.q.itemGet.get(rowA.id, 'acorn')?.n), 2);
  assert.match(outA.join('\n'), /hunt: no record/);

  // case B: already-stripped excluded mark deleted a second time; revived into same row id — CLI does not read
  // accountStatus or call forgetAccount
  toolStore.deleteAccount = origDel;
  toolStore.accountStatus = origStatus;
  hs.forgetAccount = origForget;
  const b1 = server.signIn({ emailHash: 'eh-strip2', name: () => 'Calm Otter 15', ipHash: 'ip', terms: null, tokenHash: 't-st-1', sessionMs: 3600000 });
  const pidB = b1.row.pid;
  const hb = hs.account(pidB, 'Calm Otter 15');
  hs.db.prepare('UPDATE holders SET excluded = ? WHERE id = ?').run('cheating', hb.id);
  assert.equal(run(['delete-account', pidB, '--yes'], { store: toolStore, huntStore: hs, out: () => {}, env: { USER: 'tester' } }), 0);
  assert.equal(hs.q.byPid.get(pidB).name, null, 'already stripped after first delete');
  statusReads = 0; forgetCalls = 0;
  toolStore.accountStatus = (...a) => { statusReads++; return origStatus.apply(toolStore, a); };
  hs.forgetAccount = (...a) => { forgetCalls++; return origForget.apply(hs, a); };
  toolStore.deleteAccount = (...a) => {
    const r = origDel.apply(toolStore, a);
    server.signIn({ emailHash: 'eh-strip2', name: () => 'Fresh Hawk 16', ipHash: 'ip', terms: null, tokenHash: 't-st-2', sessionMs: 3600000 });
    const rb = hs.account(pidB, 'Fresh Hawk 16');
    hs.q.itemAdd.run(rb.id, 'acorn', 4);
    return r;
  };
  const outB = [];
  assert.equal(run(['delete-account', pidB, '--yes'], { store: toolStore, huntStore: hs, out: (l) => outB.push(l), env: { USER: 'tester' } }), 0);
  assert.equal(statusReads, 0, 'no post-commit accountStatus read when pre-deletion holder was already cleanly stripped');
  assert.equal(forgetCalls, 0, 'no forgetAccount call when pre-deletion holder was already cleanly stripped');
  assert.match(outB.join('\n'), /hunt: already stripped \(the hunt exclusion holds: only the stripped hunt row with it stays\)/);
  const rowB = hs.q.byPid.get(pidB);
  assert.equal(rowB.name, 'Fresh Hawk 16', 'revived account from already-stripped mark keeps its name');
  assert.equal(Number(hs.q.itemGet.get(rowB.id, 'acorn')?.n), 4, 'and its new finds');
});

test('cli delete-account after hunt-exclude -> delete-account -> hunt-include immediately removes the unexcluded stripped row', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hunt-267-unexcl-'));
  const file = path.join(dir, 'chat.sqlite');
  const server = openStore({ file, env: {} });
  const toolStore = openStore({ file, env: {} });
  const hs = openHuntStore({ file: path.join(dir, 'hunt.sqlite') });
  t.after(() => { server.close(); toolStore.close(); hs.close(); rmSync(dir, { recursive: true, force: true }); });

  const acc = server.signIn({ emailHash: 'eh-unexcl', name: () => 'Calm Otter 17', ipHash: 'ip', terms: null, tokenHash: 't-un-1', sessionMs: 3600000 });
  const pid = acc.row.pid;
  const h = hs.account(pid, 'Calm Otter 17');
  hs.q.itemAdd.run(h.id, 'leaf', 3);
  hs.q.addPoints.run(30, h.id);
  assert.equal(await run(['hunt-exclude', pid, 'cheating'], { store: toolStore, huntStore: hs, out: () => {}, env: { USER: 'tester' } }), 0);
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: hs, out: () => {}, env: { USER: 'tester' } }), 0);
  const stripped = hs.q.byPid.get(pid);
  assert.ok(stripped && stripped.name == null && stripped.excluded === 'cheating');
  assert.equal(await run(['hunt-include', pid], { store: toolStore, huntStore: hs, out: () => {}, env: { USER: 'tester' } }), 0);
  assert.equal(hs.q.byPid.get(pid)?.excluded, null);

  let statusReads = 0;
  const origStatus = toolStore.accountStatus;
  toolStore.accountStatus = (...a) => { statusReads++; return origStatus.apply(toolStore, a); };
  const out = [];
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: hs, out: (l) => out.push(l), env: { USER: 'tester' } }), 0, out.join('\n'));
  assert.equal(statusReads, 0, 'no post-commit accountStatus read');
  assert.equal(hs.q.byPid.get(pid), undefined, 'unexcluded stripped hunt row is deleted immediately');
  assert.equal(server.q.accByPid.get(pid), undefined, 'chat deletion mark is deleted');
  assert.match(out.join('\n'), /hunt: holders=1/);
});

test('live server: muted account after hunt-exclude -> delete-account -> hunt-include -> delete-account survives concurrent revival', async (t) => {
  const srv = await huntServer(t, { env: { CHAT_ENABLED: '1', PM_ENABLED: '1', CHAT_SETTINGS_POLL_MS: '60000' } });
  const hunt = srv.hub.hunt, chat = srv.hub.chat;
  const email = 'live-unexcl-267@unr.edu';
  const c1 = await player(srv);
  const r1 = await (async () => {
    const n = c1.frames.length;
    c1.send({ t: 'auth_start', email, ...TERMS });
    const sent = await c1.nextAfter(n, (f) => f.t === 'auth' && f.state === 'code_sent');
    const m = c1.frames.length;
    c1.send({ t: 'auth_code', email, code: sent.code, ...TERMS });
    return c1.nextAfter(m, (f) => f.t === 'auth' && f.state === 'signed_in');
  })();
  const pid = r1.account.pid;
  await sleep(50);
  const toolStore = openStore({ file: path.join(srv.dataDir, 'chat.sqlite'), env: {} });
  const toolHunt = openHuntStore({ file: path.join(srv.dataDir, 'hunt.sqlite') });
  t.after(() => { toolStore.close(); toolHunt.close(); });
  toolStore.addSanction('mute', pid, Date.now() + 3600000, 'test');
  assert.equal(await run(['hunt-exclude', pid, 'cheating'], { store: toolStore, huntStore: toolHunt, out: () => {}, env: { USER: 'tester' } }), 0);
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: toolHunt, out: () => {}, env: { USER: 'tester' } }), 0);
  assert.equal(await run(['hunt-include', pid], { store: toolStore, huntStore: toolHunt, out: () => {}, env: { USER: 'tester' } }), 0);
  const strippedRow = hunt.store.q.byPid.get(pid);
  assert.ok(strippedRow && strippedRow.name == null && strippedRow.excluded == null);

  const g = await player(srv);
  await sleep(50);
  const guestHolder = [...hunt._internals.holders.values()].find((h) => h.kind === 'guest');
  assert.ok(guestHolder);
  guestHolder.id = Number(hunt.store.createGuest(guestHolder.th).id);
  hunt.store.q.itemAdd.run(guestHolder.id, 'acorn', 3);
  hunt.store.q.addPoints.run(15, guestHolder.id);
  const nCode = g.frames.length;
  g.send({ t: 'auth_start', email, ...TERMS });
  const sent2 = await g.nextAfter(nCode, (f) => f.t === 'auth' && f.state === 'code_sent');
  const gConn = [...srv.hub.conns.values()].find((c) => c.meta?.hunt?.holder === guestHolder);
  assert.ok(gConn);

  const origDel = toolStore.deleteAccount;
  toolStore.deleteAccount = (...a) => {
    const res = origDel.apply(toolStore, a);
    chat.onMessage(gConn, { t: 'auth_code', email, code: sent2.code, ...TERMS });
    return res;
  };
  const out = [];
  assert.equal(run(['delete-account', pid, '--yes'], { store: toolStore, huntStore: toolHunt, out: (l) => out.push(l), env: { USER: 'tester' } }), 0, out.join('\n'));
  const liveRow = hunt.store.q.byPid.get(pid);
  assert.ok(liveRow, 'revived holder survives cli.js forgetAccount');
  assert.ok(Number(liveRow.id) > Number(strippedRow.id), 'dropDeleted removed the old stripped row before revival created a higher id');
  assert.equal(Number(hunt.store.q.itemGet.get(liveRow.id, 'acorn')?.n), 3);
  assert.equal(Number(liveRow.points), 15);
});
