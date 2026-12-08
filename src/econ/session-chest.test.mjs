// The session chest (v3 D3, spec 9): econ_state.lastSessionChest is the ledger id of the newest Book Chest a counted
// class session gave. "+1 Book Chest" is toasted once, when it rises; the first value after a load, a reconnect or a
// holder change is a baseline and never toasts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon, SESSION_CHEST_TEXT } from './install.js';

function boot(kind = 'guest') {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse', holderKind: kind });
  const toasts = [];
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  let rev = 0;
  const state = (patch) => net.recv(econState({ rev: ++rev, ...patch }));
  const chestToasts = () => toasts.filter((t) => t === SESSION_CHEST_TEXT).length;
  return { net, year, econ, toasts, state, chestToasts, resetRev: () => { rev = 0; } };
}

test('a rise in lastSessionChest toasts "+1 Book Chest" once; the same value again, or none, says nothing', () => {
  const b = boot();
  b.state({ lastSessionChest: 40 }); // the load: a baseline
  assert.equal(b.chestToasts(), 0, 'no toast on load for a chest given before');
  b.state({ lastSessionChest: 40, silver: 10 });
  assert.equal(b.chestToasts(), 0);
  b.state({ lastSessionChest: 41 });
  assert.equal(b.chestToasts(), 1);
  assert.equal(b.toasts.at(-1), '+1 Book Chest for your class session.');
  b.state({ lastSessionChest: 41 });
  b.state({}); // absent: none known; never a toast, never a new baseline below 41
  b.state({ lastSessionChest: 41 });
  assert.equal(b.chestToasts(), 1, 'told once');
  b.state({ lastSessionChest: 45 }); // two sessions while the frames were coalesced: still one toast per rise
  assert.equal(b.chestToasts(), 2);
  b.econ.dispose();
});

test('no chest before: the first chest of this session toasts', () => {
  const b = boot();
  b.state({}); // absent on load: baseline 0
  b.state({ lastSessionChest: 7 });
  assert.equal(b.chestToasts(), 1);
  b.econ.dispose();
});

test('a reload never toasts an old chest', () => {
  const a = boot();
  a.state({ lastSessionChest: 12 });
  a.state({ lastSessionChest: 13 });
  assert.equal(a.chestToasts(), 1);
  a.econ.dispose();
  const b = boot(); // the page loaded again: a new client, the same newest chest
  b.state({ lastSessionChest: 13 });
  assert.equal(b.chestToasts(), 0);
  b.econ.dispose();
});

test('a reconnect takes a baseline: no toast for the chest it finds, the next one toasts', () => {
  const b = boot();
  b.state({ lastSessionChest: 20 });
  b.net.state = 'closed'; b.net.emit('state', 'closed'); b.year.set({ online: false });
  b.net.state = 'online'; b.net.emit('state', 'online'); b.year.set({ online: true });
  b.resetRev(); // rev starts over on a new socket
  b.state({ lastSessionChest: 22 }); // a session counted while the socket was down: the baseline, no toast
  assert.equal(b.chestToasts(), 0, 'no toast on reconnect');
  b.state({ lastSessionChest: 23 });
  assert.equal(b.chestToasts(), 1);
  b.econ.dispose();
});

test('a socket close drops the baseline: the next socket\'s first frame is one, even before its online event', () => {
  const b = boot();
  b.state({ lastSessionChest: 30 });
  b.net.state = 'closed'; b.net.emit('state', 'closed');
  b.net.state = 'online'; // the new socket is up and its first econ_state comes before the 'state' event does
  b.state({ lastSessionChest: 31 });
  assert.equal(b.chestToasts(), 0, 'a baseline, not a toast');
  b.state({ lastSessionChest: 32 });
  assert.equal(b.chestToasts(), 1);
  b.econ.dispose();
});

test('a holder change takes a baseline: the other holder\'s chest never toasts', () => {
  for (const [kind, flip] of [
    // a guest signs in on the same socket: the link's frame, then YEAR's re-bind
    ['guest', (b) => { b.net.auth.account = { pid: 'p1', name: 'A' }; b.net.emit('auth', { state: 'signed_in' }); b.year.set({ holderKind: 'account' }); }],
    ['account', (b) => { b.net.auth.account = null; b.net.emit('auth', { state: 'signed_out' }); b.year.set({ holderKind: 'guest' }, 'signed_out'); }],
    // an account switch at the link, then YEAR's re-bind to B
    ['account', (b) => { b.net.auth.account = { pid: 'p2', name: 'B' }; b.net.emit('auth', { state: 'signed_in' }); b.year.set({}, 'account_merged'); }],
  ]) {
    const b = boot(kind);
    // A's pid fills in while YEAR already holds A's account (a hello.auth connect): the same holder
    if (kind === 'account') { b.net.auth.account = { pid: 'p1', name: 'A' }; b.net.emit('auth', { state: 'signed_in' }); }
    b.state({ lastSessionChest: 5 });
    flip(b);
    b.state({ lastSessionChest: 900 }); // the new holder's newest chest: a baseline
    assert.equal(b.chestToasts(), 0, 'no toast on a holder switch');
    b.state({ lastSessionChest: 901 });
    assert.equal(b.chestToasts(), 1);
    b.econ.dispose();
  }
  // switching to a holder whose newest chest is older: the baseline drops with it, so its next chest still toasts
  const b = boot();
  b.state({ lastSessionChest: 500 });
  b.year.set({}, 'signed_out');
  b.state({ lastSessionChest: 3 });
  b.state({ lastSessionChest: 4 });
  assert.equal(b.chestToasts(), 1);
  b.econ.dispose();
});
