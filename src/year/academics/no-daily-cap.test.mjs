// Client unit & DOM tests for ACADEMICS 2 PR 2 (VITE_NO_DAILY_CAP=1 / NO_DAILY_CAP=1 switch, cooldown countdown,
// and updated non-daily UI copy across banner, directory, character slot, and class-game completion card).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DAILY_SESSIONS, activeCourseForDepartment, formatCharacterSlotData,
} from '../../../shared/academics.js';
import { createAcademicClient } from './client.js';
import { mountDepartmentUI } from './declare-ui.js';
import { mountCharacterSlot } from './character-slot.js';
import { createClassGameUI } from './class-game/ui.js';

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
    }
    set className(v) { this.classList.s = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classList.s].join(' '); }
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
    addEventListener: (t, f) => addL(winLs, t, f),
    removeEventListener: (t, f) => remL(winLs, t, f),
  };
  return { uiRoot, hud, createEl: (t) => new E(t) };
}

test('shared/academics: activeCourseForDepartment and formatCharacterSlotData honor noDailyCap flag cleanly', () => {
  const baseState = {
    level: 5,
    totalXp: 360,
    credits: 3,
    department: 'geology',
    coursesCompleted: ['cse-1'],
    courseSessions: { 'geology-1': { count: 2, lastDay: '2026-12-06' } },
    questsDone: [],
    todayKey: '2026-12-06',
    todaySessions: 5,
  };

  // Switch OFF: daily cap and doneToday block attendance; copy keeps real-day wording
  const capped = activeCourseForDepartment('geology', { ...baseState, noDailyCap: false });
  assert.equal(capped.canAttend, false);
  assert.equal(capped.doneToday, true);
  assert.equal(capped.dailyLimitReached, true);
  assert.equal(capped.blockReason, 'done_today');
  assert.equal(capped.maxDailySessions, MAX_DAILY_SESSIONS);
  const slotOff = formatCharacterSlotData({ ...baseState, noDailyCap: false });
  assert.equal(slotOff.noDailyCap, false);
  assert.equal(slotOff.maxDailySessions, MAX_DAILY_SESSIONS);
  assert.match(slotOff.note, /real days/i);

  // Switch ON: same-day attendance remains open; copy drops real-day & daily-limit wording
  const uncapped = activeCourseForDepartment('geology', { ...baseState, noDailyCap: true });
  assert.equal(uncapped.canAttend, true);
  assert.equal(uncapped.doneToday, false);
  assert.equal(uncapped.dailyLimitReached, false);
  assert.equal(uncapped.blockReason, null);
  assert.equal(uncapped.maxDailySessions, null);
  assert.equal(uncapped.noDailyCap, true);

  const slotOn = formatCharacterSlotData({ ...baseState, noDailyCap: true });
  assert.equal(slotOn.noDailyCap, true);
  assert.equal(slotOn.maxDailySessions, null);
  assert.match(slotOn.note, /4 sessions \+ linked quest/);
  assert.doesNotMatch(slotOn.note, /real days|4-day|sessions\/day/i);

  const slotUndeclaredOn = formatCharacterSlotData({ level: 2, totalXp: 80, credits: 0, department: null, noDailyCap: true });
  assert.doesNotMatch(slotUndeclaredOn.note, /real days|4-day|sessions\/day/i);
});

test('createAcademicClient: requires BOTH build switch and server year_cfg.noDailyCap; tracks cooldownLeftMs', () => {
  const netOff = fakeNet();
  const cOff = createAcademicClient({ net: netOff, storage: fakeStorage(), onStorageEvent: () => () => {}, noDailyCapBuildOn: false });
  netOff.emit('message', { t: 'year_cfg', on: true, noDailyCap: true, classCooldownMs: 10_000 });
  assert.equal(cOff.noDailyCapActive, false, 'build switch OFF keeps noDailyCapActive false');
  cOff.dispose();

  const netSrvOff = fakeNet();
  const cSrvOff = createAcademicClient({ net: netSrvOff, storage: fakeStorage(), onStorageEvent: () => () => {}, noDailyCapBuildOn: true });
  netSrvOff.emit('message', { t: 'year_cfg', on: true, classCooldownMs: 60_000 });
  assert.equal(cSrvOff.noDailyCapActive, false, 'server switch OFF keeps noDailyCapActive false');
  cSrvOff.dispose();

  const netOn = fakeNet();
  const cOn = createAcademicClient({ net: netOn, storage: fakeStorage(), onStorageEvent: () => () => {}, noDailyCapBuildOn: true });
  netOn.emit('message', { t: 'year_cfg', on: true, noDailyCap: true, classCooldownMs: 10_000 });
  assert.equal(cOn.noDailyCapActive, true);
  netOn.emit('message', {
    t: 'year_state',
    token: 'guestToken0123456789abcd',
    totalXp: 400,
    credits: 0,
    department: 'geology',
    todaySessions: 3,
    maxDailySessions: null,
    noDailyCap: true,
    cooldownLeftMs: 7500,
    courseSessions: { 'geology-1': { count: 2, lastDay: '2026-12-06' } },
    todayKey: '2026-12-06',
  });
  const st = cOn.getState();
  assert.equal(st.noDailyCap, true);
  assert.equal(st.maxDailySessions, null);
  assert.ok(st.localCooldownEndsAt > Date.now() + 5000);
  assert.equal(cOn.getActiveCourse('geology').canAttend, true);

  // Offline clears local cooldown cleanly
  netOn.emit('state', 'offline');
  assert.equal(cOn.getState().localCooldownEndsAt, 0);
  cOn.dispose();
});

test('UI copy (banner, directory, character slot, class-game pass card) drops daily-cap & Day 1-4 text when noDailyCapActive', () => {
  const { uiRoot, createEl } = fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({
    net,
    storage: fakeStorage(),
    onStorageEvent: () => () => {},
    noDailyCapBuildOn: true,
    advisorBuildOn: true,
  });
  const world = {
    buildings: [{ id: 'w354410164', fp: [[0, 0], [20, 0], [20, 20], [0, 20]] }],
    places: [{ name: 'Paul Laxalt Mineral Engineering', x: 10, z: 10, ref: 'w354410164' }],
  };
  const engine = { playing: true, world, net, player: { x: 10, z: 10, mode: 'walk' } };
  const api = { net, places: world.places, onboard: { active: false } };
  const ui = { showToast() {}, syncModal() {} };

  const deptUI = mountDepartmentUI({ engine, api, ui, client });
  const charSlot = mountCharacterSlot({ api, client, openDepartments: () => deptUI.openDepartments() });
  const cgUI = createClassGameUI({ engine, api, ui, client, root: uiRoot });

  net.emit('message', { t: 'year_cfg', on: true, noDailyCap: true, advisor: true, classGames: true, lessonCourses: ['geology-1'], classCooldownMs: 10_000 });
  net.emit('message', {
    t: 'year_state',
    token: 'guestToken0123456789abce',
    totalXp: 400,
    credits: 3,
    department: 'geology',
    coursesCompleted: ['cse-1'],
    courseSessions: { 'geology-1': { count: 2, lastDay: '2026-12-06' } },
    todayKey: '2026-12-06',
    todaySessions: 4,
    maxDailySessions: null,
    noDailyCap: true,
    cooldownLeftMs: 6000,
  });

  // 1. Building banner shows short cooldown countdown instead of "Done today" or "Daily limit"
  deptUI.update(0.3);
  const bannerTextDuringCd = uiRoot.querySelector('.yr-bldg-bar').textContent;
  assert.match(bannerTextDuringCd, /Next (lesson|session) in \d+s/);
  assert.doesNotMatch(bannerTextDuringCd, /Done today|Daily limit|return tomorrow/i);

  // When cooldown clears, banner offers Session 3/4 immediately on the same day
  net.emit('message', {
    t: 'year_state',
    totalXp: 400,
    credits: 3,
    department: 'geology',
    coursesCompleted: ['cse-1'],
    courseSessions: { 'geology-1': { count: 2, lastDay: '2026-12-06' } },
    todayKey: '2026-12-06',
    todaySessions: 4,
    maxDailySessions: null,
    noDailyCap: true,
    cooldownLeftMs: 0,
  });
  deptUI.update(0.3);
  const bannerReadyText = uiRoot.querySelector('.yr-bldg-bar').textContent;
  assert.match(bannerReadyText, /(Start lesson|Attend session) 3\/4/);
  assert.doesNotMatch(bannerReadyText, /Done today|Daily limit|return tomorrow/i);

  // 2. Directory modal text drops "max 1/course/day" and "real days"
  deptUI.openDepartments();
  const dirText = uiRoot.querySelector('.yr-dir').textContent;
  assert.match(dirText, /No daily session cap/);
  assert.doesNotMatch(dirText, /max 1\/course\/day|real days|done today/i);
  deptUI.closeDepartments();

  // 3. Character slot drops "/2 today" cap denominator and "real days"
  const slotHost = createEl('div');
  uiRoot.append(slotHost);
  api.characterSheetSlot.render(slotHost);
  const slotText = slotHost.textContent;
  assert.match(slotText, /4 today/);
  assert.doesNotMatch(slotText, /\/2 today|real days/i);

  // 4. Class-game completion card uses "Session 1..4" and "no daily cap" (NOT "Day 1..4" or "Return tomorrow")
  net.emit('message', {
    t: 'year_class_challenge',
    cid: 'cid-nocap-1',
    deptId: 'geology',
    deptName: 'Geological Sciences & Engineering',
    college: 'College of Science',
    accent: '#2aa6a0',
    courseId: 'geology-1',
    courseTitle: 'Earth Sciences Foundations',
    sessionNum: 2,
    sessionsRequired: 4,
    stepIndex: 0,
    totalSteps: 1,
    wrongAttempts: 0,
    maxWrongAttempts: 3,
    expiresAt: Date.now() + 60_000,
    lesson: {
      title: 'Mineral Identification',
      skill: 'Identify Mohs hardness.',
      brief: 'Brief text.',
      source: 'OpenGeology',
      steps: [{ type: 'quiz', prompt: 'Q?', choices: ['A', 'B'] }],
    },
  });
  uiRoot.querySelector('.cg-btn-pri').click(); // Start lesson
  uiRoot.querySelector('.cg-choice').click();  // Pick A
  uiRoot.querySelector('.cg-btn-pri').click(); // Check answer
  net.emit('message', {
    t: 'year_class_feedback',
    cid: 'cid-nocap-1',
    step: 0,
    correct: true,
    completed: true,
    failed: false,
    sessionGranted: true,
    xp: 25,
    sessionsDone: 2,
    sessionsRequired: 4,
    questDone: false,
    completedCourses: [],
    explanation: 'Correct!',
  });
  uiRoot.querySelector('.cg-btn-pri').click(); // Finish -> renderDone()
  const doneText = uiRoot.querySelector('.cg-summary').textContent;
  assert.match(doneText, /Session 1.*Session 2.*Session 3.*Session 4/);
  assert.match(doneText, /no daily cap/i);
  assert.doesNotMatch(doneText, /Day 1|One session per course|Return tomorrow/i);

  cgUI.dispose();
  charSlot.dispose();
  deptUI.dispose();
  client.dispose();
});
