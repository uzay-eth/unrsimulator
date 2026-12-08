// The department building's panel in an ECON build, after a course's lessons: its campus quest is offered as optional
// while it is not done, and not offered once it is. The build switch (build-flag.js) is off under Node, so this file
// loads it switched on, as a VITE_ECON=1 build has it.
import { registerHooks } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './testdom.mjs';
import { fakeNet } from './testkit.mjs';
import { courseById } from '../../shared/academics.js';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/src/econ/build-flag.js')) return { format: 'module', shortCircuit: true, source: 'export const ECON_BUILD = true;' };
    return nextLoad(url, context);
  },
});
const { ECON_BUILD } = await import('./build-flag.js');
const { createAcademicClient } = await import('../year/academics/client.js');
const { mountDepartmentUI } = await import('../year/academics/declare-ui.js');

const QUEST = courseById('geology-1', { credits120: true }).questId;

function banner({ questsDone, econActive = true }) {
  const dom = setupDom();
  const root = dom.el('div'); root.setAttribute('id', 'ui');
  const hud = dom.el('div'); hud.className = 'ui-hud'; root.append(hud); dom.doc.body.append(root);
  const net = fakeNet();
  const client = createAcademicClient({
    net, storage: { getItem: () => null, setItem() {}, removeItem() {} }, onStorageEvent: () => () => {},
    noDailyCapBuildOn: true, advisorBuildOn: true, credits120BuildOn: true,
  });
  const world = {
    buildings: [{ id: 'w354410164', fp: [[0, 0], [20, 0], [20, 20], [0, 20]] }],
    places: [{ name: 'Paul Laxalt Mineral Engineering', x: 10, z: 10, ref: 'w354410164' }],
  };
  const engine = { playing: true, world, net, player: { x: 10, z: 10, mode: 'walk' } };
  const api = { net, places: world.places, onboard: { active: false }, econ: { active: econActive, state: { booksPerCourse: 20 } } };
  const ui = { showToast() {}, syncModal() {} };
  const dept = mountDepartmentUI({ engine, api, ui, client });
  net.recv({ t: 'year_cfg', on: true, noDailyCap: true, advisor: true, credits120: true });
  net.recv({
    t: 'year_state', token: 'guestToken0123456789abce', totalXp: 400, credits: 0, department: 'geology',
    coursesCompleted: [], courseSessions: { 'geology-1': { count: 4, lastDay: '2026-12-06' } }, questsDone, todayKey: '2026-12-07', noDailyCap: true,
  });
  dept.update(0.3);
  const bar = dom.doc.querySelector('.yr-bldg-bar');
  const buttons = [...bar.querySelectorAll('button')].map((b) => b.textContent);
  const out = { text: bar.textContent, buttons };
  client.dispose?.();
  return out;
}

test('lessons done, quest not done: the panel offers the optional quest', () => {
  assert.equal(ECON_BUILD, true);
  const b = banner({ questsDone: [] });
  assert.ok(b.buttons.some((t) => t.startsWith('Optional quest: ')), b.buttons.join(' | '));
});

test('lessons done and the quest done: no quest is offered, and no lesson button comes back', () => {
  const b = banner({ questsDone: [QUEST] });
  assert.ok(!b.buttons.some((t) => /quest|lesson|session/i.test(t)), b.buttons.join(' | '));
  assert.match(b.text, /Lessons done/);
  assert.doesNotMatch(b.text, /Optional quest/);
});

test('with ECON not on at the server the panel keeps its quest button as before', () => {
  const b = banner({ questsDone: [QUEST], econActive: false });
  assert.ok(b.buttons.some((t) => t.startsWith('Guide to quest: ')), b.buttons.join(' | '));
});
