// A Visitor (main's tier, #356): an ordinary YEAR guest whose econ_state says student: false, and whose ECON
// study actions (enrol, a study task, opening a Book Chest, reading a Skill Book) answer `visitor`. The client: no study
// tasks and no Next dialogue; a refused action says one sentence (no "UNR": with open sign-up a student need not have a
// UNR address), leaves nothing pending or busy, opens no chest lid and leaves the Bag usable; a holder that turns
// Visitor while its task dialogue shows is refused once and then loses the dock and the dialogue with the next state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';
import { errorText } from './errors.js';
import { marketWhyText } from './market-errors.js';

const SENTENCE = 'Courses, study tasks, Book Chests and Skill Books are for students, not visitors.';
const PLACE = { name: 'Mathewson-IGT Knowledge Center', x: 0, z: 0 };
const TASKS = [{ taskId: 7, deptId: 'cse', place: PLACE.name, text: 'Return a book at Mathewson-IGT Knowledge Center' }];

function boot(state) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ holderKind: 'guest', level: 6, department: 'cse' });
  const toasts = [];
  const api = { academics: year, places: [PLACE], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [PLACE], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  net.recv(econState(state));
  const { dock, inv } = econ._;
  const tick = () => ui.update(0.3);
  tick();
  return { dom, net, year, econ, dock, inv, toasts, tick };
}

test('the visitor sentences name no UNR address (open sign-up) and are one each for ECON and the market', () => {
  assert.equal(errorText('visitor'), SENTENCE);
  assert.doesNotMatch(SENTENCE, /UNR/);
  assert.doesNotMatch(marketWhyText('visitor'), /UNR/);
  assert.equal(marketWhyText('visitor'), 'The market is for students, not visitors.');
});

test('a Visitor (student: false): no study tasks and no Next dialogue, even at a task place with tasks in the state', () => {
  const t = boot({ student: false, tasks: TASKS, enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }] });
  assert.equal(t.dock.el.hidden, true, 'no dock');
  assert.notEqual(t.dock.mode, 'tasks');
  assert.equal(t.dock.dlg.hidden, true, 'no dialogue at the place');
  assert.equal(t.net.of('econ_task').length, 0);
  assert.deepEqual(t.toasts, []);
  t.econ.dispose();
});

test('a Visitor opens a Book Chest: `visitor`, the one sentence, nothing pending or busy, no lid, the Bag still usable', () => {
  const t = boot({ student: false, items: [item(5, 'chest.book', 0), item(6, 'book.cse', 1)] });
  assert.equal(t.econ.openInventory(), true, 'a Visitor has a Bag');
  const req = t.econ._.client.use(5, { slot: 0, kind: 'chest.book' });
  assert.ok(req);
  assert.equal(t.econ._.client.isBusy('use:5'), true);
  t.net.recv({ t: 'econ_result', req, ok: false, code: 'visitor' });
  t.tick();
  assert.deepEqual(t.toasts, [SENTENCE]);
  assert.equal(t.econ._.client.pending.length, 0, 'nothing pending');
  assert.equal(t.econ._.client.isBusy('use:5'), false, 'not busy: the button works again');
  assert.equal(t.inv.el.querySelectorAll('.is-opening').length, 0, 'no chest lid opening');
  assert.equal(t.econ.inventoryOpen, true, 'the Bag stays open');
  // reading a Skill Book: the same
  const req2 = t.econ._.client.use(6, { slot: 1, kind: 'book.cse' });
  t.net.recv({ t: 'econ_result', req: req2, ok: false, code: 'visitor' });
  assert.deepEqual(t.toasts, [SENTENCE, SENTENCE]);
  assert.equal(t.econ._.client.isBusy('use:6'), false);
  t.econ.dispose();
});

test('a student turned Visitor at a task: Next is refused once (`visitor`, the sentence, Next free again); the next state (student: false) takes the dock and the dialogue away', () => {
  const t = boot({ student: true, tasks: TASKS, enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }] });
  t.dock.update(1);
  assert.equal(t.dock.mode, 'tasks');
  assert.equal(t.dock.dlg.hidden, false, 'the Next dialogue at the place');
  const next = t.dock.dlg.querySelector('.econ-next');
  next.click();
  const req = t.net.last();
  assert.equal(req.t, 'econ_task');
  assert.equal(next.disabled, true);
  t.net.recv({ t: 'econ_result', req: req.req, ok: false, code: 'visitor' });
  assert.deepEqual(t.toasts, [SENTENCE]);
  assert.equal(next.disabled, false, 'Next is not stuck');
  assert.equal(t.econ._.client.pending.length, 0);
  t.net.recv(econState({ rev: 2, student: false, tasks: TASKS }));
  t.dock.update(1);
  t.tick();
  assert.equal(t.dock.el.hidden, true, 'no dock');
  assert.equal(t.dock.dlg.hidden, true, 'no dialogue');
  assert.deepEqual(t.toasts, [SENTENCE], 'nothing more said');
  t.econ.dispose();
});
