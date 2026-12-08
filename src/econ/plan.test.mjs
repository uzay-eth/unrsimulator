// Degree plan section: the numbers come from planProgress; Enrol / Drop; greyed with the reason.
// Covers BOTH legacy 11-course mode (CREDITS_120=0) and ONE unified 120-credit model (CREDITS_120=1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFor, planProgress } from '../../shared/degree-plans.js';
import { planModel } from './model.js';
import { renderPlan, mountCharacterSections } from './character.js';
import { ready } from './testkit.mjs';

const DONE = ['cse-1', 'english-1', 'math-1', 'geology-1', 'nres-1', 'cse-2', 'econ-1'];

test('plan header and blocks use planProgress(planFor(dept), coursesCompleted in order) when CREDITS_120=0', () => {
  const year = { department: 'cse', coursesCompleted: DONE, credits: 52, credits120: false };
  const prog = planProgress(planFor('cse', { credits120: false }), DONE);
  const m = planModel(year, { enrol: [], passes: {} });
  assert.equal(m.planCompleted, prog.planCompleted);
  assert.equal(prog.planCompleted, 6, 'nres-1 came after geology-1: an elective');
  assert.equal(m.header, `Degree plan: ${prog.planCompleted} of 11 plan courses · 52 / 120 credits`);
  assert.deepEqual(m.blocks.map((b) => [b.id, b.done]), prog.blocks.map((b) => [b.id, b.done]));
  const nat = m.blocks.find((b) => b.id === 'natsci');
  assert.equal(nat.rows.find((r) => r.courseId === 'geology-1').status, 'done');
  assert.equal(nat.rows.find((r) => r.courseId === 'nres-1').status, 'elective');
  assert.deepEqual(m.electives, prog.electives);
  assert.equal(planModel({ department: null, credits120: false }, {}), null);
});

test('Enrol / Drop send econ_enrol / econ_unenrol; locked and full courses are greyed with the reason (CREDITS_120=0)', () => {
  const t = ready({ year: { department: 'cse', coursesCompleted: DONE, credits: 52, credits120: false }, state: { enrol: [{ courseId: 'cse-3', grandfathered: false, sessionsLeft: 3 }], passes: { cse: 1 } } });
  const host = t.el('section');
  const send = { onEnrol: (id) => t.client.enrol(id), onDrop: (id) => t.client.unenrol(id) };
  renderPlan(host, { year: t.year.getState(), state: t.client.state, ...send });
  assert.match(host.textContent, /Degree plan: 6 of 11 plan courses · 52 \/ 120 credits/);
  const cse3 = host.querySelector('[data-course="cse-3"]');
  // a state with no bar list (older frame): no sessions or passes text, and no bar from data that did not come
  assert.doesNotMatch(cse3.textContent, /session|pass/);
  assert.equal(cse3.querySelector('.econ-bookbar'), null);
  const cse4 = host.querySelector('[data-course="cse-4"]');
  assert.ok(cse4.querySelector('.econ-enrol').disabled);
  assert.match(cse4.textContent, /Needs CSE 3/);
  const math2 = host.querySelector('[data-course="math-2"]');
  assert.equal(math2.querySelector('.econ-enrol').disabled, false);
  math2.querySelector('.econ-enrol').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_enrol', req: '-', courseId: 'math-2' });
  cse3.querySelector('.econ-drop').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_unenrol', req: '-', courseId: 'cse-3' });
  // a full load (4): every open course is greyed
  t.net.recv({ t: 'econ_state', rev: 2, enrol: ['cse-3', 'math-2', 'journalism-1', 'ed-studies-2'].map((courseId) => ({ courseId, sessionsLeft: 4 })), passes: {}, items: [] });
  renderPlan(host, { year: t.year.getState(), state: t.client.state, ...send });
  const m3 = host.querySelector('[data-course="english-2"]'); // prerequisite done: greyed only for the load
  assert.ok(m3.querySelector('.econ-enrol').disabled);
  assert.match(m3.textContent, /Load full \(4 of 4\)/);
  // an enrolled elective outside the plan still shows, with Drop
  assert.ok(host.querySelector('[data-course="ed-studies-2"] .econ-drop'));
});

test('ONE unified 120-credit degree plan (CREDITS_120=1): uses DEGREE_PLANS_120 / evaluateDegreePlan, real catalog codes, and Enrol / Drop on new courses', () => {
  const t = ready({
    year: { department: 'cse', coursesCompleted: DONE, credits: 21, credits120: true },
    state: { enrol: [{ courseId: 'cse-5', grandfathered: false, sessionsLeft: 4 }], passes: { cse: 2 } },
  });
  const host = t.el('section');
  const send = { onEnrol: (id) => t.client.enrol(id), onDrop: (id) => t.client.unenrol(id) };
  const m = renderPlan(host, { year: t.year.getState(), state: t.client.state, ...send });
  assert.equal(m.credits120, true);
  assert.equal(m.planTotal, 24);
  assert.equal(m.electiveNeed, 16);
  assert.equal(m.planCompleted, 7);
  assert.deepEqual(m.blocks.map((b) => b.id), ['major', 'core', 'support']);
  assert.match(host.textContent, /Degree plan: 7 of 24 plan courses · 21 \/ 120 credits/);
  assert.match(host.textContent, /Electives: 0 of 16 courses \(0 \/ 48 cr toward 120 cr\)/);
  // Brand-new 120-credit major course CS 202 (cse-5) is enrolled with real catalog code and Drop button
  const cse5 = host.querySelector('[data-course="cse-5"]');
  assert.ok(cse5, 'CS 202 (cse-5) appears in unified Major block');
  assert.match(cse5.textContent, /CS 202/);
  assert.doesNotMatch(cse5.textContent, /session|pass/);
  // Brand-new Silver Core course ENG 102 (english-5) is unlocked (english-1 is done) and Enrol works
  const eng5 = host.querySelector('[data-course="english-5"]');
  assert.ok(eng5, 'ENG 102 (english-5) appears in unified Silver Core block');
  assert.match(eng5.textContent, /ENG 102/);
  assert.equal(eng5.querySelector('.econ-enrol').disabled, false);
  eng5.querySelector('.econ-enrol').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_enrol', req: '-', courseId: 'english-5' });
  cse5.querySelector('.econ-drop').click();
  assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_unenrol', req: '-', courseId: 'cse-5' });
  // Locked course cites catalog code of prereq (Needs CPE 301)
  const cse4 = host.querySelector('[data-course="cse-4"]');
  assert.ok(cse4.querySelector('.econ-enrol').disabled);
  assert.match(cse4.textContent, /Needs CPE 301/);

  // Race guard: if econ_state with a 120-credit enrolment arrives before year flips credits120 -> true, re-normalizing restores it
  const late = ready({
    year: { department: 'cse', coursesCompleted: DONE, credits: 21, credits120: false },
    state: { enrol: [{ courseId: 'cse-5', grandfathered: false, sessionsLeft: 4 }], passes: { cse: 1 } },
  });
  assert.deepEqual(late.client.state.enrol, [], 'before credits120 activates, cse-5 is hidden');
  late.year.set({ credits120: true });
  assert.deepEqual(late.client.state.enrol.map((e) => e.courseId), ['cse-5'], 'once year flips credits120=true, cse-5 is restored without waiting for another econ_state');
});

test('Character page sections: registerSection when MENU has it (econ-plan 15, econ-wear 20)', () => {
  const t = ready({ year: { department: 'cse', coursesCompleted: [], credits: 1, credits120: false }, state: {} });
  const regs = [];
  const api = { mmo: { character: { registerSection: (s) => { regs.push(s); return () => {}; } } } };
  const secs = mountCharacterSections({ api, doc: t.doc, sections: [
    { id: 'econ-plan', order: 15, cls: 'econ-plan-host', label: 'Degree plan', render: (el) => !!renderPlan(el, { year: t.year.getState(), state: t.client.state }) },
    { id: 'econ-wear', order: 20, cls: 'econ-wear-host', label: 'Wearing', render: () => true },
  ] });
  assert.deepEqual(regs.map((r) => [r.id, r.order]), [['econ-plan', 15], ['econ-wear', 20]]);
  const box = t.el('div');
  t.hud.append(box);
  regs[0].render(box);
  assert.match(box.textContent, /Degree plan: 0 of 11/);
  secs.dispose();
});

test('Character page sections: without registerSection, injected after YEAR\'s record in the Character window', () => {
  const t = ready({ year: { department: 'cse', credits120: false }, state: {} });
  const win = t.el('section'); win.setAttribute('data-win', 'character');
  const body = t.el('div'); body.className = 'mmo-win-body';
  const yr = t.el('section'); yr.className = 'yr-acad-host';
  const grid = t.el('div'); grid.className = 'mmo-grid';
  body.append(yr, grid); win.append(body); t.hud.append(win);
  const secs = mountCharacterSections({ api: {}, doc: t.doc, sections: [
    { id: 'econ-plan', order: 15, cls: 'econ-plan-host', label: 'Degree plan', render: () => true },
    { id: 'econ-wear', order: 20, cls: 'econ-wear-host', label: 'Wearing', render: () => true },
  ] });
  assert.deepEqual(body.children.map((c) => c.className), ['yr-acad-host', 'econ-plan-host', 'econ-wear-host', 'mmo-grid']);
  secs.inject();
  assert.equal(body.children.length, 4, 'never twice');
  secs.dispose();
});
