// One top-level surface at a time (docs/designs/phone-hud.md, 8): the rule, the MMO stack's parents and children,
// blocking, and the census by selectors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SURFACES, MMO_TOP, MMO_IGNORE, byName, canParent, mmoEntries, planOneModal, openSurfaces, holdsInput, isBlocking, tooMany } from './phone/one-surfaces.js';

test('last opened wins: the reported case, Character then sign-up then Customize', () => {
  // the Visitor chip opens sign-up over Character: Character closes
  assert.deepEqual(planOneModal({ prev: ['character'], now: ['character', 'signup'] }), { close: ['character'], yield: [], keep: 'signup' });
  // sign-up finishes and Customize (first create) opens in the same task: nothing else is open, nothing to close
  assert.deepEqual(planOneModal({ prev: ['signup'], now: ['customize'], blocking: ['customize'] }).close, []);
  // and had Character still been open, Customize alone remains
  assert.deepEqual(planOneModal({ prev: ['character'], now: ['character', 'customize'], blocking: ['customize'] }).close, ['character']);
});

test('nothing new opened: nothing happens (closing the new one never brings the old one back)', () => {
  assert.deepEqual(planOneModal({ prev: ['inventory', 'character'], now: ['inventory'] }), { close: [], yield: [], keep: null });
  assert.deepEqual(planOneModal({ prev: [], now: [] }), { close: [], yield: [], keep: null });
});

test('neighbours: Bag replaces Character, Help replaces Settings, Map replaces a window', () => {
  assert.deepEqual(planOneModal({ prev: ['character'], now: ['character', 'inventory'] }).close, ['character']);
  assert.deepEqual(planOneModal({ prev: ['settings'], now: ['settings', 'help'] }).close, ['settings']);
  assert.deepEqual(planOneModal({ prev: ['quest-letter'], now: ['quest-letter', 'map'] }).close, ['quest-letter']);
});

test('a blocking surface stays and the newcomer yields', () => {
  assert.deepEqual(planOneModal({ prev: ['signup'], now: ['signup', 'character'], blocking: ['signup'] }), { close: [], yield: ['character'], keep: 'signup' });
  assert.deepEqual(planOneModal({ prev: ['class-game'], now: ['class-game', 'inventory', 'map'], blocking: ['class-game'] }).yield, ['inventory', 'map']);
  // a plain old one does not protect itself
  assert.deepEqual(planOneModal({ prev: ['signup'], now: ['signup', 'character'], blocking: [] }).close, ['signup']);
});

test('a new blocking surface wins over a new plain one opened in the same check', () => {
  const p = planOneModal({ prev: ['inventory'], now: ['inventory', 'customize', 'map'], blocking: ['customize'] });
  assert.equal(p.keep, 'customize');
  assert.deepEqual(p.close.sort(), ['inventory', 'map']);
});

test('children never close their parent, close nothing, and are not counted', () => {
  // Menu -> Character (a tap inside the Menu): both stay, one surface; then the Bag replaces both
  assert.deepEqual(planOneModal({ prev: ['menu'], now: ['menu', 'character'], parents: { character: 'menu' } }).close, []);
  assert.deepEqual(planOneModal({ prev: ['menu', 'character'], now: ['menu', 'character', 'inventory'], parents: { character: 'menu' } }).close, ['menu']);
  // Departments opened from inside Character: both stay
  assert.deepEqual(planOneModal({ prev: ['character'], now: ['character', 'departments'], parents: { departments: 'character' } }), { close: [], yield: [], keep: null });
  // a new root closes the parent; the child goes with its parent (the runtime closes children first), so it is not listed
  const p = planOneModal({ prev: ['character', 'departments'], now: ['character', 'departments', 'inventory'], parents: { departments: 'character' } });
  assert.deepEqual(p.close, ['character']);
  // the Advisor (blocking) opens Departments from inside: no yield
  assert.deepEqual(planOneModal({ prev: ['advisor'], now: ['advisor', 'departments'], blocking: ['advisor'], parents: { departments: 'advisor' } }).yield, []);
  // a new root while a blocking parent with a child is open: the root yields
  assert.deepEqual(planOneModal({ prev: ['advisor', 'departments'], now: ['advisor', 'departments', 'map'], blocking: ['advisor'], parents: { departments: 'advisor' } }).yield, ['map']);
});

test('MMO stack: confirms belong to the window under them; NPC talk and the person menu are not surfaces', () => {
  assert.deepEqual(mmoEntries(['econ-inventory', 'econ-destroy', 'character']), [
    { name: 'inventory', id: 'econ-inventory', children: ['econ-destroy'] },
    { name: 'character', id: 'character', children: [] },
  ]);
  // the Menu's 'leave' question is the Menu's child
  assert.deepEqual(mmoEntries(['system', 'leave']), [{ name: 'menu', id: 'system', children: ['leave'] }]);
  // NPC talk and the person menu are not surfaces, and nothing on them is anyone's child
  assert.deepEqual(mmoEntries(['character', 'talk', 'econ-qa', 'pmenu']), [{ name: 'character', id: 'character', children: [] }]);
  // a dialog with nothing under it is not counted
  assert.deepEqual(mmoEntries(['econ-read']), []);
  for (const id of MMO_IGNORE) assert.equal(MMO_TOP[id], undefined, id + ' is ignored, not top-level');
});

test('spec 8 list: not surfaces (chat panel, emote wheel, Menu list, toasts, banners, NPC talk, errand cards, quest card)', () => {
  const names = SURFACES.map((s) => s.name);
  for (const n of ['chat', 'emote-wheel', 'calm-menu', 'toast', 'banner', 'npc-box', 'dialogue', 'story-talk', 'quest-card']) assert.ok(!names.includes(n), n);
  for (const n of ['character', 'quests', 'inventory', 'settings', 'about', 'help', 'map', 'signup', 'customize', 'market', 'wardrobe-shop', 'pets', 'busker', 'claw', 'food-truck']) assert.ok(names.includes(n), n);
  assert.equal(new Set(names).size, names.length, 'names are unique');
  // every surface either has a close path or is blocking (never closed by the rule)
  for (const s of SURFACES) assert.ok(s.mmo || s.closeSel || s.onboard || s.block === true, s.name);
});

// a tiny DOM stand-in: elements with a selector list they match and inputs
function el(matches = [], inputs = []) {
  return { matches, querySelector: (sel) => (sel === 'input.is-code' ? inputs.find((i) => i.isCode) || null : null), querySelectorAll: () => inputs };
}
test('blocking: sign-up only while it holds typed text, a ticked box or a pending code', () => {
  const signup = byName('signup');
  assert.equal(isBlocking(signup, el([], [{ type: 'checkbox', checked: false }, { type: 'email', value: '' }])), false);
  assert.equal(isBlocking(signup, el([], [{ type: 'checkbox', checked: true }])), true);
  assert.equal(isBlocking(signup, el([], [{ type: 'email', value: 'a@b.co' }])), true);
  assert.equal(isBlocking(signup, el([], [{ type: 'text', value: '', isCode: true }])), true);
  assert.equal(holdsInput(null), false);
  const cust = byName('customize');
  assert.equal(isBlocking(cust, null, { created: false }), true);
  assert.equal(isBlocking(cust, null, { created: true }), false);
  assert.equal(isBlocking(byName('class-game'), null), true);
  assert.equal(isBlocking(byName('character'), null), false);
});

test('census by selectors (the same call works in page.evaluate)', () => {
  const open = new Set([byName('character').sel, byName('signup').sel]);
  const doc = { querySelector: (sel) => (open.has(sel) ? {} : null) };
  assert.deepEqual(openSurfaces(doc), ['signup', 'character']);
  assert.deepEqual(openSurfaces(null), []);
});

test('loop guard', () => {
  const log = [{ name: 'map', at: 0 }, { name: 'map', at: 500 }, { name: 'map', at: 900 }];
  assert.equal(tooMany(log, 'map', 1000), true);
  assert.equal(tooMany(log, 'map', 5000), false);
  assert.equal(tooMany(log, 'help', 1000), false);
});

test('the sign-up, verify, report, Customize, rename and stopped modals are never parents; windows can be', () => {
  for (const n of ['signup', 'unr-verify', 'report', 'customize', 'rename', 'stopped']) assert.equal(canParent(n), false, n);
  for (const n of ['menu', 'character', 'advisor', 'inventory']) assert.equal(canParent(n), true, n);
  assert.equal(canParent('nope'), false);
});

test('a surface drawn under the window layer is never a child: sign-up opened from Character closes Character', async () => {
  const { canBeChild } = await import('./phone/one-surfaces.js');
  for (const n of ['signup', 'unr-verify', 'report', 'settings', 'help', 'map', 'customize', 'rename']) assert.equal(canBeChild(n), false, n);
  for (const n of ['departments', 'character', 'quest-letter', 'inventory']) assert.equal(canBeChild(n), true, n);
  // not a child, so it is a new surface of its own and wins: the window it was opened from closes
  assert.deepEqual(planOneModal({ prev: ['character'], now: ['character', 'signup'], parents: {} }), { close: ['character'], yield: [], keep: 'signup' });
});

test('a blocking surface protects its whole family: a newcomer yields, the parent is not closed', () => {
  const p = planOneModal({ prev: ['character', 'signup'], now: ['character', 'signup', 'inventory'], blocking: ['signup'], parents: { signup: 'character' } });
  assert.deepEqual(p.close, []);
  assert.deepEqual(p.yield, ['inventory']);
});

test('a radio is not typed input: Report opens with a reason picked and is not blocking until a note is typed', () => {
  const el = (inputs) => ({ querySelector: () => null, querySelectorAll: () => inputs });
  assert.equal(holdsInput(el([{ type: 'radio', checked: true }, { type: 'textarea', value: '' }])), false);
  assert.equal(holdsInput(el([{ type: 'radio', checked: true }, { type: 'textarea', value: 'he keeps following me' }])), true);
  assert.equal(holdsInput(el([{ type: 'checkbox', checked: true }])), true);
});
