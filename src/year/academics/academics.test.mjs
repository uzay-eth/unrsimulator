// Client-side unit tests for wave 3 YEAR academic client, per-origin token scoping, GUIDE setPin seam, and MENU slot data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAcademicClient, createTokenStore, YEAR_TOKEN_PREFIX } from './client.js';
import { guideToDepartment, resolveDepartmentLocations } from './declare-ui.js';
import { readFileSync } from 'node:fs';
import {
  BASE_COURSES, COURSES, DEFAULT_CREDITS_120, DEPARTMENTS, activeCourseForDepartment,
  coursesForDepartment, formatDeclareLockLabel, renoDayKey,
} from '../../../shared/academics.js';
import { gateCardData, gateShouldOpen, mountDeclareGate } from './declare-gate.js';
import { _setStudentGateForTests, isVisitor } from '../../ui/social/student.js';

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}

function fakeNet(url = 'ws://127.0.0.1:9051/ws') {
  const listeners = new Map();
  const sent = [];
  const players = new Map();
  return {
    url,
    state: 'online',
    players,
    selfAcademic: null,
    sent,
    on(ev, cb) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(cb);
      return () => listeners.get(ev)?.delete(cb);
    },
    emit(ev, payload) {
      for (const cb of [...(listeners.get(ev) || [])]) cb(payload);
    },
    sendExt(obj) {
      sent.push(obj);
      return true;
    },
  };
}

test('per-origin guest token store never sends a token issued by origin A to origin B', () => {
  const st = fakeStorage();
  const a = createTokenStore('ws://198.51.100.24:9051', st);
  const b = createTokenStore('wss://evil.example', st);
  const tok = 'AbCdEfGhIjKlMnOpQrStUvWx';
  assert.equal(a.set(tok), true);
  assert.equal(a.get(), tok);
  assert.equal(b.get(), null, 'other origin sees no token');
  assert.equal(st._map.has(YEAR_TOKEN_PREFIX + 'ws://198.51.100.24:9051'), true);
});

test('academic client syncs server state, caches peer academics across join order, and fires levelup/standingup', () => {
  const storage = fakeStorage();
  const net = fakeNet('ws://127.0.0.1:9051/ws');
  const client = createAcademicClient({ net, storage, onStorageEvent: () => () => {} });
  const events = [];
  client.on('levelup', (e) => events.push(['levelup', e.level]));
  client.on('standingup', (e) => events.push(['standingup', e.standing.id]));

  // Server announces YEAR_ENABLED=1
  net.emit('message', { t: 'year_cfg', on: true, declareMinLevel: 5, classDurationMs: 6000, classCooldownMs: 60000 });
  assert.equal(client.serverOn, true);
  assert.deepEqual(net.sent[0], { t: 'year_hello' });

  // Initial state arrives (Freshman, Undeclared, token stored)
  const tok = 'guestToken0123456789abcd';
  net.emit('message', {
    t: 'year_state', token: tok, totalXp: 0, credits: 0, standing: 'freshman', department: null,
    discovered: { buildings: 0, landmarks: 0, npcs: 0 }, totals: { buildings: 284, landmarks: 12, npcs: 10 },
  });
  assert.equal(client.isServerAuthoritative, true);
  assert.equal(client.getState().level, 1);
  assert.equal(client.getState().standing, 'freshman');
  assert.equal(client.getState().department, null);
  assert.equal(net.selfAcademic.dept, null);
  assert.equal(events.length, 0, 'initial state never triggers fake levelup/standingup');

  // Peer academic arrives BEFORE join -> cached and applied (including level!) when join arrives
  net.emit('message', { t: 'year_acad', list: [{ id: 42, dept: 'cse', standing: 'junior', level: 12, sim: true }] });
  const botPlayer = { id: 42, name: 'Sage Owl 19', level: 1 };
  net.players.set(42, botPlayer);
  net.emit('join', botPlayer);
  assert.equal(botPlayer.academic.dept, 'cse');
  assert.equal(botPlayer.academic.sim, true);
  assert.equal(botPlayer.academic.standing, 'junior');
  assert.equal(botPlayer.level, 12, 'cached peer level applied on join');

  // Progress update reaches Level 5 + Sophomore (30 credits) + declares CSE
  net.emit('message', {
    t: 'year_state', totalXp: 360, credits: 30, standing: 'sophomore', department: 'cse',
    discovered: { buildings: 4, landmarks: 2, npcs: 1 },
  });
  assert.equal(client.getState().level, 5);
  assert.equal(client.getState().standing, 'sophomore');
  assert.equal(client.getState().department, 'cse');
  assert.equal(net.selfAcademic.dept, 'cse');
  assert.deepEqual(events, [['levelup', 5], ['standingup', 'sophomore']]);

  // MENU Character slot contract fields
  const slot = client.getSlotData();
  assert.equal(slot.standing, 'Sophomore');
  assert.equal(slot.college, 'College of Engineering');
  assert.equal(slot.department, 'Computer Science & Engineering');
  assert.equal(slot.credits, 30);
  assert.equal(slot.creditsToNext, 30);
  assert.equal(slot.nextStanding, 'Junior');
  assert.equal(slot.canDeclare, true);

  // Actions emit exact protocol frames
  assert.equal(client.startClass('cse'), true);
  assert.equal(client.declareDepartment('english'), true);
  assert.equal(client.claimQuest('nevadafit'), true);
  assert.equal(client.claimTalk('lake-groundskeeper'), true);
  assert.equal(client.declareDepartment('not-a-real-dept'), false);
  assert.deepEqual(net.sent.slice(1), [
    { t: 'year_class_start', deptId: 'cse' },
    { t: 'year_declare', deptId: 'english' },
    { t: 'year_quest', id: 'nevadafit' },
    { t: 'year_talk', npcId: 'lake-groundskeeper' },
  ]);

  client.dispose();
});

test('department locations resolve from world.json and guideToDepartment uses GUIDE setPin seam with map fallback', () => {
  const world = JSON.parse(readFileSync('public/data/world.json', 'utf8'));
  const locs = resolveDepartmentLocations(world, []);
  assert.equal(locs.length, DEPARTMENTS.length);
  const cse = locs.find((l) => l.dept.id === 'cse');
  assert.ok(cse && Number.isFinite(cse.x) && Number.isFinite(cse.z) && cse.fp.length >= 4);

  // When GUIDE api.guide.setPin is present, calls setPin with building target
  let pinned = null;
  const r1 = guideToDepartment({ guide: { setPin: (p) => { pinned = p; } } }, null, cse);
  assert.equal(r1, 'pin');
  assert.equal(pinned.name, cse.dept.building);
  assert.equal(pinned.ref, cse.ref);
  assert.equal(pinned.x, cse.x);
  assert.equal(pinned.z, cse.z);

  // Fallback on origin/main (before GUIDE merges): calls questGuide.openOnMap
  let mapped = null;
  const r2 = guideToDepartment({ questGuide: { openOnMap: (t) => { mapped = t; } } }, null, cse);
  assert.equal(r2, 'map');
  assert.equal(mapped.x, cse.x);
});

test('two cold-start tabs never clobber localStorage (both storage-before-reply & reply-before-storage, with/without Web Locks), signed-in 0-XP tabs ignore guest storage events, and standing drops never emit standingup', async () => {
  const tokA = 'guestTokenA0123456789abcd';
  const tokB = 'guestTokenB9876543210wxyz';
  const tokC = 'guestTokenC5555555555efgh';
  const storeKey = YEAR_TOKEN_PREFIX + 'ws://127.0.0.1:9051';

  // 1a. Without Web Locks, reply-before-storage: Tab B receives in-flight tokB AFTER Tab A wrote tokA
  const storage = fakeStorage();
  const netA = fakeNet('ws://127.0.0.1:9051/ws');
  const netB = fakeNet('ws://127.0.0.1:9051/ws');
  const a = createAcademicClient({ net: netA, storage, useLocks: false, onStorageEvent: () => () => {} });
  const b = createAcademicClient({ net: netB, storage, useLocks: false, onStorageEvent: () => () => {} });

  netA.emit('message', { t: 'year_cfg', on: true });
  netB.emit('message', { t: 'year_cfg', on: true });
  assert.deepEqual(netA.sent[0], { t: 'year_hello' });
  assert.deepEqual(netB.sent[0], { t: 'year_hello' });

  netA.emit('message', { t: 'year_state', holderKind: 'guest', token: tokA, totalXp: 0, credits: 0, standing: 'freshman', department: null });
  assert.equal(JSON.parse(storage.getItem(storeKey)).t, tokA);

  netB.emit('message', { t: 'year_state', holderKind: 'guest', token: tokB, totalXp: 0, credits: 0, standing: 'freshman', department: null });
  assert.equal(JSON.parse(storage.getItem(storeKey)).t, tokA, 'Tab B must never overwrite Tab A token');
  assert.deepEqual(netB.sent[1], { t: 'year_hello', token: tokA }, 'Tab B converges onto Tab A token');

  // year_class cancelled clears activeClass immediately
  netB.emit('message', {
    t: 'year_state', holderKind: 'guest', totalXp: 60, credits: 3, standing: 'freshman', department: null,
    activeClass: { deptId: 'cse', remainingMs: 4000, durationMs: 6000 },
  });
  assert.equal(b.getState().activeClass?.deptId, 'cse');
  netB.emit('message', { t: 'year_class', state: 'cancelled', deptId: 'cse', reason: 'disconnected' });
  assert.equal(b.getState().activeClass, null, 'activeClass cleared immediately on year_class cancelled');
  a.dispose();
  b.dispose();

  // 1b. Without Web Locks, storage-BEFORE-reply: storage event (tokA) fires on Tab B BEFORE Tab B's in-flight tokB arrives!
  const storageRace = fakeStorage();
  const netR1 = fakeNet('ws://127.0.0.1:9051/ws');
  const netR2 = fakeNet('ws://127.0.0.1:9051/ws');
  let onStorageR2 = null;
  const r1 = createAcademicClient({ net: netR1, storage: storageRace, useLocks: false, onStorageEvent: () => () => {} });
  const r2 = createAcademicClient({ net: netR2, storage: storageRace, useLocks: false, onStorageEvent: (cb) => { onStorageR2 = cb; return () => {}; } });
  netR1.emit('message', { t: 'year_cfg', on: true });
  netR2.emit('message', { t: 'year_cfg', on: true });
  // Tab 1 writes tokA -> browser delivers storage event to Tab 2 BEFORE Tab 2's in-flight tokB returns!
  netR1.emit('message', { t: 'year_state', holderKind: 'guest', token: tokA, totalXp: 0, credits: 0, standing: 'freshman', department: null });
  onStorageR2({ key: storeKey });
  assert.deepEqual(netR2.sent[1], { t: 'year_hello', token: tokA }, 'Tab 2 adopted tokA on storage event');
  // Now Tab 2's earlier in-flight tokenless reply (tokB) arrives -> MUST NOT overwrite localStorage or send duplicate hello!
  netR2.emit('message', { t: 'year_state', holderKind: 'guest', token: tokB, totalXp: 0, credits: 0, standing: 'freshman', department: null });
  assert.equal(JSON.parse(storageRace.getItem(storeKey)).t, tokA, 'storage-before-reply must NOT clobber tokA with tokB');
  assert.equal(netR2.sent.length, 2, 'stale in-flight reply discarded cleanly without extra hello');
  // Explicit server replacement (reason: 'guest_replaced') DOES update storage cleanly
  netR2.emit('message', { t: 'year_state', holderKind: 'guest', token: tokC, reason: 'guest_replaced', totalXp: 0, credits: 0, standing: 'freshman', department: null });
  assert.equal(JSON.parse(storageRace.getItem(storeKey)).t, tokC, 'explicit server guest_replaced updates storage');
  r1.dispose();
  r2.dispose();

  // 2. Signed-in 0-XP account tab ignores guest localStorage events (prevents merge/reset ping-pong loop!)
  //    AND standing drop (senior -> freshman on signed_out) never emits standingup!
  const storageAcct = fakeStorage();
  const netAcct = fakeNet('ws://127.0.0.1:9051/ws');
  let onStorageAcct = null;
  const acct = createAcademicClient({ net: netAcct, storage: storageAcct, useLocks: false, onStorageEvent: (cb) => { onStorageAcct = cb; return () => {}; } });
  const standingUps = [];
  acct.on('standingup', (e) => standingUps.push(e.standing.id));
  netAcct.emit('message', { t: 'year_cfg', on: true });
  netAcct.emit('message', { t: 'year_state', holderKind: 'account', totalXp: 0, credits: 0, standing: 'freshman', department: null });
  const sentCountBefore = netAcct.sent.length;
  // Sibling unsigned-in guest tab receives a fresh guest token and writes it to localStorage -> fires storage on signed-in Tab A
  storageAcct.setItem(storeKey, JSON.stringify({ o: 'ws://127.0.0.1:9051', t: tokB }));
  onStorageAcct({ key: storeKey });
  assert.equal(netAcct.sent.length, sentCountBefore, 'signed-in 0-XP account tab must NOT adopt guest token from storage');
  // Advance to Senior (90 credits) -> emits standingup ONCE; then drop to Freshman on signed_out -> MUST NOT emit standingup!
  netAcct.emit('message', { t: 'year_state', holderKind: 'account', totalXp: 900, credits: 90, standing: 'senior', department: 'cse' });
  assert.deepEqual(standingUps, ['senior']);
  netAcct.emit('message', { t: 'year_state', holderKind: 'guest', token: tokC, reason: 'signed_out', totalXp: 0, credits: 0, standing: 'freshman', department: null });
  assert.deepEqual(standingUps, ['senior'], 'standing drop on sign-out must NOT emit standingup');
  acct.dispose();

  // 3. With Web Locks: Tab D waits for Tab C's first token and sends year_hello(tokA) on its very first hello
  const storage2 = fakeStorage();
  const netC = fakeNet('ws://127.0.0.1:9052/ws');
  const netD = fakeNet('ws://127.0.0.1:9052/ws');
  const c = createAcademicClient({ net: netC, storage: storage2, useLocks: true, onStorageEvent: () => () => {} });
  const d = createAcademicClient({ net: netD, storage: storage2, useLocks: true, onStorageEvent: () => () => {} });
  netC.emit('message', { t: 'year_cfg', on: true });
  netD.emit('message', { t: 'year_cfg', on: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(netC.sent, [{ t: 'year_hello' }]);
  assert.deepEqual(netD.sent, [], 'Tab D waits on Web Lock until Tab C receives first guest token');
  netC.emit('message', { t: 'year_state', holderKind: 'guest', token: tokA, totalXp: 0, credits: 0, standing: 'freshman', department: null });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(netD.sent, [{ t: 'year_hello', token: tokA }], 'Tab D adopts tokA on first hello with zero orphan guest');
  c.dispose();
  d.dispose();
});

test('course status helper and Declare lock wording match pacing rules', () => {
  assert.equal(BASE_COURSES.length, 36);
  assert.equal(COURSES.length, DEFAULT_CREDITS_120 ? 56 : 36);
  assert.equal(formatDeclareLockLabel(1), 'Declare (needs Lv 5 · you Lv 1)');
  assert.equal(formatDeclareLockLabel(4), 'Declare (needs Lv 5 · you Lv 4)');

  const fresh = activeCourseForDepartment('cse', {
    coursesCompleted: [], courseSessions: {}, questsDone: [], todayKey: '2026-12-05', todaySessions: 0,
  });
  assert.equal(fresh.course.id, 'cse-1');
  assert.equal(fresh.canAttend, true);
  assert.equal(fresh.sessionsDone, 0);
  assert.equal(fresh.questDone, false);

  const doneToday = activeCourseForDepartment('cse', {
    coursesCompleted: [], courseSessions: { 'cse-1': { count: 1, lastDay: '2026-12-05' } },
    questsDone: [], todayKey: '2026-12-05', todaySessions: 1,
  });
  assert.equal(doneToday.canAttend, false);
  assert.equal(doneToday.blockReason, 'done_today');

  const dailyCap = activeCourseForDepartment('math', {
    coursesCompleted: [], courseSessions: { 'cse-1': { count: 1, lastDay: '2026-12-05' } },
    questsDone: [], todayKey: '2026-12-05', todaySessions: 2,
  });
  assert.equal(dailyCap.canAttend, false);
  assert.equal(dailyCap.blockReason, 'daily_limit');

  const needsQuest = activeCourseForDepartment('cse', {
    coursesCompleted: [], courseSessions: { 'cse-1': { count: 4, lastDay: '2026-12-04' } },
    questsDone: [], todayKey: '2026-12-05', todaySessions: 0,
  });
  assert.equal(needsQuest.canAttend, false);
  assert.equal(needsQuest.blockReason, 'needs_quest_only');

  // renoDayKey(null) safely falls back to current Reno day instead of 1969-12-31
  assert.equal(renoDayKey(null), renoDayKey(Date.now()));
  assert.notEqual(renoDayKey(null), '1969-12-31');
});

// ---- Mandatory Level-5 Declare window -------------------------------------------------------------------------------

test('client parses needsDeclaration/canStudy from year_state (server value wins; older servers fall back to Lv 5 && Undeclared)', () => {
  const net = fakeNet('ws://127.0.0.1:9052/ws');
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {} });
  assert.equal(client.getState().needsDeclaration, false, 'default initial state');
  assert.equal(client.getState().canStudy, true);
  net.emit('message', { t: 'year_cfg', on: true });
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abce', totalXp: 360, credits: 0, department: null, needsDeclaration: true, canStudy: true });
  assert.equal(client.getState().needsDeclaration, true);
  // Lv 5 visitor: the server says false and the client trusts it
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: null, needsDeclaration: false, canStudy: false });
  assert.equal(client.getState().needsDeclaration, false);
  assert.equal(client.getState().canStudy, false);
  // Older server without the field: computed from level and department
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: null });
  assert.equal(client.getState().needsDeclaration, true);
  assert.equal(client.getState().canStudy, true);
  net.emit('message', { t: 'year_state', totalXp: 359, credits: 0, department: null });
  assert.equal(client.getState().needsDeclaration, false, 'Lv 4 never needs to declare');
  net.emit('message', { t: 'year_state', totalXp: 900, credits: 0, department: 'cse' });
  assert.equal(client.getState().needsDeclaration, false, 'declared');
  client.dispose();
});

test('gateShouldOpen: students at Lv 5 Undeclared, only while playing, after onboarding, never for visitors (isVisitor needs the build switch AND the server gate)', () => {
  const st = { serverAuthoritative: true, needsDeclaration: true };
  assert.equal(gateShouldOpen({ state: st, playing: true, onboardActive: false, visitor: false }), true);
  assert.equal(gateShouldOpen({ state: st, playing: false, onboardActive: false, visitor: false }), false, 'title screen');
  assert.equal(gateShouldOpen({ state: st, playing: true, onboardActive: true, visitor: false }), false, 'onboarding');
  assert.equal(gateShouldOpen({ state: st, playing: true, onboardActive: false, visitor: true }), false, 'visitor');
  assert.equal(gateShouldOpen({ state: { ...st, needsDeclaration: false }, playing: true, visitor: false }), false);
  assert.equal(gateShouldOpen({ state: { ...st, serverAuthoritative: false }, playing: true, visitor: false }), false, 'offline-only build');

  const visitorNet = { student: { gate: true, student: false } };
  const studentNet = { student: { gate: true, student: true } };
  _setStudentGateForTests(false);
  assert.equal(isVisitor(visitorNet), false, 'VITE_STUDENT_GATE off: nobody is a visitor, zero behaviour change');
  _setStudentGateForTests(true);
  try {
    assert.equal(isVisitor(visitorNet), true);
    assert.equal(isVisitor(studentNet), false);
    assert.equal(isVisitor({ student: null }), false, 'server gate off');
  } finally {
    _setStudentGateForTests(false);
  }
});

test('gate cards: all 9 UNR departments with college, home building, and starter course', () => {
  assert.equal(DEPARTMENTS.length, 9);
  for (const d of DEPARTMENTS) {
    const c = gateCardData(d.id);
    assert.equal(c.name, d.name);
    assert.equal(c.college, d.college);
    assert.equal(c.building, d.building);
    assert.equal(c.starter, coursesForDepartment(d.id)[0].title);
    assert.match(c.color, /^#[0-9a-f]{6}$/i);
  }
  assert.equal(gateCardData('nope'), null);
});

// A small DOM stand-in (no browser in node): enough for declare-gate.js (classes, attributes, focus, events, contains).
function fakeDom() {
  const wl = new Map();
  const dl = new Map();
  const add = (m) => (t, f, cap) => { (m.get(t) || m.set(t, []).get(t)).push(f); };
  const del = (m) => (t, f) => { const a = m.get(t); if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } };
  class CL {
    constructor(el) { this.el = el; }
    get s() { return new Set(String(this.el.className || '').split(/\s+/).filter(Boolean)); }
    w(s) { this.el.className = [...s].join(' '); }
    add(...c) { const s = this.s; c.forEach((x) => s.add(x)); this.w(s); }
    remove(...c) { const s = this.s; c.forEach((x) => s.delete(x)); this.w(s); }
    contains(c) { return this.s.has(c); }
    toggle(c, on) { const s = this.s; const v = on === undefined ? !s.has(c) : !!on; if (v) s.add(c); else s.delete(c); this.w(s); return v; }
  }
  const matchOne = (el, sel) => {
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
    if (sel === '[hidden]') return !!el.hidden;
    if (sel === 'button:not([disabled])') return el.tagName === 'BUTTON' && !el.disabled;
    return el.tagName === sel.toUpperCase();
  };
  class E {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.className = ''; this.classList = new CL(this); this.children = []; this.parent = null;
      this.hidden = false; this.disabled = false; this.attrs = {}; this.dataset = {}; this.style = { setProperty() {} }; this.ls = {}; this._t = '';
      this.id = '';
    }
    append(...xs) { for (const x of xs) { x.parent = this; this.children.push(x); } }
    remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } }
    set textContent(v) { this.children = []; this._t = String(v); }
    get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    addEventListener(t, f) { (this.ls[t] ||= []).push(f); }
    removeEventListener(t, f) { const a = this.ls[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } }
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
    matches(sel) { return sel.split(',').some((q) => matchOne(this, q.trim())); }
    closest(sel) { for (let x = this; x; x = x.parent) if (x.matches?.(sel)) return x; return null; }
    querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } }; walk(this); return out; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    focus() { globalThis.document.activeElement = this; }
    blur() { if (globalThis.document.activeElement === this) globalThis.document.activeElement = null; }
    click() { if (this.disabled) return; const e = mkEvent('click', this); for (let x = this; x && !e._stop; x = x.parent) for (const f of [...(x.ls.click || [])]) f(e); }
  }
  function mkEvent(type, target, extra = {}) {
    return {
      type, target, defaultPrevented: false, _stop: false, _imm: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stop = true; }, stopImmediatePropagation() { this._stop = true; this._imm = true; },
      ...extra,
    };
  }
  const uiRoot = new E('div'); uiRoot.className = 'unr-ui';
  const hud = new E('div'); hud.className = 'ui-hud';
  uiRoot.append(hud);
  globalThis.document = {
    createElement: (t) => new E(t), activeElement: null,
    getElementById: (id) => (id === 'ui' ? uiRoot : null),
    querySelector: (sel) => uiRoot.querySelector(sel),
    addEventListener: add(dl), removeEventListener: del(dl), body: uiRoot,
  };
  globalThis.window = { addEventListener: add(wl), removeEventListener: del(wl) };
  // Press a key the way the page hears it: the HUD's window-capture listener asks api.activateYearControl first,
  // then other window-capture listeners, then the target and its parents (bubble), then the game on window.
  function press(api, key, target = globalThis.document.activeElement, extra = {}) {
    const e = mkEvent('keydown', target, { key, code: extra.code || key, shiftKey: !!extra.shiftKey, repeat: false });
    let hudSaw = false;
    if (!api.activateYearControl?.(e)) hudSaw = true;
    if (!e._imm) for (const f of [...(wl.get('keydown') || [])]) { f(e); if (e._imm) break; }
    if (!e._stop && target) for (let x = target; x && !e._stop; x = x.parent) for (const f of [...(x.ls.keydown || [])]) f(e);
    return { e, hudSaw, gameSaw: !e._stop };
  }
  return { uiRoot, hud, press, E };
}

test('mandatory Declare window: opens at Lv 5 Undeclared, cannot be dismissed (no ×, Esc swallowed, keys never reach the game), two-step declare, closes on year_declared with toast and releases every lock', () => {
  const { uiRoot, hud, press } = fakeDom();
  const net = fakeNet('ws://127.0.0.1:9053/ws');
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {} });
  const toasts = [];
  const cleared = [];
  const engine = { playing: true, net, input: { keys: { clear: () => cleared.push(1) } } };
  const prevCtlCalls = [];
  const prevCtl = (e) => { prevCtlCalls.push(e.key); return false; };
  const api = { activateYearControl: prevCtl, onboard: { active: false } };
  let synced = 0;
  const ui = { syncModal: () => { synced++; } };
  const gate = mountDeclareGate({ engine, api, ui, client, uiRoot, toast: (m) => toasts.push(m) });
  const backdrop = uiRoot.querySelector('.yr-gate-backdrop');
  assert.ok(backdrop && backdrop.hidden, 'mounted hidden');

  net.emit('message', { t: 'year_cfg', on: true });
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcf', totalXp: 359, credits: 0, department: null, needsDeclaration: false });
  assert.equal(gate.isOpen, false, 'Lv 4: closed');

  // Live level-up to Lv 5 -> opens at once
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: null, needsDeclaration: true });
  assert.equal(gate.isOpen, true);
  assert.equal(backdrop.hidden, false);
  assert.ok(hud.classList.contains('has-modal') && hud.classList.contains('yr-has-modal') && uiRoot.classList.contains('yr-has-modal'));
  assert.equal(cleared.length, 1, 'held movement keys cleared on open');
  assert.notEqual(api.activateYearControl, prevCtl, 'activateYearControl chained');
  const modal = uiRoot.querySelector('.yr-gate');
  assert.equal(document.activeElement, modal, 'focus inside the window');
  assert.equal(modal.getAttribute('aria-modal'), 'true');
  assert.match(modal.textContent, /Level 5 Reached — Declare Your Major/);
  assert.match(modal.textContent, /Required/);
  assert.equal(uiRoot.querySelectorAll('.yr-dir-x').length, 0, 'no close button');
  assert.equal(modal.querySelectorAll('.yr-gate-card').length, 9);
  const cta = modal.querySelector('.yr-gate-cta');
  assert.equal(cta.disabled, true, 'CTA disabled until a department is chosen');

  // Esc is swallowed and never reaches the HUD/Esc menu/game; WASD/Space/G/M/digits never reach the game
  for (const key of ['Escape', 'w', ' ', 'ArrowUp', 'Enter', 'g', 'm', '1', 'j']) {
    const r = press(api, key);
    assert.equal(r.hudSaw, false, `${key}: HUD hotkeys skipped`);
    assert.equal(r.gameSaw, false, `${key}: game never hears it`);
  }
  assert.equal(press(api, 'Escape').e.defaultPrevented, true);
  assert.equal(gate.isOpen, true, 'Esc never dismisses');
  // Backdrop click does nothing
  backdrop.click();
  assert.equal(gate.isOpen, true, 'backdrop click never dismisses');
  assert.equal(prevCtlCalls.length, 0, 'previous control hook is not consulted while the window is open');

  // Enter on a focused card button keeps its native press (no preventDefault) but stays inside
  const cards = modal.querySelectorAll('.yr-gate-card');
  cards[0].focus();
  const enter = press(api, 'Enter', cards[0]);
  assert.equal(enter.e.defaultPrevented, false, 'native Enter on a focused button still presses it');
  assert.equal(enter.gameSaw, false);
  // Tab wraps inside the window
  cta.disabled = false; // as if a card were selected
  cta.focus();
  const tab = press(api, 'Tab', cta);
  assert.equal(tab.e.defaultPrevented, true);
  assert.equal(document.activeElement, cards[0], 'Tab from the last control wraps to the first');
  cta.disabled = true;

  // Two-step: pick a card, then confirm
  const cse = cards.find((c) => c.dataset.dept === 'cse');
  cse.click();
  assert.equal(cse.getAttribute('aria-pressed'), 'true');
  assert.equal(cta.disabled, false);
  assert.equal(cta.textContent, 'Declare CSE');
  net.sent.length = 0;
  cta.click();
  assert.deepEqual(net.sent, [{ t: 'year_declare', deptId: 'cse' }]);
  assert.equal(cta.textContent, 'Declaring…');
  assert.equal(cta.disabled, true);

  // Server confirms
  hud.classList.add('some-other-flag');
  net.emit('message', { t: 'year_declared', deptId: 'cse', prev: null, changed: true });
  assert.equal(gate.isOpen, false);
  assert.equal(backdrop.hidden, true);
  assert.equal(hud.classList.contains('has-modal'), false, 'lock released');
  assert.equal(hud.classList.contains('yr-has-modal'), false);
  assert.equal(uiRoot.classList.contains('yr-has-modal'), false);
  assert.ok(hud.classList.contains('some-other-flag'));
  assert.ok(synced >= 1, 'HUD re-syncs its own modal state');
  assert.equal(api.activateYearControl, prevCtl, 'activateYearControl restored');
  assert.deepEqual(toasts, ['Declared Computer Science & Engineering (College of Engineering)! XP unlocked.']);
  assert.equal(gate.justDeclared, true);
  // The following year_state (needsDeclaration false) keeps it closed; the 4 Hz loop never reopens it
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: 'cse', needsDeclaration: false });
  gate.update();
  assert.equal(gate.isOpen, false);
  // Keys reach the game again
  assert.equal(press(api, 'w', null).gameSaw, true);

  gate.dispose();
  assert.equal(uiRoot.querySelector('.yr-gate-backdrop'), null);
  assert.equal(api.activateYearControl, prevCtl);
  client.dispose();
});

test('mandatory Declare window: reopens after reload once title/onboarding finish, keeps another modal\'s .has-modal, offline shows Reconnecting, closes for a sibling-tab declare and for a visitor', () => {
  const { uiRoot, hud } = fakeDom();
  const net = fakeNet('ws://127.0.0.1:9054/ws');
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {} });
  const toasts = [];
  const engine = { playing: false, net, input: { keys: { clear() {} } } };
  const api = { onboard: { active: false }, net };
  const gate = mountDeclareGate({ engine, api, ui: null, client, uiRoot, toast: (m) => toasts.push(m) });

  // Reload at Lv 5 Undeclared: state arrives on the title screen -> stays closed until Play, then onboarding
  net.emit('message', { t: 'year_cfg', on: true });
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcg', totalXp: 900, credits: 0, department: null, needsDeclaration: true });
  assert.equal(gate.isOpen, false, 'title screen');
  engine.playing = true;
  api.onboard.active = true;
  gate.update();
  assert.equal(gate.isOpen, false, 'onboarding');
  api.onboard.active = false;
  hud.classList.add('has-modal'); // another modal already holds the lock
  gate.update();
  assert.equal(gate.isOpen, true, 'opens on the next 4 Hz tick after onboarding');
  assert.equal(typeof api.activateYearControl, 'function', 'hook installed even when none existed');

  // Offline: CTA disabled with an inline note
  const modal = uiRoot.querySelector('.yr-gate');
  modal.querySelectorAll('.yr-gate-card')[2].click();
  net.emit('state', 'offline');
  const cta = modal.querySelector('.yr-gate-cta');
  assert.equal(cta.disabled, true);
  assert.equal(modal.querySelector('.yr-gate-status').textContent, 'Reconnecting to server…');
  assert.equal(gate.isOpen, true, 'still required while offline');

  // Back online; declared in a sibling tab: only year_state arrives
  net.emit('message', { t: 'year_cfg', on: true });
  net.emit('message', { t: 'year_state', totalXp: 900, credits: 0, department: 'math', needsDeclaration: false });
  assert.equal(gate.isOpen, false);
  assert.equal(hud.classList.contains('has-modal'), true, 'never clears a .has-modal it did not add');
  assert.equal(hud.classList.contains('yr-has-modal'), false);
  assert.equal('activateYearControl' in api, false, 'hook removed again');
  assert.deepEqual(toasts, ['Declared Mathematics & Statistics (College of Science)! XP unlocked.']);

  // A visitor (VITE_STUDENT_GATE=1 + server gate) never sees it, and an open window closes when the player becomes one
  _setStudentGateForTests(true);
  const realNow = Date.now;
  Date.now = () => realNow() + 10_000; // past the short no-flash window after a declaration
  try {
    net.student = { gate: true, student: false };
    net.emit('message', { t: 'year_state', totalXp: 900, credits: 0, department: null, needsDeclaration: true });
    assert.equal(gate.isOpen, false, 'visitor: never opens');
    net.student = { gate: true, student: true };
    gate.update();
    assert.equal(gate.isOpen, true, 'student: opens');
    net.student = { gate: true, student: false };
    gate.update();
    assert.equal(gate.isOpen, false, 'signed out to visitor: closes at once');
    assert.equal(toasts.length, 1, 'no "Declared" toast when closing for a visitor');
  } finally {
    Date.now = realNow;
    _setStudentGateForTests(false);
  }
  gate.dispose();
  client.dispose();
});
