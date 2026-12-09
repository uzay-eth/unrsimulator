// One Declare screen: YEAR's mandatory Level-5 Declare Your Major window (src/year/academics/declare-gate.js, #334)
// is the only one; ECON has no Declare card of its own, its tasks come from the econ_state after that window's
// declaration, and while that window or a class mini-game shows (src/year/academics/class-game/ui.js) no ECON layer
// opens or stays open, the dock, the task dialogue and the Market prompt step aside, and ECON's Esc does nothing.
// The real gate and the real class-game UI run here, on the test DOM (src/econ/testdom.mjs; no jsdom on this machine).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupDom } from './testdom.mjs';
import { fakeNet, econState, item, AT_BOARD } from './testkit.mjs';
import { installEcon } from './install.js';
import { createLayers, modalShowing } from './layers.js';
import { ERROR_TEXT, errorText } from './errors.js';
import { mountDeclareGate } from '../year/academics/declare-gate.js';
import { createClassGameUI } from '../year/academics/class-game/ui.js';
import { DECLARE_MIN_LEVEL } from '../../shared/academics.js';

/** A YEAR client as the gate and ECON both read it (getState / on / declareDepartment); emit plays the server. */
function yearClient(init = {}) {
  const listeners = new Map();
  let state = { online: true, serverAuthoritative: true, holderKind: 'guest', level: 1, department: null, needsDeclaration: false, coursesCompleted: [], credits: 0, ...init };
  const declared = [];
  const emit = (ev, d) => { for (const cb of [...(listeners.get(ev) || [])]) cb(d); };
  return {
    declared,
    getState: () => ({ ...state, coursesCompleted: [...state.coursesCompleted] }),
    on(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(cb); return () => listeners.get(ev)?.delete(cb); },
    set(patch) { const prev = state; state = { ...state, ...patch }; emit('change', { state, prev }); },
    emit,
    declareDepartment(id) { declared.push(id); return true; },
    cancelClass() { return true; },
    submitClassAnswer() { return true; },
  };
}

const LESSON = { cid: 'c1', courseTitle: 'CSE 1', lesson: { title: 'Loops', skill: 'Iteration', brief: 'A loop repeats.', source: 'UNR CSE', steps: [{ type: 'quiz', prompt: 'Which repeats?', choices: ['for', 'if'], answer: 0 }] } };

/**
 * #ui with .ui-hud inside (as src/ui/index.js builds it), YEAR first (the gate, as installAcademics mounts it), then
 * ECON. mmo: put ECON's windows on a fake MMO stack whose Esc closes its top window first, as src/mmo/index.js does.
 */
function boot({ year: yInit = {}, state = {}, mmo = false, market = false } = {}) {
  const dom = setupDom();
  const root = dom.el('div'); root.setAttribute('id', 'ui');
  const hud = dom.el('div'); hud.className = 'ui-hud';
  root.append(hud); dom.doc.body.append(root);
  const year = yearClient(yInit);
  const net = fakeNet();
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {}, syncModal() {} };
  const api = { academics: year, places: [], getPlayer: () => AT_BOARD, guide: { setPin() {} }, isMobile: false, net };
  let stack = null;
  if (mmo) {
    stack = [];
    const layer = dom.el('div'); layer.className = 'mmo-layer'; hud.append(layer);
    api.mmo = { windows: {
      open(el, { onClose, id }) { layer.append(el); stack.push({ id, close: () => { el.remove(); onClose?.(); } }); return id; },
      close(id) { const i = stack.findIndex((w) => w.id === id); if (i < 0) return false; const [w] = stack.splice(i, 1); w.close(); return true; },
      top: () => stack[stack.length - 1]?.id ?? null,
    } };
    // src/mmo/index.js: a window capture listener registered before the HUD and YEAR exist; Esc closes its top window
    dom.win.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && stack.length) { e.preventDefault(); e.stopImmediatePropagation(); api.mmo.windows.close(api.mmo.windows.top()); }
    }, true);
  }
  const engine = { playing: true, input: { keys: new Set() }, net, world: { places: [], buildings: [] } };
  const gate = mountDeclareGate({ engine, api, ui, client: year, uiRoot: root, toast: (t) => toasts.push(t) });
  year.on('change', () => gate.update()); // as declare-ui's client.on('change') does for the real gate
  const econ = installEcon(engine, api, ui, { doc: dom.doc, win: dom.win, loadMarket: market ? () => import('./market-install.js') : null });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: market ? 'on' : false });
  net.recv(econState(state));
  const { dock } = econ._;
  const tick = () => ui.update(0.3);
  return { ...dom, root, hud, year, net, api, ui, gate, econ, dock, toasts, stack, tick, esc: () => dom.win.dispatch('keydown', { key: 'Escape' }) };
}

/** Every element whose class names a Declare card of ECON's own (econ-declare, econ-declare-bar, econ-major...). */
function econDeclareEls(doc) {
  const out = [];
  const walk = (n) => { for (const c of n.children || []) { if (/\becon-(declare|major)/.test(c.className || '')) out.push(c); walk(c); } };
  walk(doc.documentElement);
  return out;
}

test('no ECON Declare card in any state: level, department, student, ECON on or off, gate open or not', () => {
  for (const level of [1, 4, DECLARE_MIN_LEVEL, 9]) {
    for (const department of [null, 'cse']) {
      for (const student of [true, false]) {
        const t = boot({ year: { level, department, needsDeclaration: level >= DECLARE_MIN_LEVEL && !department && student }, state: { student } });
        t.gate.update();
        t.tick();
        const tag = `Lv ${level} ${department || 'undeclared'} ${student ? 'student' : 'visitor'}`;
        assert.equal(econDeclareEls(t.doc).length, 0, tag + ': no econ-declare element');
        assert.doesNotMatch(t.dock.el.textContent, /declare/i, tag + ': the dock says nothing about declaring');
        assert.notEqual(t.dock.mode, 'declare', tag);
        if (!department) assert.equal(t.dock.el.hidden, true, tag + ': undeclared, no dock at all');
        t.net.recv({ t: 'econ_cfg', on: false }); // ECON off
        t.tick();
        assert.equal(econDeclareEls(t.doc).length, 0, tag + ', ECON off');
        assert.equal(t.dock.el.hidden, true, tag + ', ECON off: no dock');
        t.econ.dispose(); t.gate.dispose();
      }
    }
  }
  const css = readFileSync(new URL('./econ.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /econ-declare|econ-major/, 'no Declare card CSS left');
  const dockSrc = readFileSync(new URL('./dock.js', import.meta.url), 'utf8');
  assert.doesNotMatch(dockSrc, /renderDeclare|\bFOLD_KEY|declare-folded|declareVisible|Declare a major: required/);
});

test('needs_major says to declare a major first, with its level rule, and names no window or NPC (v3)', () => {
  assert.equal(ERROR_TEXT.needs_major, `Declare your major first (from Level ${DECLARE_MIN_LEVEL}).`);
  assert.doesNotMatch(ERROR_TEXT.needs_major, /window|advisor|NPC|office|talk to/i);
  assert.equal(errorText('needs_major'), ERROR_TEXT.needs_major);
  assert.doesNotMatch(ERROR_TEXT.needs_major, /walk to|building|card/i, 'no second Declare screen to walk to');
});

test('declare through the Level-5 window, then econ_state: the dock shows the study tasks', () => {
  const t = boot({ year: { level: 4 }, state: { student: true, enrol: [], tasks: [] } });
  t.tick();
  assert.equal(t.dock.mode, null);
  // Level 5 reached: the server says needsDeclaration, the gate opens (no close), ECON stays out of the way
  t.year.set({ level: 5, needsDeclaration: true });
  assert.equal(t.gate.isOpen, true);
  assert.equal(modalShowing(t.doc), true);
  t.tick();
  assert.equal(t.dock.el.hidden, true);
  assert.equal(t.gate._.modal.querySelectorAll('.yr-gate-close, .mmo-x').length, 0, "the gate's rule kept: no close");
  // the player picks CSE in the gate and confirms; YEAR's client sends year_declare
  t.gate._.select('cse');
  t.gate._.submit();
  assert.deepEqual(t.year.declared, ['cse']);
  // the server answers: year_declared, then the year_state without needsDeclaration (onDeclaredInTx ran in that tx)
  t.year.emit('declared', { deptId: 'cse' });
  t.year.set({ department: 'cse', needsDeclaration: false });
  assert.equal(t.gate.isOpen, false);
  assert.equal(modalShowing(t.doc), false);
  // the next econ_state carries the plan's enrolment and today's tasks
  t.net.recv(econState({ rev: 2, student: true, enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: [
    { taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' },
    { taskId: 2, deptId: 'cse', text: 'Ask a TA', place: 'William N. Pennington Engineering Building' },
  ] }));
  t.tick();
  assert.equal(t.dock.mode, 'tasks');
  assert.equal(t.dock.el.hidden, false);
  assert.equal(t.dock.el.querySelectorAll('.econ-task').length, 2);
  assert.match(t.dock.el.textContent, /Study tasks/);
  assert.equal(econDeclareEls(t.doc).length, 0);
  t.econ.dispose(); t.gate.dispose();
});

for (const mmo of [false, true]) {
  test(`gate showing (${mmo ? 'MMO stack' : 'own stack'}): open ECON windows close, none opens, Esc closes nothing of ECON`, () => {
    const t = boot({ year: { level: 4, department: null }, state: { items: [item(1, 'book.cse', 0, { qty: 2 })] }, mmo });
    assert.equal(t.econ.toggleInventory(), true);
    t.econ._.inv.destroyDialog?.(t.econ.state.items[0]);
    assert.ok(t.econ._.layers.count >= 1, 'inventory (and its confirm) open');
    // Level 5: the mandatory window comes up over them
    t.year.set({ level: 5, needsDeclaration: true });
    assert.equal(t.gate.isOpen, true);
    assert.equal(t.econ._.layers.count, 0, 'ECON windows closed as the gate came up: nothing of ECON behind it');
    assert.equal(t.econ.inventoryOpen, false);
    assert.equal(t.econ.blocked, true);
    // nothing opens over it: the I key / Bag button path, a direct open, a confirm
    assert.equal(t.econ.toggleInventory(), false);
    assert.equal(t.econ.openInventory(), false);
    t.econ._.inv.open();
    t.econ._.inv.destroyDialog?.(t.econ.state.items[0]);
    assert.equal(t.econ._.layers.count, 0);
    assert.equal(t.econ.inventoryOpen, false);
    if (mmo) assert.equal(t.stack.length, 0, 'no ECON window on the MMO stack');
    // Esc: the gate keeps it (no close), and no ECON layer is closed
    const e = t.esc();
    assert.equal(e.defaultPrevented, true, 'the gate took Esc');
    assert.equal(t.gate.isOpen, true, 'Esc does not close the gate');
    // the 4 Hz tick keeps it so
    t.tick();
    assert.equal(t.econ._.layers.count, 0);
    // declared: ECON may open again
    t.year.emit('declared', { deptId: 'cse' });
    t.year.set({ department: 'cse', needsDeclaration: false });
    assert.equal(t.econ.toggleInventory(), true);
    assert.equal(t.econ.inventoryOpen, true);
    t.esc();
    assert.equal(t.econ.inventoryOpen, false, 'Esc closes the inventory again once the gate is gone');
    t.econ.dispose(); t.gate.dispose();
  });
}

test('Esc never closes an ECON layer behind the gate, even before the sweep ran (own stack)', () => {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const layers = createLayers({ api: {}, doc: dom.doc, win: dom.win });
  let closed = 0;
  const w = dom.el('section');
  assert.equal(layers.open(w, 'econ-inventory', () => { closed++; }), true);
  // the gate's backdrop shows (declare-gate.js show()), and nothing has swept yet
  const backdrop = dom.el('div'); backdrop.className = 'yr-gate-backdrop'; dom.doc.body.append(backdrop);
  const e = dom.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(e.defaultPrevented, false, 'ECON did not take the key');
  assert.equal(layers.isOpen('econ-inventory'), true);
  assert.equal(closed, 0);
  // a hidden backdrop (the gate closed) is not a modal: Esc is ECON's again
  backdrop.hidden = true;
  assert.equal(dom.win.dispatch('keydown', { key: 'Escape' }).defaultPrevented, true);
  assert.equal(layers.isOpen('econ-inventory'), false);
  assert.equal(closed, 1);
  layers.dispose();
});

test('dock, task dialogue and Market prompt step aside while the gate shows, and come back after', async () => {
  const daily = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
  // a declared player switching majors never sees the gate; this one is declared, then a stale save asks again
  const t = boot({ year: { level: 6, department: 'cse' }, state: { enrol: [{ courseId: 'cse-1' }], daily, atJoe: true, silver: 10, mkt: { canList: true } }, market: true });
  await t.econ.marketReady;
  const mi = t.econ._.market;
  t.tick();
  assert.equal(t.dock.el.hidden, false);
  assert.equal(mi.prompt.hidden, false, 'the prompt at the Joe');
  t.dock.showDlg(daily[0]);
  assert.equal(t.dock.dlg.hidden, false);
  assert.equal(t.dock.el.hidden, true, 'the card gives way to its dialogue (one slot: econ.css)');
  t.year.set({ department: null, needsDeclaration: true });
  assert.equal(t.gate.isOpen, true);
  assert.equal(t.dock.el.hidden, true, 'dock hidden at once');
  assert.equal(t.dock.dlg.hidden, true, 'task dialogue hidden at once');
  assert.equal(mi.prompt.hidden, true, 'prompt hidden at once');
  assert.equal(t.econ.openMarket('buy'), false, 'the Market does not open over the gate');
  mi.prompt.querySelector('.econ-mkt-prompt-btn')?.click();
  assert.equal(mi.market?.isOpen ?? false, false);
  assert.equal(t.econ._.layers.count, 0);
  t.tick();
  assert.equal(t.dock.el.hidden, true);
  assert.equal(mi.prompt.hidden, true);
  t.year.emit('declared', { deptId: 'cse' });
  t.year.set({ department: 'cse', needsDeclaration: false });
  t.tick();
  assert.equal(t.dock.el.hidden, false, 'dock back');
  assert.equal(mi.prompt.hidden, false, 'prompt back at the Joe');
  t.econ.dispose(); t.gate.dispose();
});

test('a class mini-game running: ECON windows close, none opens, the dock and prompt hide, Esc ends the game only', async () => {
  const daily = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
  const t = boot({ year: { level: 6, department: 'cse' }, state: { enrol: [{ courseId: 'cse-1' }], daily, atJoe: true, silver: 10, mkt: { canList: true }, items: [item(1, 'book.cse', 0)] }, market: true });
  await t.econ.marketReady;
  const mi = t.econ._.market;
  t.tick();
  assert.equal(t.econ.toggleInventory(), true);
  // the class game is a lazy chunk: it mounts after ECON, so its challenge listener runs after ECON's
  const cancelled = [];
  const cg = createClassGameUI({ engine: { input: { keys: new Set() } }, api: t.api, ui: t.ui, client: { ...t.year, cancelClass: (cid) => { cancelled.push(cid); return true; } }, root: t.root });
  t.year.on('challenge', (m) => cg.openChallenge(m));
  t.year.emit('challenge', LESSON);
  assert.equal(t.doc.querySelectorAll('.cg-backdrop').length, 1, 'the lesson runs');
  await Promise.resolve();
  assert.equal(t.econ._.layers.count, 0, 'the inventory closed once the game came up');
  assert.equal(t.dock.el.hidden, true);
  assert.equal(mi.prompt.hidden, true);
  assert.equal(t.econ.toggleInventory(), false);
  assert.equal(t.econ.openMarket('buy'), false);
  assert.equal(t.econ._.layers.count, 0);
  // Esc: the class game's own rule (it ends the lesson); ECON closes and opens nothing
  t.esc();
  assert.equal(t.doc.querySelectorAll('.cg-backdrop').length, 0, 'Esc ended the lesson');
  assert.deepEqual(cancelled, ['c1']);
  assert.equal(t.econ._.layers.count, 0);
  t.tick();
  assert.equal(t.dock.el.hidden, false, 'dock back after the lesson');
  assert.equal(mi.prompt.hidden, false, 'prompt back after the lesson');
  t.econ.dispose(); t.gate.dispose();
});

// A holder whose ECON settle is held up gets its class session refused even with the book gate off:
// the session rolls back and YEAR answers year_err internal; the client's retry then finds no class (the server
// cleared it: no_active_challenge) and the lesson closes (YEAR's own class-game UI). ECON owns no part of a session:
// nothing of it waits, no toast of its own (only needs_pass and not_enrolled name the gate), and once the lesson has
// gone the dock and the prompt are back, with no session-chest toast while lastSessionChest stays where it was.
test('a class session refused under a held-up settle (book gate off): no ECON dialogue left, the dock and prompt come back, no toast', async () => {
  const daily = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
  const t = boot({ year: { level: 6, department: 'cse' }, state: { enrol: [{ courseId: 'cse-1' }], daily, atJoe: true, silver: 10, mkt: { canList: true }, lastSessionChest: 7 }, market: true });
  await t.econ.marketReady;
  const mi = t.econ._.market;
  t.tick();
  const cg = createClassGameUI({ engine: { input: { keys: new Set() } }, api: t.api, ui: t.ui, client: t.year, root: t.root });
  t.year.on('challenge', (m) => cg.openChallenge(m));
  t.year.emit('challenge', LESSON);
  await Promise.resolve();
  t.tick();
  assert.equal(t.dock.el.hidden, true, 'the dock steps aside for the lesson');
  const toasts0 = t.toasts.length;
  t.year.emit('error', { code: 'internal' }); // the session rolled back
  t.tick();
  assert.equal(t.econ._.layers.count, 0, 'ECON opened nothing on the refusal');
  assert.equal(t.toasts.length, toasts0, 'no ECON toast for YEAR\'s server error');
  t.year.emit('error', { code: 'no_active_challenge' }); // the retry: the server cleared the class
  assert.equal(t.doc.querySelectorAll('.cg-backdrop').length, 0, 'the lesson closed (YEAR\'s class-game UI)');
  t.tick();
  assert.equal(t.econ.blocked, false, 'nothing blocks ECON any more');
  assert.equal(t.dock.el.hidden, false, 'the dock is back');
  assert.equal(mi.prompt.hidden, false, 'the prompt is back at the Joe');
  t.net.recv(econState({ rev: 2, enrol: [{ courseId: 'cse-1' }], daily, atJoe: true, silver: 10, mkt: { canList: true }, lastSessionChest: 7 })); // pushes resume, no chest
  t.tick();
  assert.equal(t.toasts.filter((x) => /Book Chest/.test(x)).length, 0, 'no session-chest toast: no session was counted');
  assert.equal(t.toasts.length, toasts0, 'nothing said at all');
  t.econ.dispose(); t.gate.dispose(); cg.dispose?.();
});
