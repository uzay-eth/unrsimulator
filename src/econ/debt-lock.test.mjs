// The fail-closed lock (spec 10): while a holder owes ECON work the server cannot settle, every econ frame is
// answered `retired` and a hello gets no state; the next frame tries to settle again. The client: the sentence shows,
// nothing stays pending, and it asks again (econ_hello after 3, 6, 12, 24, then every 30 s) on the same socket, so the
// state comes back once the lock ends, with no reload and no player action. Once a state comes the asking stops.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEconClient, HELLO_RETRY_MS } from './client.js';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';
import { errorText } from './errors.js';

/** Manual timers: run(ms) moves the clock and fires what is due, in order. */
function clock() {
  let t = 0, id = 0;
  const due = new Map();
  return {
    setTimer: (f, ms) => { const k = ++id; due.set(k, { f, at: t + ms }); return k; },
    clearTimer: (k) => { due.delete(k); },
    pending: () => due.size,
    run(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]); t = next[1].at; next[1].f();
      }
      t = end;
    },
  };
}

function locked() {
  const c = clock();
  const net = fakeNet(); net.auth.account = { pid: 'pidA', name: 'A' }; // the link names the account YEAR holds
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse' });
  const client = createEconClient({ net, year, setTimer: c.setTimer, clearTimer: c.clearTimer });
  const results = [];
  client.on('result', (r) => results.push(r));
  net.recv({ t: 'econ_cfg', on: true });
  return { c, net, year, client, results, hellos: () => net.of('econ_hello').length };
}

test('a locked account: its hello gets no state; the client asks again 3, 6, 12, 24, then every 30 s on the same socket', () => {
  const t = locked();
  assert.equal(t.hellos(), 1);
  assert.equal(t.client.state, null, 'no state: the server is withholding it');
  assert.deepEqual(HELLO_RETRY_MS, [3000, 6000, 12000, 24000, 30000]);
  t.c.run(2999); assert.equal(t.hellos(), 1);
  t.c.run(1); assert.equal(t.hellos(), 2);
  t.c.run(6000); assert.equal(t.hellos(), 3);
  t.c.run(12000); assert.equal(t.hellos(), 4);
  t.c.run(24000); assert.equal(t.hellos(), 5);
  t.c.run(30000); assert.equal(t.hellos(), 6);
  t.c.run(30000); assert.equal(t.hellos(), 7, 'every 30 s from then on');
  assert.ok(t.net.sent.every((m) => m.t === 'econ_hello'), 'nothing else is sent');
});

test('the lock ends: the next hello settles the holder and its econ_state arrives on the same socket; the asking stops', () => {
  const t = locked();
  t.c.run(3000 + 6000);
  assert.equal(t.hellos(), 3);
  t.net.recv(econState({ rev: 1, items: [item(5, 'book.math', 0)], tasks: [{ taskId: 1, deptId: 'cse', place: 'X', text: 'Read at X' }] }));
  assert.equal(t.client.state.items[0].id, 5, 'the state is restored');
  assert.equal(t.client.state.tasks.length, 1);
  assert.equal(t.c.pending(), 0, 'no timer left');
  t.c.run(120000);
  assert.equal(t.hellos(), 3, 'no hello after the state came');
  // and the player acts again
  const req = t.client.destroy(5, 1);
  assert.ok(req);
  assert.equal(t.net.last().t, 'econ_destroy');
});

test('an action of a locked holder (it had state): `retired`, the sentence, nothing pending; the client asks again and the state comes back', () => {
  const t = locked();
  t.net.recv(econState({ rev: 1, items: [item(5, 'book.math', 0)] }));
  assert.equal(t.c.pending(), 0);
  // the account now owes work it cannot settle (a merge that failed, for example)
  const req = t.client.destroy(5, 1);
  t.net.recv({ t: 'econ_result', req, ok: false, code: 'retired' });
  assert.equal(t.results.length, 1);
  assert.equal(t.results[0].code, 'retired');
  assert.equal(errorText('retired'), 'Still loading your save, try again in a moment.');
  assert.equal(t.client.pending.length, 0, 'nothing pending');
  assert.equal(t.client.isBusy('destroy:5'), false, 'the button is free again');
  assert.equal(t.c.pending(), 1, 'a hello is due');
  t.c.run(3000);
  assert.equal(t.hellos(), 2);
  // still locked: no answer; then the storage fault ends and the next hello's state comes, with a higher rev
  t.c.run(6000);
  assert.equal(t.hellos(), 3);
  t.net.recv(econState({ rev: 2, items: [item(9, 'book.math', 0)] }));
  assert.equal(t.client.state.items[0].id, 9);
  assert.equal(t.c.pending(), 0);
});

test('the wait ends with the socket, with ECON off and with another holder (whose own hello starts afresh)', () => {
  let t = locked();
  t.net.state = 'closed'; t.net.emit('state', 'closed');
  assert.equal(t.c.pending(), 0, 'socket closed');
  t = locked();
  t.net.recv({ t: 'econ_cfg', on: false });
  assert.equal(t.c.pending(), 0, 'ECON off');
  t.c.run(60000);
  assert.equal(t.hellos(), 1);
  t = locked();
  t.c.run(3000);
  assert.equal(t.hellos(), 2);
  t.net.auth.account = null; t.net.emit('auth', { t: 'auth', state: 'signed_out' }); // the link signs out first (CI1)
  t.year.set({ holderKind: 'guest' }, 'signed_out'); // YEAR re-binds: the fresh guest's hello, its wait from 3 s again
  assert.equal(t.hellos(), 3);
  assert.equal(t.c.pending(), 1);
  t.c.run(2999); assert.equal(t.hellos(), 3);
  t.c.run(1); assert.equal(t.hellos(), 4);
});

test('a normal hello (no lock): the state comes at once, no second hello ever', () => {
  const t = locked();
  t.net.recv(econState({ rev: 1 }));
  t.c.run(600000);
  assert.equal(t.hellos(), 1);
});

test('end to end through installEcon: the Bag shows the restored state after the lock ends, no reload', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const c = clock();
  const net = fakeNet(); net.auth.account = { pid: 'pidA', name: 'A' }; // the link names the account YEAR holds
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse' });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, timers: { setTimer: c.setTimer, clearTimer: c.clearTimer } });
  net.recv({ t: 'econ_cfg', on: true });
  assert.equal(econ.state, null);
  const before = net.of('econ_hello').length;
  c.run(3000);
  assert.ok(net.of('econ_hello').length > before, 'asked again');
  net.recv(econState({ rev: 1, silver: 77 }));
  assert.equal(econ.state.silver, 77);
  econ.dispose();
});
