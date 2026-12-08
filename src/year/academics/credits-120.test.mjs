// Client unit & DOM tests for ACADEMICS 2 PR 3 (VITE_CREDITS_120=1 / CREDITS_120=1 switch, 56-course catalog,
// 9 real-ish 120-credit degree plans, catalog codes, and UI rendering across banner, directory, character slot, & advisor).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_COURSES, BASE_MAX_CREDITS, COURSE_CREDITS, COURSES, DEFAULT_CREDITS_120, DEGREE_PLANS_120,
  DEPARTMENTS, DEPARTMENT_IDS, EXPANDED_COURSES, GRADUATION_CREDITS, MAX_CREDITS_120, QUEST_REWARDS,
  activeCourseForDepartment, courseById, coursesForDepartment, degreePlanForDepartment,
  evaluateDegreePlan, formatCharacterSlotData, formatCourseLabel, validCourseId,
} from '../../../shared/academics.js';
import { advisorMajorSummary, allAdvisorMajors } from '../../../shared/advisor.js';
import { createAcademicClient } from './client.js';
import { mountDepartmentUI } from './declare-ui.js';
import { mountCharacterSlot } from './character-slot.js';
import { mountAdvisorDialogue } from './advisor/dialogue.js';

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function fakeNet(url = 'ws://127.0.0.1:9151/ws') {
  const listeners = new Map();
  const sent = [];
  return {
    url,
    state: 'online',
    players: new Map(),
    sent,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return () => listeners.get(ev)?.delete(fn);
    },
    emit(ev, detail) {
      for (const fn of [...(listeners.get(ev) || [])]) fn(detail);
    },
    sendExt(obj) { sent.push(obj); return true; },
  };
}

function fakeDom() {
  let active = null;
  const winLs = {};
  const docLs = {};
  const addL = (bag, t, f) => { (bag[t] ||= []).push(f); };
  const remL = (bag, t, f) => { const a = bag[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } };
  class Cls {
    constructor(el) { this.el = el; this.s = new Set(); }
    add(...xs) { for (const x of xs) if (x) this.s.add(x); }
    remove(...xs) { for (const x of xs) this.s.delete(x); }
    contains(x) { return this.s.has(x); }
    toggle(x, on) { const v = on === undefined ? !this.s.has(x) : !!on; v ? this.s.add(x) : this.s.delete(x); return v; }
  }
  class E {
    constructor(tag) {
      this.tag = String(tag).toUpperCase();
      this.children = [];
      this.parent = null;
      this.attrs = {};
      this.dataset = {};
      this.hidden = false;
      this.disabled = false;
      this.tabIndex = -1;
      this._text = '';
      this.ls = {};
      this.style = { setProperty() {} };
      this.classList = new Cls(this);
      this.scrollHeight = 0;
      this.clientHeight = 0;
      this.scrollTop = 0;
    }
    set className(v) { this.classList.s = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classList.s].join(' '); }
    get isConnected() { for (let x = this; x; x = x.parent) if (x === body) return true; return false; }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join(' ') : this._text; }
    append(...xs) {
      for (const x of xs) {
        if (x == null) continue;
        if (typeof x === 'string') { const t = new E('#text'); t._text = x; t.parent = this; this.children.push(t); continue; }
        x.parent = this;
        this.children.push(x);
      }
    }
    replaceChildren(...xs) { this.children = []; this._text = ''; this.append(...xs); }
    remove() { if (!this.parent) return; const i = this.parent.children.indexOf(this); if (i >= 0) this.parent.children.splice(i, 1); this.parent = null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
    addEventListener(t, f) { addL(this.ls, t, f); }
    removeEventListener(t, f) { remL(this.ls, t, f); }
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
    matches(sel) {
      return sel.split(',').some((raw) => {
        const s = raw.trim();
        if (s === '[hidden]') return this.hidden;
        if (s === 'button') return this.tag === 'BUTTON';
        const m = s.match(/^\.([A-Za-z0-9_-]+)(:not\(\[hidden\]\))?$/);
        if (m) return this.classList.contains(m[1]) && (!m[2] || !this.hidden);
        return false;
      });
    }
    closest(sel) { for (let x = this; x; x = x.parent) if (x.matches(sel)) return x; return null; }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    focus() { active = this; }
    blur() { if (active === this) active = null; }
    click() {
      if (this.disabled) return;
      const e = { target: this, preventDefault() {}, stopPropagation() {} };
      for (let x = this; x; x = x.parent) for (const f of [...(x.ls.click || [])]) f(e);
    }
  }
  const body = new E('body');
  const uiRoot = new E('div'); uiRoot.attrs.id = 'ui';
  const hud = new E('div'); hud.className = 'ui-hud';
  uiRoot.append(hud); body.append(uiRoot);
  globalThis.document = {
    body,
    get activeElement() { return active; },
    createElement: (t) => new E(t),
    createElementNS: (_ns, t) => new E(t),
    getElementById: (id) => (id === 'ui' ? uiRoot : null),
    querySelector: (s) => body.querySelector(s),
    addEventListener: (t, f) => addL(docLs, t, f),
    removeEventListener: (t, f) => remL(docLs, t, f),
  };
  globalThis.window = {
    innerWidth: 1440,
    addEventListener: (t, f) => addL(winLs, t, f),
    removeEventListener: (t, f) => remL(winLs, t, f),
  };
  return { uiRoot, hud, createEl: (t) => new E(t) };
}

test('shared/academics: 56-course expanded catalog preserves 9 departments, 36 legacy IDs, and 9 disjoint 120-cr degree plans', () => {
  // OFF default parity
  assert.equal(DEPARTMENTS.length, 9);
  assert.equal(DEPARTMENT_IDS.length, 9);
  assert.equal(BASE_COURSES.length, 36);
  assert.equal(COURSES.length, DEFAULT_CREDITS_120 ? 56 : 36);
  assert.equal(BASE_MAX_CREDITS, 150);
  assert.equal(MAX_CREDITS_120, 180);

  // Expanded catalog invariants
  assert.equal(EXPANDED_COURSES.length, 56);
  const totalCourseCredits = EXPANDED_COURSES.reduce((sum, c) => sum + c.credits, 0);
  assert.equal(totalCourseCredits, 168);
  assert.equal(totalCourseCredits + QUEST_REWARDS.nevadafit.credits, 169);

  const seenIds = new Set();
  const seenCodes = new Set();
  for (const c of EXPANDED_COURSES) {
    assert.ok(DEPARTMENT_IDS.includes(c.deptId), `course ${c.id} must stay inside the 9 departments`);
    assert.ok(!seenIds.has(c.id), `duplicate course id ${c.id}`);
    assert.ok(typeof c.code === 'string' && /^[A-Z]{2,5} \d{3}$/.test(c.code), `bad catalog code ${c.code}`);
    assert.ok(!seenCodes.has(c.code), `duplicate catalog code ${c.code}`);
    assert.ok(Object.hasOwn(QUEST_REWARDS, c.questId), `unknown quest ${c.questId}`);
    if (c.prereq) assert.ok(seenIds.has(c.prereq), `prereq ${c.prereq} for ${c.id} must appear earlier`);
    seenIds.add(c.id);
    seenCodes.add(c.code);
  }
  // Every legacy course ID & prereq is preserved in EXPANDED_COURSES
  for (const base of BASE_COURSES) {
    const exp = courseById(base.id, { credits120: true });
    assert.ok(exp, `missing legacy id ${base.id}`);
    assert.equal(exp.deptId, base.deptId);
    assert.equal(exp.title, base.title);
    assert.equal(exp.prereq, base.prereq);
    assert.equal(exp.questId, base.questId);
  }
  // Silver Core ENG 102 + CH 201/202/203 present under Frandsen Humanities (english)
  assert.equal(courseById('english-5', { credits120: true })?.code, 'ENG 102');
  assert.equal(courseById('english-6', { credits120: true })?.code, 'CH 201');
  assert.equal(courseById('english-7', { credits120: true })?.code, 'CH 202');
  assert.equal(courseById('english-8', { credits120: true })?.code, 'CH 203');

  // Every one of the 9 majors has a valid, pairwise-disjoint 120-credit degree plan
  assert.equal(Object.keys(DEGREE_PLANS_120).length, 9);
  for (const dept of DEPARTMENTS) {
    const plan = degreePlanForDepartment(dept.id);
    assert.ok(plan);
    assert.equal(plan.totalCredits, GRADUATION_CREDITS);
    const assigned = new Set();
    for (const cid of [...plan.coreIds, ...plan.majorIds, ...plan.supportingIds]) {
      assert.ok(validCourseId(cid, { credits120: true }), `${dept.id} references unknown course ${cid}`);
      assert.ok(!assigned.has(cid), `${dept.id} double-counts course ${cid} across degree blocks`);
      assigned.add(cid);
    }
    const electivePool = EXPANDED_COURSES.filter((c) => !assigned.has(c.id));
    assert.ok(electivePool.length >= plan.electiveCount, `${dept.id} needs >= ${plan.electiveCount} electives`);

    // Completing Core + Major + Supporting + 16 Electives finishes every block AND reaches 120 credits
    const full40 = [...plan.coreIds, ...plan.majorIds, ...plan.supportingIds, ...electivePool.slice(0, plan.electiveCount).map((c) => c.id)];
    const evalDone = evaluateDegreePlan(dept.id, {
      credits: full40.length * COURSE_CREDITS,
      coursesCompleted: full40,
    });
    assert.equal(evalDone.totalCredits, 120);
    assert.equal(evalDone.graduated, true);
    assert.equal(evalDone.planComplete, true);
    assert.equal(evalDone.core.complete, true);
    assert.equal(evalDone.major.complete, true);
    assert.equal(evalDone.supporting.complete, true);
    assert.equal(evalDone.electives.complete, true);
  }
});

test('activeCourseForDepartment finishes in-progress legacy course first (no deadlock) and formats catalog codes when ON', () => {
  // Legacy player finished cse-1 and started 2/4 sessions of cse-2 before CREDITS_120 turned on
  const legacyMid = activeCourseForDepartment('cse', {
    credits120: true,
    coursesCompleted: ['cse-1'],
    courseSessions: { 'cse-2': { count: 2, lastDay: '2026-12-06' } },
    noDailyCap: true,
  });
  assert.equal(legacyMid.course.id, 'cse-2', 'in-progress unlocked cse-2 finishes before switching to cse-5');
  assert.equal(formatCourseLabel(legacyMid.course, { credits120: true }), 'CS 302 · Systems & Algorithms');

  // Fresh player after cse-1 moves smoothly to CS 202 (cse-5)
  const freshNext = activeCourseForDepartment('cse', {
    credits120: true,
    coursesCompleted: ['cse-1'],
    courseSessions: {},
    noDailyCap: true,
  });
  assert.equal(freshNext.course.id, 'cse-5');
  assert.equal(formatCourseLabel(freshNext.course, { credits120: true }), 'CS 202 · Object-Oriented Design & Data Structures');
  assert.equal(freshNext.totalForDept, 6);

  // OFF mode ignores expanded courses and omits catalog codes
  const offNext = activeCourseForDepartment('cse', {
    credits120: false,
    coursesCompleted: ['cse-1'],
    courseSessions: {},
  });
  assert.equal(offNext.course.id, 'cse-2');
  assert.equal(offNext.totalForDept, 4);
  assert.equal(formatCourseLabel(offNext.course, { credits120: false }), 'Systems & Algorithms');
});

test('createAcademicClient: requires BOTH build switch and server year_cfg.credits120 and validates 56 course IDs', () => {
  // Build OFF + server ON => credits120Active stays false and new IDs are filtered out
  const netOff = fakeNet();
  const cOff = createAcademicClient({ net: netOff, storage: fakeStorage(), onStorageEvent: () => () => {}, credits120BuildOn: false });
  netOff.emit('message', { t: 'year_cfg', on: true, credits120: true, classGames: true, lessonCourses: ['english-1', 'english-5'] });
  assert.equal(cOff.credits120Active, false);
  assert.deepEqual(cOff.config.lessonCourses, ['english-1']);
  cOff.dispose();

  // Build ON + server OFF => credits120Active stays false
  const netSrvOff = fakeNet();
  const cSrvOff = createAcademicClient({ net: netSrvOff, storage: fakeStorage(), onStorageEvent: () => () => {}, credits120BuildOn: true });
  netSrvOff.emit('message', { t: 'year_cfg', on: true, classGames: true, lessonCourses: ['english-1', 'english-5'] });
  assert.equal(cSrvOff.credits120Active, false);
  assert.deepEqual(cSrvOff.config.lessonCourses, ['english-1']);
  cSrvOff.dispose();

  // Build ON + server ON => accepts expanded IDs & exposes live degree plan
  const netOn = fakeNet();
  const cOn = createAcademicClient({ net: netOn, storage: fakeStorage(), onStorageEvent: () => () => {}, credits120BuildOn: true });
  netOn.emit('message', { t: 'year_cfg', on: true, credits120: true, classGames: true, lessonCourses: ['english-1', 'english-5', 'english-6'] });
  assert.equal(cOn.credits120Active, true);
  assert.equal(cOn.hasCourseGame('english-5'), true);
  netOn.emit('message', {
    t: 'year_state',
    token: 'guestToken0123456789abcd',
    totalXp: 1200,
    credits: 12,
    department: 'cse',
    credits120: true,
    coursesCompleted: ['cse-1', 'cse-5', 'english-1', 'english-5'],
    courseSessions: { 'english-6': { count: 1, lastDay: '2026-12-07' } },
  });
  const st = cOn.getState();
  assert.equal(st.credits120, true);
  assert.deepEqual(st.coursesCompleted, ['cse-1', 'cse-5', 'english-1', 'english-5']);
  assert.equal(st.courseSessions['english-6'].count, 1);
  const plan = cOn.getDegreePlan();
  assert.equal(plan.major.credits, 6);
  assert.equal(plan.core.credits, 6);
  assert.equal(cOn.getSlotData().coursesTotal, 56);
  cOn.dispose();
});

test('UI (banner, directory, character slot, advisor dialogue) renders catalog codes and 120-credit degree plans when active', () => {
  const { uiRoot, createEl } = fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({
    net,
    storage: fakeStorage(),
    onStorageEvent: () => () => {},
    credits120BuildOn: true,
    noDailyCapBuildOn: true,
    advisorBuildOn: true,
  });
  const world = {
    buildings: [{ id: 'w354410067', fp: [[0, 0], [20, 0], [20, 20], [0, 20]] }],
    places: [{ name: 'Frandsen Humanities', x: 10, z: 10, ref: 'w354410067' }],
  };
  const engine = { playing: true, world, net, player: { x: 10, z: 10, mode: 'walk' } };
  const api = { net, places: world.places, onboard: { active: false } };
  const ui = { showToast() {}, syncModal() {} };

  const deptUI = mountDepartmentUI({ engine, api, ui, client });
  const charSlot = mountCharacterSlot({ api, client, openDepartments: () => deptUI.openDepartments() });
  const advDlg = mountAdvisorDialogue({ engine, api, ui, client, deptUI, uiRoot, toast() {} });

  net.emit('message', {
    t: 'year_cfg',
    on: true,
    credits120: true,
    noDailyCap: true,
    advisor: true,
    classGames: true,
    lessonCourses: ['english-1', 'english-5', 'english-6', 'cse-1', 'cse-5'],
  });
  // Senior at 96 credits (still 24 cr to Graduation)
  const csePlan = degreePlanForDepartment('cse');
  const completed32 = [...csePlan.majorIds, ...csePlan.coreIds, ...csePlan.supportingIds, 'english-2', 'english-3', 'nres-5', 'nres-2', 'nursing-1', 'nursing-5', 'ed-studies-1', 'ed-studies-5'];
  net.emit('message', {
    t: 'year_state',
    token: 'guestToken0123456789abcf',
    totalXp: 4200,
    credits: 96,
    department: 'cse',
    credits120: true,
    noDailyCap: true,
    coursesCompleted: completed32,
    courseSessions: {},
  });

  // 1. Building banner at Frandsen Humanities shows ENG 495 (since english-1,5,6,7,8,2,3 are done — next is english-4!)
  // Wait: let's test english-5 explicitly first by setting only english-1 done:
  net.emit('message', {
    t: 'year_state',
    totalXp: 1000,
    credits: 3,
    department: 'cse',
    credits120: true,
    noDailyCap: true,
    coursesCompleted: ['english-1'],
    courseSessions: {},
  });
  deptUI.update(0.3);
  const bannerText = uiRoot.querySelector('.yr-bldg-bar').textContent;
  assert.match(bannerText, /ENG 102 · Composition II: Research & Argument/);
  assert.match(bannerText, /\+3 cr at 4\/4/);

  // 2. Directory modal renders 120-Credit Degree Plan card + 1/8 English counter + ENG 102 code
  deptUI.openDepartments();
  const dirEl = uiRoot.querySelector('.yr-dir');
  assert.ok(dirEl.querySelector('.yr-plan-card'), 'directory shows 120-credit degree plan card');
  assert.match(dirEl.textContent, /CSE 120-Credit Degree Plan/);
  assert.match(dirEl.textContent, /Silver Core.*3\/30 cr/);
  assert.match(dirEl.textContent, /1\/8/);
  assert.match(dirEl.textContent, /ENG 102 · Composition II: Research & Argument/);
  deptUI.closeDepartments();

  // 2b. Character sheet in-progress course credit progress (#355) works with expanded 56-course IDs & catalog codes
  const slotHost = createEl('div');
  uiRoot.append(slotHost);
  net.emit('message', {
    t: 'year_state',
    totalXp: 1000,
    credits: 0,
    department: 'cse',
    credits120: true,
    noDailyCap: true,
    coursesCompleted: [],
    courseSessions: { 'english-5': { count: 1, lastDay: '2026-12-07' } },
    questsDone: [],
  });
  api.characterSheetSlot.render(slotHost);
  assert.match(slotHost.textContent, /0 \/ 56 · 1 in progress/);
  assert.match(slotHost.textContent, /ENG 102 · Composition II: Research & Argument/);
  assert.match(slotHost.textContent, /1\/4 sessions · 3 more \+ quest for \+3 cr/);
  assert.match(slotHost.textContent, /Each class session grants \+25 XP\. Credits \(\+3 cr per course\) are awarded once a course reaches 4\/4 sessions/i);

  // 3. Character sheet slot at Senior 96 cr -> "96 / 120 credits to Graduation" + degree plan chips
  net.emit('message', {
    t: 'year_state',
    totalXp: 5000,
    credits: 96,
    department: 'cse',
    credits120: true,
    noDailyCap: true,
    coursesCompleted: completed32,
    courseSessions: {},
  });
  api.characterSheetSlot.render(slotHost);
  assert.match(slotHost.textContent, /96 \/ 120 credits to Graduation/);
  assert.match(slotHost.textContent, /Grad 120/);
  assert.match(slotHost.textContent, /Core 30\/30/);
  assert.match(slotHost.textContent, /Major 18\/18/);
  assert.match(slotHost.textContent, /32 \/ 56/);

  // At 120+ cr -> Graduated badge & copy
  const extra8 = EXPANDED_COURSES.map((c) => c.id).filter((id) => !completed32.includes(id)).slice(0, 8);
  net.emit('message', {
    t: 'year_state',
    totalXp: 6500,
    credits: 120,
    department: 'cse',
    credits120: true,
    noDailyCap: true,
    coursesCompleted: [...completed32, ...extra8],
    courseSessions: {},
  });
  api.characterSheetSlot.render(slotHost);
  assert.ok(slotHost.querySelector('.yr-grad-pill'), 'Graduated badge shown at 120+ credits');
  assert.match(slotHost.textContent, /120 \/ 120 credits · Graduated!/);
  assert.match(slotHost.textContent, /Elec 48\/48/);
  assert.ok(slotHost.querySelector('.yr-plan-chips'), 'ECON off: YEAR keeps compact 4-block chips on Character sheet');

  // 3b. ONE degree-plan model: when ECON is active for a student WITH state loaded, .yr-plan-chips must NOT render a duplicate plan
  api.econ = { active: true, state: null };
  api.characterSheetSlot.refresh();
  assert.ok(slotHost.querySelector('.yr-plan-chips'), 'ECON active but state still null: keep .yr-plan-chips so no blank window');
  api.econ = { active: true, state: { student: true, enrol: [{ courseId: 'cse-2' }] } };
  api.characterSheetSlot.refresh();
  assert.equal(slotHost.querySelector('.yr-plan-chips'), null, 'ECON on with state: .yr-plan-chips suppressed so only econ-plan renders');
  assert.ok(slotHost.querySelector('.yr-grad-pill'), 'Graduated pill & credit bar stay intact when ECON owns the degree plan');
  // Branching sibling preference: enrolled cse-2 (CS 302) wins over earlier unlocked cse-5 (CS 202), even if cse-5 is in progress
  const prefCse = activeCourseForDepartment('cse', {
    credits120: true,
    coursesCompleted: ['cse-1'],
    courseSessions: { 'cse-5': { count: 1 } },
    questsDone: [],
  }, { enrolledCourseIds: ['cse-2'] });
  assert.equal(prefCse.course.id, 'cse-2', 'enrolled branching sibling cse-2 wins over earlier unlocked cse-5');
  api.econ = { active: false, state: null };
  api.characterSheetSlot.refresh();
  assert.ok(slotHost.querySelector('.yr-plan-chips'), 'ECON off again: .yr-plan-chips returns');
  delete api.econ;

  // 4. Advisor dialogue dynamically shows 120-credit degree plan & catalog codes after year_cfg.credits120
  advDlg.open();
  const dlgText = uiRoot.querySelector('.yr-adv-dlg').textContent;
  assert.match(dlgText, /6 Major \(18 cr\) · 10 Core \(30 cr\) · 8 Supporting \(24 cr\) · 16 Electives \(48 cr\) → 120 cr/);
  assert.match(dlgText, /CS 135 · Computing Foundations/);
  assert.match(dlgText, /CS 202 · Object-Oriented Design & Data Structures/);
  assert.match(dlgText, /ENG 101 & ENG 102 Writing/);
  const all120 = allAdvisorMajors({ credits120: true });
  assert.equal(all120.length, 9);
  assert.match(advisorMajorSummary('english', { credits120: true }).planHeadline, /5 Major \(15 cr\) · 10 Core \(30 cr\) · 9 Supporting \(27 cr\) · 16 Electives \(48 cr\) → 120 cr/);

  advDlg.dispose();
  charSlot.dispose();
  deptUI.dispose();
  client.dispose();
});

test('formatCharacterSlotData OFF mode keeps exact legacy copy and 36-course denominator', () => {
  const slot = formatCharacterSlotData({
    level: 10,
    totalXp: 1500,
    credits: 96,
    department: 'cse',
    coursesCompleted: ['cse-1', 'cse-2'],
    credits120: false,
  });
  assert.equal(slot.coursesTotal, 36);
  assert.equal(slot.credits120, false);
  assert.equal(slot.graduated, false);
  assert.equal(slot.degreePlan, null);
  assert.equal(coursesForDepartment('cse', { credits120: false }).length, 4);
  assert.match(slot.note, /Senior standing reached \(90\+ credits\)/);
});
