// After a sign-in, sign-out or account switch that YEAR has not applied yet, ECON refuses
// the socket's frames with `retired`. The link's change itself resets the client's identity
// (client.js resetIdentity): no state, nothing pending, and nothing goes (no action, no hello, no read) until YEAR
// re-binds the socket (its year_state: a reason in HOLDER_REASONS, or another holder kind); then econ_hello for the new
// holder, whose catch-ups and study tasks the server runs on hello. A `retired` that still comes (an action sent just
// before the link changed, answered after YEAR's re-bind) is its own sentence with nothing left pending.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';
import { errorText } from './errors.js';

const RETIRED = 'Still loading your save, try again in a moment.';

function boot({ kind = 'guest', pid = null } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  if (pid) net.auth = { account: { pid, name: 'A' } };
  const year = fakeYear({ level: 6, department: 'cse', holderKind: kind });
  const toasts = [];
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 1, items: [item(5, 'book.math', 0)] }));
  const auth = (state, account) => { net.auth = { account: account || null }; net.emit('auth', { t: 'auth', state, account }); };
  return { net, year, econ, client: econ._.client, toasts, auth, hellos: () => net.of('econ_hello').length };
}

test('retired is its own sentence, not the generic line', () => {
  assert.equal(errorText('retired'), RETIRED);
  assert.notEqual(errorText('retired'), errorText('some_code_the_client_never_heard_of'));
});

test('a guest signs in: nothing goes until YEAR applies it (no data of the guest shown); YEAR re-binds, one hello for the account, its state applies', () => {
  const b = boot();
  assert.equal(b.hellos(), 1);
  b.auth('signed_in', { pid: 'pidA', name: 'A' }); // the chat signed the socket in; YEAR still has the guest
  assert.equal(b.hellos(), 1, 'no hello yet: ECON refuses the socket until YEAR re-binds');
  assert.equal(b.client.state, null, 'the guest\'s Bag is not shown for the account');
  assert.equal(b.client.destroy(5, 1), null, 'no action goes before YEAR re-binds (it would be answered retired)');
  assert.equal(b.client.pending.length, 0, 'nothing pending');
  assert.deepEqual(b.toasts, []);
  // YEAR applies the sign-in: year_state of the account (kind change), then account_merged
  b.year.set({ holderKind: 'account' }, null);
  assert.equal(b.hellos(), 2, 'econ_hello for the account');
  b.year.set({ holderKind: 'account' }, 'account_merged');
  assert.ok(b.hellos() >= 2 && b.hellos() <= 3);
  b.net.recv(econState({ rev: 2, items: [item(9, 'book.math', 0)], tasks: [{ taskId: 1, deptId: 'cse', place: 'X', text: 'Read at X' }] }));
  assert.equal(b.client.state.items[0].id, 9, 'the account\'s state');
  assert.equal(b.client.state.tasks.length, 1);
  assert.equal(b.client.canAct, true);
  b.client.destroy(9, 1);
  assert.equal(b.net.last().t, 'econ_destroy', 'the next action goes');
  b.econ.dispose();
});

test('sign-out: the auth frame drops what was unanswered, clears the state and sends nothing; YEAR\'s signed_out year_state sends the fresh guest\'s hello', () => {
  const b = boot({ kind: 'account', pid: 'pidA' });
  const req = b.client.destroy(5, 1);
  b.auth('signed_out', null);
  assert.equal(b.client.pending.length, 0, 'dropped: another holder speaks on this socket');
  assert.equal(b.client.state, null, 'the account\'s Bag is not shown for the guest');
  assert.equal(b.hellos(), 1);
  b.net.recv({ t: 'econ_result', req, ok: false, code: 'retired' });
  assert.deepEqual(b.toasts, [], 'a dropped action\'s late answer says nothing');
  // an action after the auth frame, before YEAR applies it: it does not go
  assert.equal(b.client.destroy(5, 1), null);
  assert.equal(b.client.pending.length, 0);
  b.year.set({ holderKind: 'guest' }, 'signed_out');
  assert.equal(b.hellos(), 2, 'econ_hello for the fresh guest');
  b.net.recv(econState({ rev: 2, items: [] }));
  assert.deepEqual(b.client.state.items, []);
  b.econ.dispose();
});

test('account switch (A, then B): one hello once YEAR says account_merged, none on the auth frame', () => {
  const b = boot({ kind: 'account', pid: 'pidA' });
  b.auth('signed_in', { pid: 'pidB', name: 'B' });
  assert.equal(b.hellos(), 1);
  b.year.set({ holderKind: 'account' }, null); // the account's year_state, same kind: no re-bind told yet
  assert.equal(b.hellos(), 1);
  b.year.set({ holderKind: 'account' }, 'account_merged');
  assert.equal(b.hellos(), 2);
  b.econ.dispose();
});

test('the same holder (a level, a declaration, a class) sends no new hello', () => {
  const b = boot();
  b.year.set({ level: 7 }, 'levelup');
  b.year.set({ department: 'math' }, 'declare');
  b.year.set({ level: 7 }, 'class');
  assert.equal(b.hellos(), 1);
  b.econ.dispose();
});
