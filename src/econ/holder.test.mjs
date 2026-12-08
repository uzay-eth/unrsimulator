// Unanswered actions never outlive their socket or their holder, and a late answer for a dropped one is ignored.
// The frames come in the server's real order: on a hello.auth connect year_state, econ_cfg and econ_state are sent at
// once and the chat module's auth frame a tick later (setImmediate), so YEAR's holder kind is known before the
// link's account; link.account is not cleared when a socket closes. A sign-in or switch by code brings a new session
// (the frame carries its token); a resumed session's frame (a cold start, a reconnect) carries none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, holderKey, HOLDER_REASONS, REBIND_FALLBACK_MS } from './client.js';
import { createDock } from './dock.js';
import { installEcon } from './install.js';
import { fakeNet, fakeYear, econState, clock } from './testkit.mjs';
import { setupDom } from './testdom.mjs';

const RACK = ['wear.top.sierra-dusk'];
const auth = (net, pid, token) => {
  net.auth.account = pid ? { pid, name: 'x' } : null;
  net.emit('auth', pid ? { state: 'signed_in', ...(token ? { token } : {}), account: net.auth.account } : { state: 'signed_out' });
};

// the client starts on a socket whose link already names the account (CI1: an auth frame now would start the wait)
function signedIn(pid, kind = pid ? 'account' : 'guest') {
  const net = fakeNet();
  if (pid) net.auth.account = { pid, name: 'x' };
  const year = fakeYear({ holderKind: kind });
  const client = createEconClient({ net, year });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 5, silver: 900, rack: RACK, atJoe: true }));
  return { net, year, client };
}
const drop = (net, year) => { net.state = 'closed'; net.emit('state', 'closed'); year.set({ online: false, holderKind: null }, 'offline'); };
/** A new socket in the server's order: year_state, econ_cfg, econ_state at once; the auth frame (if any) after. */
function reconnect(net, year, { kind, pid, rev = 1, silver = 500 } = {}) {
  net.sent.length = 0;
  net.state = 'online'; net.emit('state', 'online');
  year.set({ online: true, holderKind: kind }, null);
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev, silver, rack: RACK, atJoe: true }));
  if (pid !== undefined) auth(net, pid);
}

test('holderKey stays the shared helper: YEAR kind plus the account pid, null while YEAR is offline', () => {
  assert.equal(holderKey({ online: true, holderKind: 'account' }, { auth: { account: { pid: 'p1' } } }), 'account|p1');
  assert.equal(holderKey({ online: true, holderKind: 'guest' }, { auth: { account: null } }), 'guest|');
  assert.equal(holderKey({ online: false, holderKind: 'account' }, {}), null);
  assert.deepEqual([...HOLDER_REASONS].sort(), ['account_deleted', 'account_merged', 'guest_replaced', 'guest_reset', 'signed_out']);
});

test('reconnect as B (A\'s pid still on the link until B\'s auth frame): nothing resent, nothing pending, nothing of B shows or goes under A\'s name', () => {
  const { net, year, client } = signedIn('pidA');
  net.auth.hasToken = true; // the stored session goes in each socket's hello (another tab signed B in since)
  assert.ok(client.storeBuy('wear.top.sierra-dusk'));
  drop(net, year);
  assert.equal(client.pending.length, 0, 'dropped with the socket');
  reconnect(net, year, { kind: 'account', rev: 1, silver: 333 }); // the server bound B; the link still names A
  assert.deepEqual(net.sent.map((m) => m.t), [], 'no hello before this socket\'s auth frame names its account');
  assert.equal(client.state, null, 'B\'s state does not show while the link names A');
  assert.equal(client.storeBuy('wear.top.sierra-dusk'), null, 'and nothing goes');
  auth(net, 'pidB'); // the resumed session's frame: no token
  assert.deepEqual(net.sent.map((m) => m.t), ['econ_hello'], 'one hello, at B\'s auth frame; nothing of A goes out on B\'s socket');
  assert.equal(client.pending.length, 0);
  net.recv(econState({ rev: 2, silver: 333, rack: RACK, atJoe: true }));
  assert.equal(client.state.silver, 333, 'B\'s state, under B\'s name');
});

test('reconnect as the same account: nothing resent either; the auth frame names the account the socket holds, so the hello goes at once (CI1-same) and the new socket\'s state is applied', () => {
  const net = fakeNet();
  net.auth.account = { pid: 'pidA', name: 'x' };
  net.auth.hasToken = true;
  const year = fakeYear({ holderKind: 'account' });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 5, silver: 900, rack: RACK, atJoe: true }));
  client.storeBuy('wear.top.sierra-dusk');
  client.pageBuy({ page: 1 });
  drop(net, year);
  reconnect(net, year, { kind: 'account', pid: 'pidA', rev: 1, silver: 780 });
  assert.deepEqual(net.sent.map((m) => m.t), ['econ_hello'], 'one hello, at the auth frame');
  assert.equal(client.pending.length, 0);
  assert.equal(client.state, null, 'the state pushed before the auth frame is not shown');
  c.run(REBIND_FALLBACK_MS); // no wait was started: the fallback sends nothing
  assert.deepEqual(net.sent.map((m) => m.t), ['econ_hello']);
  net.recv(econState({ rev: 2, silver: 780, rack: RACK, atJoe: true }));
  assert.equal(client.state.silver, 780, 'the econ_state after hello shows what happened');
  assert.equal(client.lastRev, 2);
  assert.equal(client.pending.length, 0, 'nothing resent');
});

test('a tokenless fresh guest on reconnect (reason null, same guest| key): nothing resent', () => {
  const { net, year, client } = signedIn(null);
  client.sort();
  client.storeBuy('wear.top.sierra-dusk');
  drop(net, year);
  reconnect(net, year, { kind: 'guest' });
  assert.deepEqual(net.sent.map((m) => m.t), ['econ_hello']);
  assert.equal(client.pending.length, 0);
});

test('cold start: year_state(account), an action, then auth(pidA): nothing of the account shows or goes before the link names it (CI2-1); the auth frame names the account YEAR holds, so the hello goes at once (CI1-same) and brings the state', () => {
  const net = fakeNet();
  net.state = 'closed';
  net.auth.hasToken = true; // the page's stored session goes in the hello
  const year = fakeYear({ online: false, holderKind: null });
  const c = clock();
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer });
  const results = [];
  client.on('result', (r) => results.push(r));
  reconnect(net, year, { kind: 'account' }); // year_state, econ_cfg, econ_state; the auth frame not yet
  const r = client.storeBuy('wear.top.sierra-dusk');
  assert.equal(r, null, 'CI2-1: YEAR holds an account the link does not name yet: no action goes');
  assert.equal(client.state, null, 'and nothing of it shows');
  assert.equal(net.of('econ_hello').length, 0, 'no hello before the link names the account');
  auth(net, 'pidA'); // the resumed session's frame (no token): the account YEAR bound at join
  assert.equal(client.pending.length, 0);
  assert.equal(client.state, null);
  assert.equal(net.of('econ_hello').length, 1, 'the hello goes at the auth frame');
  net.recv({ t: 'econ_result', req: r, ok: true, kind: 'wear.top.sierra-dusk', price: 120 });
  assert.equal(results.length, 0, 'a late answer for an action never sent is not shown');
  c.run(REBIND_FALLBACK_MS);
  assert.equal(net.of('econ_hello').length, 1, 'no wait, so no fallback hello');
  net.recv(econState({ rev: 3, silver: 640, rack: RACK, atJoe: true }));
  assert.equal(client.state.silver, 640);
  assert.ok(client.storeBuy('wear.top.sierra-dusk'), 'the holder can act again');
});

test('a plain YEAR change (class, level, declaration) drops nothing', () => {
  const { year, client } = signedIn('pidA');
  client.storeBuy('wear.top.sierra-dusk');
  year.set({ activeClass: { deptId: 'cse' } }, 'class');
  year.set({ level: 6 }, null);
  year.set({ department: 'cse' }, 'declared');
  assert.equal(client.pending.length, 1);
});

test('same socket: guest_replaced, account_deleted, signed_out, a kind change, an account switch drop everything', () => {
  // YEAR's re-binds: the new holder's hello goes at once. The link's changes: nothing goes (no hello, no action) until
  // YEAR re-binds the socket (the server refuses its frames until then), then the hello for the new holder.
  for (const [label, act, rebind] of [
    ['guest_replaced', (t) => t.year.set({ level: 1 }, 'guest_replaced')],
    // the server's own signed_out frame comes first (the link is a guest by YEAR's re-bind: CI2-1)
    ['account_deleted', (t) => { auth(t.net, null); t.year.set({ holderKind: 'guest' }, 'account_deleted'); }],
    ['signed_out (YEAR)', (t) => { auth(t.net, null); t.year.set({ holderKind: 'guest' }, 'signed_out'); }],
    ['signed_out (link)', (t) => auth(t.net, null), (t) => t.year.set({ holderKind: 'guest' }, 'signed_out')],
    ['kind change', (t) => { auth(t.net, null); t.year.set({ holderKind: 'guest' }, null); }],
    ['pid switch', (t) => auth(t.net, 'pidB', 'tokB'), (t) => { t.year.set({}, null); t.year.set({}, 'account_merged'); }],
  ]) {
    const t = signedIn('pidA');
    t.client.storeBuy('wear.top.sierra-dusk');
    const h0 = t.net.of('econ_hello').length;
    act(t);
    assert.equal(t.client.pending.length, 0, label);
    assert.equal(t.client.state, null, label + ': no data of the old holder');
    if (rebind) {
      assert.equal(t.client.storeBuy('wear.top.sierra-dusk'), null, label + ': nothing goes before YEAR re-binds');
      assert.equal(t.net.of('econ_hello').length, h0, label + ': no hello before YEAR re-binds');
      rebind(t);
    }
    assert.equal(t.net.of('econ_hello').length, h0 + 1, label + ': one hello for the new holder');
    assert.ok(t.client.storeBuy('wear.top.sierra-dusk'), label + ': the new holder can act');
  }
  // guest -> account sign-in: YEAR's merge drops the guest's pending action (decided; the player redoes it)
  const g = signedIn(null);
  g.client.storeBuy('wear.top.sierra-dusk');
  g.year.set({ holderKind: 'account' }, 'account_merged');
  auth(g.net, 'pidA', 'tokA');
  assert.equal(g.client.pending.length, 0);
});

test('late ok:false and ok:true answers for dropped reqs: no result event and no toast (through installEcon)', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse' });
  auth(net, 'pidA');
  const toasts = [];
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, { academics: year, places: [], getPlayer: () => null }, { showToast: (t) => toasts.push(t), update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 2, silver: 10, rack: RACK, atJoe: true }));
  const results = [];
  econ._.client.on('result', (r) => results.push(r));
  const r1 = econ._.client.storeBuy('wear.top.sierra-dusk');
  const r2 = econ._.client.sort();
  auth(net, null); // A signs out on this socket; a guest now
  year.set({ holderKind: 'guest' }, 'signed_out');
  net.recv({ t: 'econ_result', req: r1, ok: false, code: 'not_enough_silver' });
  net.recv({ t: 'econ_result', req: r2, ok: true });
  net.recv({ t: 'econ_result', req: 'neverSentByUs123', ok: false, code: 'rate' });
  assert.equal(results.length, 0, 'no result events');
  assert.deepEqual(toasts, [], 'no "Not enough Wolf Bucks." for the guest');
  econ.dispose();
});

test('dock: Next is enabled again for B after A\'s econ_task was dropped', () => {
  const t = signedIn('pidA');
  t.year.set({ level: 6, department: 'cse' }, null);
  const daily = [{ taskId: 1, deptId: 'cse', place: 'William Pennington Engineering Building', text: 'Pick up the lab key' }];
  t.net.recv(econState({ rev: 6, enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: daily }));
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const api = { places: [], getPlayer: () => ({ x: 200, z: 100 }), guide: { setPin() {} } };
  const world = { buildings: [], places: [{ name: 'William Pennington Engineering Building', x: 200, z: 100 }] };
  const dock = createDock({ api, ui: {}, engine: { world }, client: t.client, year: t.year, doc: dom.doc, storage: { getItem: () => null, setItem() {} }, toast() {} });
  dock.update(1);
  const next = () => dock.dlg.querySelector('.econ-next');
  assert.equal(dock.dlg.hidden, false);
  next().click();
  assert.equal(t.net.of('econ_task').length, 1);
  assert.equal(next().disabled, true, 'A waits for the answer');
  auth(t.net, 'pidB', 'tokB'); // another account signs in on this socket: A's econ_task is dropped, and A's dialogue with it
  assert.equal(dock.dlg.hidden, true, 'no dialogue of A');
  t.year.set({}, 'account_merged'); // YEAR re-binds the socket to B: B's hello, then B's state with the same task
  t.net.recv(econState({ rev: 7, enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: daily }));
  dock.update(1);
  assert.equal(next().disabled, false, 'B can press Next');
  next().click();
  assert.equal(t.net.of('econ_task').length, 2);
  assert.equal(next().disabled, true);
  // and the socket closing frees it as well
  t.net.state = 'closed'; t.net.emit('state', 'closed');
  assert.equal(next().disabled, false);
  dock.dispose();
});
