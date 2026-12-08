// After an ECON-off merge it cannot replay, the server keeps ECON wholly off (held) and retries the
// attach later; while held a socket gets no ECON frame at all, and the attach that succeeds adopts the open sockets and
// tells each one (econ_cfg, then econ_state; spec 10, "ECON never stops the server"). The client: while nothing has
// come it shows nothing (no dock, no Bag, no toast) and sends nothing but its hellos; the late econ_cfg and econ_state
// bring the dock up with no reload. ECON said off and then on again at runtime does the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';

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

const TASKS = [
  { taskId: 1, deptId: 'cse', place: 'Mathewson-IGT Knowledge Center', text: 'Return a book at Mathewson-IGT Knowledge Center' },
  { taskId: 2, deptId: 'cse', place: 'William N. Pennington Engineering Building', text: 'Read at William N. Pennington Engineering Building' },
];

/** installEcon on a socket whose server has ECON held: no ECON frame has come. */
function boot({ year: yInit = {} } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const c = clock();
  const net = fakeNet(); net.auth.account = { pid: 'pidA', name: 'A' }; // the link names the account YEAR holds
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse', ...yInit });
  const toasts = [];
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, timers: { setTimer: c.setTimer, clearTimer: c.clearTimer } });
  const { dock } = econ._;
  const tick = () => ui.update(0.3);
  /** Nothing of ECON shows or opens. */
  const nothing = (tag) => {
    tick();
    assert.equal(econ.active, false, tag + ': not active');
    assert.equal(econ.state, null, tag + ': no state');
    assert.equal(dock.el.hidden, true, tag + ': no dock');
    assert.equal(econ.toggleInventory(), false, tag + ': the I key opens nothing');
    assert.equal(econ.openInventory(), false, tag + ': the Bag opens nothing');
    assert.equal(econ.inventoryOpen, false, tag);
    assert.deepEqual(toasts, [], tag + ': nothing said');
  };
  return { c, net, year, econ, dock, toasts, tick, nothing, hellos: () => net.of('econ_hello').length };
}

test('ECON held: no ECON frame comes; the client shows nothing and sends only its hellos (the wait, every 30 s at most)', () => {
  const t = boot();
  t.nothing('at install');
  assert.equal(t.hellos(), 1, 'one hello at install (econ_cfg may have come before the chunk loaded)');
  t.c.run(3000 + 6000 + 12000 + 24000 + 30000 * 4);
  t.nothing('ten minutes held');
  assert.ok(t.net.sent.every((m) => m.t === 'econ_hello'), 'nothing but hellos');
  assert.equal(t.hellos(), 1 + 4 + 4, 'after 3, 6, 12 and 24 s, then every 30 s');
  t.econ.dispose();
});

test('the retry attaches: the adopted socket gets econ_cfg and econ_state; the dock shows the tasks with no reload; the asking stops', () => {
  const t = boot();
  t.c.run(3000 + 6000 + 12000 + 24000 + 30000);
  t.nothing('held');
  const asked = t.hellos();
  // the attach adopts this socket and tells it (spec 10): econ_cfg, then econ_state
  t.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  t.net.recv(econState({ rev: 1, silver: 100, tasks: TASKS }));
  t.tick();
  assert.equal(t.econ.active, true);
  assert.equal(t.econ.state.silver, 100);
  assert.equal(t.dock.el.hidden, false, 'the dock shows');
  assert.equal(t.dock.mode, 'tasks');
  assert.equal(t.dock.el.querySelectorAll('.econ-task').length, 2);
  assert.equal(t.econ.toggleInventory(), true, 'the Bag opens');
  assert.equal(t.econ.inventoryOpen, true);
  t.econ.closeInventory();
  assert.equal(t.c.pending(), 0, 'no hello wait left');
  t.c.run(120000);
  assert.equal(t.hellos(), asked, 'no hello once the state came');
  assert.deepEqual(t.toasts, [], 'the attach itself says nothing');
  t.econ.dispose();
});

test('the attach\'s econ_state comes before its econ_cfg is read (the chunk loaded late): the state alone turns ECON on and the dock shows', () => {
  const t = boot();
  t.c.run(3000);
  t.net.recv(econState({ rev: 1, tasks: TASKS }));
  t.tick();
  assert.equal(t.econ.active, true);
  assert.equal(t.dock.el.hidden, false);
  assert.equal(t.dock.mode, 'tasks');
  t.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  t.tick();
  assert.equal(t.dock.el.hidden, false, 'the late econ_cfg keeps it');
  assert.equal(t.econ.state.tasks.length, 2, 'and keeps the state');
  t.econ.dispose();
});

test('ECON said off at runtime and on again: the dock and an open Bag go, nothing is asked while off, and the next on brings the dock back with no reload', () => {
  const t = boot();
  t.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  t.net.recv(econState({ rev: 1, tasks: TASKS }));
  t.tick();
  assert.equal(t.dock.el.hidden, false);
  assert.equal(t.econ.openInventory(), true);
  t.net.recv({ t: 'econ_cfg', on: false, book: false, market: false });
  t.nothing('off');
  const asked = t.hellos();
  t.c.run(300000);
  assert.equal(t.hellos(), asked, 'no hello while off');
  t.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  assert.equal(t.hellos(), asked + 1, 'on again: one hello for this holder');
  assert.equal(t.dock.el.hidden, true, 'nothing until the state comes');
  t.net.recv(econState({ rev: 2, tasks: TASKS.slice(0, 1) }));
  t.tick();
  assert.equal(t.econ.active, true);
  assert.equal(t.dock.el.hidden, false, 'the dock is back');
  assert.equal(t.dock.el.querySelectorAll('.econ-task').length, 1);
  assert.deepEqual(t.toasts, [], 'nothing said');
  t.econ.dispose();
});

// The join step (settle, task refill) runs on every socket entry, the first ECON frame and a runtime
// adoption included, so an econ_state with tasks can come to a tab that has not said econ_hello
test('an econ_state with tasks before any hello (YEAR not in yet): it shows; the first state is a baseline (no chest toast); the hello still goes once YEAR is in, and its answer is applied', () => {
  // a tab whose YEAR client is not in: no hello can go
  const v = boot({ year: { online: false } });
  assert.equal(v.hellos(), 0, 'no hello: YEAR is not in');
  v.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  v.net.recv(econState({ rev: 1, silver: 100, tasks: TASKS, lastSessionChest: 4 }));
  v.tick();
  assert.equal(v.hellos(), 0, 'still none');
  assert.equal(v.econ.active, true);
  assert.equal(v.econ.state.tasks.length, 2, 'the pushed state is applied');
  assert.equal(v.dock.el.hidden, false, 'the dock shows its tasks');
  assert.equal(v.dock.mode, 'tasks');
  assert.deepEqual(v.toasts, [], 'a first state is a baseline: no session-chest toast');
  v.year.set({ online: true });
  assert.equal(v.hellos(), 1, 'YEAR in: the hello goes');
  v.net.recv(econState({ rev: 2, silver: 100, tasks: TASKS.slice(0, 1), lastSessionChest: 4 }));
  v.tick();
  assert.equal(v.econ.state.tasks.length, 1, 'its answer is applied');
  assert.equal(v.c.pending(), 0, 'no hello wait left');
  v.c.run(120000);
  assert.equal(v.hellos(), 1, 'no more hellos');
  assert.deepEqual(v.toasts, []);
  v.econ.dispose();
});
