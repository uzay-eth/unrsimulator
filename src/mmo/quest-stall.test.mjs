// Migration & regression tests for fix/quest-line-stall:
// 1. Can's live save carry-over (Lv 15 / 2721 XP, cse, 0 credits, server deeds + browser saves) with zero reset.
// 2. In-game First Year chapter activation & advancement (August, September, October) with no start screen.
// 3. Missed-bell in-game recovery, presence/paint zone arrival fixes, and honest "more coming" end-of-line state.
// 4. Credits visibility UX (explaining why 1/4 geology-1 + 1/4 cse-1 = 0 credits until 4/4 + linked quest).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';
import { installYearCore as installYear } from '../year/runtime.js';
import { omitSeptember, omitOctober } from '../year/build.mjs';
import {
  ERRANDS, COLLECT_QUESTS, buildQuestLine, currentQuest, carryOverState,
  loadState, saveState, questProgress,
} from './quests.js';
import { resolvePlaceTarget } from './guide/target.js';
import { activeRunningYearChapter, readYearChapters, YEAR_KEYS } from './guide/year.js';
import {
  NEVADAFIT_ID, NEVADAFIT_QUEST, formatCompletion, mergeServerQuestsDone, syncReturningNevadafit,
} from './guide/nevadafit.js';
import { questLetter } from './ui.js';
import { createProgress } from '../progress/index.js';
import { createAcademicClient } from '../year/academics/client.js';
import { mountCharacterSlot } from '../year/academics/character-slot.js';
import { mountDepartmentUI } from '../year/academics/declare-ui.js';
import { createClassGameUI } from '../year/academics/class-game/ui.js';
import { installOnboard } from '../onboard/controller.js';
import { loadOnboardState } from '../onboard/store.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const quad = world.places.find((p) => p.name === 'The Quad');

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function mockEnv(t, init = {}) {
  const store = memStore(init);
  const origLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const winTarget = new EventTarget();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: winTarget.addEventListener.bind(winTarget),
      removeEventListener: winTarget.removeEventListener.bind(winTarget),
      dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
    },
  });
  t.after(() => {
    if (origLS) Object.defineProperty(globalThis, 'localStorage', origLS); else delete globalThis.localStorage;
    if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
  });
  return { store };
}

function makeFakeEngine(startPos = quad) {
  const events = new EventTarget();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1440 / 900, 0.3, 30000);
  const teleports = [];
  const player = { x: startPos.x, y: 0, z: startPos.z, heading: 0, mode: 'walk', speed: 0, grounded: true };
  let sky = { sunDir: { x: 0.4, y: 0.5, z: 0 }, sunElevationDeg: 25, hours: 14 };
  const engine = {
    scene,
    camera,
    world,
    playing: true,
    events,
    player,
    ui: { update() {} },
    setMode(m) { player.mode = m; },
    ctx: {
      THREE,
      world,
      heightAt: () => 0,
      waterAt: () => false,
      nightFactor: () => 0,
      renoNow: () => new Date('2026-12-06T14:00:00Z'),
      teleport(x, z, heading) {
        player.x = x;
        player.z = z;
        if (Number.isFinite(heading)) player.heading = heading;
        teleports.push({ x, z, heading });
        events.dispatchEvent(new CustomEvent('teleport', { detail: { x, z } }));
      },
    },
    teleports,
    setSky(next) { sky = next; },
  };
  const api = {
    places: world.places,
    getAtmosphere: () => sky,
    setTimeOverride() {},
  };
  return { engine, api };
}

function mockFakeDom(t) {
  let active = null;
  const winLs = {};
  const docLs = {};
  const addL = (bag, ev, fn) => { (bag[ev] ||= []).push(fn); };
  const remL = (bag, ev, fn) => { const a = bag[ev]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } };
  class Cls {
    constructor() { this.s = new Set(); }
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
      this.classList = new Cls();
    }
    set className(v) { this.classList.s = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classList.s].join(' '); }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join(' ') : this._text; }
    append(...xs) {
      for (const x of xs) {
        if (x == null) continue;
        if (typeof x === 'string') { const tn = new E('#text'); tn._text = x; tn.parent = this; this.children.push(tn); continue; }
        x.parent = this;
        this.children.push(x);
      }
    }
    replaceChildren(...xs) { this.children = []; this._text = ''; this.append(...xs); }
    remove() { if (!this.parent) return; const i = this.parent.children.indexOf(this); if (i >= 0) this.parent.children.splice(i, 1); this.parent = null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
    addEventListener(ev, fn) { addL(this.ls, ev, fn); }
    removeEventListener(ev, fn) { remL(this.ls, ev, fn); }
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
      for (let x = this; x; x = x.parent) for (const fn of [...(x.ls.click || [])]) fn(e);
    }
  }
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const body = new E('body');
  const uiRoot = new E('div'); uiRoot.attrs.id = 'ui';
  const hud = new E('div'); hud.className = 'ui-hud';
  uiRoot.append(hud); body.append(uiRoot);
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      body,
      get activeElement() { return active; },
      createElement: (tag) => new E(tag),
      createElementNS: (_ns, tag) => new E(tag),
      createTextNode: (txt) => { const n = new E('#text'); n._text = String(txt); return n; },
      getElementById: (id) => (id === 'ui' ? uiRoot : null),
      querySelector: (s) => body.querySelector(s),
      addEventListener: (ev, fn) => addL(docLs, ev, fn),
      removeEventListener: (ev, fn) => remL(docLs, ev, fn),
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      addEventListener: (ev, fn) => addL(winLs, ev, fn),
      removeEventListener: (ev, fn) => remL(winLs, ev, fn),
    },
  });
  t.after(() => {
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc); else delete globalThis.document;
    if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
  });
  return { uiRoot, hud, createEl: (tag) => new E(tag) };
}

const CAN_PRE_YEAR_DONE = [
  NEVADAFIT_ID,
  'first-building', 'keck', 'advising', 'collect-pebbles',
  'first-meal', 'library', 'the-joe', 'collect-cranes',
  'workout', 'lawlor', 'planetarium', 'collect-cones', 'stadium',
  'year-august',
];

const CAN_SERVER_DEEDS = [
  'q:collect-pebbles', 'q:collect-cranes', 'q:keck', 'q:advising', 'q:collect-cones', 'q:year-august',
];

test('Can live save carry-over: preserves Lv/XP/bag/deeds, activates September in-game without start screen, advances through September -> October -> honest more-coming state', (t) => {
  const { store } = mockEnv(t, {
    'unr.mmo.quests.v1': JSON.stringify({
      seen: [...CAN_PRE_YEAR_DONE, 'year-september'],
      accepted: ['year-september'],
      done: CAN_PRE_YEAR_DONE,
    }),
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 4, doneDate: '2026-12-06' }),
    [YEAR_KEYS.september]: JSON.stringify({ month: 2, hall: 'argenta', college: 'engineering', ticks: 0, doneDate: null, augustDate: '2026-12-06' }),
  });

  // Preserve progress & bag with zero reset and zero duplicate XP
  const progStore = memStore();
  const progress = createProgress({ world }, [], { storage: progStore, locks: null, on() {}, hidden: () => false });
  progress.grant(2721, 'carried');
  const lvBefore = progress.level;
  assert.equal(lvBefore, 15);

  const qstate = loadState(store);
  assert.equal(mergeServerQuestsDone(qstate, CAN_SERVER_DEEDS), false, 'all server deeds already carried cleanly');
  assert.equal(syncReturningNevadafit(qstate, { aug: { ticks: 4 } }), false);
  for (const id of qstate.done) progress.pay('quest:' + id, 0, 'carried');
  assert.equal(progress.level, 15, 'carrying over quests must never reset or alter Lv 15');

  const { engine, api } = makeFakeEngine(quad);
  installYear(engine, api);

  // Immediately after "Just walk around" (before activation): year-september is current quest and not running yet
  assert.equal(api.deferYearBanner(), false);
  assert.equal(api.isYearChapterActive('september'), false);
  const line0 = buildQuestLine({
    firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS,
    yearChapters: readYearChapters({ api, world, guideMode: true, nevadafitDone: true }),
  });
  const cur0 = currentQuest(carryOverState(qstate, line0), line0);
  assert.equal(cur0.id, 'year-september');
  assert.equal(cur0.running, false);
  assert.equal(cur0.canActivateInGame, true);
  assert.doesNotMatch(cur0.ask, /start screen/i);
  assert.doesNotMatch(cur0.ask, /Your chapter is under way/i);

  // In-game auto-activation activates September IN PLACE (zero unexpected teleport) and arms bell
  const activated = api.activateYearChapter('september', { inPlace: true, department: 'cse', doneQuests: qstate.done });
  assert.equal(activated, true);
  assert.equal(api.isYearChapterActive('september'), true);
  assert.equal(engine.teleports.length, 0, 'inPlace activation must not yank the player with a teleport');

  // Tick frame: 3D marker becomes visible!
  const origPerfNow = performance.now;
  let now = 10000;
  performance.now = () => now;
  t.after(() => { performance.now = origPerfNow; });

  // Re-arm bell cleanly on our mocked monotonic clock by resetting via activateYearChapter or using real clock offset
  const realBase = origPerfNow.call(performance);
  now = realBase + 200;
  engine.ui.update(0.016);
  const stats0 = api.activeYearStats();
  assert.equal(stats0?.visible, true, 'First Year 3D marker must render in-world');
  assert.ok(stats0.drawCalls > 0);

  const runningSept = activeRunningYearChapter({ api, world, guideMode: true, nevadafitDone: true });
  assert.equal(runningSept.id, 'year-september');
  assert.equal(runningSept.ticks, 0);
  const tgt0 = resolvePlaceTarget(runningSept, api, world);
  assert.equal(tgt0.label, 'Pennington Engineering');

  // Walk smoothly on foot from outside to Pennington Engineering entrance -> tick 0 advances to tick 1!
  const walkTo = (tx, tz) => {
    const startX = engine.player.x;
    const startZ = engine.player.z;
    const dist = Math.hypot(tx - startX, tz - startZ);
    const steps = Math.max(10, Math.ceil(dist / 2)); // 2 m per 400 ms = 5 m/s (<= 20 m/s walk cap)
    for (let i = 1; i <= steps; i++) {
      now += 400;
      engine.player.x = startX + (tx - startX) * (i / steps);
      engine.player.z = startZ + (tz - startZ) * (i / steps);
      engine.player.mode = 'walk';
      engine.player.grounded = true;
      engine.ui.update(0.4);
    }
  };
  walkTo(tgt0.x, tgt0.z);
  assert.equal(api.yearEvents.state.month, 2);
  assert.equal(api.yearEvents.state.ticks, 1, 'walking on foot to Pennington Engineering advances September tick 0 -> 1');

  // Tick 1 target is now Knowledge Center -> walk there -> tick 2!
  const runningSept1 = activeRunningYearChapter({ api, world, guideMode: true, nevadafitDone: true });
  assert.equal(runningSept1.ticks, 1);
  const tgt1 = resolvePlaceTarget(runningSept1, api, world);
  assert.equal(tgt1.label, 'Knowledge Center');
  walkTo(tgt1.x, tgt1.z);
  assert.equal(api.yearEvents.state.ticks, 2, 'walking on foot to Knowledge Center advances September tick 1 -> 2');

  // Tick 2 target is Rancho San Rafael Park at dawn (30 m lawn presence zone): standing 15 m from center at dawn MUST complete!
  const runningSept2 = activeRunningYearChapter({ api, world, guideMode: true, nevadafitDone: true });
  assert.equal(runningSept2.ticks, 2);
  const tgt2 = resolvePlaceTarget(runningSept2, api, world);
  assert.equal(tgt2.label, 'Rancho San Rafael Park');
  walkTo(tgt2.x + 15, tgt2.z); // 15 m away from park center (well inside 30 m lawn, > 3 m!)
  engine.setSky({ sunDir: { x: 0.9, y: -0.04, z: 0 }, sunElevationDeg: -2, hours: 6.5 }); // civil dawn east sky
  now += 1500;
  engine.ui.update(0.1);
  assert.equal(api.yearEvents.state.ticks, 3, 'presence inside 30 m park lawn at dawn completes September without requiring 3 m bullseye');
  assert.ok(api.yearEvents.state.doneDate);
  qstate.done.push('year-september');

  // Next quest is now year-october; activate in-game -> Church Fine Arts -> Trailhead -> Paint the N!
  const lineOct = buildQuestLine({
    firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS,
    yearChapters: readYearChapters({ api, world, guideMode: true, nevadafitDone: true }),
  });
  const curOct = currentQuest(qstate, lineOct);
  assert.equal(curOct.id, 'year-october');
  assert.equal(api.activateYearChapter('october', { inPlace: true, department: 'cse', doneQuests: qstate.done }), true);
  assert.equal(api.isYearChapterActive('october'), true);

  const runningOct0 = activeRunningYearChapter({ api, world, guideMode: true, nevadafitDone: true });
  const octTgt0 = resolvePlaceTarget(runningOct0, api, world);
  assert.equal(octTgt0.label, 'Church Fine Arts');
  walkTo(octTgt0.x, octTgt0.z);
  assert.equal(api.yearEvents.state.month, 3);
  assert.equal(api.yearEvents.state.ticks, 1, 'walking to Church Fine Arts advances October tick 0 -> 1');

  const runningOct1 = activeRunningYearChapter({ api, world, guideMode: true, nevadafitDone: true });
  const octTgt1 = resolvePlaceTarget(runningOct1, api, world);
  assert.equal(octTgt1.label, 'The N trailhead');
  walkTo(octTgt1.x, octTgt1.z);
  assert.equal(api.yearEvents.state.ticks, 2, 'walking to N trailhead advances October tick 1 -> 2');

  // Tick 2 (Paint the N): standing 10 m inside the 18 m launch zone MUST set year.atN = true!
  walkTo(octTgt1.x + 10, octTgt1.z);
  now += 200;
  engine.ui.update(0.2);
  assert.equal(api.yearEvents.atN, true, 'standing 10 m inside 18 m trailhead launch zone allows painting the N');
  assert.equal(api.yearEvents.finishAtN(), true);
  assert.equal(api.yearEvents.state.ticks, 3);
  qstate.done.push('year-october');

  // After October (last available quest): current is null and honest "more coming" copy points to classes/Advisor
  const lineEnd = buildQuestLine({
    firstQuests: [NEVADAFIT_QUEST], errands: ERRANDS, collectQuests: COLLECT_QUESTS,
    yearChapters: readYearChapters({ api, world, guideMode: true, nevadafitDone: true }),
  });
  const endProg = questProgress(qstate, lineEnd);
  assert.equal(endProg.current, null);
  assert.equal(endProg.doneCount, endProg.total);
  const annEnd = formatCompletion({ title: 'October: The N' }, null);
  assert.match(annEnd.nextLine, /more chapters coming soon/i);
  assert.match(annEnd.nextLine, /classes|Advisor/i);
});

test('server-deed-only carry-over (fresh browser with q:year-august + cse, no localStorage) starts September at Engineering without start screen', (t) => {
  mockEnv(t); // completely empty browser localStorage!
  const qstate = { seen: [], accepted: [], done: [] };
  assert.equal(mergeServerQuestsDone(qstate, CAN_SERVER_DEEDS), true);
  assert.equal(qstate.done.includes('year-august'), true);
  assert.equal(qstate.done.includes('keck'), true);
  assert.equal(qstate.done.includes('collect-cones'), true);
  assert.equal(syncReturningNevadafit(qstate, null, null), true);
  assert.equal(qstate.done.includes(NEVADAFIT_ID), true);

  const { engine, api } = makeFakeEngine(quad);
  api.academics = { getState: () => ({ department: 'cse', questsDone: CAN_SERVER_DEEDS }) };
  installYear(engine, api);

  // Even before activation, unstarted September resolves to Engineering (not fallback "unsure" PSAC)
  const chaptersBefore = readYearChapters({ api, world, guideMode: true, nevadafitDone: true });
  const septBefore = chaptersBefore.find((c) => c.id === 'year-september');
  assert.equal(septBefore.target.label, 'Pennington Engineering');

  // Activating September seeds completed August prerequisite and starts September seamlessly
  assert.equal(api.activateYearChapter('september', { inPlace: true, department: 'cse', doneQuests: qstate.done }), true);
  assert.equal(api.isYearChapterActive('september'), true);
  assert.equal(api.yearEvents.state.month, 2);
  assert.equal(api.yearEvents.state.college, 'engineering');
  assert.equal(api.yearEvents.state.ticks, 0);
});

test('onboarding Quick Start player (no unr.year.v1) starts August in-game and completes Lake sunset anywhere within 30 m shore', (t) => {
  mockEnv(t);
  const { engine, api } = makeFakeEngine(quad);
  installYear(engine, api);

  assert.equal(api.activateYearChapter('august', { inPlace: true, department: 'cse', doneQuests: [] }), true);
  assert.equal(api.isYearChapterActive('august'), true);
  assert.equal(api.yearEvents.state.college, 'engineering');
  assert.equal(api.yearEvents.state.ticks, 0);

  // Verify August tick 3 (Manzanita Lake sunset) completes within 30 m of the shore (> 3 m from the single shore point)
  const lake = world.places.find((p) => p.name === 'Manzanita Lake');
  const { store: lakeStore } = mockEnv(t, {
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 3, doneDate: null }),
  });
  const lakeRig = makeFakeEngine({ x: lake.x + 15, z: lake.z });
  installYear(lakeRig.engine, lakeRig.api);
  assert.equal(lakeRig.api.activateYearChapter('august', { inPlace: true, department: 'cse', doneQuests: [] }), true);
  const lakeTarget = resolvePlaceTarget(activeRunningYearChapter({ api: lakeRig.api, world, guideMode: true, nevadafitDone: true }), lakeRig.api, world);
  // Stand 12 m from lakeTarget (still well inside 30 m water shore rule, well outside 3 m ring)
  lakeRig.engine.player.x = lakeTarget.x + 12;
  lakeRig.engine.player.z = lakeTarget.z;
  lakeRig.engine.setSky({ sunDir: { x: -0.9, y: 0.02, z: 0 }, sunElevationDeg: 1, hours: 19.5 });
  lakeRig.engine.ui.update(0.1);
  assert.equal(lakeRig.api.yearEvents.state.ticks, 4, 'Manzanita Lake sunset completes within 30 m shore without 3 m bullseye');
  assert.ok(lakeStore.getItem(YEAR_KEYS.august));

  // Verify live yearBellMissed() and retryYearBell() on September tick 0
  mockEnv(t, {
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 4, doneDate: '2026-12-06' }),
    [YEAR_KEYS.september]: JSON.stringify({ month: 2, hall: 'argenta', college: 'engineering', ticks: 0, doneDate: null, augustDate: '2026-12-06' }),
  });
  const bellRig = makeFakeEngine(quad);
  installYear(bellRig.engine, bellRig.api);
  const origNow = performance.now;
  let fakeNow = origNow.call(performance);
  performance.now = () => fakeNow;
  t.after(() => { performance.now = origNow; });
  assert.equal(bellRig.api.activateYearChapter('september', { inPlace: true, department: 'cse', doneQuests: ['year-august'] }), true);
  assert.equal(bellRig.api.yearBellMissed(), false);
  // Standing still right after inPlace activation must NOT burn the bell while campus finishes loading
  fakeNow += 300_000;
  bellRig.engine.ui.update(0.1);
  assert.equal(bellRig.api.yearBellMissed(), false, 'bell waits for first movement on inPlace activation');
  // Taking a step (> 1.5 m) arms the fresh bell; idling 5 minutes after starting triggers yearBellMissed()
  bellRig.engine.player.x += 2;
  bellRig.engine.ui.update(0.1);
  assert.equal(bellRig.api.yearBellMissed(), false, 'bell is live immediately after first step');
  fakeNow += 300_000; // 5 minutes later: bell has rung
  assert.equal(bellRig.api.yearBellMissed(), true, 'yearBellMissed detects expired bell cleanly');
  assert.equal(bellRig.api.retryYearBell(), true, 'retryYearBell restarts from hall door in-game');
  assert.ok(bellRig.engine.teleports.length >= 1, 'retryYearBell teleports to residence hall door');
  assert.equal(bellRig.api.yearBellMissed(), false, 'fresh bell armed after retry');

  // Verify questLetter never tells player to go back to start screen when onActivateChapter is available,
  // and offers Retry from hall when September bell is missed.
  const { createEl } = mockFakeDom(t);
  let activated = 0;
  let retried = 0;
  const letterPaused = questLetter(
    { id: 'year-september', kind: 'year', month: 'September', giver: 'First Year', title: 'First Year · September: Up at dawn', ask: 'Continue September.', started: true, xp: 0, place: 'Pennington Engineering' },
    { done: false, chapterRunning: false, onActivateChapter: () => { activated++; }, onShowMap: () => {} },
  );
  const startBtn = letterPaused.querySelector('.mmo-start-chapter');
  assert.ok(startBtn, 'paused year chapter letter must offer in-game Continue button');
  assert.match(startBtn.textContent, /Continue September/);
  assert.doesNotMatch(letterPaused.textContent, /start screen/i);
  startBtn.click();
  assert.equal(activated, 1);

  const letterMissed = questLetter(
    { id: 'year-september', kind: 'year', month: 'September', giver: 'First Year', title: 'First Year · September: Up at dawn', ask: 'The first bell rang.', started: true, xp: 0, place: 'Pennington Engineering' },
    { done: false, chapterRunning: true, bellMissed: true, onRetryBell: () => { retried++; }, onShowMap: () => {} },
  );
  const retryBtn = letterMissed.querySelector('.mmo-retry-bell');
  assert.ok(retryBtn, 'missed bell letter must offer in-game Retry from hall button');
  retryBtn.click();
  assert.equal(retried, 1);
  assert.ok(createEl);
});

test('credits visibility UX explains 0 credits after 2 class sessions (geology-1 1/4, cse-1 1/4) on Character sheet, class-game card, banner, and toast', (t) => {
  const { uiRoot, createEl } = mockFakeDom(t);
  const listeners = new Map();
  const net = {
    url: 'ws://127.0.0.1:9151/ws',
    state: 'online',
    student: { gate: true, student: true },
    players: new Map(),
    on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); return () => listeners.get(ev)?.delete(fn); },
    emit(ev, payload) { for (const fn of [...(listeners.get(ev) || [])]) fn(payload); },
    sendExt() { return true; },
  };
  const client = createAcademicClient({
    net, storage: memStore(), onStorageEvent: () => () => {},
    noDailyCapBuildOn: true, advisorBuildOn: true,
  });
  const toasts = [];
  const pme = world.places.find((p) => p.name === 'Paul Laxalt Mineral Engineering');
  const engine = { playing: true, world, net, player: { x: pme.x, z: pme.z, mode: 'walk' } };
  const api = { net, places: world.places, onboard: { active: false } };
  const ui = { showToast: (msg) => toasts.push(msg), syncModal() {} };

  const deptUI = mountDepartmentUI({ engine, api, ui, client });
  const charSlot = mountCharacterSlot({ api, client, openDepartments: () => deptUI.openDepartments() });
  const cgUI = createClassGameUI({ engine, api, ui, client, root: uiRoot });

  net.emit('message', {
    t: 'year_cfg', on: true, noDailyCap: true, advisor: true, classGames: true,
    lessonCourses: ['geology-1', 'cse-1'], classCooldownMs: 10_000,
  });
  // Seed Can's exact academic state: Lv 15, 2721 XP, cse, 0 credits, geology-1 (1/4) & cse-1 (1/4)
  net.emit('message', {
    t: 'year_state',
    token: 'canToken0123456789abcdef',
    totalXp: 2721,
    credits: 0,
    department: 'cse',
    coursesCompleted: [],
    courseSessions: {
      'geology-1': { count: 1, lastDay: '2026-12-05' },
      'cse-1': { count: 1, lastDay: '2026-12-05' },
    },
    questsDone: ['collect-pebbles', 'collect-cranes', 'keck', 'advising', 'collect-cones', 'year-august'],
    todayKey: '2026-12-07',
    todaySessions: 0,
    maxDailySessions: null,
    noDailyCap: true,
  });

  // 1. Character sheet clearly lists both in-progress courses and explains 0 credits until 4/4 + linked quest
  const slotHost = createEl('div');
  uiRoot.append(slotHost);
  api.characterSheetSlot.render(slotHost);
  const slotText = slotHost.textContent;
  assert.match(slotText, /0 \/ 36 · 2 in progress/);
  assert.match(slotText, /Earth Sciences Foundations/);
  assert.match(slotText, /Computing Foundations/);
  assert.match(slotText, /1\/4 sessions · 3 more for \+3 cr/);
  assert.match(slotText, /Each class session grants \+25 XP\. Credits \(\+3 cr per course\) are awarded once a course reaches 4\/4 sessions/i);

  // 2. Building banner shows "+3 cr at 4/4"
  deptUI.update(0.3);
  const bannerText = uiRoot.querySelector('.yr-bldg-bar').textContent;
  assert.match(bannerText, /1\/4 sessions/);
  assert.match(bannerText, /\+3 cr at 4\/4/);

  // 3. Session completion toast explains remaining sessions for +3 cr
  net.emit('message', { t: 'year_class', state: 'completed', deptId: 'cse', title: 'Computing Foundations', sessionsDone: 1, sessionsRequired: 4, xp: 25 });
  assert.match(toasts.at(-1), /1\/4 sessions — 3 more for \+3 cr/);

  // 4. Class-game completion card states remaining sessions to earn +3 academic credits
  net.emit('message', {
    t: 'year_class_challenge', cid: 'cid-can-1', deptId: 'cse', deptName: 'Computer Science & Engineering',
    college: 'College of Engineering', accent: '#d9622b', courseId: 'cse-1', courseTitle: 'Computing Foundations',
    sessionNum: 1, sessionsRequired: 4, stepIndex: 0, totalSteps: 1, wrongAttempts: 0, maxWrongAttempts: 3,
    expiresAt: Date.now() + 60_000,
    lesson: { title: 'Binary Basics', skill: 'Convert bits.', brief: 'Brief.', source: 'CS50', steps: [{ type: 'quiz', prompt: 'Q?', choices: ['A', 'B'] }] },
  });
  uiRoot.querySelector('.cg-btn-pri').click();
  uiRoot.querySelector('.cg-choice').click();
  uiRoot.querySelector('.cg-btn-pri').click();
  net.emit('message', {
    t: 'year_class_feedback', cid: 'cid-can-1', step: 0, correct: true, completed: true, failed: false,
    sessionGranted: true, xp: 25, sessionsDone: 1, sessionsRequired: 4, questDone: true, completedCourses: [], explanation: 'Correct!',
  });
  uiRoot.querySelector('.cg-btn-pri').click();
  const doneText = uiRoot.querySelector('.cg-summary').textContent;
  assert.match(doneText, /3 more sessions to earn \+3 academic credits/i);

  cgUI.dispose();
  charSlot.dispose();
  deptUI.dispose();
  client.dispose();
});

test('build-flag omission: omitSeptember and omitOctober keep src/year/runtime.js valid and gate October cleanly', () => {
  const runtimeUrl = new URL('../year/runtime.js', import.meta.url);
  const src = readFileSync(runtimeUrl, 'utf8');
  const fakeId = '/repo/src/year/runtime.js';

  // 1. Both September and October stripped (FIRST_YEAR=1 only)
  const noOct = omitOctober().transform(src, fakeId) ?? src;
  const noSeptNoOct = omitSeptember().transform(noOct, fakeId) ?? noOct;
  assert.doesNotMatch(noSeptNoOct, /\bhallSpawn\b/, 'omitSeptember must leave no hallSpawn references');
  assert.doesNotMatch(noSeptNoOct, /\bbellSeconds\b/, 'omitSeptember must leave no bellSeconds references');
  assert.doesNotMatch(noSeptNoOct, /\bupdateSeptember\b/, 'omitSeptember must leave no updateSeptember references');
  assert.doesNotMatch(noSeptNoOct, /\bupdateOctober\b/, 'omitOctober must leave no updateOctober references');
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: noSeptNoOct });

  // 2. Only October stripped (FIRST_YEAR=1 FIRST_YEAR_SEPTEMBER=1)
  assert.doesNotMatch(noOct, /\bhasOctober\b/, 'omitOctober must strip api.hasOctober');
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: noOct });

  // 3. With October omitted at build time (hasOctober absent) while Paint the N adds Trail to the N,
  //    readYearChapters must not surface an unactivatable October entry.
  const chapters = readYearChapters({
    api: {
      mountYearDoors() {},
      activateYearControl() {},
      activateYearChapter() { return false; },
      places: [{ name: 'Trail to the N', x: -1138, z: -1496 }],
    },
    world,
    storage: memStore(),
    guideMode: true,
    nevadafitDone: true,
  });
  assert.deepEqual(chapters.map((c) => c.id), ['year-august', 'year-september']);
});

test('server-deed October carry-over succeeds even when local August save is incomplete (< 4 ticks)', (t) => {
  mockEnv(t, {
    [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 1, doneDate: null }),
  });

  const { engine, api } = makeFakeEngine();
  installYear(engine, api);

  const ok = api.activateYearChapter('october', {
    inPlace: true,
    department: 'cse',
    doneQuests: ['year-august', 'year-september'],
  });
  assert.equal(ok, true, 'activateYearChapter(october) must promote incomplete local August and activate October');
  assert.equal(api.isYearChapterActive('october'), true);
  assert.equal(api.yearEvents.state.month, 3);
  assert.equal(api.yearEvents.state.ticks, 0);
});

test('Release 58 dual entry paths: returning title-screen door AND fresh-browser welcome/Visitor-to-UNR sign-in both advance September cleanly', (t) => {
  // Path A: returning browser with older local save (lands on returning title screen with start-screen year doors).
  {
    const subStore = memStore({
      [YEAR_KEYS.august]: JSON.stringify({ hall: 'argenta', college: 'engineering', ticks: 4, doneDate: '2026-12-06' }),
      [YEAR_KEYS.september]: JSON.stringify({
        month: 2, hall: 'argenta', college: 'engineering', ticks: 0, doneDate: null, augustDate: '2026-12-06',
      }),
    });
    const { engine, api } = makeFakeEngine();
    const origLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: subStore });
    const wt = new EventTarget();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { addEventListener: wt.addEventListener.bind(wt), removeEventListener: wt.removeEventListener.bind(wt), dispatchEvent: wt.dispatchEvent.bind(wt) },
    });
    try {
      installYear(engine, api);
      // 1. Player clicked the start-screen door ("Continue September"): year.resume() activates with hall teleport.
      api.yearEvents.resume();
      assert.equal(api.isYearChapterActive('september'), true);
      const tpAfterDoor = engine.teleports.length;
      assert.ok(tpAfterDoor >= 1, 'start-screen door spawns at hall');
      // Subsequent in-game ensureActiveYearChapter(inPlace: true) must be a no-op (must not re-teleport or restart bell).
      const recheck = api.activateYearChapter('september', { inPlace: true, department: 'cse', doneQuests: ['year-august'] });
      assert.equal(recheck, true);
      assert.equal(engine.teleports.length, tpAfterDoor, 'in-game guard leaves door-started chapter untouched');
    } finally {
      if (origLS) Object.defineProperty(globalThis, 'localStorage', origLS); else delete globalThis.localStorage;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin); else delete globalThis.window;
    }
  }

  // Path B: fresh browser (no local saves; lands on #356 welcome screen -> Visitor -> UNR email sign-in).
  mockEnv(t, {});
  const { engine, api } = makeFakeEngine();
  api.academics = { getState: () => ({ department: 'cse', questsDone: CAN_SERVER_DEEDS }) };
  installYear(engine, api);

  // While fresh browser / Visitor before UNR sign-in, chapter is not active.
  assert.equal(api.isYearChapterActive(), false);

  // After UNR email sign-in delivers Can's server deeds (including q:year-august) and cse department:
  const qstate = loadState();
  assert.equal(mergeServerQuestsDone(qstate, CAN_SERVER_DEEDS), true);
  assert.equal(syncReturningNevadafit(qstate, { aug: null, sept: null, oct: null }, api.yearEvents.state), true);
  assert.ok(qstate.done.includes(NEVADAFIT_ID), 'server q:year-august folds nevadafit into done on fresh browser');
  assert.ok(qstate.done.includes('year-august'));

  // Even without start-screen doors (fresh browser welcome flow), September activates in-game at Engineering.
  const started = api.activateYearChapter('september', { inPlace: true, department: 'cse', doneQuests: qstate.done });
  assert.equal(started, true);
  assert.equal(api.isYearChapterActive('september'), true);
  assert.equal(api.yearEvents.state.month, 2);
  assert.equal(api.yearEvents.state.college, 'engineering');
  assert.equal(engine.teleports.length, 0);
});

test('returning account signing in on a fresh browser marks tutorial done so quests activate immediately on Play', (t) => {
  const { uiRoot } = mockFakeDom(t);
  const store = memStore({});
  const netLs = {};
  const emitNet = (ev, payload) => { for (const fn of [...(netLs[ev] || [])]) fn(payload); };
  const engine = {
    playing: false,
    events: new EventTarget(),
    player: { x: 0, y: 0, z: 0, heading: 0 },
    camera: { position: { set() {} }, lookAt() {} },
    net: {
      url: 'ws://localhost/ws',
      state: 'online',
      auth: { signedIn: false, hasToken: false },
      on: (ev, fn) => { (netLs[ev] ||= []).push(fn); },
      setVisitor() {},
      setLocalName() {},
      setLookEdited() {},
      setName() { return true; },
    },
    setLook() {},
    connectPresence() {},
  };
  const api = {
    lookOptions: { skin: [0x111111], hair: [0x222222], top: [0x333333], bottom: [0x444444], shoes: [0x555555] },
    onPlay() { engine.playing = true; },
  };
  const ui = { showTitle() {}, showHUD() {}, update() {}, showToast() {} };
  let tutStarted = 0;
  let doneDetail = null;
  const onboard = installOnboard(engine, api, ui, uiRoot, new URLSearchParams(), {
    storage: store,
    look: { style: 'student', body: 'm10', hairStyle: 'short', skin: 0x111111, hair: 0x222222, top: 0x333333, bottom: 0x444444, shoes: 0x555555 },
    mountTutorial: () => ({ start() { tutStarted++; }, update() {}, dispose() {} }),
  });
  onboard.onDone((d) => { doneDetail = d; });

  ui.showTitle();
  // Existing returning account (isNew: false) signs in on a fresh browser
  emitNet('auth', { state: 'signed_in', isNew: false, token: 'tok', account: { pid: 'pCan', name: 'Connor Tucker' } });
  assert.equal(loadOnboardState(store).tutorial, 'done', 'returning account must not replay beginner tutorial on a fresh browser');

  api.onPlay({ style: 'student', body: 'm10' });
  assert.equal(tutStarted, 0, 'tutorial must not launch for a returning signed-in account');
  assert.equal(onboard.done, true, 'onboard.done must fire immediately so MMO quests drop in');
  assert.equal(doneDetail?.reason, 'returning');
});
