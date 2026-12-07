// Deleting an account deletes its hunt record (hunt.sqlite) too: the account's holder and every row under it, the guest
// bags merged into it; an exclusion survives like a mute (a stripped row and a deletion mark); chat commits first, the
// hunt follows, and a reconciliation makes it true after a crash in between or a deletion by the admin tool while the
// server runs (docs/SAFETY.md §12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openHuntStore } from './store.js';
import { openStore } from '../chat/store.js';
import { run, runHunt } from '../admin/cli.js';
import { huntServer, player, signIn, activeSeason, tmpDir, sleep } from './testkit.js';

const CHILD = ['items', 'pieces', 'sets_done', 'unlocks', 'taken', 'finds', 'pickups', 'scores'];
const NOBAN = { isBanned: () => null };
const PID_A = 'AAAAAAAAAAAA', PID_B = 'BBBBBBBBBBBB';

/** every row in hunt.sqlite that belongs to holder id `id` */
function rowsOf(hs, id) {
  let n = Number(hs.db.prepare('SELECT COUNT(*) n FROM holders WHERE id = ?').get(id).n);
  for (const tb of CHILD) n += Number(hs.db.prepare(`SELECT COUNT(*) n FROM ${tb} WHERE holder = ?`).get(id).n);
  return n;
}
/** a holder with a row in every table: items, a set piece and the set, an unlock, a taken spot, a find, a pickup with
 * its IP hash, session and path, a season score */
function fill(hs, id, tag, t = 1000) {
  hs.q.itemAdd.run(id, 'leaf', 3);
  hs.q.pieceAdd.run(id, 's1', 'quad', 2, t);
  hs.q.setDone.run(id, 's1', 'quad', t);
  hs.q.unlockAdd.run(id, `hat-${tag}`, t);
  hs.q.take.run(id, `spot-${tag}`, t);
  hs.q.findAdd.run(id, t, 'leaf', null, null, 'The Quad');
  hs.q.pickAdd.run(id, t, `spot-${tag}`, 'leaf', null, null, 1, 2, 3, 's1', 1, 5, 1, `c#${tag}`, `iphash-${tag}`, `sess-${tag}`, '{"distM":30}');
  hs.q.scorePut.run('s1', id, 5, t, 0, null);
}
function chatAccount(cs, pid, emailHash, created = 1000) { cs.q.accInsert.run(pid, emailHash, `Name ${pid.slice(0, 2)} 1`, created, created, 'ip'); }
const cliRun = (args, { store, huntStore }) => { const out = []; const code = run(args, { store, huntStore, out: (l) => out.push(l), env: { USER: 'tester' } }); return { code, text: out.join('\n') }; };

/** chat store + hunt store (memory), account A (holder with rows, a guest bag merged into it with leftovers), account
 * B (holder with rows), an unrelated guest bag G2 with rows */
function world() {
  const cs = openStore({ file: ':memory:', env: {} });
  const hs = openHuntStore({ file: ':memory:' });
  chatAccount(cs, PID_A, 'ehA'); chatAccount(cs, PID_B, 'ehB');
  const a = hs.account(PID_A, 'Calm Otter 11'), b = hs.account(PID_B, 'Bold Hawk 22');
  fill(hs, a.id, 'a'); fill(hs, b.id, 'b');
  const g1 = hs.createGuest('tok-g1'); fill(hs, g1.id, 'g1');
  assert.equal(hs.merge(g1.id, a.id, () => false), true);
  hs.q.findAdd.run(g1.id, 5, 'leaf', null, null, 'left over'); // a row still under the retired bag
  const g2 = hs.createGuest('tok-g2'); fill(hs, g2.id, 'g2');
  return { cs, hs, a, b, g1, g2, close() { cs.close(); hs.close(); } };
}

test('I1/I5: delete-account removes the hunt record: the holder, every row under it, the merged guest bag; counts printed, no contents', () => {
  const w = world();
  try {
    const before = { b: rowsOf(w.hs, w.b.id), g2: rowsOf(w.hs, w.g2.id) };
    assert.ok(rowsOf(w.hs, w.a.id) > CHILD.length && rowsOf(w.hs, w.g1.id) > 1);
    assert.deepEqual(w.hs.standing('s1', 'points', NOBAN).all.map((r) => r.pid).sort(), [PID_A, PID_B]);
    const r = cliRun(['delete-account', PID_A, '--yes'], { store: w.cs, huntStore: w.hs });
    assert.equal(r.code, 0, r.text);
    assert.equal(rowsOf(w.hs, w.a.id), 0, 'nothing left under the account holder');
    assert.equal(rowsOf(w.hs, w.g1.id), 0, 'nor under the guest bag merged into it');
    assert.equal(w.hs.q.byPid.get(PID_A), undefined);
    assert.equal(Number(w.hs.db.prepare("SELECT COUNT(*) n FROM pickups WHERE ip_hash = 'iphash-a' OR session = 'sess-a' OR ip_hash = 'iphash-g1'").get().n), 0);
    assert.deepEqual({ b: rowsOf(w.hs, w.b.id), g2: rowsOf(w.hs, w.g2.id) }, before, 'other accounts and unmerged guest bags untouched');
    assert.deepEqual(w.hs.standing('s1', 'points', NOBAN).all.map((x) => x.pid), [PID_B], 'the standing no longer lists it');
    // what it removed: counts per table, never contents
    assert.match(r.text, /hunt: holders=2 items=\d+ pieces=\d+ sets_done=\d+ unlocks=\d+ taken=\d+ finds=\d+ pickups=\d+ scores=\d+/);
    for (const s of ['Calm Otter', 'iphash', 'sess-a', 'The Quad']) assert.ok(!r.text.includes(s), `no ${s} in the output`);
    // the audit row as before
    assert.equal(Number(w.cs.db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'account_delete'").get().n), 1);
    // a pickup still in flight under the old holder id writes nothing
    const p = w.hs.pickup({ holder: w.a.id, spot: { id: 'spot-x', kind: 'leaf' }, at: 9, available: () => true });
    assert.equal(p.ok, false);
    assert.equal(rowsOf(w.hs, w.a.id), 0);
  } finally { w.close(); }
});

test('I2: an excluded account deleted keeps a stripped hunt row and a deletion mark; revived at sign-in, still excluded; hunt-include then purge retires both', async () => {
  const w = world();
  try {
    assert.equal(await runHunt('hunt-exclude', [PID_A, 'review'], { env: {}, out: () => {}, huntStore: w.hs, chatStore: w.cs }), 0);
    const r = cliRun(['delete-account', PID_A, '--yes'], { store: w.cs, huntStore: w.hs });
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /exclusion/);
    // chat: a mark (no sanction), so the same address maps to the same pid again
    const mark = w.cs.q.accByPid.get(PID_A);
    assert.ok(mark && mark.deleted, 'the chat row stays as a deletion mark');
    assert.equal(w.cs.accountStatus(PID_A), 'held');
    // hunt: only pid, kind, created, excluded
    const h = w.hs.q.byPid.get(PID_A);
    assert.ok(h);
    assert.equal(h.kind, 'account'); assert.equal(h.excluded, 'review'); assert.equal(h.name, null); assert.equal(Number(h.points), 0);
    assert.equal(rowsOf(w.hs, h.id), 1, 'the holder row alone, no child rows');
    assert.equal(rowsOf(w.hs, w.g1.id), 0, 'the merged guest bag is gone');
    // nothing retires it while excluded: retireMarks, the chat purge, the tool's purge
    assert.equal(w.cs.retireMarks(), 0);
    assert.equal(cliRun(['purge', '30'], { store: w.cs, huntStore: w.hs }).code, 0);
    assert.equal(w.cs.accountStatus(PID_A), 'held');
    assert.ok(w.hs.q.byPid.get(PID_A), 'the stripped row stays');
    // the same address signs in again: the same pid, revived (as for a mute), still excluded
    const back = w.cs.signIn({ emailHash: 'ehA', name: () => 'Fresh Name 7', ipHash: 'ip', terms: null, tokenHash: 'th1', sessionMs: 60000 });
    assert.equal(back.state, 'signed_in'); assert.equal(back.event, 'revived'); assert.equal(back.row.pid, PID_A);
    const again = w.hs.account(PID_A, 'Fresh Name 7');
    assert.equal(again.excluded, 'review', 'still excluded');
    w.hs.q.scorePut.run('s1', again.id, 9, 2000, 0, null);
    assert.ok(!w.hs.standing('s1', 'points', NOBAN).all.some((x) => x.pid === PID_A), 'and out of the standing');
    // deleted again while excluded, then hunt-include: the next purge retires the mark and the stripped row
    assert.equal(cliRun(['delete-account', PID_A, '--yes'], { store: w.cs, huntStore: w.hs }).code, 0);
    assert.equal(w.cs.accountStatus(PID_A), 'held');
    assert.equal(await runHunt('hunt-include', [PID_A], { env: {}, out: () => {}, huntStore: w.hs, chatStore: w.cs }), 0);
    assert.equal(w.cs.accountStatus(PID_A), 'gone', 'the hold is released with the exclusion');
    const p = cliRun(['purge', '30'], { store: w.cs, huntStore: w.hs });
    assert.equal(p.code, 0, p.text);
    assert.equal(w.cs.q.accByPid.get(PID_A), undefined, 'the mark is retired');
    assert.equal(w.hs.q.byPid.get(PID_A), undefined, 'and the stripped hunt row with it');
    assert.ok(w.hs.q.byPid.get(PID_B), 'B untouched');
  } finally { w.close(); }
});

test('I2: a mark that is banned and excluded: retired neither when the ban ends nor before hunt-include', async () => {
  const w = world();
  try {
    await runHunt('hunt-exclude', [PID_A], { env: {}, out: () => {}, huntStore: w.hs, chatStore: w.cs });
    w.cs.addSanction('ban', PID_A, Date.now() + 60000, 'test');
    assert.equal(cliRun(['delete-account', PID_A, '--yes'], { store: w.cs, huntStore: w.hs }).code, 0);
    w.cs.liftSanction('ban', PID_A);
    assert.equal(w.cs.retireMarks(), 0, 'the exclusion still holds the mark');
    assert.ok(w.hs.q.byPid.get(PID_A)?.excluded);
  } finally { w.close(); }
});

test('I3: chat deleted but the hunt part never ran (a crash between the two files): the server start forgets it; orphans go; holders the chat file does not know stay', async (t) => {
  const dir = tmpDir(t);
  const T0 = Date.now() - 86400000;
  {
    const cs = openStore({ env: { DATA_DIR: dir } });
    const hs = openHuntStore({ env: { DATA_DIR: dir }, now: () => T0 + 5000 });
    chatAccount(cs, PID_A, 'ehA', T0); chatAccount(cs, PID_B, 'ehB', T0);
    const a = hs.account(PID_A, 'Calm Otter 11'), b = hs.account(PID_B, 'Bold Hawk 22');
    fill(hs, a.id, 'a'); fill(hs, b.id, 'b');
    const g = hs.createGuest('tok-g'); fill(hs, g.id, 'g'); // a guest bag of nobody's: untouched
    // holders whose pid this chat file does not know (a chat.sqlite replaced, or restored from an older copy): never
    // touched, whether older or newer than its accounts. Nothing is forgotten by absence alone (review of #171, Opus)
    const old = openHuntStore({ env: { DATA_DIR: dir }, now: () => T0 - 5000 });
    const c = old.account('CCCCCCCCCCCC', 'Old One 1'); fill(old, c.id, 'c'); old.close();
    const d = hs.account('DDDDDDDDDDDD', 'Later One 1'); fill(hs, d.id, 'd');
    hs.q.findAdd.run(99999, 5, 'leaf', null, null, 'orphan'); // a row whose holder does not exist
    assert.ok(cs.deleteAccount(PID_A, 'tester')); // the chat half only
    cs.close(); hs.close();
  }
  const srv = await huntServer(t, { env: { DATA_DIR: dir } });
  const hs = srv.hub.hunt.store;
  assert.equal(hs.q.byPid.get(PID_A), undefined, 'the deleted account\'s record is gone at start');
  assert.ok(hs.q.byPid.get(PID_B), 'a live account keeps its record');
  for (const [pid, tag] of [['CCCCCCCCCCCC', 'c'], ['DDDDDDDDDDDD', 'd']]) {
    assert.ok(hs.q.byPid.get(pid), `a holder the chat file does not know is kept (${tag})`);
    assert.ok(rowsOf(hs, hs.q.byPid.get(pid).id) > 1, `with everything under it (${tag})`);
  }
  assert.ok(rowsOf(hs, hs.q.byToken.get('tok-g').id) > 1, 'an unmerged guest bag is kept');
  assert.equal(Number(hs.db.prepare('SELECT COUNT(*) n FROM finds WHERE holder = 99999').get().n), 0, 'orphan rows removed');
});

test('I3/I4: the admin tool deletes a signed-in player while the server runs (chat half only): the poll signs it out, forgets the record and drops the live holder', async (t) => {
  const srv = await huntServer(t);
  const a = await player(srv), b = await player(srv);
  const ra = await signIn(a, 'tooldel@unr.edu'); await signIn(b, 'stays@unr.edu');
  const pid = ra.account.pid;
  await sleep(50);
  const hunt = srv.hub.hunt;
  const h = hunt.store.q.byPid.get(pid);
  assert.ok(h, 'the account holder exists');
  fill(hunt.store, h.id, 'live');
  assert.ok(hunt._internals.holders.has(`a:${pid}`));
  // a second process (the admin tool) deletes the account in chat.sqlite only, as if it crashed before the hunt part
  const tool = openStore({ env: { DATA_DIR: srv.dataDir } });
  assert.ok(tool.deleteAccount(pid, 'tester'));
  tool.close();
  const out = await a.next((f) => f.t === 'auth' && f.state === 'signed_out', 3000);
  assert.equal(out.reason, 'deleted');
  const bag = await a.next((f) => f.t === 'hunt' && f.bagToken, 3000);
  assert.ok(bag.bagToken, 'the socket continues as a guest with a fresh guest bag');
  await sleep(50);
  assert.equal(hunt.store.q.byPid.get(pid), undefined, 'the record is forgotten');
  assert.equal(rowsOf(hunt.store, h.id), 0);
  assert.equal(hunt._internals.holders.has(`a:${pid}`), false, 'the live holder is dropped');
  assert.equal(hunt._internals.trails.has(`a:${pid}`), false);
});

test('I4: own deletion over real sockets: newer tab replaces older, active tab continues as guest with fresh bag, record and live holder go, other player\'s standing no longer lists it', async (t) => {
  const srv = await huntServer(t, { season: activeSeason() });
  const a1 = await player(srv), b = await player(srv);
  const ra = await signIn(a1, 'selfgone@unr.edu'); const rb = await signIn(b, 'other@unr.edu');
  const a2 = await player(srv, { auth: ra.token }); // a second tab replaces a1 (single-session newest-wins)
  assert.deepEqual(await a1.next((f) => f.t === 'session_replaced', 3000), { t: 'session_replaced' });
  assert.equal(await a1.closedP, 4001);
  await sleep(50);
  const hunt = srv.hub.hunt;
  const ha = hunt.store.q.byPid.get(ra.account.pid), hb = hunt.store.q.byPid.get(rb.account.pid);
  assert.ok(ha && hb);
  hunt.store.q.scorePut.run('s1', ha.id, 50, Date.now(), 0, null);
  hunt.store.q.scorePut.run('s1', hb.id, 10, Date.now(), 0, null);
  fill(hunt.store, ha.id, 'self');
  b.send({ t: 'standing' });
  const st1 = await b.next((f) => f.t === 'standing');
  assert.equal(st1.top.length, 2, 'both listed before');
  const n2 = a2.frames.length;
  a2.send({ t: 'account_delete', confirm: 'delete' });
  const so = await a2.nextAfter(n2, (f) => f.t === 'auth' && f.state === 'signed_out');
  assert.equal(so.reason, 'deleted');
  const g = await a2.nextAfter(n2, (f) => f.t === 'hunt' && f.bagToken);
  assert.ok(g.bagToken, 'a fresh guest bag');
  assert.equal(g.bag.points, 0);
  await sleep(50);
  assert.equal(hunt.store.q.byPid.get(ra.account.pid), undefined);
  assert.equal(rowsOf(hunt.store, ha.id), 0);
  assert.equal(hunt._internals.holders.has(`a:${ra.account.pid}`), false);
  const nb = b.frames.length;
  b.send({ t: 'standing' });
  const st2 = await b.nextAfter(nb, (f) => f.t === 'standing');
  assert.deepEqual(st2.top.map((r) => r.points), [10], 'the deleted account is no longer listed');
  assert.ok(hunt.store.q.byPid.get(rb.account.pid), 'the other account keeps its record');
});

test('I2 over real sockets: an excluded player deletes itself: a mark and a stripped row; signing in again gives the same pid, still excluded', async (t) => {
  const srv = await huntServer(t, { season: activeSeason() });
  const a = await player(srv);
  const ra = await signIn(a, 'excl@unr.edu');
  const pid = ra.account.pid;
  await sleep(50);
  const hunt = srv.hub.hunt, cs = srv.hub.chat._internals.store;
  fill(hunt.store, hunt.store.q.byPid.get(pid).id, 'x');
  assert.equal(await runHunt('hunt-exclude', [pid, 'review'], { env: {}, out: () => {}, huntStore: hunt.store, chatStore: cs }), 0);
  const n = a.frames.length;
  a.send({ t: 'account_delete', confirm: 'delete' });
  await a.nextAfter(n, (f) => f.t === 'auth' && f.state === 'signed_out');
  await sleep(50);
  assert.equal(cs.accountStatus(pid), 'held');
  const h = hunt.store.q.byPid.get(pid);
  assert.equal(h.excluded, 'review'); assert.equal(h.name, null); assert.equal(rowsOf(hunt.store, h.id), 1);
  const b = await player(srv);
  const rb = await signIn(b, 'excl@unr.edu');
  assert.equal(rb.account.pid, pid, 'the same pid again');
  await sleep(50);
  assert.equal(hunt.store.q.byPid.get(pid).excluded, 'review', 'still excluded');
  assert.equal(hunt.excluded(pid), true);
});

// review of #171 (Opus): only chat.sqlite restored from an older copy. Nothing in the hunt is forgotten by absence.
test('a chat.sqlite restored from an older copy: accounts made since keep their hunt records; an audited deletion and a stripped row of an unknown pid still go', () => {
  const cs = openStore({ file: ':memory:', env: {} });   // the restored copy: it knows A and B, and that B was deleted
  const hs = openHuntStore({ file: ':memory:' });
  chatAccount(cs, PID_A, 'ehA');
  chatAccount(cs, PID_B, 'ehB');
  const a = hs.account(PID_A, 'Calm Otter 11'), b = hs.account(PID_B, 'Bold Hawk 22');
  const later = hs.account('EEEEEEEEEEEE', 'Made Later 5');   // signed up after the copy was taken
  const strip = hs.account('FFFFFFFFFFFF', 'Was Excluded 6'); // excluded, deleted, stripped; its mark is not in the copy
  for (const [h, tag] of [[a, 'a'], [b, 'b'], [later, 'e']]) fill(hs, h.id, tag);
  hs.db.prepare('UPDATE holders SET excluded = ? WHERE id = ?').run(1000, strip.id);
  hs.forgetAccount('FFFFFFFFFFFF', { keepExcluded: true });
  assert.equal(hs.q.byPid.get('FFFFFFFFFFFF').name, null, 'the fixture: a stripped row');
  assert.ok(cs.deleteAccount(PID_B, 'tester'));               // the chat half only
  const r = hs.reconcileWithChat(cs);
  assert.deepEqual(r.forgotten.sort(), [PID_B, 'FFFFFFFFFFFF'].sort());
  assert.ok(rowsOf(hs, hs.q.byPid.get(PID_A).id) > 1, 'a live account keeps its record');
  assert.ok(hs.q.byPid.get('EEEEEEEEEEEE'), 'an account the restored copy does not know keeps its holder');
  assert.ok(rowsOf(hs, hs.q.byPid.get('EEEEEEEEEEEE').id) > 1, 'and everything under it');
  assert.equal(hs.q.byPid.get(PID_B), undefined, 'the deletion the audit names is carried out');
  assert.equal(hs.q.byPid.get('FFFFFFFFFFFF'), undefined, 'a stripped row nothing holds is retired');
  // twice is the same
  assert.deepEqual(hs.reconcileWithChat(cs), { forgotten: [], orphans: 0 });
  cs.close(); hs.close();
});
