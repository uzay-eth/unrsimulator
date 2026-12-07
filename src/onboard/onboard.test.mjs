import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BODY_CATALOG, BODY_BY_ID, WOMEN_BODIES, MEN_BODIES, applyBodyDefaultLook } from '../../shared/bodies.js';
import { LOOK_OPTIONS } from '../avatar/index.js';
import { STARTER_NAMES, STARTER_NAMES_WOMEN, STARTER_NAMES_MEN } from '../../shared/names.js';
import {
  ONBOARD_KEY,
  LEGACY_BODY_KEY,
  LEGACY_LOOK_KEY,
  LEGACY_PROGRESS_KEY,
  loadOnboardState,
  saveOnboardState,
  ensureInitialCharacter,
  markCreated,
  markTutorial,
  updateStoredName,
  applyAccountProfile,
  clearStoredProfile,
  validateClientName,
  pickVisitorCharacter,
} from './store.js';
import { migrateLook, hasUnrOutfit } from '../ui/lookstore.js';
import { openSignupOn, enrollLabel, ENROLL_LABEL, OPEN_ENROLL_LABEL, _setOpenSignupForTests } from '../ui/social/student.js';
import { installOnboard } from './controller.js';
import { KEY_SURFACES } from '../ui/keys.js';
import { createBanner } from '../mmo/fx.js';
import { createLevelUp } from '../ui/levelup.js';
import { buildTutorialSteps, createTutorialMachine, STEP_IDS_BASE, STEP_IDS_BROOM } from './tutorial.js';

function memStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

test('shared/bodies.js covers all 16 shipped Rocketbox bodies (8 women + 8 men, #195)', () => {
  const peopleJson = JSON.parse(fs.readFileSync(new URL('../../public/real/people/people.json', import.meta.url), 'utf8'));
  const shipped = peopleJson.people.map((p) => p.id).sort();
  const catalog = BODY_CATALOG.map((b) => b.id).sort();
  assert.deepEqual(catalog, shipped);
  assert.equal(WOMEN_BODIES.length, 8);
  assert.equal(MEN_BODIES.length, 8);
  for (const p of peopleJson.people) {
    assert.equal(BODY_BY_ID[p.id].g, p.g, `gender matches for ${p.id}`);
  }
  assert.equal(BODY_BY_ID['toString'], undefined, 'BODY_BY_ID uses null prototype');
  assert.equal(BODY_BY_ID['constructor'], undefined);
});

test('validateClientName accepts every starter name and rejects reserved/NPC/malformed names', () => {
  for (const n of STARTER_NAMES) {
    const r = validateClientName(n);
    assert.equal(r.ok, true, `starter name ${n} should pass`);
  }
  assert.equal(validateClientName('a').code, 'too_short');
  assert.equal(validateClientName('12345').code, 'letters');
  assert.equal(validateClientName('Admin').code, 'reserved');
  assert.equal(validateClientName('UNR Staff').code, 'reserved');
  assert.equal(validateClientName('Clara').code, 'npc');
  assert.equal(validateClientName('Tour Guide').code, 'npc');
  assert.equal(validateClientName('Riley_2026').ok, true);
});

test('loadOnboardState / saveOnboardState roundtrip and corrupt JSON fallback', () => {
  const s = memStorage();
  const st0 = loadOnboardState(s);
  assert.equal(st0.created, false);
  assert.equal(st0.tutorial, 'pending');

  markCreated(st0, { name: 'Sienna', quickStart: true }, s);
  markTutorial(st0, 'done', s);
  const st1 = loadOnboardState(s);
  assert.equal(st1.created, true);
  assert.equal(st1.name, 'Sienna');
  assert.equal(st1.quickStart, true);
  assert.equal(st1.tutorial, 'done');

  const broken = memStorage({ [ONBOARD_KEY]: '{not-json' });
  assert.equal(loadOnboardState(broken).created, false);
});

test('ensureInitialCharacter samples across all 16 bodies on first visit without marking created', () => {
  const seen = new Set();
  for (let i = 0; i < BODY_CATALOG.length; i++) {
    const state = loadOnboardState(memStorage());
    const look = { hairStyle: 'short' };
    const fixed = i / BODY_CATALOG.length + 0.001;
    ensureInitialCharacter(state, look, { rand: () => fixed });
    assert.equal(state.created, false);
    assert.ok(state.name.length >= 2);
    assert.ok(BODY_BY_ID[look.body]);
    seen.add(look.body);
  }
  assert.equal(seen.size, 16, 'all 16 shipped bodies reachable as initial defaults');
});

test('applyAccountProfile restores saved character without wiping tutorial or progress keys', () => {
  const s = memStorage({ 'unr.progress.v1': '{"level":7,"xp":420}' });
  const state = loadOnboardState(s);
  markCreated(state, { name: 'Guest Name', quickStart: true }, s);
  markTutorial(state, 'done', s);
  const look = { skin: 0xf0c7a4, hair: 0x3b2a1c, top: 0x1e5288, bottom: 0x2b394a, shoes: 0x222222, hat: 'none', style: 'student', body: 'm10', hairStyle: 'short' };
  const lookOptions = { skin: [0xf0c7a4, 0xd8a37b], top: [0x1e5288, 0xc0392b], hat: ['none', 'cap'] };

  const res = applyAccountProfile(state, {
    saved: true,
    name: 'Elena',
    look: { body: 'f08', skin: 0xd8a37b, top: 0xc0392b, hat: 'cap', style: 'student' },
  }, look, lookOptions, s);

  assert.equal(res.nameChanged, true);
  assert.equal(res.lookChanged, true);
  assert.equal(state.name, 'Elena');
  assert.equal(state.tutorial, 'done', 'tutorial state preserved');
  assert.equal(look.body, 'f08');
  assert.equal(look.hairStyle, 'long');
  assert.equal(look.hat, 'none', 'retired hat field migrates cleanly to none');
  assert.equal(look.style, 'student', 'retired Adventurer style stays student');
  assert.equal(s.getItem('unr.progress.v1'), '{"level":7,"xp":420}', 'progress untouched');

  // Sign-out cleared profile frame never overwrites local look or saved state
  const clearedRes = applyAccountProfile(state, { cleared: true, name: 'Quiet Fox 12' }, look, lookOptions, s);
  assert.deepEqual(clearedRes, { nameChanged: false, lookChanged: false });
  assert.equal(state.name, 'Elena');
  assert.equal(look.body, 'f08');

  // Later rename/edit in Customize never resets tutorial or createdAt
  const prevCreatedAt = state.createdAt;
  assert.equal(updateStoredName(state, 'Elena R', s), true);
  const reloaded = loadOnboardState(s);
  assert.equal(reloaded.name, 'Elena R');
  assert.equal(reloaded.tutorial, 'done');
  assert.equal(reloaded.createdAt, prevCreatedAt);
});

test('pre-Wave-3 players keep their saved unr-real-body-v1, hairStyle, and empty custom name without random overwrite', () => {
  const s = memStorage({
    [LEGACY_BODY_KEY]: 'f04',
    [LEGACY_LOOK_KEY]: JSON.stringify({ hairStyle: 'bun', top: 0x1e5288 }),
  });
  const state = loadOnboardState(s);
  const look = { hairStyle: 'bun', top: 0x1e5288 };
  ensureInitialCharacter(state, look, { storage: s, preBody: 'f04', rand: () => 0.99 });
  assert.equal(state.created, true, 'pre-Wave-3 player treated as returning');
  assert.equal(state._migratedExisting, true);
  assert.equal(state.name, '', 'must not assign a random name that would overwrite signed-in accounts');
  assert.equal(look.body, 'f04', 'saved unr-real-body-v1 preserved');
  assert.equal(look.hairStyle, 'bun', 'saved hairStyle preserved');
  // Storage not mutated at boot if player leaves before playing
  assert.equal(s.getItem(ONBOARD_KEY), null);
});

test('fresh visitor who reloads or bounces before Play still returns to first-visit creation (Step 1)', () => {
  // Case A: Visit 1 sees Step 1 (which writes created:false), avatar.js/title.show write body & look, then player reloads before Play
  const s1 = memStorage();
  const st1 = loadOnboardState(s1);
  const lk1 = { hairStyle: 'short' };
  ensureInitialCharacter(st1, lk1, { storage: s1, rand: () => 0.5 });
  assert.equal(st1.created, false);
  // Simulate avatar.js & title.show writing legacy keys before Play
  s1.setItem(LEGACY_BODY_KEY, lk1.body);
  s1.setItem(LEGACY_LOOK_KEY, JSON.stringify(lk1));
  // Visit 2 after reload before Play
  const st2 = loadOnboardState(s1);
  const lk2 = { ...lk1 };
  ensureInitialCharacter(st2, lk2, { storage: s1, preBody: lk1.body, rand: () => 0.1 });
  assert.equal(st2.created, false, 'bounce after seeing Step 1 must NOT skip creation on next visit');
  assert.equal(st2._migratedExisting, undefined);

  // Case B: Mid-load bounce where only unr-real-body-v1 was written by avatar.js before installOnboard ran
  const sMid = memStorage({ [LEGACY_BODY_KEY]: 'm10' });
  const stMid = loadOnboardState(sMid);
  const lkMid = { hairStyle: 'short' };
  ensureInitialCharacter(stMid, lkMid, { storage: sMid, preBody: 'm10', rand: () => 0.3 });
  assert.equal(stMid.created, false, 'unr-real-body-v1 alone must NOT skip creation');
});

test('clearStoredProfile wipes account name/look on sign-out while preserving unr.progress.v1 and Step 1 on reload', () => {
  const s = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Elena', tutorial: 'done', createdAt: 1 }),
    [LEGACY_LOOK_KEY]: '{"body":"f08"}',
    [LEGACY_BODY_KEY]: 'f08',
    [LEGACY_PROGRESS_KEY]: '{"level":5}',
  });
  const state = loadOnboardState(s);
  clearStoredProfile(state, 'Quiet Fox 12', s);
  assert.equal(state.created, false);
  assert.equal(state.name, 'Quiet Fox 12');
  assert.equal(s.getItem(LEGACY_LOOK_KEY), null);
  assert.equal(s.getItem(LEGACY_BODY_KEY), null);
  assert.equal(s.getItem(LEGACY_PROGRESS_KEY), '{"level":5}');
  // Stored onboard marker has zero account data (name: '', created: false) so reload returns to Step 1
  const storedAfter = loadOnboardState(s);
  assert.equal(storedAfter.created, false);
  assert.equal(storedAfter.name, '');
  const reloadLook = { hairStyle: 'short' };
  ensureInitialCharacter(storedAfter, reloadLook, { storage: s, rand: () => 0.2 });
  assert.equal(storedAfter.created, false, 'reload after sign-out with unr.progress.v1 must NOT trigger legacy migration');

  // Even when unr.progress.v1 is NOT yet written at sign-out (e.g. flushes later on pagehide),
  // clearStoredProfile writes an empty created:false marker with zero account data so reload still opens Step 1.
  const sNoProg = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Elena', tutorial: 'done', createdAt: 1 }),
  });
  clearStoredProfile(loadOnboardState(sNoProg), 'Quiet Fox 12', sNoProg);
  const rawAfter = JSON.parse(sNoProg.getItem(ONBOARD_KEY));
  assert.equal(rawAfter.created, false);
  assert.equal(rawAfter.name, '');
  // Simulate pagehide flushing unr.progress.v1 and a guest look write AFTER sign-out
  sNoProg.setItem(LEGACY_PROGRESS_KEY, '{"level":2}');
  sNoProg.setItem(LEGACY_LOOK_KEY, JSON.stringify({ hairStyle: 'short' }));
  const afterPagehide = loadOnboardState(sNoProg);
  ensureInitialCharacter(afterPagehide, { hairStyle: 'short' }, { storage: sNoProg, rand: () => 0.2 });
  assert.equal(afterPagehide.created, false, 'post-signout pagehide flush must NOT trigger legacy migration');
});

function makeMockEnv(storage, paramsStr = '', opts = {}) {
  const netListeners = new Map();
  const sentNames = [];
  const net = {
    state: 'online',
    showOwnTag: false,
    localName: null,
    lookEdited: false,
    setLocalName(n) { this.localName = n; },
    setLookEdited(v) { this.lookEdited = !!v; },
    setName(n) { sentNames.push(n); return true; },
    on(type, fn) {
      if (!netListeners.has(type)) netListeners.set(type, []);
      netListeners.get(type).push(fn);
    },
    emit(type, payload) {
      for (const fn of netListeners.get(type) || []) fn(payload);
    },
  };
  const lookCalls = [];
  const toasts = [];
  const engine = {
    events: new EventTarget(),
    net,
    playing: false,
    start() { this.playing = true; },
    setLook(l) { lookCalls.push({ ...l }); },
  };
  const api = {
    isMobile: false,
    defaultLook: { skin: 0xf0c7a4, hair: 0x3b2a1c, hairStyle: 'short', top: 0x1e5288, bottom: 0x2b394a, shoes: 0x222222, hat: 'none' },
    lookOptions: { skin: [0xf0c7a4], hair: [0x3b2a1c], hairStyle: ['short', 'long', 'bun'], top: [0x1e5288], bottom: [0x2b394a], shoes: [0x222222], hat: ['none', 'cap'] },
    onPlay() { engine.start(); ui.showHUD(); },
  };
  const ui = {
    showTitle() {},
    showHUD() {},
    showToast(msg) { toasts.push(msg); },
  };
  const classes = new Set();
  const uiRoot = {
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    querySelector: () => null,
    append: () => {},
  };
  const look = { ...api.defaultLook, ...(opts.initialLook || {}) };
  let tutRunner = null;
  const mockMountTutorial = opts.mountTutorial || (({ onFinish }) => {
    let active = true;
    tutRunner = {
      started: false,
      start() { this.started = true; },
      update() {},
      skip() { if (!active) return; active = false; onFinish({ status: 'skipped', completedSteps: ['walk'] }); },
      finish(steps = [...STEP_IDS_BASE, ...STEP_IDS_BROOM]) { if (!active) return; active = false; onFinish({ status: 'done', completedSteps: steps }); },
      dispose() { active = false; },
      get active() { return active; },
    };
    return tutRunner;
  });
  const onboard = installOnboard(engine, api, ui, uiRoot, new URLSearchParams(paramsStr), { storage, look, mountTutorial: mockMountTutorial, ...opts });
  return { engine, api, ui, net, onboard, look, lookCalls, toasts, sentNames, getTut: () => tutRunner };
}

test('installOnboard upholds SEAMS invariants across creation -> tutorial -> handoff -> non-repeating return', () => {
  const s = memStorage();
  const { engine, api, onboard, getTut } = makeMockEnv(s, '');

  // Must NEVER overload api.deferYearBanner (which MMO/Snow treat as First Year active)
  assert.equal(api.deferYearBanner, undefined);
  assert.equal(api.deferFirstPopups(), true);
  assert.equal(onboard.active, true);
  assert.equal(onboard.done, false);

  const order = [];
  let readyTutorialActive = null;
  let activeAtDone = null;
  let doneAtDone = null;
  engine.events.addEventListener('onboard.ready', (e) => {
    order.push('ready');
    readyTutorialActive = e.detail.tutorialActive;
  });
  engine.events.addEventListener('onboard.done', () => {
    order.push('done');
    activeAtDone = api.onboard.active;
    doneAtDone = api.onboard.done;
  });

  let preSubCalls = 0;
  onboard.onDone((d) => { preSubCalls++; assert.equal(d.reason, 'completed'); assert.equal(d.tutorial, 'done'); });

  api.onPlay();

  // Tutorial is running right after first-visit Play; onboard.done must NOT have fired yet.
  assert.deepEqual(order, ['ready']);
  assert.equal(readyTutorialActive, true);
  assert.equal(getTut()?.started, true);
  assert.equal(onboard.active, true);
  assert.equal(onboard.done, false);
  assert.equal(api.deferFirstPopups(), true);
  assert.equal(preSubCalls, 0);

  // Completing the tutorial persists 'done', flips active=false & done=true BEFORE onboard.done, and fires onDone once.
  getTut().finish();
  assert.deepEqual(order, ['ready', 'done']);
  assert.equal(activeAtDone, false, 'active must flip false BEFORE onboard.done fires');
  assert.equal(doneAtDone, true, 'done must flip true BEFORE onboard.done fires');
  assert.equal(api.deferFirstPopups(), false);
  assert.equal(preSubCalls, 1);
  assert.equal(loadOnboardState(s).tutorial, 'done');

  // Late subscriber fires synchronously (race-free)
  let postSubDetail = null;
  onboard.onDone((d) => { postSubDetail = d; });
  assert.equal(postSubDetail?.reason, 'completed');

  // Returning visit does NOT repeat the tutorial and fires onboard.done immediately on Play
  const envRet = makeMockEnv(s, '');
  let retReason = null;
  let retTut = null;
  envRet.onboard.onDone((d) => { retReason = d.reason; retTut = d.tutorial; });
  envRet.api.onPlay();
  assert.equal(envRet.getTut(), null, 'tutorial must never repeat once done');
  assert.equal(retReason, 'returning');
  assert.equal(retTut, 'prior');
});

test('installOnboard handles ?play direct entry, ?shot non-direct, pre-Wave-3 boot safety, welcome/rejected/cleared net events', () => {
  // 1. ?play&hud=0 direct play fires ready -> done with reason 'direct' via engine.start() even without showHUD()
  const sPlay = memStorage();
  const envPlay = makeMockEnv(sPlay, 'play=1&hud=0');
  assert.equal(envPlay.lookCalls.length, 0);
  const playOrder = [];
  envPlay.engine.events.addEventListener('onboard.ready', () => playOrder.push('ready'));
  envPlay.engine.events.addEventListener('onboard.done', (e) => playOrder.push(`done:${e.detail.reason}`));
  envPlay.engine.start();
  assert.deepEqual(playOrder, ['ready', 'done:direct']);

  // 2. ?shot without ?play is NOT direct play
  const envShot = makeMockEnv(memStorage(), 'shot=1');
  assert.equal(envShot.onboard.active, true);
  assert.equal(envShot.onboard.done, false);

  // 3. Pre-Wave-3 returning player (has legacy look + preBody='f04') does NOT overwrite unr-real-body-v1 at boot
  // and keeps net.localName === null so signed-in accounts keep their server name.
  const sLegacy = memStorage({ [LEGACY_BODY_KEY]: 'f04', [LEGACY_LOOK_KEY]: '{"hairStyle":"bun"}' });
  const envLegacy = makeMockEnv(sLegacy, '', { preBody: 'f04', initialLook: { hairStyle: 'bun' } });
  assert.equal(envLegacy.lookCalls.length, 0, 'must not call engine.setLook at boot for pre-Wave-3 player');
  assert.equal(envLegacy.onboard.state().created, true);
  assert.equal(envLegacy.onboard.state().body, 'f04');
  assert.equal(envLegacy.onboard.state().name, '');
  assert.equal(envLegacy.net.localName, null, 'hello must not send a random name for migrated players');
  assert.ok(KEY_SURFACES.includes('.onb-rename-card'), 'rename modal card is registered in KEY_SURFACES');
  assert.equal(envLegacy.onboard.modalOpen, false);

  // 4. welcome emits onboard.name; nameStatus rejected clears stored name; profile.cleared clears localStorage;
  // re-signing into the same account emits onboard.name; suffixed live rename keeps base name in storage.
  const sNet = memStorage();
  const envNet = makeMockEnv(sNet, '');
  const namesSeen = [];
  envNet.engine.events.addEventListener('onboard.name', (e) => namesSeen.push(e.detail));

  envNet.net.emit('welcome', { name: 'Calm Wolf 12' });
  assert.equal(namesSeen.at(-1)?.name, 'Calm Wolf 12');
  assert.equal(namesSeen.at(-1)?.source, 'server');

  envNet.net.emit('nameStatus', { rejected: 'blocked', name: 'Quiet Fox 42' });
  assert.equal(loadOnboardState(sNet).name, '', 'rejected name cleared from storage (guest tag not stored)');
  assert.equal(envNet.net.localName, null);
  assert.equal(namesSeen.at(-1)?.adjusted, 'rejected');

  envNet.net.emit('profile', { saved: true, name: 'Elena', look: { body: 'f08' } });
  assert.equal(envNet.onboard.state().name, 'Elena');
  envNet.net.emit('profile', { cleared: true, name: 'Bright Hawk 9' });
  const clearedMarker = JSON.parse(sNet.getItem(ONBOARD_KEY));
  assert.equal(clearedMarker.created, false, 'sign-out writes empty created:false marker with zero account data');
  assert.equal(clearedMarker.name, '');
  assert.equal(envNet.onboard.state().name, 'Bright Hawk 9');
  envNet.net.emit('profile', { saved: true, name: 'Elena', look: { body: 'f08' } });
  assert.equal(envNet.onboard.state().name, 'Elena', 're-signing in restores activeName and emits onboard.name');
  assert.equal(namesSeen.at(-1)?.name, 'Elena');

  envNet.onboard.rename('Alex');
  assert.deepEqual(envNet.sentNames, ['Alex']);
  envNet.net.emit('name', { ok: true, name: 'Alex 2', adjusted: 'suffixed' });
  assert.equal(loadOnboardState(sNet).name, 'Alex', 'suffixed live rename keeps base name in storage');
  assert.equal(envNet.onboard.state().name, 'Alex 2');

  // Suffixed welcome nameStatus also keeps base name as localName for future reconnects
  envNet.net.localName = 'Alex 2';
  envNet.net.emit('nameStatus', { adjusted: 'suffixed', name: 'Alex 3' });
  assert.equal(envNet.net.localName, 'Alex', 'suffixed nameStatus restores base name to net.localName');

  // Pending profile-sync rename fallback restores cleanly on { t: 'err', m: 'name' } and is cleared on manual rename
  const sErr = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Maya', tutorial: 'done', createdAt: 1 }),
  });
  const envErr = makeMockEnv(sErr, '');
  envErr.net.emit('profile', { saved: true, name: 'Maya', look: { body: 'f08' } });
  // Simulate manual rename + rate limit: manual rename must not clobber with stale fallback
  const sErr2 = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Samir', tutorial: 'done', createdAt: 1 }),
  });
  const envErr2 = makeMockEnv(sErr2, '');
  envErr2.onboard.rename('Samir');
  envErr2.net.emit('name', { ok: true, name: 'Samir' });
  envErr2.onboard.rename('Devon');
  envErr2.net.emit('err', { m: 'name', code: 'rate' });
  assert.equal(loadOnboardState(sErr2).name, 'Samir');
  envErr2.net.emit('name', { ok: false, code: 'blocked' });
  assert.equal(loadOnboardState(sErr2).name, 'Samir');
});

function makeMiniDom() {
  const mkClassList = (el) => ({
    _set: new Set(),
    add(...c) { for (const x of c) this._set.add(x); el.className = [...this._set].join(' '); },
    remove(...c) { for (const x of c) this._set.delete(x); el.className = [...this._set].join(' '); },
    toggle(c, f) { const on = f === undefined ? !this._set.has(c) : !!f; if (on) this._set.add(c); else this._set.delete(c); el.className = [...this._set].join(' '); return on; },
    contains(c) { return this._set.has(c); },
  });
  const mkEl = (tag = 'div') => {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      parentNode: null,
      hidden: false,
      value: '',
      textContent: '',
      dataset: {},
      style: { setProperty(k, v) { this[k] = v; } },
      set innerHTML(_v) { this.children = []; },
      get innerHTML() { return ''; },
      append(...nodes) { for (const n of nodes) if (n && typeof n === 'object') { n.parentNode = this; this.children.push(n); } },
      appendChild(n) { if (n && typeof n === 'object') { n.parentNode = this; this.children.push(n); } return n; },
      prepend(...nodes) { for (const n of [...nodes].reverse()) if (n && typeof n === 'object') { n.parentNode = this; this.children.unshift(n); } },
      insertBefore(n, ref) { n.parentNode = this; const i = this.children.indexOf(ref); if (i >= 0) this.children.splice(i, 0, n); else this.children.push(n); return n; },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'class') for (const c of String(v).split(/\s+/).filter(Boolean)) this.classList.add(c); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
      removeEventListener(t, fn) { const a = listeners.get(t); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
      dispatchEvent(ev) { for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev); },
      focus() {},
      blur() {},
      select() {},
      closest(sel) {
        const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
        let cur = this;
        while (cur) {
          if (parts.some((p) => cur.matches?.(p))) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      click() { this.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} }); },
      matches(sel) {
        if (sel.startsWith('.')) return this.classList.contains(sel.slice(1)) || this.className.split(/\s+/).includes(sel.slice(1));
        return this.tagName.toLowerCase() === sel.toLowerCase();
      },
      querySelector(sel) {
        for (const ch of this.children) {
          if (ch.matches?.(sel)) return ch;
          const deep = ch.querySelector?.(sel);
          if (deep) return deep;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const ch of this.children) {
          if (ch.matches?.(sel)) out.push(ch);
          if (ch.querySelectorAll) out.push(...ch.querySelectorAll(sel));
        }
        return out;
      },
    };
    el.classList = mkClassList(el);
    return el;
  };
  const winListeners = new Map();
  const doc = {
    activeElement: null,
    createElement: (tag) => mkEl(tag),
  };
  const isCap = (o) => (typeof o === 'boolean' ? o : !!o?.capture);
  const win = {
    addEventListener(t, fn, opts) { const k = `${t}:${isCap(opts)}`; if (!winListeners.has(k)) winListeners.set(k, []); winListeners.get(k).push({ fn, once: !!(opts && opts.once) }); },
    removeEventListener(t, fn, opts) { const k = `${t}:${isCap(opts)}`; const a = winListeners.get(k); if (a) { const i = a.findIndex((x) => x.fn === fn); if (i >= 0) a.splice(i, 1); } },
    dispatch(t, ev, cap = true) {
      const k = `${t}:${!!cap}`;
      for (const entry of [...(winListeners.get(k) || [])]) {
        if (entry.once) this.removeEventListener(t, entry.fn, !!cap);
        entry.fn(ev);
      }
    },
    dispatchEvent(ev) { if (ev?.type) { this.dispatch(ev.type, ev, true); this.dispatch(ev.type, ev, false); } return true; },
    matchMedia: () => ({ matches: false }),
  };
  const uiRoot = mkEl('div');
  const titleEl = mkEl('div'); titleEl.classList.add('ui-title');
  const body = mkEl('div'); body.classList.add('av-body');
  const foot = mkEl('div'); foot.classList.add('title-foot');
  const play = mkEl('button'); play.classList.add('title-start');
  const dice = mkEl('button'); dice.classList.add('av-dice');
  titleEl.append(body, foot);
  uiRoot.append(titleEl);
  const makeTitleCtx = (look) => ({
    root: titleEl, body, foot, play, dice, look, rowEls: {},
    changed() {}, start() {}, aboutModal: null, helpModal: null, syncTabs() {},
  });
  return { doc, win, uiRoot, mkEl, makeTitleCtx };
}

test('profile+welcome preserves pendingRenameFallback on rejection/err; migrated revertInvalidName & modal shortcuts work', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    for (const failEv of [
      () => ['name', { ok: false, code: 'blocked' }],
      () => ['err', { m: 'name', code: 'rate' }],
    ]) {
      const dom = makeMiniDom();
      globalThis.document = dom.doc;
      globalThis.window = dom.win;

      const s = memStorage({
        [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Maya', tutorial: 'done', createdAt: 1 }),
      });
      const netListeners = new Map();
      const sentNames = [];
      const net = {
        state: 'online', showOwnTag: false, localName: null, lookEdited: false,
        setLocalName(n) { this.localName = n; },
        setLookEdited(v) { this.lookEdited = !!v; },
        setName(n) { sentNames.push(n); return true; },
        on(t, fn) { if (!netListeners.has(t)) netListeners.set(t, []); netListeners.get(t).push(fn); },
        emit(t, p) { for (const fn of netListeners.get(t) || []) fn(p); },
      };
      const engine = {
        events: new EventTarget(), playing: false, net,
        getLook: () => ({ skin: 1, hair: 1, top: 1, bottom: 1, shoes: 1, hairStyle: 'short', hat: 'none', body: 'f08' }),
        setLook() {},
      };
      const api = {
        look: engine.getLook(),
        lookOptions: { skin: [1], hair: [1], top: [1], bottom: [1], shoes: [1], hat: ['none'] },
        commitLook() {},
      };
      const ui = { root: dom.uiRoot, showToast() {} };

      const onboard = installOnboard(engine, api, ui, dom.uiRoot, new URLSearchParams(''), { storage: s, look: api.look });
      api._onTitleBuild(dom.makeTitleCtx(api.look));
      // User edits name locally on the title screen BEFORE welcome arrives
      const nameInput = dom.uiRoot.querySelector('.onb-name-input');
      assert.ok(nameInput);
      nameInput.value = 'Samir';
      nameInput.dispatchEvent({ type: 'input' });
      assert.equal(loadOnboardState(s).name, 'Samir');

      // Exact link.js order: welcome with profile emits 'profile' FIRST, then 'welcome' SECOND
      const prof = { saved: true, name: 'Maya', look: { body: 'f08' } };
      net.emit('profile', prof);
      net.emit('welcome', { name: 'Maya', profile: prof });
      assert.deepEqual(sentNames, ['Samir']);

      // Server rejects rename (either via name{ok:false} or err{m:'name'}) -> MUST restore 'Maya'!
      const [evType, payload] = failEv();
      net.emit(evType, payload);
      assert.equal(loadOnboardState(s).name, 'Maya', `fallback restored on ${evType}`);
      assert.equal(net.localName, 'Maya', `net.localName restored on ${evType}`);

      // Also verify modal key guard: Ctrl+R passes browser default while stopping propagation; Control / Alt+W call preventDefault
      onboard.openRename('');
      const btn = dom.uiRoot.querySelector('.onb-rename-save');
      const runKey = (opts) => {
        let stopped = false, immStopped = false, prevented = false;
        dom.win.dispatch('keydown', {
          target: btn, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
          stopPropagation() { stopped = true; },
          stopImmediatePropagation() { immStopped = true; },
          preventDefault() { prevented = true; },
          ...opts,
        }, true);
        return { stopped, immStopped, prevented };
      };
      assert.deepEqual(runKey({ key: 'r', ctrlKey: true }), { stopped: true, immStopped: true, prevented: false });
      assert.deepEqual(runKey({ key: 'Control', ctrlKey: true }), { stopped: true, immStopped: true, prevented: true });
      assert.deepEqual(runKey({ key: 'w', altKey: true }), { stopped: true, immStopped: true, prevented: true });
      onboard.closeRename();
    }

    // Migrated pre-Wave-3 player (state.name === ''): invalid Customize input reverts cleanly so Play works
    const domMig = makeMiniDom();
    globalThis.document = domMig.doc;
    globalThis.window = domMig.win;
    const sMig = memStorage({ [LEGACY_LOOK_KEY]: JSON.stringify({ hairStyle: 'long' }) });
    const apiMig = {
      look: { skin: 1, hair: 1, top: 1, bottom: 1, shoes: 1, hairStyle: 'long', hat: 'none', body: 'f08' },
      lookOptions: { skin: [1], hair: [1], top: [1], bottom: [1], shoes: [1], hat: ['none'] },
      commitLook() {},
      onPlay() {},
    };
    const engMig = { events: new EventTarget(), playing: false, getLook: () => apiMig.look, setLook() {} };
    const onbMig = installOnboard(engMig, apiMig, { showToast() {} }, domMig.uiRoot, new URLSearchParams(''), { storage: sMig, look: apiMig.look });
    apiMig._onTitleBuild(domMig.makeTitleCtx(apiMig.look));
    assert.equal(onbMig.state().name, '');
    const inpMig = domMig.uiRoot.querySelector('.onb-name-input');
    inpMig.value = 'Admin';
    inpMig.dispatchEvent({ type: 'input' });
    onbMig.creator.revertInvalidName();
    assert.equal(inpMig.value, '', 'invalid Customize input reverts to empty for migrated player');
    assert.equal(apiMig._canStartTitle(), true, 'Play/Enter works after cancelling invalid Customize edit');

    // Verify 16 portrait tiles with unique 4x4 sprite positions, single Surprise me on title (no duplicate title dice),
    // rename modal dice styling preserved, and heroTitleCamera cleanup on Customize close, calm hand-back, and Play
    const cards = domMig.uiRoot.querySelectorAll('.onb-body-card');
    assert.equal(cards.length, 16, 'all 16 body portrait cards mounted');
    const positions = new Set(cards.map((c) => c.querySelector('.onb-body-thumb')?.style?.backgroundPosition));
    assert.equal(positions.size, 16, 'each of 16 bodies maps to a distinct 4x4 portrait cell');
    for (const c of cards) {
      assert.equal(
        c.querySelector('.onb-body-thumb')?.style?.backgroundImage,
        'url("real/people/portraits.webp")',
        'portrait thumb loads from stamped realAssetDirectory path',
      );
    }
    const titleRoot = domMig.uiRoot.querySelector('.ui-title');
    assert.equal(titleRoot.querySelector('.onb-name-dice'), null, 'no redundant second dice button in Step 1/Customize');
    assert.equal(titleRoot.querySelectorAll('.onb-surprise').length, 1, 'single Surprise me button in Step 1');
    onbMig.openRename('Pick another');
    assert.ok(domMig.uiRoot.querySelector('.onb-rename-card')?.querySelector('.onb-name-dice'), 'in-world rename modal keeps dice button');
    onbMig.closeRename();
    const onbCss = fs.readFileSync(new URL('./onboard.css', import.meta.url), 'utf8');
    assert.match(onbCss, /\.onb-name-dice\s*\{/, 'onboard.css styles .onb-name-dice for the rename modal');
    assert.match(onbCss, /\.onb-name-wrap\s*\{[^}]*gap:\s*6px/, 'onboard.css keeps gap between rename input and dice');
    assert.equal(onbCss.includes('.onb-chosen-meta'), false, 'no dead .onb-chosen-meta selector');
    assert.doesNotMatch(onbCss, /url\([^)]*portraits\.webp/i, 'onboard.css must not emit an uncatalogued Vite asset WebP');
    assert.equal(fs.existsSync(new URL('./portraits.webp', import.meta.url)), false, 'no stray src/onboard/portraits.webp');
    assert.equal(fs.existsSync(new URL('../../public/real/people/portraits.webp', import.meta.url)), true, 'portraits.webp lives under public/real/people/');
    const assetsCatalog = fs.readFileSync(new URL('../../ASSETS.md', import.meta.url), 'utf8');
    assert.match(assetsCatalog, /\|\s*public\/real\/people\/portraits\.webp\s*\|/, 'ASSETS.md catalogs public/real/people/portraits.webp');

    apiMig._onCustomizeToggle(true);
    assert.equal(typeof engMig.titleCamera, 'function', 'closer hero title camera attaches while customizing');
    assert.equal(Object.prototype.hasOwnProperty.call(engMig, 'titleCamera'), true);
    apiMig._onCustomizeToggle(false);
    assert.equal(Object.prototype.hasOwnProperty.call(engMig, 'titleCamera'), false, 'hero title camera detaches cleanly on Customize close');

    // Calm tour hand-back: if calm installs its tour camera before _onCustomizeToggle(false), detachHeroCam leaves it intact
    apiMig._onCustomizeToggle(true);
    const calmTourCam = () => {};
    engMig.titleCamera = calmTourCam;
    apiMig._onCustomizeToggle(false);
    assert.equal(engMig.titleCamera, calmTourCam, 'detachHeroCam does not delete calm tour camera');

    // Play cleanup: api.onPlay removes our own heroTitleCamera property cleanly
    apiMig.onPlay = apiMig.onPlay || (() => {});
    apiMig._onCustomizeToggle(true);
    assert.equal(Object.prototype.hasOwnProperty.call(engMig, 'titleCamera'), true);
    apiMig.onPlay(apiMig.look);
    assert.equal(Object.prototype.hasOwnProperty.call(engMig, 'titleCamera'), false, 'hero title camera detaches cleanly on Play');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('flag-off contract: src/main.js imports onboard lazily inside boot() only', () => {
  const mainSrc = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  const bootIdx = mainSrc.indexOf('async function boot()');
  const onboardIdx = mainSrc.indexOf("import('./onboard/index.js')");
  assert.ok(bootIdx >= 0 && onboardIdx > bootIdx, 'onboard dynamic import stays inside boot() after WebGL2 check');
});

test('tutorial step definitions cover desktop keys and phone touch controls, with broom on or off', () => {
  const full = buildTutorialSteps({ broomEnabled: true });
  assert.deepEqual(full.map((s) => s.id), [...STEP_IDS_BASE, ...STEP_IDS_BROOM]);
  for (const s of full) {
    assert.ok(s.desktopKeys.length >= 1, `${s.id} has desktop keys`);
    assert.ok(s.mobileControl.length >= 2, `${s.id} has mobile touch label`);
  }
  const noBroom = buildTutorialSteps({ broomEnabled: false });
  assert.deepEqual(noBroom.map((s) => s.id), [...STEP_IDS_BASE]);
});

test('tutorial state machine walks through all 7 steps in order, ignores teleports/hover-only, and hands off once done', () => {
  let finished = null;
  const seenSteps = [];
  const m = createTutorialMachine({
    broomEnabled: true,
    isMobile: false,
    advanceDelayS: 0,
    onChange(v) { if (v.step) seenSteps.push(v.step.id); },
    onFinish(res) { finished = res; },
  });

  const base = { x: 0, y: 0, z: 0, speed: 0, running: false, grounded: true, mode: 'walk', yaw: 0, pitch: 0.2, agl: 0, lastLookTime: 0 };
  m.step(0.016, base);
  assert.equal(m.view().step.id, 'walk');

  // Instant teleport (>8m) must NOT complete walk
  m.step(0.016, { ...base, x: 50, speed: 3.6 });
  assert.equal(m.view().step.id, 'walk');

  // Actual walking (>= 2.2m) completes walk -> camera
  for (let i = 1; i <= 5; i++) m.step(0.1, { ...base, x: 50 + i * 0.6, speed: 3.6 });
  assert.equal(m.view().step.id, 'camera');

  // Passive camera auto-follow (yaw drift without look input or camTurn) must NOT complete camera
  for (let i = 1; i <= 15; i++) m.step(0.033, { ...base, x: 53, yaw: i * 0.08, lastLookTime: 0, camTurn: 0 });
  assert.equal(m.view().step.id, 'camera', 'passive auto-follow yaw drift does not complete camera step');

  // Right-drag camera turn completes camera -> run
  m.step(0.1, { ...base, x: 53, yaw: 1.6, lastLookTime: 100, camTurn: 0 });
  assert.equal(m.view().step.id, 'run');

  // Walking slowly does NOT complete run
  m.step(0.2, { ...base, x: 54, yaw: 0.55, speed: 3.6, running: false, lastLookTime: 100 });
  assert.equal(m.view().step.id, 'run');

  // Running fast completes run -> jump
  for (let i = 1; i <= 5; i++) m.step(0.12, { ...base, x: 54 + i * 0.8, yaw: 0.55, speed: 7.2, running: true, lastLookTime: 100 });
  assert.equal(m.view().step.id, 'jump');

  // Jump (leave ground, brief airtime, land) completes jump -> broom-mount
  m.step(0.1, { ...base, x: 58, y: 0.8, grounded: false, yaw: 0.55 });
  m.step(0.1, { ...base, x: 58, y: 0.9, grounded: false, yaw: 0.55 });
  m.step(0.1, { ...base, x: 58, y: 0, grounded: true, yaw: 0.55 });
  assert.equal(m.view().step.id, 'broom-mount');

  // Mounting broom completes broom-mount -> broom-fly
  m.step(0.1, { ...base, x: 58, y: 1.75, grounded: false, mode: 'broom', agl: 1.75, yaw: 0.55 });
  assert.equal(m.view().step.id, 'broom-fly');

  // Motionless takeoff hover at 1.75 m does NOT prematurely complete broom-fly
  for (let i = 0; i < 10; i++) m.step(0.1, { ...base, x: 58, y: 1.75, grounded: false, mode: 'broom', agl: 1.75, yaw: 0.55 });
  assert.equal(m.view().step.id, 'broom-fly');

  // Dismounting early steps back to broom-mount so player is never stuck
  m.step(0.1, { ...base, x: 58, y: 0, grounded: true, mode: 'walk', agl: 0, yaw: 0.55 });
  assert.equal(m.view().step.id, 'broom-mount');

  // Re-mount and actually climb + fly forward -> broom-land
  m.step(0.1, { ...base, x: 58, y: 1.75, grounded: false, mode: 'broom', agl: 1.75, yaw: 0.55 });
  assert.equal(m.view().step.id, 'broom-fly');
  for (let i = 1; i <= 5; i++) m.step(0.1, { ...base, x: 58 + i * 1.2, y: 3.5, grounded: false, mode: 'broom', agl: 3.5, yaw: 0.55 });
  assert.equal(m.view().step.id, 'broom-land');

  // Dismount completes tutorial and emits done handoff
  m.step(0.1, { ...base, x: 64, y: 0, grounded: true, mode: 'walk', agl: 0, yaw: 0.55 });
  assert.equal(m.active, false);
  assert.equal(m.status, 'done');
  assert.deepEqual(finished, {
    status: 'done',
    completedSteps: ['walk', 'camera', 'run', 'jump', 'broom-mount', 'broom-fly', 'broom-land'],
  });
  assert.ok(seenSteps.includes('broom-fly'));
});

test('tutorial skip exits immediately and reports partial completed steps', () => {
  let finished = null;
  const m = createTutorialMachine({ broomEnabled: true, advanceDelayS: 0, onFinish(res) { finished = res; } });
  const base = { x: 0, y: 0, z: 0, speed: 3.6, running: false, grounded: true, mode: 'walk', yaw: 0, pitch: 0.2, agl: 0, lastLookTime: 0 };
  m.step(0.1, base);
  for (let i = 1; i <= 5; i++) m.step(0.1, { ...base, x: i * 0.6 });
  assert.equal(m.view().step.id, 'camera');
  m.skip();
  assert.equal(m.active, false);
  assert.equal(m.status, 'skipped');
  assert.deepEqual(finished, { status: 'skipped', completedSteps: ['walk'] });
  // Repeated skip is a safe no-op
  m.skip();
  assert.equal(m.status, 'skipped');
});

test('returning to title mid-tutorial disposes the active tutorial overlay cleanly', () => {
  const s = memStorage();
  const api = {
    look: { skin: 1, hair: 1, top: 1, bottom: 1, shoes: 1, hairStyle: 'long', hat: 'none', body: 'f08' },
    lookOptions: { skin: [1], hair: [1], top: [1], bottom: [1], shoes: [1], hat: ['none'] },
    onPlay() {},
  };
  const eng = { events: new EventTarget(), playing: false, getLook: () => api.look, setLook() {} };
  const ui = { showTitle() {}, showToast() {}, update() {} };
  const uiRoot = { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, querySelector: () => null };
  let disposed = 0;
  let started = 0;
  const onboard = installOnboard(eng, api, ui, uiRoot, new URLSearchParams(''), {
    storage: s,
    look: api.look,
    mountTutorial: () => ({
      start() { started++; },
      update() {},
      skip() {},
      dispose() { disposed++; },
    }),
  });
  let doneEvents = 0;
  onboard.onDone(() => { doneEvents++; });
  api.onPlay(api.look);
  assert.equal(started, 1);
  assert.ok(onboard.tutorial, 'tutorial mounted on first Play');
  ui.showTitle();
  assert.equal(disposed, 1, 'ui.showTitle disposes active tutorial');
  assert.equal(onboard.tutorial, null, 'tutorial reference cleared after disposal');
  assert.equal(onboard.done, false, 'onboard.done stays false after mid-tutorial title return');
  assert.equal(doneEvents, 0, 'onboard.done is not emitted on mid-tutorial title return');
  api.onPlay(api.look);
  assert.equal(started, 2, 'pressing Play again restarts pending tutorial cleanly');
  assert.ok(onboard.tutorial, 'tutorial re-mounted on second Play');
});

test('Step 1 portrait colours match 3D preview on initial pick, tile click, and Surprise me while preserving custom Step 2 / Customize colours', () => {
  // Every body defaultLook must stay strictly inside LOOK_OPTIONS
  for (const b of BODY_CATALOG) {
    assert.ok(b.defaultLook, `${b.id} has defaultLook`);
    for (const k of ['skin', 'hair', 'top', 'bottom', 'shoes']) {
      assert.ok(LOOK_OPTIONS[k].includes(b.defaultLook[k]), `${b.id}.defaultLook.${k} (${b.defaultLook[k]}) is in LOOK_OPTIONS.${k}`);
    }
  }

  // Fresh visit ensureInitialCharacter applies the picked body's portrait colours
  const sFresh = memStorage();
  const stFresh = loadOnboardState(sFresh);
  const lookFresh = { skin: LOOK_OPTIONS.skin[0], hair: LOOK_OPTIONS.hair[0], hairStyle: 'short', top: LOOK_OPTIONS.top[0], bottom: LOOK_OPTIONS.bottom[0], shoes: LOOK_OPTIONS.shoes[0], hat: 'none' };
  ensureInitialCharacter(stFresh, lookFresh, { storage: sFresh, lookOptions: LOOK_OPTIONS, rand: () => 5 / 16 });
  assert.equal(lookFresh.body, 'f12');
  assert.equal(lookFresh.top, BODY_BY_ID.f12.defaultLook.top, 'f12 Zip initial preview wears Charcoal matching portrait');
  assert.equal(lookFresh.skin, BODY_BY_ID.f12.defaultLook.skin);
  assert.equal(lookFresh.shoes, BODY_BY_ID.f12.defaultLook.shoes);

  // applyBodyDefaultLook respects restricted lookOptions
  const restricted = { top: 0x111111, skin: 0x222222 };
  applyBodyDefaultLook(restricted, 'f12', { top: [0x111111], skin: [BODY_BY_ID.f12.defaultLook.skin] });
  assert.equal(restricted.top, 0x111111, 'out-of-options colour is skipped');
  assert.equal(restricted.skin, BODY_BY_ID.f12.defaultLook.skin, 'in-options colour is applied');

  // Interactive DOM check: Step 1 click -> matches portrait; Step 1 Surprise me -> matches portrait;
  // Step 2 swatch edit -> preserves custom colour when swapping bodies; Customize -> preserves returning colours.
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const dom = makeMiniDom();
    globalThis.document = dom.doc;
    globalThis.window = dom.win;
    const s = memStorage();
    const look = { skin: LOOK_OPTIONS.skin[0], hair: LOOK_OPTIONS.hair[0], hairStyle: 'short', top: LOOK_OPTIONS.top[0], bottom: LOOK_OPTIONS.bottom[0], shoes: LOOK_OPTIONS.shoes[0], hat: 'none' };
    const api = { look, lookOptions: LOOK_OPTIONS, defaultLook: { ...look }, onPlay() {} };
    const eng = { events: new EventTarget(), playing: false, getLook: () => look, setLook(l) { Object.assign(look, l); } };
    const ui = { showTitle() {}, showToast() {} };
    const onb = installOnboard(eng, api, ui, dom.uiRoot, new URLSearchParams(''), { storage: s, look });

    // Mount title customiser context including a Step 2 swatch element
    const titleCtx = dom.makeTitleCtx(look);
    const swatchEl = dom.doc.createElement('button');
    swatchEl.classList.add('swatch');
    titleCtx.body.append(swatchEl);
    api._onTitleBuild(titleCtx);

    assert.equal(onb.creator.mode, 'step1');
    onb.creator.selectBody('f12');
    assert.equal(look.top, BODY_BY_ID.f12.defaultLook.top, 'clicking f12 on Step 1 applies f12 portrait top colour');
    onb.creator.selectBody('f01');
    assert.equal(look.top, BODY_BY_ID.f01.defaultLook.top, 'clicking f01 on Step 1 applies f01 portrait top colour');
    onb.creator.selectBody('f17');
    assert.equal(look.top, BODY_BY_ID.f17.defaultLook.top, 'clicking f17 on Step 1 applies f17 portrait top colour');

    // Step 1 Surprise me keeps preview synced with the newly chosen portrait
    const step1Surprise = titleCtx.root.querySelector('.onb-surprise');
    step1Surprise.dispatchEvent({ type: 'click' });
    assert.equal(look.top, BODY_BY_ID[look.body].defaultLook.top, 'Step 1 Surprise me matches selected portrait top colour');
    assert.equal(look.skin, BODY_BY_ID[look.body].defaultLook.skin, 'Step 1 Surprise me matches selected portrait skin colour');

    // Once the player edits a swatch in Step 2, swapping bodies on Step 1 preserves their custom colour
    onb.creator.setMode('step2');
    look.top = 0xd99b38;
    titleCtx.body.dispatchEvent({ type: 'click', target: swatchEl });
    onb.creator.setMode('step1');
    onb.creator.selectBody('f12');
    assert.equal(look.body, 'f12');
    assert.equal(look.top, 0xd99b38, 'custom Step 2 shirt colour is preserved when swapping bodies');

    // In Customize mode (returning player), swapping bodies never overwrites saved colours
    onb.creator.setMode('customize');
    look.top = 0xa63a2b;
    onb.creator.selectBody('m17');
    assert.equal(look.body, 'm17');
    assert.equal(look.top, 0xa63a2b, 'Customize mode preserves returning player colours');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('Level-Up banners (.mmo-banner and .lvlup) queue while tutorial is active and flush cleanly on onboard.done', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const dom = makeMiniDom();
    globalThis.document = dom.doc;
    globalThis.window = dom.win;

    // 1. MMO banner (.mmo-banner) inside uiRoot with .onb-tut-active
    dom.uiRoot.classList.add('onb-tut-active');
    const mmoLayer = dom.doc.createElement('div');
    mmoLayer.classList.add('mmo-layer');
    dom.uiRoot.append(mmoLayer);
    const banner = createBanner(mmoLayer);

    banner.show(2, '');
    assert.equal(banner.el.hidden, true, 'mmo-banner stays hidden while tutorial is active');
    banner.show(3, '');
    assert.equal(banner.el.hidden, true, 'multiple level-ups coalesce while queued');

    // Tutorial ends: cleanup removes .onb-tut-active, then controller dispatches unr:onboard-done
    dom.uiRoot.classList.remove('onb-tut-active');
    dom.win.dispatchEvent({ type: 'unr:onboard-done' });
    assert.equal(banner.el.hidden, false, 'queued mmo-banner flushes after tutorial completes');
    assert.equal(banner.el.querySelector('.mmo-banner-n').textContent, 'Level 3', 'flushed banner shows latest reached level');
    banner.hide();

    // hide() while queued cancels pending flush cleanly
    dom.uiRoot.classList.add('onb-tut-active');
    banner.show(4, '');
    assert.equal(banner.el.hidden, true);
    banner.hide();
    dom.uiRoot.classList.remove('onb-tut-active');
    dom.win.dispatchEvent({ type: 'unr:onboard-done' });
    assert.equal(banner.el.hidden, true, 'hidden banner does not flush after cancel');

    // 2. Non-MMO .lvlup banner queues during tutorial and flushes on onboard.done
    const fakeApi = { onboard: { tutorial: { active: true } } };
    const lv = createLevelUp(fakeApi);
    dom.uiRoot.append(...lv.els);
    dom.uiRoot.classList.add('onb-tut-active');
    lv.showLevelUp(2);
    assert.equal(lv.els[0].hidden, true, 'lvlup stays hidden while tutorial is active');
    fakeApi.onboard.tutorial.active = false;
    dom.uiRoot.classList.remove('onb-tut-active');
    dom.win.dispatchEvent({ type: 'unr:onboard-done' });
    assert.equal(lv.els[0].hidden, false, 'queued lvlup flushes after tutorial completes');
    assert.equal(lv.els[0].querySelector('.lvlup-n').textContent, 'Level 2');
    lv.hide();

    // 3. CSS places .xp-pop, .toast, .mmo-banner, and .lvlup below .onb-tut on desktop, portrait, and landscape
    const css = fs.readFileSync(new URL('./onboard.css', import.meta.url), 'utf8');
    assert.match(css, /\.onb-tut-active \.xp-pop/, 'onboard.css shifts .xp-pop clear of desktop tutorial card');
    assert.match(css, /\.onb-tut-active \.mmo-banner/, 'onboard.css shifts .mmo-banner clear of desktop tutorial card');
    assert.match(css, /\.onb-tut-active\.compact \.xp-pop[\s\S]*318px/, 'onboard.css shifts .xp-pop below portrait phone tutorial card');
    assert.match(css, /\.onb-tut-active\.compact \.mmo-banner[\s\S]*356px/, 'onboard.css shifts .mmo-banner below portrait phone tutorial card');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('Step 1 default name matches selected person gender, re-draws on Women/Men tab switch while untouched, and preserves typed names', () => {
  const womenSet = new Set(STARTER_NAMES_WOMEN);
  const menSet = new Set(STARTER_NAMES_MEN);

  // 1. ensureInitialCharacter pairs every female body with a women starter name and every male body with a men starter name
  for (let i = 0; i < BODY_CATALOG.length; i++) {
    const s = memStorage();
    const st = loadOnboardState(s);
    const lk = { hairStyle: 'short' };
    ensureInitialCharacter(st, lk, { storage: s, rand: () => i / BODY_CATALOG.length + 0.001 });
    const g = BODY_BY_ID[lk.body].g;
    if (g === 'f') assert.ok(womenSet.has(st.name), `${lk.body} (${g}) got women name, not ${st.name}`);
    else assert.ok(menSet.has(st.name), `${lk.body} (${g}) got men name, not ${st.name}`);
  }

  // 2. Pre-Play reload with a mismatched auto-saved starter name re-draws to fit the body, without overwriting custom names
  const sReload = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: false, name: 'Hannah', tutorial: 'pending', createdAt: 0 }),
  });
  const stReload = loadOnboardState(sReload);
  const lkReload = { body: 'm10', hairStyle: 'short' };
  ensureInitialCharacter(stReload, lkReload, { storage: sReload, rand: () => 0.25 });
  assert.ok(menSet.has(stReload.name), `mismatched pre-Play starter name re-drawn for m10 (got ${stReload.name})`);

  const sCustom = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: false, name: 'Zeynep', tutorial: 'pending', createdAt: 0 }),
  });
  const stCustom = loadOnboardState(sCustom);
  ensureInitialCharacter(stCustom, { body: 'm10', hairStyle: 'short' }, { storage: sCustom, rand: () => 0.25 });
  assert.equal(stCustom.name, 'Zeynep', 'non-starter custom name is never overwritten');

  // 2b. Direct-play (keepBody: true, no look.body yet) still matches gender via hairStyle fallback
  const stDirectM = loadOnboardState(memStorage());
  ensureInitialCharacter(stDirectM, { hairStyle: 'short' }, { storage: memStorage(), keepBody: true, rand: () => 0.1 });
  assert.ok(menSet.has(stDirectM.name), `keepBody short hairStyle gets men name (got ${stDirectM.name})`);
  const stDirectF = loadOnboardState(memStorage());
  ensureInitialCharacter(stDirectF, { hairStyle: 'ponytail' }, { storage: memStorage(), keepBody: true, rand: () => 0.1 });
  assert.ok(womenSet.has(stDirectF.name), `keepBody ponytail hairStyle gets women name (got ${stDirectF.name})`);

  // 2c. Returning player (created: true) keeps their existing chosen name untouched across updates
  const sReturning = memStorage({
    [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Elena', tutorial: 'done', createdAt: 1000 }),
  });
  const stReturning = loadOnboardState(sReturning);
  ensureInitialCharacter(stReturning, { body: 'm10', hairStyle: 'short' }, { storage: sReturning, rand: () => 0.25 });
  assert.equal(stReturning.name, 'Elena', 'existing created player name is untouched');

  // 3. Interactive Step 1 tab switches, same-tab clicks, typed name lock, Surprise me, and Customize mode
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const dom = makeMiniDom();
    globalThis.document = dom.doc;
    globalThis.window = dom.win;

    const s = memStorage();
    const look = { skin: LOOK_OPTIONS.skin[0], hair: LOOK_OPTIONS.hair[0], hairStyle: 'short', top: LOOK_OPTIONS.top[0], bottom: LOOK_OPTIONS.bottom[0], shoes: LOOK_OPTIONS.shoes[0], hat: 'none' };
    const api = { look, lookOptions: LOOK_OPTIONS, defaultLook: { ...look }, onPlay() {} };
    const eng = { events: new EventTarget(), playing: false, getLook: () => look, setLook(l) { Object.assign(look, l); } };
    const ui = { showTitle() {}, showToast() {} };
    const onb = installOnboard(eng, api, ui, dom.uiRoot, new URLSearchParams(''), { storage: s, look });

    const titleCtx = dom.makeTitleCtx(look);
    api._onTitleBuild(titleCtx);

    const nameInput = titleCtx.root.querySelector('.onb-name-input');
    const genderBtns = titleCtx.root.querySelectorAll('.onb-gender-btn');
    const womenBtn = genderBtns.find((b) => b.dataset.gender === 'f');
    const menBtn = genderBtns.find((b) => b.dataset.gender === 'm');
    const step1Surprise = titleCtx.root.querySelector('.onb-surprise');
    assert.ok(nameInput && womenBtn && menBtn && step1Surprise);

    // Initial name fits initial body's gender
    const initGender = BODY_BY_ID[look.body].g;
    assert.ok((initGender === 'f' ? womenSet : menSet).has(nameInput.value), `initial name ${nameInput.value} matches ${look.body}`);

    // Switch to Men -> men name; clicking Men again keeps same name (no churn); clicking another man keeps same name
    menBtn.click();
    assert.equal(BODY_BY_ID[look.body].g, 'm');
    assert.ok(menSet.has(nameInput.value), `Men tab drew men name (got ${nameInput.value})`);
    const menName1 = nameInput.value;
    menBtn.click();
    assert.equal(nameInput.value, menName1, 're-clicking active Men tab does not churn name');
    onb.creator.selectBody(MEN_BODIES[1].id);
    assert.equal(nameInput.value, menName1, 'picking another Man in the same tab keeps current name');

    // Switch to Women -> women name
    womenBtn.click();
    assert.equal(BODY_BY_ID[look.body].g, 'f');
    assert.ok(womenSet.has(nameInput.value), `Women tab drew women name (got ${nameInput.value})`);

    // Typing a custom name locks it across Women <-> Men switches and Step 1 -> Step 2 -> Step 1
    nameInput.value = 'Can Uzay';
    nameInput.dispatchEvent({ type: 'input' });
    menBtn.click();
    assert.equal(BODY_BY_ID[look.body].g, 'm');
    assert.equal(nameInput.value, 'Can Uzay', 'typed name preserved when switching to Men');
    womenBtn.click();
    assert.equal(BODY_BY_ID[look.body].g, 'f');
    assert.equal(nameInput.value, 'Can Uzay', 'typed name preserved when switching back to Women');
    onb.creator.setMode('step2');
    onb.creator.setMode('step1');
    menBtn.click();
    assert.equal(nameInput.value, 'Can Uzay', 'typed name still preserved after Step 2 back to Step 1');

    // Step 1 Surprise me matches body + name gender and re-enables tab re-draw
    for (let k = 0; k < 8; k++) {
      step1Surprise.click();
      const g = BODY_BY_ID[look.body].g;
      assert.ok((g === 'f' ? womenSet : menSet).has(nameInput.value), `Surprise me #${k}: ${nameInput.value} matches ${look.body}`);
    }
    const targetOtherBtn = BODY_BY_ID[look.body].g === 'f' ? menBtn : womenBtn;
    const expectedOtherPool = BODY_BY_ID[look.body].g === 'f' ? menSet : womenSet;
    targetOtherBtn.click();
    assert.ok(expectedOtherPool.has(nameInput.value), 'tab switch re-draws again after Surprise me');

    // Signed-in account profile restored while Step 1 is open must NEVER be overwritten on tab switch
    const domProf = makeMiniDom();
    globalThis.document = domProf.doc;
    globalThis.window = domProf.win;
    const sProf = memStorage();
    const profListeners = new Map();
    const profNet = {
      state: 'online', showOwnTag: false, localName: null, lookEdited: false,
      setLocalName(n) { this.localName = n; },
      setLookEdited(v) { this.lookEdited = !!v; },
      on(t, fn) { if (!profListeners.has(t)) profListeners.set(t, []); profListeners.get(t).push(fn); },
      emit(t, p) { for (const fn of profListeners.get(t) || []) fn(p); },
    };
    const lookProf = { skin: LOOK_OPTIONS.skin[0], hair: LOOK_OPTIONS.hair[0], hairStyle: 'short', top: LOOK_OPTIONS.top[0], bottom: LOOK_OPTIONS.bottom[0], shoes: LOOK_OPTIONS.shoes[0], hat: 'none' };
    const apiProf = { look: lookProf, lookOptions: LOOK_OPTIONS, defaultLook: { ...lookProf }, onPlay() {} };
    const engProf = { events: new EventTarget(), playing: false, net: profNet, getLook: () => lookProf, setLook(l) { Object.assign(lookProf, l); } };
    const onbProf = installOnboard(engProf, apiProf, { showTitle() {}, showToast() {} }, domProf.uiRoot, new URLSearchParams(''), { storage: sProf, look: lookProf });
    const profCtx = domProf.makeTitleCtx(lookProf);
    apiProf._onTitleBuild(profCtx);
    assert.equal(onbProf.creator.mode, 'step1');
    profNet.emit('profile', { saved: true, name: 'Elena', look: { body: 'f01' } });
    const profInput = profCtx.root.querySelector('.onb-name-input');
    const profMenBtn = profCtx.root.querySelectorAll('.onb-gender-btn').find((b) => b.dataset.gender === 'm');
    assert.equal(profInput.value, 'Elena');
    assert.equal(BODY_BY_ID[lookProf.body].g, 'f');
    profMenBtn.click();
    assert.equal(BODY_BY_ID[lookProf.body].g, 'm');
    assert.equal(profInput.value, 'Elena', 'restored signed-in account name is preserved on Step 1 tab switch');

    // Customize mode (returning player) NEVER overwrites name when switching gender tabs (even before typing)
    const domRet = makeMiniDom();
    globalThis.document = domRet.doc;
    globalThis.window = domRet.win;
    const sRet = memStorage({
      [ONBOARD_KEY]: JSON.stringify({ version: 1, created: true, name: 'Hannah', tutorial: 'done', createdAt: 1 }),
    });
    const lookRet = { skin: LOOK_OPTIONS.skin[0], hair: LOOK_OPTIONS.hair[0], hairStyle: 'long', top: LOOK_OPTIONS.top[0], bottom: LOOK_OPTIONS.bottom[0], shoes: LOOK_OPTIONS.shoes[0], hat: 'none', body: 'f01' };
    const apiRet = { look: lookRet, lookOptions: LOOK_OPTIONS, defaultLook: { ...lookRet }, onPlay() {} };
    const engRet = { events: new EventTarget(), playing: false, getLook: () => lookRet, setLook(l) { Object.assign(lookRet, l); } };
    const onbRet = installOnboard(engRet, apiRet, { showTitle() {}, showToast() {} }, domRet.uiRoot, new URLSearchParams(''), { storage: sRet, look: lookRet });
    const retCtx = domRet.makeTitleCtx(lookRet);
    apiRet._onTitleBuild(retCtx);
    const retInput = retCtx.root.querySelector('.onb-name-input');
    const retMenBtn = retCtx.root.querySelectorAll('.onb-gender-btn').find((b) => b.dataset.gender === 'm');
    assert.equal(onbRet.creator.mode, 'customize');
    retMenBtn.click();
    assert.equal(BODY_BY_ID[lookRet.body].g, 'm');
    assert.equal(retInput.value, 'Hannah', 'Customize mode never overwrites returning player name on tab switch');

    // In-world rename modal dice rolls names matching the player's current body gender
    onbRet.openRename('');
    const modalInput = domRet.uiRoot.querySelector('.onb-rename-card')?.querySelector('.onb-name-input');
    const modalDice = domRet.uiRoot.querySelector('.onb-rename-card')?.querySelector('.onb-name-dice');
    assert.ok(modalInput && modalDice);
    for (let k = 0; k < 5; k++) {
      modalDice.click();
      assert.ok(menSet.has(modalInput.value), `rename modal dice matches male body (got ${modalInput.value})`);
    }
    onbRet.closeRename();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('onboard.css hides the tutorial card while calm Menu, MMO windows, or chat typing are open', () => {
  const css = fs.readFileSync(new URL('./onboard.css', import.meta.url), 'utf8');
  const m = css.match(/(\.unr-ui\.onb\s+\.ui-hud\.has-modal\s+\.onb-tut[\s\S]*?)\{([\s\S]*?)\}/);
  assert.ok(m, 'expected .onb-tut overlay-hide rule block in onboard.css');
  const [, selectors, body] = m;
  for (const state of ['has-modal', 'has-dlg', 'yr-has-modal', 'calm-menu-open', 'mmo-has-win', 'chat-typing']) {
    assert.ok(selectors.includes(`.ui-hud.${state} .onb-tut`), `expected .ui-hud.${state} .onb-tut in hide rule`);
  }
  assert.match(body, /opacity:\s*0\s*;/);
  assert.match(body, /visibility:\s*hidden\s*;/);
  assert.match(body, /pointer-events:\s*none\s*;/);
});

test('migrateLook: legacy Adventurer / Hat / Broom scarf saves migrate cleanly to normal student look without errors', () => {
  const legacy = {
    skin: LOOK_OPTIONS.skin[2],
    hair: LOOK_OPTIONS.hair[1],
    hairStyle: 'long',
    top: LOOK_OPTIONS.top[3],
    bottom: LOOK_OPTIONS.bottom[1],
    shoes: LOOK_OPTIONS.shoes[2],
    hat: 'cap',
    style: 'adventurer',
    cls: 'sage',
    colorway: 4,
    saddle: 2,
    banner: 3,
    trim: 1,
    body: 'f08',
  };
  const { look, migrated } = migrateLook(legacy, { lookOptions: LOOK_OPTIONS, defaultLook: {} });
  assert.equal(migrated, true);
  assert.equal(look.style, 'student');
  assert.equal(look.colorway, 0);
  assert.equal(look.hat, 'none');
  assert.equal(look.saddle, -1);
  assert.equal(look.skin, LOOK_OPTIONS.skin[2]);
  assert.equal(look.top, LOOK_OPTIONS.top[3]);
  assert.equal(look.body, 'f08');
  assert.equal(look.banner, 3);
  assert.equal(look.trim, 1, 'kept Banner trim preserved');

  // Corrupt / null / weird inputs never throw
  assert.equal(migrateLook(null, { lookOptions: LOOK_OPTIONS }).look.style, 'student');
  assert.equal(migrateLook({ hat: 'beanie', saddle: 0, style: 'adventurer' }, { lookOptions: LOOK_OPTIONS }).look.hat, 'none');
  assert.equal(migrateLook({ outfit: 'unr' }, { lookOptions: LOOK_OPTIONS }).look.outfit, 'unr');
});

test('pickVisitorCharacter: randomizes Women/Men and normal palette with zero removed fields or localStorage writes', () => {
  const counts = { f: 0, m: 0 };
  const bodies = new Set();
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < 200; i++) {
    const look = { style: 'adventurer', hat: 'cap', saddle: 1, outfit: 'unr', banner: 2, trim: 1 };
    const res = pickVisitorCharacter(look, LOOK_OPTIONS, rand);
    counts[res.gender]++;
    bodies.add(res.body);
    assert.equal(look.style, 'student');
    assert.equal(look.hat, 'none');
    assert.equal(look.saddle, -1);
    assert.equal(look.colorway, 0);
    assert.equal(look.outfit, undefined);
    assert.equal(look.banner, -1);
    assert.equal(look.trim, 0);
    assert.ok(LOOK_OPTIONS.top.includes(look.top));
    assert.ok(LOOK_OPTIONS.bottom.includes(look.bottom));
    assert.ok(LOOK_OPTIONS.shoes.includes(look.shoes));
    assert.equal(BODY_BY_ID[look.body]?.g, res.gender);
  }
  assert.ok(counts.f > 60 && counts.m > 60, `both Women and Men picked (f=${counts.f}, m=${counts.m})`);
  assert.ok(bodies.size >= 14, `samples across shipped bodies (got ${bodies.size})`);
});

test('lookEditedPending persists across reload until cleared, and openSignupOn / hasUnrOutfit gate cleanly', () => {
  const s = memStorage();
  const st = loadOnboardState(s);
  markCreated(st, { name: 'Connor Tucker' }, s);
  st.lookEditedPending = true;
  saveOnboardState(st, s);
  assert.equal(loadOnboardState(s).lookEditedPending, true);
  st.lookEditedPending = false;
  saveOnboardState(st, s);
  assert.equal(loadOnboardState(s).lookEditedPending, false);

  // hasUnrOutfit checks server account flags
  assert.equal(hasUnrOutfit({ net: { auth: { account: null } } }), false);
  assert.equal(hasUnrOutfit({ net: { auth: { account: { pid: 'x' } } } }), false);
  assert.equal(hasUnrOutfit({ net: { auth: { account: { pid: 'x', unr: true } } } }), true);
  assert.equal(hasUnrOutfit({ net: { auth: { account: { pid: 'x', verified: true } } } }), true);

  // openSignupOn requires both build switch and server feature
  try {
    _setOpenSignupForTests(false);
    assert.equal(openSignupOn({ features: { openSignup: true } }), false);
    assert.equal(enrollLabel({ features: { openSignup: true } }), ENROLL_LABEL);
    _setOpenSignupForTests(true);
    assert.equal(openSignupOn({ features: {} }), false);
    assert.equal(openSignupOn({ features: { openSignup: true } }), true);
    assert.equal(enrollLabel({ features: { openSignup: true } }), OPEN_ENROLL_LABEL);
  } finally {
    _setOpenSignupForTests(false);
  }
});

test('WebSocket reconnect (resumed signed_in without isNew) during Step 1 or Step 2 never aborts character creation', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const dom = makeMiniDom();
    globalThis.document = dom.doc;
    globalThis.window = dom.win;

    const listeners = new Map();
    const look = { body: 'm05', skin: 0xd49c6e, hair: 0x2a1d14, top: 0x0f4c81, bottom: 0x2b394a, shoes: 0x2a292b, hat: 'none', style: 'student', saddle: -1 };
    const engine = {
      events: new EventTarget(),
      skin: 'real',
      playing: false,
      look,
      getLook: () => look,
      setLook(next) { Object.assign(look, next); },
      connectPresence() {},
      net: {
        url: 'ws://127.0.0.1:8623/ws',
        state: 'online',
        auth: { signedIn: false, hasToken: false, account: null, start() {}, code() {} },
        setVisitor() {},
        setLocalName() {},
        setName() { return true; },
        setLookEdited() {},
        on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      },
    };
    const emit = (ev, m) => { for (const fn of listeners.get(ev) || []) fn(m); };
    const api = { isMobile: false, look, lookOptions: LOOK_OPTIONS, defaultLook: { ...look }, onLookChange() {}, onPlay() {} };
    const ui = { showTitle() {}, showHUD() {}, showToast() {} };

    const storage = memStorage();
    const onb = installOnboard(engine, api, ui, dom.uiRoot, new URLSearchParams(''), { storage, look });
    const titleCtx = dom.makeTitleCtx(look);
    api._onTitleBuild(titleCtx);
    ui.showTitle();
    assert.equal(onb.creator.mode, 'welcome', 'starts on welcome screen');

    // Brand-new account signs up -> enters Step 1
    engine.net.auth.signedIn = true;
    emit('auth', { state: 'signed_in', isNew: true, token: 'tok1', account: { pid: 'p1', name: 'Keoni Kealoha' } });
    assert.equal(onb.creator.mode, 'step1', 'new sign-up enters Step 1');
    assert.equal(loadOnboardState(storage).created, false);

    // WebSocket reconnect resumes session (signed_in WITHOUT isNew: true) while player is still on Step 1
    emit('auth', { state: 'signed_in', account: { pid: 'p1', name: 'Keoni Kealoha' } });
    assert.equal(onb.creator.mode, 'step1', 'reconnect does not abort Step 1');
    assert.equal(loadOnboardState(storage).created, false);

    // Move to Step 2 and reconnect again -> still stays on Step 2
    onb.creator.setMode('step2');
    emit('auth', { state: 'signed_in', account: { pid: 'p1', name: 'Keoni Kealoha' } });
    assert.equal(onb.creator.mode, 'step2', 'reconnect does not abort Step 2');
    assert.equal(loadOnboardState(storage).created, false);

    // In-game Customize: unsaved look edits are never clobbered by a background reconnect `profile` frame
    engine.playing = true;
    engine.player = { x: 0, y: 0, z: 0, heading: 0 };
    engine.camera = { position: { x: 0, y: 0, z: 0, set() {} } };
    engine.follow = { fixed: null, inited: true };
    onb.openCustomize();
    onb.creator.selectBody('m12');
    look.top = 0x2f684e;
    emit('profile', { pid: 'p1', name: 'Alex Rivera', look: { body: 'f08', top: 0xa63a2b }, saved: true });
    assert.equal(look.body, 'm12', 'in-game Customize body edit survives reconnect profile');
    assert.equal(look.top, 0x2f684e, 'in-game Customize top edit survives reconnect profile');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('preview-clear hides remote players and local crowd during Welcome, Step 1, Step 2, returning Customize, and in-game Customize', () => {
  const dom = makeMiniDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  try {
    const look = { body: 'f08', skin: 0xd49c6e, hair: 0x2a1d14, top: 0x0f4c81, bottom: 0x2b394a, shoes: 0x2a292b, hat: 'none', style: 'student', saddle: -1 };
    const listeners = new Map();
    let remotesHidden = false;
    let crowdHidden = false;
    const engine = {
      isMobile: false,
      playing: false,
      events: new EventTarget(),
      player: { x: 0, y: 0, z: 0, heading: 0 },
      camera: { position: { x: 0, y: 0, z: 0, set() {} }, lookAt() {} },
      follow: { fixed: null, inited: true },
      ctx: { previewClear: false },
      scene: { __realCrowd: { setHidden(v) { crowdHidden = !!v; } } },
      connectPresence() {},
      setLook() {},
      net: {
        state: 'online',
        name: 'Visitor',
        url: 'wss://example.test/ws',
        features: { auth: true },
        auth: { signedIn: false, hasToken: false, account: null },
        setVisitor() {},
        setLocalName() {},
        setName() { return true; },
        setLookEdited() {},
        setRemotesHidden(v) { remotesHidden = !!v; },
        get remotesHidden() { return remotesHidden; },
        on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      },
    };
    const emit = (ev, m) => { for (const fn of listeners.get(ev) || []) fn(m); };
    const api = { isMobile: false, look, lookOptions: LOOK_OPTIONS, defaultLook: { ...look }, onLookChange() {}, onPlay() { engine.playing = true; } };
    const ui = { showTitle() {}, showHUD() {}, showToast() {} };

    dom.uiRoot.removeChild = () => {};
    const storage = memStorage();
    const onb = installOnboard(engine, api, ui, dom.uiRoot, new URLSearchParams(''), { storage, look });
    const titleCtx = dom.makeTitleCtx(look);
    api._onTitleBuild(titleCtx);

    // Welcome screen -> hidden
    ui.showTitle();
    assert.equal(remotesHidden, true, 'remotes hidden on Welcome');
    assert.equal(engine.ctx.previewClear, true, 'ctx.previewClear on Welcome');
    assert.equal(crowdHidden, true, 'local crowd hidden on Welcome');

    // New sign-up -> Step 1 & Step 2 -> hidden
    engine.net.auth.signedIn = true;
    emit('auth', { state: 'signed_in', isNew: true, token: 'tok', account: { pid: 'p1', name: 'Maya Chen' } });
    assert.equal(onb.creator.mode, 'step1');
    assert.equal(remotesHidden, true, 'remotes hidden on Step 1');
    onb.creator.setMode('step2');
    assert.equal(remotesHidden, true, 'remotes hidden on Step 2');

    // Start on campus -> immediately visible!
    api.onPlay(look);
    assert.equal(remotesHidden, false, 'remotes restored on Play');
    assert.equal(engine.ctx.previewClear, false, 'ctx.previewClear cleared on Play');
    assert.equal(crowdHidden, false, 'local crowd restored on Play');

    // Open in-game Customize -> hidden; Save & close -> restored!
    onb.openCustomize();
    assert.equal(remotesHidden, true, 'remotes hidden during in-game Customize');
    assert.equal(engine.ctx.previewClear, true, 'ctx.previewClear on during in-game Customize');
    assert.equal(crowdHidden, true, 'local crowd hidden during in-game Customize');
    onb.closeCustomize({ save: true });
    assert.equal(remotesHidden, false, 'remotes restored after closeCustomize');
    assert.equal(engine.ctx.previewClear, false, 'ctx.previewClear cleared after closeCustomize');
    assert.equal(crowdHidden, false, 'local crowd restored after closeCustomize');

    // Returning start screen -> aerial tour visible; opening start-screen Customize hides & closing restores!
    engine.playing = false;
    ui.showTitle();
    assert.equal(remotesHidden, false, 'returning start screen keeps campus remotes visible');
    api._onCustomizeToggle(true);
    assert.equal(remotesHidden, true, 'returning start-screen Customize hides remotes');
    api._onCustomizeToggle(false);
    assert.equal(remotesHidden, false, 'closing returning Customize restores remotes');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
