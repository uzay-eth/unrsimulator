// ECON client: hello timing, rev ordering, req ids and retries, econ_cfg on:false, visitors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, makeReq, normalizeState } from './client.js';
import { validReq } from '../../shared/econ.js';
import { fakeNet, fakeYear, econState, item, ready } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';

test('econ_hello goes only after year_state, once per connection, and again after a reconnect', () => {
  const net = fakeNet();
  const year = fakeYear({ online: false, serverAuthoritative: false });
  createEconClient({ net, year });
  net.recv({ t: 'econ_cfg', on: true });
  assert.equal(net.of('econ_hello').length, 0, 'no hello before year_state');
  year.set({ online: true, serverAuthoritative: true });
  assert.equal(net.of('econ_hello').length, 1);
  year.set({ level: 2 });
  net.recv({ t: 'econ_cfg', on: true });
  assert.equal(net.of('econ_hello').length, 1, 'one hello per connection');
  net.state = 'closed'; net.emit('state', 'closed'); year.set({ online: false });
  net.state = 'online'; net.emit('state', 'online');
  assert.equal(net.of('econ_hello').length, 1, 'reconnected, but year_state has not come yet');
  year.set({ online: true });
  assert.equal(net.of('econ_hello').length, 2, 'hello again after the reconnect');
  // a different holder on the same socket (sign-in, merge): YEAR has re-bound it, so a hello for the new holder (its
  // catch-ups and study tasks run on hello; rebind-hello.test.mjs)
  net.auth.account = { pid: 'pidA', name: 'A' }; // the link names the account (CI2-1: YEAR's kind agrees with it)
  year.set({ holderKind: 'account' });
  assert.equal(net.of('econ_hello').length, 3);
});

test('rev order: lower and equal revs are dropped, also across a holder change; only a new socket starts over', () => {
  const { net, year, client } = ready();
  net.recv(econState({ rev: 10, silver: 100 })); // guest
  assert.equal(client.state.silver, 100);
  net.auth.account = { pid: 'pidA', name: 'A' }; // the link names the account (CI2-1)
  year.set({ holderKind: 'account' }); // sign-in on the same socket: rev keeps counting
  assert.equal(client.lastRev, 10, 'a holder change does not reset the order');
  assert.equal(client.state, null, 'the guest\'s state is gone (resetIdentity): no data until the account\'s');
  net.recv(econState({ rev: 4, silver: 40 }));
  assert.equal(client.state, null, 'stale rev 4 dropped');
  net.recv(econState({ rev: 11, silver: 110 }));
  assert.equal(client.state.silver, 110, 'rev 11 applied');
  net.recv(econState({ rev: 11, silver: 999 }));
  assert.equal(client.state.silver, 110, 'an equal rev is dropped');
  net.recv(econState({ rev: undefined, silver: 1 }));
  net.recv(econState({ rev: '12', silver: 2 }));
  net.recv(econState({ rev: NaN, silver: 3 }));
  assert.equal(client.state.silver, 110, 'no numeric rev: dropped');
  assert.equal(client.lastRev, 11);
  // a frame that arrives after the socket closed is never applied, whatever its rev
  net.state = 'closed'; net.emit('state', 'closed');
  net.recv(econState({ rev: 50, silver: 500 }));
  assert.equal(client.state, null, 'the closed socket\'s state is gone, and a frame after the close is dropped');
  assert.equal(client.lastRev, 11, 'closing alone does not reset the order');
  // a new socket counts from the start again: its rev 1 is accepted
  net.state = 'online'; net.emit('state', 'online');
  net.recv(econState({ rev: 1, silver: 10 }));
  assert.equal(client.state.silver, 10, 'new socket rev 1 accepted');
  assert.equal(client.lastRev, 1);
});

test('req: 16 chars of [A-Za-z0-9_-], fresh per action, never reused; nothing is resent on a new socket', () => {
  for (let i = 0; i < 200; i++) {
    const r = makeReq();
    assert.match(r, /^[A-Za-z0-9_-]{16}$/);
    assert.ok(validReq(r));
  }
  const { net, year, client } = ready({ state: { items: [item(7, 'chest.book', 0), item(8, 'book.cse', 1)] } });
  const r1 = client.use(7, { slot: 0, kind: 'chest.book' });
  assert.ok(r1);
  assert.deepEqual(net.last(), { t: 'econ_use', req: r1, itemId: 7 });
  assert.equal(client.use(7), null, 'a double click does not send the same action twice');
  assert.equal(client.isBusy('use:7'), true);
  const r2 = client.enrol('cse-1');
  assert.ok(r2 && r2 !== r1);
  assert.deepEqual(net.last(), { t: 'econ_enrol', req: r2, courseId: 'cse-1' });
  // answered on this socket: the answer carries the action it belonged to
  const results = [];
  client.on('result', (r) => results.push(r));
  net.recv({ t: 'econ_result', req: r1, ok: true, opened: [{ kind: 'book.cse', qty: 2 }] });
  assert.equal(results[0].action.t, 'econ_use');
  assert.equal(results[0].meta.kind, 'chest.book');
  assert.equal(client.isBusy('use:7'), false);
  // the socket drops before r2's answer: nothing goes again on the new one, the server's next state tells
  net.state = 'closed'; net.emit('state', 'closed'); year.set({ online: false });
  assert.equal(client.pending.length, 0);
  net.sent.length = 0;
  net.state = 'online'; net.emit('state', 'online'); year.set({ online: true });
  assert.deepEqual(net.sent.map((m) => m.t), ['econ_hello']);
  // r2's answer arriving late (on the new socket) is not shown
  net.recv({ t: 'econ_result', req: r2, ok: true });
  assert.equal(results.length, 1);
  // a new action on the same item gets a NEW req
  const r3 = client.use(7);
  assert.ok(r3 && r3 !== r1 && r3 !== r2);
  // nothing goes while offline
  net.state = 'closed'; net.emit('state', 'closed');
  assert.equal(client.sort(), null);
  assert.equal(client.canAct, false);
});

test('econ_cfg on:false: no state is kept and nothing is mounted', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 7, department: null });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: false });
  net.recv(econState({ items: [item(1, 'chest.book', 0)] }));
  ui.update(1);
  assert.equal(econ.active, false);
  assert.equal(econ.state, null);
  assert.equal(econ.toggleInventory(), false, 'the I key falls back to the hunt bag');
  // one hello may have gone at install, before econ_cfg was known (the cfg can come before this chunk listens);
  // once the server said off, nothing more goes, not even after a reconnect
  const before = net.sent.length;
  assert.ok(net.of('econ_hello').length <= 1);
  net.state = 'closed'; net.emit('state', 'closed'); year.set({ online: false });
  net.state = 'online'; net.emit('state', 'online'); year.set({ online: true });
  assert.equal(econ._.client.use(1), null);
  assert.equal(net.sent.length, before);
  assert.equal(hud.querySelectorAll('.econ-inv').length, 0);
  assert.equal(hud.querySelectorAll('.econ-declare').length, 0, 'no Declare card even at Level 7');
  const dock = hud.querySelector('.econ-dock');
  assert.ok(!dock || dock.hidden);
  econ.dispose();
});

test('student:false (visitor): no school UI; the inventory shows clothes and Wolf Bucks only', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: null });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({
    student: false,
    silver: 300,
    items: [item(1, 'chest.book', 0), item(2, 'book.nursing', 1), item(3, 'wear.top.sierra-dusk', 2)],
    tasks: [{ taskId: 1, deptId: 'cse', place: 'William Pennington Engineering Building', text: 'x' }],
  }));
  ui.update(1);
  assert.equal(econ.active, true);
  const dock = hud.querySelector('.econ-dock');
  assert.ok(dock.hidden, 'no Declare card for a visitor');
  assert.equal(hud.querySelectorAll('.econ-declare').length, 0);
  year.set({ department: 'cse' });
  ui.update(1);
  assert.ok(dock.hidden, 'no study tasks for a visitor');
  assert.ok(econ.toggleInventory());
  const inv = hud.querySelector('.econ-inv');
  assert.ok(inv);
  const kinds = inv.querySelectorAll('[data-kind]').map((e) => e.getAttribute('data-kind'));
  assert.deepEqual(kinds, ['wear.top.sierra-dusk']);
  assert.equal(inv.querySelector('.econ-silver').textContent, '300 Wolf Bucks');
  econ.dispose();
});

test('normalizeState drops junk and clamps numbers', () => {
  const s = normalizeState({ rev: 2, silver: -5, pages: 9, items: [{ id: 1, kind: 'book.cse', qty: 0, place: 'nowhere', slot: 3 }, { kind: 'x' }], passes: { cse: 2, bogus: 9 }, enrol: [{ courseId: 'cse-1', sessionsLeft: 3 }, { courseId: 'zzz' }], now: 1234.9, lastSessionChest: 'x',
    tasks: [{ taskId: 3, deptId: 'cse', place: 'P', text: 't' }, { taskId: 3, deptId: 'cse' }, { taskId: 'a' }, { taskId: 0 }, { taskId: -2 }, { taskId: 1.5 }, { taskId: 1, deptId: 'math', place: 'Q', text: 'u', state: 'done', slot: 0 }],
    caps: { bonusLeft: -1, counterLeft: 6.7, taskReadyAt: 99, listingsLeft: 'x', tasksLeft: 3 }, daily: [{ slot: 1 }] });
  assert.equal(s.silver, 0);
  assert.equal(s.pages, 3);
  assert.deepEqual(s.items, [{ id: 1, kind: 'book.cse', qty: 1, bound: false, place: 'bag', slot: 3, wearSlot: null }]);
  assert.deepEqual(s.passes, { cse: 2 });
  assert.deepEqual(s.enrol, [{ courseId: 'cse-1', grandfathered: false, sessionsLeft: 3 }]);
  // v3 (spec 9): tasks by a positive integer taskId, once each, in taskId order; no day list, no day cap
  assert.deepEqual(s.tasks.map((t) => t.taskId), [1, 3]);
  assert.deepEqual(Object.keys(s.tasks[0]).sort(), ['deptId', 'place', 'taskId', 'text']);
  assert.equal(s.now, 1234);
  assert.deepEqual(s.caps, { bonusLeft: 0, counterLeft: 6, taskReadyAt: 99, listingsLeft: 0 });
  assert.equal(s.lastSessionChest, null);
  assert.equal('daily' in s, false);
  assert.equal(normalizeState({ rev: 1, lastSessionChest: 41 }).lastSessionChest, 41);
  assert.equal(normalizeState({ rev: 1, lastSessionChest: 0 }).lastSessionChest, null);
  assert.equal(s.student, true);
});
