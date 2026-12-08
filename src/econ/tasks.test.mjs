// Study tasks (v3 rules D1, D2; spec 9 frozen shapes): up to 3 open tasks, each claimed by its taskId; a claim brings a
// new one in the next econ_state; 20 s between two claims (caps.taskReadyAt against econ_state.now, or task_too_soon's
// retryMs): Next counts down; the bonus left this Reno day; a click sets the GUIDE pin; the Next dialogue at the place
// sends econ_task and never advances by itself; wear section unwear.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDock } from './dock.js';
import { renderWear } from './character.js';
import { taskAtPlayer, placeIndex, taskRadius } from './model.js';
import { ready, item } from './testkit.mjs';
import { errorText } from './errors.js';
import { okText, SESSION_CHEST_TEXT } from './install.js';

function memStore() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; }
const WORLD = {
  buildings: [],
  places: [
    { name: 'William Pennington Engineering Building', x: 200, z: 100 },
    { name: 'Mathewson-IGT Knowledge Center', x: -50, z: 20 },
  ],
};
const TASKS = [
  { taskId: 7, deptId: 'cse', place: 'William Pennington Engineering Building', text: 'Pick up the lab key at William Pennington Engineering Building' },
  { taskId: 8, deptId: 'cse', place: 'Mathewson-IGT Knowledge Center', text: 'Find the reserve shelf at Mathewson-IGT Knowledge Center' },
];
const ENROL = [{ courseId: 'cse-1', sessionsLeft: 4 }];

function setup(state, player = { x: 0, z: 0 }) {
  let clock = 1_000_000;
  const k = ready({ year: { level: 6, department: 'cse' }, state, now: () => clock });
  const pins = [];
  const p = { ...player };
  const api = { places: [], getPlayer: () => p, guide: { setPin: (pin) => { pins.push(pin); return pin; } } };
  const dock = createDock({ api, ui: {}, engine: { world: WORLD }, client: k.client, year: k.year, doc: k.doc, storage: memStore(), toast: k.toast });
  k.client.on('state', () => dock.refresh());
  k.client.on('result', (r) => dock.onResult(r));
  dock.update(1);
  let rev = 10;
  const state2 = (patch) => k.net.recv({ t: 'econ_state', rev: ++rev, enrol: ENROL, items: [], ...patch });
  return { ...k, dock, pins, p, tick: (ms) => { clock += ms; }, state2, next: () => dock.dlg.querySelector('.econ-next') };
}

test('tracker lists the open tasks (no done rows, no day count); without enrolment it says how to get some', () => {
  const none = setup({ enrol: [], tasks: [] });
  assert.equal(none.dock.mode, 'tasks');
  assert.match(none.dock.el.textContent, /Enrol in a course to get study tasks/);
  const t = setup({ enrol: ENROL, tasks: TASKS, caps: { bonusLeft: 2, counterLeft: 6, taskReadyAt: 0 } });
  const rows = t.dock.el.querySelectorAll('.econ-task');
  assert.equal(rows.length, 2);
  assert.equal(t.dock.el.querySelector('.econ-tasks-n').textContent, '2');
  assert.match(rows[0].textContent, /Pick up the lab key/);
  assert.match(rows[0].textContent, /William Pennington Engineering Building/);
  assert.equal(rows[0].getAttribute('data-task-id'), '7');
  assert.ok(rows.every((r) => !r.disabled && !r.classList.contains('is-done')));
  assert.doesNotMatch(t.dock.el.textContent, /left today|tomorrow|\d+ \/ \d+/);
  // the paid bonus left this Reno day, with what it pays in its title
  const bonus = t.dock.el.querySelector('.econ-tasks-bonus');
  assert.equal(bonus.textContent, 'Bonus today: 2 of 3');
  assert.equal(bonus.title, 'Every study task gives a Book Chest. The first 3 of each Reno day also give 25 Wolf Bucks and 20 XP.');
  t.state2({ tasks: TASKS, caps: { bonusLeft: 0, counterLeft: 6, taskReadyAt: 0 } });
  assert.equal(t.dock.el.querySelector('.econ-tasks-bonus').textContent, 'Bonus today: 0 of 3');
  // enrolled, the list empty for a moment (between a claim and its econ_state): no "come back tomorrow"
  t.state2({ tasks: [] });
  assert.match(t.dock.el.textContent, /New study tasks are on their way\./);
});

test('clicking a task sets the GUIDE pin to its place', () => {
  const t = setup({ enrol: ENROL, tasks: TASKS });
  t.dock.el.querySelector('[data-task-id="7"]').click();
  assert.equal(t.pins.length, 1);
  assert.equal(t.pins[0].name, 'William Pennington Engineering Building');
  assert.equal(t.pins[0].x, 200);
  assert.equal(t.pins[0].z, 100);
});

test('at the place: a dialogue with Next; Next sends econ_task { taskId }, nothing advances by itself; the claim brings a new task', () => {
  const t = setup({ enrol: ENROL, tasks: TASKS });
  assert.equal(t.dock.dlg.hidden, true, 'away from the place: no dialogue');
  t.p.x = 210; t.p.z = 95; // within the task radius
  t.dock.update(1);
  assert.equal(t.dock.dlg.hidden, false);
  assert.match(t.dock.dlg.textContent, /“Pick up the lab key at William Pennington Engineering Building”/);
  // waiting at the place for a long time sends nothing
  for (let i = 0; i < 40; i++) t.dock.update(1);
  t.tick(60_000); t.dock.update(1);
  assert.equal(t.net.of('econ_task').length, 0, 'never auto-advances');
  t.next().click();
  t.next().click();
  assert.equal(t.net.of('econ_task').length, 1, 'one Next, one claim');
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_task', req: '-', taskId: 7 });
  assert.ok(t.next().disabled);
  // refused (not long enough at the place): the dialogue stays, Next works again
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: false, code: 'too_soon_at_place' });
  assert.equal(t.dock.dlg.hidden, false);
  assert.equal(t.next().disabled, false);
  t.next().click();
  assert.equal(t.net.of('econ_task').length, 2);
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: true, taskId: 7, chest: 1, silver: 25, xp: 20, pending: 0 });
  assert.equal(t.dock.dlg.hidden, true);
  // the next econ_state: task 7 is gone, a new task 9 took its place (a new place); 20 s to the next claim
  const NEW = { taskId: 9, deptId: 'cse', place: 'Mathewson-IGT Knowledge Center', text: 'Return a book at Mathewson-IGT Knowledge Center' };
  t.state2({ now: 5_000_000, tasks: [TASKS[1], NEW], caps: { bonusLeft: 2, counterLeft: 6, taskReadyAt: 5_020_000 } });
  const ids = t.dock.el.querySelectorAll('.econ-task').map((r) => r.getAttribute('data-task-id'));
  assert.deepEqual(ids, ['8', '9']);
  t.dock.update(1);
  assert.equal(t.dock.dlg.hidden, true, 'task 7 is claimed: no dialogue at its place');
  assert.equal(taskAtPlayer([TASKS[1], NEW], placeIndex(WORLD), { x: 0, z: 0 }), null);
});

test('the 20 s between claims: Next says "Next in 12 s", counts down from econ_state.now (not the local clock), then works', () => {
  const t = setup({ enrol: ENROL, tasks: TASKS }, { x: 210, z: 95 });
  // the server's clock is far from ours: only taskReadyAt - now counts (20 s from the frame's arrival)
  t.state2({ now: 9_000_000_000, tasks: TASKS, caps: { bonusLeft: 3, counterLeft: 6, taskReadyAt: 9_000_012_000 } });
  t.dock.update(1);
  assert.equal(t.dock.dlg.hidden, false);
  assert.equal(t.next().textContent, 'Next in 12 s');
  assert.equal(t.next().disabled, true);
  t.next().click();
  assert.equal(t.net.of('econ_task').length, 0, 'nothing goes while it counts down');
  t.tick(4_500);
  t.dock.update(1);
  assert.equal(t.next().textContent, 'Next in 8 s');
  t.tick(7_500);
  t.dock.update(1);
  assert.equal(t.next().textContent, 'Next');
  assert.equal(t.next().disabled, false);
  t.next().click();
  assert.equal(t.net.of('econ_task').length, 1);
  // the server says task_too_soon anyway (another tab claimed): its retryMs starts the countdown again
  t.net.recv({ t: 'econ_result', req: t.net.last().req, ok: false, code: 'task_too_soon', retryMs: 15_000 });
  t.dock.update(1);
  assert.equal(t.next().textContent, 'Next in 15 s');
  assert.equal(errorText('task_too_soon', { retryMs: 15_000 }), 'One study task at a time: the next one opens in 15 s.');
  // taskReadyAt 0: a claim may go now
  t.state2({ now: 9_000_100_000, tasks: TASKS, caps: { bonusLeft: 3, counterLeft: 6, taskReadyAt: 0 } });
  t.dock.update(1);
  assert.equal(t.next().textContent, 'Next');
});

test('no day limit in any study-task wording: the dock in every state, the dialogue, the toasts and every task refusal', () => {
  const DAY = /tomorrow|left today|tasks today|come back|daily|\d+ \/ \d+/i;
  const seen = [];
  const t = setup({ enrol: [], tasks: [] }, { x: 210, z: 95 });
  seen.push(t.dock.el.textContent);
  for (const [tasks, caps] of [[TASKS, { bonusLeft: 3, counterLeft: 6, taskReadyAt: 0 }], [[], { bonusLeft: 0, counterLeft: 0, taskReadyAt: 0 }],
    [TASKS, { bonusLeft: 0, counterLeft: 6, taskReadyAt: 2_000_009_000 }]]) {
    t.state2({ now: 2_000_000_000, tasks, caps });
    t.dock.update(1);
    seen.push(t.dock.el.textContent, ...t.dock.el.querySelectorAll('[title]').map((n) => n.title), t.dock.dlg.hidden ? '' : t.dock.dlg.textContent);
  }
  assert.ok(seen.some((x) => /Next in 9 s/.test(x)), 'the countdown state was looked at');
  for (const code of ['task_too_soon', 'no_task', 'not_at_place', 'must_walk', 'too_soon_at_place', 'needs_major', 'pending_full', 'visitor', 'rate']) {
    seen.push(errorText(code, { action: { t: 'econ_task', taskId: 7 }, retryMs: 5000, place: 'X' }));
  }
  for (const r of [{ chest: 1, silver: 25, xp: 20, pending: 0 }, { chest: 1, silver: 0, xp: 0, pending: 1 }]) seen.push(okText({ t: 'econ_task', taskId: 7 }, null, { ok: true, taskId: 7, ...r }));
  seen.push(SESSION_CHEST_TEXT);
  assert.deepEqual(seen.filter((x) => DAY.test(x)), []);
  // "today" appears only in the bonus line, which the owner's rules name (v3 D2: the bonus resets each Reno day)
  const bonusLines = seen.join('\n').match(/Bonus today: \d of 3/g) || [];
  assert.ok(bonusLines.length >= 3, 'the bonus line was looked at');
  assert.deepEqual(seen.filter((x) => /today/i.test(x.replace(/Bonus today: \d of 3/g, ''))), []);
});

test('the radius of a task comes from its pool entry by department and place; unknown: 30 m', () => {
  assert.equal(taskRadius({ deptId: 'nope', place: 'x' }), 30);
  assert.ok(taskRadius({ deptId: 'cse', place: 'William Pennington Engineering Building' }) > 0);
});

test('wear section: four slots (Hat coming later); tapping a worn piece takes it off', () => {
  const t = ready({ state: { items: [item(17, 'wear.shoes.sagebrush', null, { place: 'worn', wearSlot: 'shoes' })] } });
  const host = t.el('section');
  renderWear(host, { state: t.client.state, onUnwear: (s) => t.client.unwear(s) });
  const slots = host.querySelectorAll('.econ-wear-slot');
  assert.deepEqual(slots.map((s) => s.getAttribute('data-econ-wear')), ['hat', 'top', 'bottom', 'shoes']);
  assert.ok(slots[0].disabled);
  assert.match(slots[0].textContent, /Coming later/);
  assert.match(slots[3].textContent, /Sagebrush Sneakers/);
  slots[3].click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_unwear', req: '-', wearSlot: 'shoes' });
  slots[1].click();
  assert.equal(t.net.of('econ_unwear').length, 1, 'an empty slot does nothing');
});
