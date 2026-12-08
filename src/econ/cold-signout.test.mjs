// A sign-out on a cold start: on a hello.auth connect YEAR already holds the account
// before the link's own auth frame names it, so the client has no pid yet when the player signs out. The sign-out
// still resets at once: the account's state goes, its unanswered action is dropped, a state of the account that comes
// before YEAR's re-bind is not shown, and the re-bind's hello brings the new guest's state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';

test('a sign-out before the link named the account resets at once; nothing of the account shows until the guest\'s state', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet(); // net.auth.account is null: the link's auth frame has not come yet
  const year = fakeYear({ level: 6, department: 'cse', holderKind: 'account' });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win });
  const client = econ._.client;
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 1, silver: 200, items: [item(5, 'chest.book', 0)] }));
  econ.openInventory();
  // CI2-1 (on ec9210d1+): YEAR holds an account the link does not name yet: nothing of it shows, no hello, no action
  assert.doesNotMatch(econ._.inv.el.textContent, /200 Wolf Bucks/);
  assert.equal(client.state, null);
  assert.equal(client.use(5, { slot: 0, kind: 'chest.book' }), null);
  assert.equal(client.canAct, false);
  const hellos = net.of('econ_hello').length;
  assert.equal(hellos, 0);
  net.auth = { account: null };
  net.emit('auth', { t: 'auth', state: 'signed_out', account: null });
  assert.equal(client.state, null, 'the account\'s state is gone at once');
  assert.equal(client.pending.length, 0, 'its unanswered action is dropped');
  assert.doesNotMatch(econ._.inv.el.textContent, /200 Wolf Bucks/);
  // the account's late state and the answer to its action, before YEAR re-binds: neither shows
  net.recv(econState({ rev: 2, silver: 200, items: [item(5, 'chest.book', 1)] }));
  net.recv({ t: 'econ_result', req: 'neverSentByUs123', ok: true, opened: [] });
  assert.equal(client.state, null, 'a late state of the account is not shown');
  assert.equal(net.of('econ_hello').length, hellos, 'no hello before YEAR re-binds');
  // YEAR re-binds the socket to a fresh guest: one hello, then the guest's own state
  year.set({ holderKind: 'guest' }, 'signed_out');
  assert.equal(net.of('econ_hello').length, hellos + 1);
  net.recv(econState({ rev: 3, silver: 0, items: [] }));
  assert.equal(client.state.silver, 0);
  assert.doesNotMatch(econ._.inv.el.textContent, /200 Wolf Bucks/);
  econ.dispose();
});
