// FIRST_CLASS quest (src/firstclass/quest.js): every step, the edges, the August hold, and the line with the switch off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  firstClassQuests, firstClassCtx, holdsBackYear, runningYearFor, heldBooks, lessonRunning, distToDepartment,
  ACTIONS, readAction, FIRST_CLASS_KIND, FIRST_CLASS_TITLE, LESSON_PROMPT_M,
} from './quest.js';
import { FIRST_CLASS_QUEST_ID, firstClassCfg } from '../../shared/first-class.js';
import { buildQuestLine, currentQuest, isQuestDone, isQuestUnavailable, errandReached, ERRANDS, COLLECT_QUESTS } from '../mmo/quests.js';
import { NEVADAFIT_QUEST, actionForQuest } from '../mmo/guide/nevadafit.js';
import { resolvePlaceTarget } from '../mmo/guide/target.js';
import { needsTurnIn } from '../mmo/story/turnin.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const LAXALT = world.places.find((p) => p.name === 'Paul Laxalt Mineral Engineering');
const STATUE = world.places.find((p) => p.name === 'John Mackay');
const cfg = firstClassCfg(true);
const year = (over = {}) => ({ serverAuthoritative: true, online: true, coursesCompleted: [], courseSessions: {}, activeClass: null, ...over });
const econ = (over = {}) => ({ items: [], progress: {}, ...over });
const book = (qty, place = 'bag', kind = 'book.geology-1') => ({ id: Math.random(), kind, qty, place });
const far = { x: STATUE.x, z: STATUE.z, mode: 'walk' };
const atDoor = (mode = 'walk') => ({ x: LAXALT.x, z: LAXALT.z, mode });
const ctx = (over = {}) => ({ cfg, academics: year(), econ: econ(), canStudy: true, player: far, world, ...over });
const one = (over) => { const l = firstClassQuests(ctx(over)); assert.equal(l.length, 1); return l[0]; };

test('no server truth: switch off, no YEAR state, a visitor -> no quest', () => {
  assert.deepEqual(firstClassQuests(ctx({ cfg: null })), []);
  assert.deepEqual(firstClassQuests(ctx({ academics: null })), []);
  assert.deepEqual(firstClassQuests(ctx({ academics: year({ serverAuthoritative: false }) })), []);
  assert.deepEqual(firstClassQuests(ctx({ canStudy: false })), []);
  assert.deepEqual(firstClassQuests(), []);
  assert.deepEqual(firstClassQuests({}), []);
});

test('the quest object: id, kind, copy, no pay', () => {
  const q = one();
  assert.equal(q.id, FIRST_CLASS_QUEST_ID);
  assert.equal(q.kind, FIRST_CLASS_KIND);
  assert.equal(q.title, FIRST_CLASS_TITLE);
  assert.equal(q.giver, 'GEOL 101');
  assert.equal(q.role, 'Your first class');
  assert.equal(q.place, 'Paul Laxalt Mineral Engineering');
  assert.equal(q.placeLabel, 'Laxalt Mineral Engineering');
  assert.equal(q.xp, 0);
  assert.equal(q.done, false);
  assert.match(q.ask, /GEOL 101 at Laxalt Mineral Engineering/);
  assert.match(q.ask, /\+3 credits/);
  for (const s of [q.ask, q.title, ...Object.values(ACTIONS), readAction(2, 3)]) assert.ok(!/—|–/.test(s), `no dashes: ${s}`);
});

test('attend, far: walk to the building; the target is the Laxalt door', () => {
  const q = one();
  assert.equal(q.step, 'attend');
  assert.equal(q.action, ACTIONS.walk);
  assert.equal(actionForQuest(q), 'Walk to Laxalt Mineral Engineering');
  const tgt = resolvePlaceTarget(q, { places: world.places }, world);
  assert.ok(tgt && tgt.kind === 'point', 'points at the building');
  assert.ok(Math.hypot(tgt.x - LAXALT.x, tgt.z - LAXALT.z) < 40, 'near Laxalt');
  assert.equal(tgt.label, 'Laxalt Mineral Engineering');
  assert.ok(Math.hypot(STATUE.x - LAXALT.x, STATUE.z - LAXALT.z) < 70, 'about a minute from the statue');
});

test('attend at the building: on foot "Start", on a broom "Land", on a horse or bike "Get off"', () => {
  assert.equal(one({ player: atDoor('walk') }).action, ACTIONS.start);
  assert.equal(one({ player: atDoor(undefined) }).action, ACTIONS.start);
  assert.equal(one({ player: atDoor('broom') }).action, ACTIONS.land);
  assert.equal(one({ player: atDoor('horse') }).action, ACTIONS.dismount);
  assert.equal(one({ player: atDoor('bike') }).action, ACTIONS.dismount);
  // the 18 m of the department prompt, measured to the footprint
  const fp = world.buildings.find((b) => b.id === 'w354410164').fp;
  const edge = { x: fp[0][0], z: fp[0][1] };
  assert.equal(distToDepartment(world, 'geology', edge.x, edge.z), 0);
  // straight out from the place point through the corner, 30 m past the corner: outside 18 m
  const dx = edge.x - LAXALT.x, dz = edge.z - LAXALT.z, len = Math.hypot(dx, dz);
  const out = { x: edge.x + (dx / len) * 30, z: edge.z + (dz / len) * 30 };
  assert.ok(distToDepartment(world, 'geology', out.x, out.z) > LESSON_PROMPT_M);
  assert.equal(one({ player: { ...out, mode: 'walk' } }).action, ACTIONS.walk);
  // flying over the building: never "Start", and position alone never finishes it
  const over = one({ player: atDoor('broom') });
  assert.equal(over.done, false);
  // no world loaded: nothing is near, it keeps saying walk
  assert.equal(one({ player: atDoor('walk'), world: null }).action, ACTIONS.walk);
  assert.equal(one({ player: null }).action, ACTIONS.walk);
});

test('a lesson running: finish it (also on the way out of the building)', () => {
  const running = year({ activeClass: { deptId: 'geology', courseId: 'geology-1', mode: 'game' } });
  assert.equal(one({ academics: running, player: atDoor() }).action, ACTIONS.finish);
  assert.equal(one({ academics: running, player: far }).action, ACTIONS.finish);
  assert.equal(lessonRunning(year({ activeClass: { deptId: 'geology', courseId: null } }), cfg), true);
  assert.equal(lessonRunning(year({ activeClass: { deptId: 'math', courseId: 'math-1' } }), cfg), false);
  assert.equal(lessonRunning(year({ activeClass: { deptId: 'geology', courseId: 'geology-2' } }), cfg), false);
  assert.equal(lessonRunning(null, cfg), false);
  assert.equal(one({ academics: year({ activeClass: { deptId: 'math', courseId: 'math-1' } }) }).action, ACTIONS.walk);
});

test('read: 0, 1 and 2 of 3 read; no place, so nothing points at the building', () => {
  for (const [read, held] of [[0, 3], [1, 2], [2, 1]]) {
    const q = one({ econ: econ({ items: [book(held)], progress: { 'geology-1': read } }), player: atDoor() });
    assert.equal(q.step, 'read');
    assert.equal(q.action, readAction(read, 3));
    assert.equal(q.action, `Read GEOL 101 Skill Books (Bag) ${read}/3`);
    assert.equal(q.badge, `${read}/3`);
    assert.equal(q.place, '');
    assert.equal(q.placeLabel, '');
    assert.equal(q.done, false);
    assert.equal(resolvePlaceTarget(q, { places: world.places }, world), null);
    assert.equal(actionForQuest(q, null), q.action);
  }
  // books in Pending count; worn or listed ones, and other courses' books, do not
  assert.equal(heldBooks(econ({ items: [book(2, 'pending')] }), 'geology-1'), 2);
  assert.equal(heldBooks(econ({ items: [book(2, 'listed'), book(1, 'bag', 'book.geology-2'), book(4, 'bag', 'book.geology')] }), 'geology-1'), 0);
  assert.equal(heldBooks(econ({ items: [book(1), book(2, 'pending')] }), 'geology-1'), 3);
  assert.equal(heldBooks(null, 'geology-1'), 0);
  assert.equal(heldBooks({ items: 'x' }, 'geology-1'), 0);
});

test('declared players: only with GEOL 101 on the plan; undeclared always', () => {
  const declared = year({ department: 'math' });
  const plan = (ids) => econ({ enrol: ids.map((courseId) => ({ courseId, grandfathered: false, sessionsLeft: 0 })) });
  assert.equal(one({ academics: declared, econ: plan(['math-1', 'geology-1']) }).step, 'attend', 'declared, on the plan');
  assert.deepEqual(firstClassQuests(ctx({ academics: declared, econ: plan(['math-1']) })), [], 'declared, not on the plan');
  assert.deepEqual(firstClassQuests(ctx({ academics: declared, econ: plan([]) })), [], 'declared, empty plan');
  assert.deepEqual(firstClassQuests(ctx({ academics: declared, econ: null })), [], 'declared, no ECON state yet');
  assert.deepEqual(firstClassQuests(ctx({ academics: declared, econ: { items: [] } })), [], 'declared, a frame with no plan');
  assert.equal(one({ academics: year({ department: null }), econ: null }).step, 'attend', 'undeclared, no ECON state');
  assert.equal(one({ academics: year(), econ: plan(['math-1']) }).step, 'attend', 'undeclared, the plan does not matter');
  // with books in hand on the plan: the read step as usual
  assert.equal(one({ academics: declared, econ: { ...plan(['geology-1']), items: [book(3)] } }).step, 'read');
  // passed already: a finished quest holds nothing and stays in the line
  const passed = year({ department: 'math', coursesCompleted: ['geology-1'] });
  assert.equal(one({ academics: passed, econ: plan(['math-1']), seen: [FIRST_CLASS_QUEST_ID] }).done, true);
});

test('books in Pending only: claim them first; one in the Bag: read', () => {
  const pending = one({ econ: econ({ items: [book(3, 'pending')] }) });
  assert.equal(pending.step, 'read');
  assert.equal(pending.action, 'Claim your Skill Books in the Bag');
  assert.equal(pending.action, ACTIONS.claim);
  assert.equal(pending.place, '', 'no building target while claiming either');
  assert.equal(pending.badge, '0/3');
  const mixed = one({ econ: econ({ items: [book(2, 'pending'), book(1, 'bag')], progress: { 'geology-1': 0 } }) });
  assert.equal(mixed.action, readAction(0, 3));
  assert.equal(heldBooks(econ({ items: [book(2, 'pending'), book(1, 'bag')] }), 'geology-1', 'bag'), 1);
  assert.equal(heldBooks(econ({ items: [book(2, 'pending'), book(1, 'bag')] }), 'geology-1', 'pending'), 2);
});

test('books destroyed (lessons taken, no book, not passed): back to attend', () => {
  const q = one({ academics: year({ courseSessions: { 'geology-1': { count: 2 } } }), econ: econ({ progress: { 'geology-1': 1 } }) });
  assert.equal(q.step, 'attend');
  assert.equal(q.action, ACTIONS.walk);
  assert.equal(q.place, 'Paul Laxalt Mineral Engineering');
});

test('done when the server says GEOL 101 is passed; never by place', () => {
  const passed = year({ coursesCompleted: ['geology-1'] });
  const q = one({ academics: passed, seen: [FIRST_CLASS_QUEST_ID] });
  assert.equal(q.step, 'done');
  assert.equal(q.done, true);
  assert.equal(isQuestDone(q, { done: [] }), true);
  // a returning player who passed it without ever being offered the quest never sees it
  assert.deepEqual(firstClassQuests(ctx({ academics: passed, seen: [] })), []);
  assert.deepEqual(firstClassQuests(ctx({ academics: passed, seen: ['nevadafit'] })), []);
  // with no seen list given, the finished quest is still reported
  assert.equal(firstClassQuests(ctx({ academics: passed }))[0].done, true);
  // standing at the door on foot does not finish it
  assert.equal(one({ player: atDoor() }).done, false);
});

test('kind "class": not an errand (arrival never completes it), not collect, not year, no turn-in', () => {
  const q = one({ player: atDoor() });
  assert.notEqual(q.kind, 'errand');
  assert.notEqual(q.kind, 'collect');
  assert.notEqual(q.kind, 'year');
  assert.equal(isQuestUnavailable(q, { done: [] }, { hunt: 'off' }), false);
  assert.equal(needsTurnIn(q), false);
  // errandReached would say yes at the door, but checkErrands only calls it for kind 'errand'
  assert.equal(errandReached({ ...q, r: 30 }, LAXALT, atDoor()), true);
});

test('holdsBackYear: August waits while the first class is open; September and October win', () => {
  const quest = one();
  const aug = { id: 'year-august', chapterId: 'august', kind: 'year', done: false };
  const sep = { id: 'year-september', chapterId: 'september', kind: 'year', done: false };
  const oct = { id: 'year-october', chapterId: 'october', kind: 'year', done: false };
  assert.equal(holdsBackYear({ quest, nevadafitDone: true, runningYear: aug }), true);
  assert.equal(holdsBackYear({ quest, nevadafitDone: true, runningYear: { id: 'year-august', kind: 'year' } }), true);
  assert.equal(holdsBackYear({ quest, nevadafitDone: true, runningYear: sep }), false);
  assert.equal(holdsBackYear({ quest, nevadafitDone: true, runningYear: oct }), false);
  assert.equal(holdsBackYear({ quest, nevadafitDone: false, runningYear: aug }), false, 'NevadaFIT first');
  assert.equal(holdsBackYear({ quest: { ...quest, done: true }, nevadafitDone: true, runningYear: aug }), false, 'quest done');
  assert.equal(holdsBackYear({ quest: null, nevadafitDone: true, runningYear: aug }), false, 'switch off');
  assert.equal(holdsBackYear({ quest, nevadafitDone: true, runningYear: null }), false);
  assert.equal(holdsBackYear({ quest, nevadafitDone: true, runningYear: { ...aug, done: true } }), false);
  assert.equal(holdsBackYear(), false);
  assert.equal(runningYearFor({ quest, nevadafitDone: true, runningYear: aug }), null);
  assert.equal(runningYearFor({ quest, nevadafitDone: true, runningYear: sep }), sep);
  assert.equal(runningYearFor({ quest: null, nevadafitDone: true, runningYear: aug }), aug);
  assert.equal(runningYearFor({}), null);
  // through currentQuest: the held line offers the first class, a running September is the current quest
  const line = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST, quest] });
  const st = { seen: ['nevadafit'], accepted: [], done: ['nevadafit'] };
  assert.equal(currentQuest(st, line, { runningYear: runningYearFor({ quest, nevadafitDone: true, runningYear: aug }) }).id, FIRST_CLASS_QUEST_ID);
  assert.equal(currentQuest(st, line, { runningYear: runningYearFor({ quest, nevadafitDone: true, runningYear: sep }) }).id, 'year-september');
});

test('the line: switch off is exactly today\'s line; on, the quest is right after NevadaFIT', () => {
  const parts = { errands: ERRANDS, collectQuests: COLLECT_QUESTS };
  const today = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST], ...parts });
  for (const off of [ctx({ cfg: null }), ctx({ canStudy: false }), ctx({ academics: null })]) {
    assert.deepEqual(buildQuestLine({ firstQuests: [NEVADAFIT_QUEST, ...firstClassQuests(off)], ...parts }), today);
  }
  const on = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST, ...firstClassQuests(ctx())], ...parts });
  assert.equal(on.length, today.length + 1);
  assert.deepEqual(on.map((q) => q.id).slice(0, 3), ['nevadafit', FIRST_CLASS_QUEST_ID, 'first-building']);
  assert.deepEqual(on.filter((q) => q.id !== FIRST_CLASS_QUEST_ID), today);
  // after NevadaFIT, the first class is the current quest; once passed, the line moves on to Morrill Hall
  const st = { seen: ['nevadafit', FIRST_CLASS_QUEST_ID], accepted: [], done: ['nevadafit'] };
  assert.equal(currentQuest(st, on).id, FIRST_CLASS_QUEST_ID);
  const passed = buildQuestLine({ firstQuests: [NEVADAFIT_QUEST, ...firstClassQuests(ctx({ academics: year({ coursesCompleted: ['geology-1'] }), seen: st.seen }))], ...parts });
  assert.equal(currentQuest(st, passed).id, 'first-building');
});

test('firstClassCtx: reads the live page and never throws without academics or econ', () => {
  assert.deepEqual(firstClassCtx(), { cfg: null, academics: null, econ: null, canStudy: false, player: null, world: null, seen: null });
  assert.deepEqual(firstClassQuests(firstClassCtx({ api: {}, canStudy: true })), []);
  assert.deepEqual(firstClassQuests(firstClassCtx({ api: { academics: { firstClass: cfg } }, canStudy: true })), [], 'no YEAR state yet');
  const throwing = { academics: { firstClass: cfg, getState() { throw new Error('x'); } } };
  assert.deepEqual(firstClassQuests(firstClassCtx({ api: throwing, canStudy: true })), []);
  const api = { academics: { firstClass: cfg, getState: () => year() }, econ: { state: econ({ items: [book(3)] }) } };
  const q = firstClassQuests(firstClassCtx({ api, canStudy: true, player: far, world, seen: [] }))[0];
  assert.equal(q.step, 'read');
  // ECON missing: no books known, so the attend step
  const noEcon = { academics: { firstClass: cfg, getState: () => year() } };
  assert.equal(firstClassQuests(firstClassCtx({ api: noEcon, canStudy: true }))[0].step, 'attend');
});

test('tracker copy fits the phone tracker', () => {
  const lens = Object.fromEntries([...Object.entries(ACTIONS), ['read', readAction(2, 3)]].map(([k, v]) => [k, v.length]));
  for (const [k, n] of Object.entries(lens)) assert.ok(n <= 35, `${k} is ${n} characters`);
});

// The arrival ring cue ("Almost there, step into the ring") belongs to quests that finish on arrival. The first class
// does not: its tracker line is its own step ("Walk to…", "Start the GEOL 101 lesson"), the same condition as the
// building banner's Start lesson button, so the two never disagree on the walk to the door.
test('the quest tracker and the near-ring pill leave a class quest its own step line', () => {
  const src = readFileSync(new URL('../mmo/index.js', import.meta.url), 'utf8');
  assert.match(src, /const arrivalCue = pointSpot && me && q\.kind !== 'collect' && q\.kind !== 'class'/);
  assert.match(src, /const cue = spot && cur && cur\.kind !== 'collect' && cur\.kind !== 'class' \? arrivalHintFor\(/);
  assert.equal(FIRST_CLASS_KIND, 'class');
});
