// Client unit & DOM tests for ACADEMICS 2 PR 1 (Academic Advisor NPC at PSAC, non-blocking Lv-5 tracker, GUIDE pin,
// dismissable 9-major advising dialogue, left-click approach / no right-click menu, and switch-off parity).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DEPARTMENTS, coursesForDepartment } from '../../../shared/academics.js';
import {
  ADVISOR_NPC,
  ADVISOR_TRACKER_TEXT,
  allAdvisorMajors,
  isAdvisorNpcId,
  resolveAdvisorPos,
} from '../../../shared/advisor.js';
import { buildWalkGraph, findWalkRoute } from '../../mmo/guide/path.js';
import { npcRows } from '../../mmo/people.js';
import { leftClickPlan, rightClickPlan } from '../../mmo/guide/npc-talk.js';
import { createAcademicClient } from './client.js';
import { gateShouldOpen, mountDeclareGate } from './declare-gate.js';
import { mountAdvisorTracker, trackerShouldShow } from './advisor/tracker.js';
import { mountAdvisorDialogue } from './advisor/dialogue.js';
import { mountAdvisorController as mountAdvisor } from './advisor/controller.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORLD = JSON.parse(readFileSync(path.resolve(HERE, '../../../public/data/world.json'), 'utf8'));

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
        if (s === 'button:not([disabled])') return this.tag === 'BUTTON' && !this.disabled;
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
    focus() { active = this; for (const f of [...(docLs.focusin || [])]) f({ target: this }); }
    blur() { if (active === this) active = null; }
    click() {
      if (this.disabled) return;
      const e = { target: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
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
    getElementById: (id) => (id === 'ui' ? uiRoot : null),
    querySelector: (s) => body.querySelector(s),
    addEventListener: (t, f) => addL(docLs, t, f),
    removeEventListener: (t, f) => remL(docLs, t, f),
  };
  globalThis.window = {
    addEventListener: (t, f) => addL(winLs, t, f),
    removeEventListener: (t, f) => remL(winLs, t, f),
  };
  function press(api, key, target = active) {
    const e = {
      key,
      target,
      defaultPrevented: false,
      _stop: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() { this._stop = true; },
    };
    const hudSaw = !(typeof api.activateYearControl === 'function' && api.activateYearControl(e));
    for (const f of [...(winLs.keydown || [])]) { if (e._stop) break; f(e); }
    if (!e._stop && target) for (let x = target; x && !e._stop; x = x.parent) for (const f of [...(x.ls.keydown || [])]) f(e);
    return { e, hudSaw, gameSaw: !e._stop };
  }
  return { uiRoot, hud, press };
}

test('shared/advisor: PSAC plaza position is clear of Maya and buildings, walkable via GUIDE, and covers all 9 majors with degree plan summaries', () => {
  const pos = resolveAdvisorPos(WORLD);
  assert.equal(pos.length, 2);
  assert.ok(Number.isFinite(pos[0]) && Number.isFinite(pos[1]));
  // Maya's raw PSAC anchor is [52.95, 351.875] -> Miriam must be well separated
  const distMaya = Math.hypot(pos[0] - 52.95, pos[1] - 351.875);
  assert.ok(distMaya >= 8, `Miriam must stay clear of Maya (dist=${distMaya.toFixed(2)}m)`);
  // Reachable by GUIDE's strict walkable A* graph from campus Quad
  const graph = buildWalkGraph(WORLD, { avoidObstacles: true });
  const route = findWalkRoute(graph, { x: 130, z: 450 }, { x: pos[0], z: pos[1] }, { strictWalkable: true });
  assert.equal(route?.mode, 'walk', 'GUIDE computes a real walkable footpath route to Miriam');

  // All 9 UNR majors have one-line blurbs and degree-plan summaries matching shared/academics.js
  const majors = allAdvisorMajors();
  assert.equal(majors.length, DEPARTMENTS.length);
  for (const m of majors) {
    assert.ok(m.blurb.length >= 25 && !m.blurb.includes('\n'), `${m.id} blurb is one concise line`);
    assert.match(m.planHeadline, /120 cr/);
    assert.ok(m.planCore.length > 10 && m.planSupporting.length > 5);
    assert.deepEqual(m.courses, coursesForDepartment(m.id, { credits120: false }).map((c) => c.title));
  }
  assert.equal(isAdvisorNpcId(ADVISOR_NPC.id), true);
  assert.equal(isAdvisorNpcId(ADVISOR_NPC.name), true);
  assert.equal(isAdvisorNpcId('Maya'), false);
});

test('Level 5 with advisorActive: blocking Declare window NEVER opens; non-blocking tracker line + GUIDE pin appear and clear on declare', () => {
  const { uiRoot, hud } = fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, advisorBuildOn: true });
  const pins = [];
  let currentPin = null;
  let clearedCount = 0;
  let openedMapCount = 0;
  const api = {
    net,
    onboard: { active: false },
    getPlayer: () => ({ x: 130, z: 450, mode: 'walk' }),
    guide: {
      setPin(p) { currentPin = { ...p }; pins.push(currentPin); return currentPin; },
      getPin: () => currentPin,
      clearPin() { currentPin = null; clearedCount++; return true; },
      openOnMap() { openedMapCount++; return true; },
    },
  };
  const engine = { playing: true, net, player: { x: 130, z: 450, mode: 'walk' } };
  const toasts = [];
  const ui = { showToast: (m) => toasts.push(m), syncModal() {} };

  const gate = mountDeclareGate({ engine, api, ui, client, uiRoot, toast: (m) => toasts.push(m) });
  const tracker = mountAdvisorTracker({
    engine,
    api,
    ui,
    client,
    uiRoot,
    getAdvisorPos: () => ({ x: 57.0, z: 366.0 }),
  });

  // Server sends year_cfg with advisor: true, then Lv-5 undeclared state
  net.emit('message', { t: 'year_cfg', on: true, advisor: true, advisorPos: { x: 57.0, z: 366.0 } });
  assert.equal(client.advisorActive, true);
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcd', totalXp: 360, credits: 0, department: null, needsDeclaration: true });

  // Blocking Declare gate stays closed; nothing blocks the screen!
  assert.equal(gateShouldOpen({ state: client.getState(), playing: true, onboardActive: false, visitor: false, advisorActive: true }), false);
  assert.equal(gate.isOpen, false, 'blocking Lv-5 card never opens when advisor is active');
  assert.equal(hud.classList.contains('has-modal'), false);

  // Non-blocking tracker line shows exact text + live distance + auto-sets GUIDE pin to Miriam
  assert.equal(trackerShouldShow({ state: client.getState(), playing: true, onboardActive: false, visitor: false, advisorActive: true }), true);
  assert.equal(tracker.visible, true);
  assert.match(tracker.el.textContent, new RegExp(ADVISOR_TRACKER_TEXT));
  assert.match(tracker.el.textContent, /111\s*m/);
  assert.equal(pins.length, 1);
  assert.equal(pins[0].x, 57.0);
  assert.equal(pins[0].z, 366.0);
  assert.equal(pins[0].action, ADVISOR_TRACKER_TEXT);

  // Clicking Map button opens the map at Miriam
  tracker.el.querySelector('.yr-adv-tracker-go').click();
  assert.equal(openedMapCount, 1);

  // Declaring hides tracker and clears advisor pin automatically
  net.emit('message', { t: 'year_declared', deptId: 'cse', prev: null, changed: true });
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: 'cse', needsDeclaration: false });
  assert.equal(tracker.visible, false);
  assert.equal(currentPin, null);
  assert.ok(clearedCount >= 1);

  tracker.dispose();
  gate.dispose();
});

test('Advisor pin: a pin set while she stood at her office follows her to a later place, and still clears on declare', () => {
  const { uiRoot } = fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, advisorBuildOn: true });
  const pins = [];
  let currentPin = null;
  let clearedCount = 0;
  const api = {
    net,
    onboard: { active: false },
    getPlayer: () => ({ x: 130, z: 450, mode: 'walk' }),
    guide: {
      setPin(p) { currentPin = { ...p }; pins.push(currentPin); return currentPin; },
      getPin: () => currentPin,
      clearPin() { currentPin = null; clearedCount++; return true; },
      openOnMap() { return true; },
    },
  };
  const engine = { playing: true, net, player: { x: 130, z: 450, mode: 'walk' } };
  const ui = { showToast() {}, syncModal() {} };
  let advisorPos = { x: 57.0, z: 366.0 };
  const tracker = mountAdvisorTracker({ engine, api, ui, client, uiRoot, getAdvisorPos: () => advisorPos });

  net.emit('message', { t: 'year_cfg', on: true, advisor: true, advisorPos: { x: 57.0, z: 366.0 } });
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcd', totalXp: 360, credits: 0, department: null, needsDeclaration: true });
  assert.equal(pins.length, 1);
  assert.deepEqual([currentPin.x, currentPin.z], [57.0, 366.0], 'pinned at the office: she has no other place yet');

  // she is given a place on the Quad after the pin was set (the square is installed a moment after Play)
  advisorPos = { x: 146.0, z: 541.0 };
  tracker.update();
  assert.equal(pins.length, 2, 'the pin is put again, once');
  assert.deepEqual([currentPin.x, currentPin.z], [146.0, 541.0]);
  tracker.update();
  assert.equal(pins.length, 2, 'and not again while she stays');

  net.emit('message', { t: 'year_declared', deptId: 'cse', prev: null, changed: true });
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: 'cse', needsDeclaration: false });
  assert.equal(currentPin, null, 'declaring clears the pin at her new place');
  assert.ok(clearedCount >= 1);
  tracker.dispose();

  // a pin the player has put elsewhere in the meantime is left alone when she moves
  const net2 = fakeNet();
  const client2 = createAcademicClient({ net: net2, storage: fakeStorage(), onStorageEvent: () => () => {}, advisorBuildOn: true });
  const pins2 = [];
  let pin2 = null;
  const api2 = { ...api, net: net2, guide: { setPin(p) { pin2 = { ...p }; pins2.push(pin2); return pin2; }, getPin: () => pin2, clearPin() { pin2 = null; return true; }, openOnMap() { return true; } } };
  let pos2 = { x: 57.0, z: 366.0 };
  const tracker2 = mountAdvisorTracker({ engine: { ...engine, net: net2 }, api: api2, ui, client: client2, uiRoot: fakeDom().uiRoot, getAdvisorPos: () => pos2 });
  net2.emit('message', { t: 'year_cfg', on: true, advisor: true, advisorPos: { x: 57.0, z: 366.0 } });
  net2.emit('message', { t: 'year_state', token: 'guestToken0123456789abce', totalXp: 360, credits: 0, department: null, needsDeclaration: true });
  assert.equal(pins2.length, 1);
  pin2 = { id: 'theirs', x: 300, z: 300 };
  pos2 = { x: 146.0, z: 541.0 };
  tracker2.update();
  assert.deepEqual([pin2.id, pin2.x, pin2.z], ['theirs', 300, 300]);
  assert.equal(pins2.length, 1);
  tracker2.dispose();
});

test('Advisor dialogue: browse 9 majors + degree plans, dismissable (×, Esc, backdrop, walk-away), confirms once for first declare and major switch', () => {
  const { uiRoot, hud, press } = fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, advisorBuildOn: true });
  const player = { x: 56, z: 360, mode: 'walk' };
  const engine = { playing: true, net, player, input: { keys: { clear() {} }, consumeJump() {} } };
  const api = { net, getPlayer: () => player, onboard: { active: false } };
  const toasts = [];
  const ui = { showToast: (m) => toasts.push(m), syncModal() {} };
  const dlg = mountAdvisorDialogue({ engine, api, ui, client, uiRoot, toast: (m) => toasts.push(m) });

  net.emit('message', { t: 'year_cfg', on: true, advisor: true, advisorPos: { x: 56.05, z: 360.48 } });
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abce', totalXp: 360, credits: 0, department: null, needsDeclaration: true });

  // Open advising dialogue -> lists all 9 majors, shows selected degree plan summary
  assert.equal(dlg.open(), true);
  assert.equal(dlg.isOpen, true);
  assert.equal(uiRoot.querySelectorAll('.yr-adv-row').length, 9);
  assert.match(uiRoot.querySelector('.yr-adv-detail').textContent, /Degree Plan Summary/);

  // Dismissable via Esc -> closes cleanly and releases modal lock
  press(api, 'Escape');
  assert.equal(dlg.isOpen, false, 'Esc closes advising dialogue');
  assert.equal(hud.classList.contains('has-modal'), false);

  // Dismissable via backdrop click
  dlg.open();
  uiRoot.querySelector('.yr-adv-backdrop').click();
  assert.equal(dlg.isOpen, false, 'backdrop click closes advising dialogue');

  // Dismissable by walking > 9 m away
  dlg.open();
  player.x = 70;
  dlg.update();
  assert.equal(dlg.isOpen, false, 'walking away closes advising dialogue');
  player.x = 56;

  // Pick Geology and confirm (rapid double click sends year_declare ONLY ONCE!)
  dlg.open();
  const geoRow = uiRoot.querySelectorAll('.yr-adv-row').find((r) => r.dataset.dept === 'geology');
  geoRow.click();
  assert.match(uiRoot.querySelector('.yr-adv-detail').textContent, /Earth Sciences Foundations/);
  const cta = uiRoot.querySelector('.yr-adv-cta');
  assert.equal(cta.textContent, 'Confirm & declare Geology');
  net.sent.length = 0;
  cta.click();
  cta.click(); // duplicate click ignored while pending
  assert.deepEqual(net.sent, [{ t: 'year_declare', deptId: 'geology' }]);

  // Server confirms first declare
  net.emit('message', { t: 'year_declared', deptId: 'geology', prev: null, changed: true });
  net.emit('message', { t: 'year_state', totalXp: 360, credits: 0, department: 'geology', needsDeclaration: false });
  assert.equal(dlg.isOpen, false);
  assert.ok(toasts.some((t) => /Declared Geological Sciences & Engineering.*Miriam/.test(t)));

  // Reopen at Miriam later to switch major (Geology -> Nursing)
  dlg.open();
  assert.equal(cta.disabled, true, 'Already in Geology disables confirm');
  assert.equal(cta.textContent, 'Already in Geology');
  const nursRow = uiRoot.querySelectorAll('.yr-adv-row').find((r) => r.dataset.dept === 'nursing');
  nursRow.click();
  assert.equal(cta.disabled, false);
  assert.equal(cta.textContent, 'Confirm switch to Nursing');
  net.sent.length = 0;
  cta.click();
  assert.deepEqual(net.sent, [{ t: 'year_declare', deptId: 'nursing' }]);
  net.emit('message', { t: 'year_declared', deptId: 'nursing', prev: 'geology', changed: true });
  assert.equal(dlg.isOpen, false);
  assert.ok(toasts.some((t) => /Switched major to Nursing.*Miriam/.test(t)));

  dlg.dispose();
});

test('mountAdvisor hooks engine.npcs (left-click approach, NO right-click menu) & ui.showDialogue without touching STORY files', () => {
  fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, advisorBuildOn: true });
  const baseTag = { id: 'morrill-tour-guide', name: 'Clara', role: 'tour guide', level: 30, x: 151, y: 2.15, z: 574 };
  const origTalkables = () => [baseTag];
  const origTalkableNear = () => null;
  const origTalkablePlace = (k) => (k === 'Clara' ? { x: 151, z: 574, homeX: 151, homeZ: 574, heading: 0 } : null);
  const engine = {
    playing: true,
    world: WORLD,
    player: { x: 56, z: 360, mode: 'walk' },
    npcs: { talkables: origTalkables, talkableNear: origTalkableNear, talkablePlace: origTalkablePlace },
    input: { keys: { clear() {} }, consumeJump() {} },
  };
  const api = { net, getPlayer: () => engine.player };
  const otherTalks = [];
  const ui = {
    showToast() {},
    syncModal() {},
    showDialogue(npc) { otherTalks.push(npc.name); },
  };

  const adv = mountAdvisor({ engine, api, ui, client });
  net.emit('message', { t: 'year_cfg', on: true, advisor: true, advisorPos: { x: adv.pos.x, z: adv.pos.z } });

  // Miriam appears in engine.npcs.talkables() and npcRows() as kind 'npc' -> left click approaches, right click is camera only
  const tags = engine.npcs.talkables();
  assert.equal(tags.length, 2);
  const miriamTag = tags.find((t) => t.name === ADVISOR_NPC.name);
  assert.ok(miriamTag);
  const people = npcRows(tags, engine.player);
  const miriamPerson = people.find((p) => p.name === ADVISOR_NPC.name);
  assert.equal(miriamPerson.kind, 'npc');
  assert.equal(leftClickPlan(miriamPerson), 'approach');
  assert.equal(rightClickPlan(miriamPerson), 'camera', 'no right-click menu on advisor NPC');

  // Proximity lookup finds Miriam near PSAC plaza
  const near = engine.npcs.talkableNear(adv.pos.x + 1, adv.pos.z, 3.5);
  assert.equal(near?.id, ADVISOR_NPC.id);

  // ui.showDialogue opens advising dialogue for Miriam, delegates other NPCs untouched
  ui.showDialogue({ id: 'morrill-tour-guide', name: 'Clara', role: 'tour guide', lines: ['Hi'] });
  assert.deepEqual(otherTalks, ['Clara']);
  assert.equal(adv.isDialogueOpen, false);

  ui.showDialogue({ id: ADVISOR_NPC.id, name: ADVISOR_NPC.name, role: ADVISOR_NPC.role, lines: [] });
  assert.equal(adv.isDialogueOpen, true);

  // Dispose restores original methods cleanly
  adv.dispose();
  assert.equal(engine.npcs.talkables, origTalkables);
  assert.equal(engine.npcs.talkableNear, origTalkableNear);
  assert.equal(engine.npcs.talkablePlace, origTalkablePlace);
});

test('Advisor dialogue UI polish: inline degree plan directly under selected card (no duplicate header), Selected badge, scroll cue, and >=44px close hit target', () => {
  const { uiRoot } = fakeDom();
  const net = fakeNet();
  const client = createAcademicClient({ net, storage: fakeStorage(), onStorageEvent: () => () => {}, advisorBuildOn: true });
  const player = { x: 57, z: 366, mode: 'walk' };
  const engine = { playing: true, net, player, input: { keys: { clear() {} }, consumeJump() {} } };
  const api = { net, getPlayer: () => player, onboard: { active: false } };
  const ui = { showToast() {}, syncModal() {} };
  const dlg = mountAdvisorDialogue({ engine, api, ui, client, uiRoot, toast() {} });

  net.emit('message', { t: 'year_cfg', on: true, advisor: true, advisorPos: { x: 57, z: 366 } });
  net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcf', totalXp: 360, credits: 0, department: null, needsDeclaration: true });

  assert.equal(dlg.open(), true);
  // Default first item (cse) has inline detail attached directly inside its .yr-adv-item wrapper with Selected badge and no duplicate header
  const items = uiRoot.querySelectorAll('.yr-adv-item');
  assert.equal(items.length, 9);
  const cseItem = items.find((el) => el.dataset.dept === 'cse');
  const econItem = items.find((el) => el.dataset.dept === 'econ');
  assert.equal(cseItem.classList.contains('is-selected'), true);
  assert.equal(cseItem.querySelector('.yr-adv-sel-tag').hidden, false);
  assert.equal(econItem.querySelector('.yr-adv-sel-tag').hidden, true);
  const cseInline = cseItem.querySelector('.yr-adv-inline-detail');
  assert.equal(cseInline.hidden, false);
  assert.match(cseInline.textContent, /Degree Plan Summary.*120 cr/);
  assert.equal(cseInline.querySelector('.yr-adv-detail-head'), null, 'inline detail does not duplicate the card header');
  assert.equal(econItem.querySelector('.yr-adv-inline-detail').hidden, true);

  // Clicking Economics moves selection, Selected badge, and inline detail directly under the Economics card
  econItem.querySelector('.yr-adv-row').click();
  assert.equal(cseItem.classList.contains('is-selected'), false);
  assert.equal(cseItem.querySelector('.yr-adv-inline-detail').hidden, true);
  assert.equal(econItem.classList.contains('is-selected'), true);
  assert.equal(econItem.querySelector('.yr-adv-sel-tag').hidden, false);
  assert.equal(econItem.querySelector('.yr-adv-row').getAttribute('aria-expanded'), 'true');
  assert.equal(econItem.querySelector('.yr-adv-inline-detail').hidden, false);
  assert.match(econItem.querySelector('.yr-adv-inline-detail').textContent, /Economic Principles/);

  // Scroll cue shows when list overflows and hides once scrolled to bottom
  const { list, listWrap, scrollCue, updateScrollCue } = dlg._;
  list.scrollHeight = 1100;
  list.clientHeight = 420;
  list.scrollTop = 0;
  updateScrollCue();
  assert.equal(listWrap.dataset.more, '1');
  assert.equal(scrollCue.hidden, false);
  scrollCue.click();
  assert.ok(list.scrollTop > 0, 'clicking scroll cue scrolls the major list down');
  list.scrollTop = 680;
  updateScrollCue();
  assert.equal(listWrap.dataset.more, '0');
  assert.equal(scrollCue.hidden, true);

  // Verify advisor.css gives .yr-adv-x a >= 44px hit target
  const css = readFileSync(path.resolve(HERE, './advisor/advisor.css'), 'utf8');
  const closeRule = css.match(/\.yr-adv-dlg\s+\.yr-adv-x\s*\{([^}]+)\}/);
  assert.ok(closeRule, 'close button CSS rule exists');
  assert.match(closeRule[1], /width:\s*44px/);
  assert.match(closeRule[1], /height:\s*44px/);
  assert.match(closeRule[1], /min-width:\s*44px/);
  assert.match(closeRule[1], /min-height:\s*44px/);

  dlg.dispose();
});
