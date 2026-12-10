// PLAY_FIRST (docs/designs/play-first.md): the Welcome card, "Play now", the compact visitor tutorial (once per
// browser), onboard.done once, no replay after a later sign-up, the store field and the broom nudge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_OPTIONS } from '../avatar/index.js';
import {
  ONBOARD_KEY,
  loadOnboardState,
  saveOnboardState,
  markCreated,
  markTutorial,
  markVisitorTutorial,
  clearStoredProfile,
  updateStoredName,
} from './store.js';
import { _setOpenSignupForTests } from '../ui/social/student.js';
import { _setPlayFirstHealthForTests, probePlayFirst } from '../playfirst/flag.js';
import { installOnboard } from './controller.js';
import { buildTutorialSteps, createTutorialMachine, STEP_IDS_BASE, STEP_IDS_BROOM } from './tutorial.js';
import { mountTutorial } from './tutorial-ui.js';

function memStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

// A small DOM: classList reads and writes className (so h()-made elements keep their classes), append moves a node,
// replaceChildren exists.
function makeDom() {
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
      focused: 0,
      set innerHTML(_v) { this.children = []; },
      get innerHTML() { return ''; },
      get childElementCount() { return this.children.length; },
      get isConnected() { return true; },
      _adopt(n) { if (n.parentNode && n.parentNode !== this) n.parentNode._drop(n); else if (n.parentNode === this) this._drop(n); n.parentNode = this; },
      _drop(n) { const i = this.children.indexOf(n); if (i >= 0) this.children.splice(i, 1); },
      append(...nodes) { for (const n of nodes) if (n && typeof n === 'object') { this._adopt(n); this.children.push(n); } },
      appendChild(n) { this.append(n); return n; },
      removeChild(n) { this._drop(n); n.parentNode = null; return n; },
      prepend(...nodes) { for (const n of [...nodes].reverse()) if (n && typeof n === 'object') { this._adopt(n); this.children.unshift(n); } },
      insertBefore(n, ref) { this._adopt(n); const i = this.children.indexOf(ref); if (i >= 0) this.children.splice(i, 0, n); else this.children.push(n); return n; },
      replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...nodes); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
      removeEventListener(t, fn) { const a = listeners.get(t); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
      dispatchEvent(ev) { for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev); },
      focus() { this.focused++; },
      blur() {},
      select() {},
      click() { this.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} }); },
      closest() { return null; },
      matches(sel) { return sel.startsWith('.') ? this.classList.contains(sel.slice(1)) : this.tagName.toLowerCase() === sel.toLowerCase(); },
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
    const list = () => el.className.split(/\s+/).filter(Boolean);
    el.classList = {
      add(...c) { const s = new Set(list()); for (const x of c) s.add(x); el.className = [...s].join(' '); },
      remove(...c) { const s = new Set(list()); for (const x of c) s.delete(x); el.className = [...s].join(' '); },
      toggle(c, f) { const on = f === undefined ? !list().includes(c) : !!f; if (on) this.add(c); else this.remove(c); return on; },
      contains(c) { return list().includes(c); },
    };
    return el;
  };
  const winListeners = new Map();
  const doc = { activeElement: null, createElement: (tag) => mkEl(tag) };
  const win = {
    addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, []); winListeners.get(t).push(fn); },
    removeEventListener() {},
    dispatchEvent() { return true; },
    matchMedia: () => ({ matches: false }),
  };
  const uiRoot = mkEl('div');
  const titleEl = mkEl('div'); titleEl.classList.add('ui-title');
  const body = mkEl('div'); body.classList.add('av-body');
  const foot = mkEl('div'); foot.classList.add('title-foot');
  const play = mkEl('button'); play.classList.add('title-start');
  const dice = mkEl('button'); dice.classList.add('av-dice');
  foot.append(play);
  titleEl.append(body, foot);
  uiRoot.append(titleEl);
  const makeTitleCtx = (look) => ({
    root: titleEl, body, foot, play, dice, look, rowEls: {},
    changed() {}, start() {}, aboutModal: null, helpModal: null, syncTabs() {},
  });
  return { doc, win, uiRoot, mkEl, makeTitleCtx };
}

/** words a person sees on the Welcome card (eyebrow, title, line, buttons, notes), hidden elements left out */
function visibleWords(...roots) {
  const out = [];
  const walk = (el) => {
    if (!el || el.hidden) return;
    if (el.textContent) out.push(el.textContent);
    for (const c of el.children) walk(c);
  };
  for (const r of roots) walk(r);
  return out.join(' ').split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
}

function withGlobals(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  return async () => {
    try { await fn(); } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      _setPlayFirstHealthForTests(null);
      _setOpenSignupForTests(false);
    }
  };
}

function makeEnv({ storage = memStorage(), mobile = false, fly = true, features = null } = {}) {
  const dom = makeDom();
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
    start() { this.playing = true; },
    connectPresence() {},
    net: {
      url: 'wss://campus.test/ws',
      state: 'online',
      selfId: null,
      name: 'Visitor 7',
      features: features || { chat: false, pm: false, stream: false, auth: true },
      auth: { signedIn: false, hasToken: false, account: null, start() {}, code() {} },
      setVisitor(v) { this.visitor = v; },
      setLocalName() {},
      setName() { return true; },
      setLookEdited() {},
      on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
    },
  };
  const emit = (ev, m) => { for (const f of listeners.get(ev) || []) f(m); };
  const api = {
    isMobile: mobile, look, lookOptions: LOOK_OPTIONS, defaultLook: { ...look }, onLookChange() {},
    onPlay() { engine.start(); },
    ...(fly ? { fly: { getState: () => null } } : {}),
  };
  api.net = engine.net;
  const toasts = [];
  const ui = { showTitle() {}, showHUD() {}, showToast(m, o) { toasts.push({ m, o }); }, update() {} };
  const mounts = [];
  const mockMount = (opts) => {
    let active = true;
    const runner = {
      opts,
      started: false,
      start() { this.started = true; },
      update() {},
      skip(completedSteps = ['walk']) { if (!active) return; active = false; opts.onFinish({ status: 'skipped', completedSteps }); },
      finish(steps = ['walk', 'camera', ...STEP_IDS_BROOM]) { if (!active) return; active = false; opts.onFinish({ status: 'done', completedSteps: steps }); },
      dispose() { active = false; },
      get active() { return active; },
    };
    mounts.push(runner);
    return runner;
  };
  const onb = installOnboard(engine, api, ui, dom.uiRoot, new URLSearchParams(''), { storage, look, mountTutorial: mockMount });
  const titleCtx = dom.makeTitleCtx(look);
  api._onTitleBuild(titleCtx);
  ui.showTitle();
  const q = (sel) => dom.uiRoot.querySelector(sel);
  const card = {
    box: q('.onb-welcome-box'),
    foot: q('.onb-foot-welcome'),
    sub: q('.onb-welcome-sub'),
    perks: q('.onb-welcome-perks'),
    visNote: q('.onb-welcome-visnote'),
    signIn: q('.onb-btn-signin'),
    visitor: q('.onb-btn-visitor'),
    saveNote: () => q('.onb-welcome-savenote'),
  };
  const done = [];
  const ready = [];
  engine.events.addEventListener('onboard.done', (e) => done.push(e.detail));
  engine.events.addEventListener('onboard.ready', (e) => ready.push(e.detail));
  return { dom, engine, api, ui, onb, emit, toasts, mounts, card, done, ready, storage, titleCtx };
}

// ---------- Welcome card ----------

test('PLAY_FIRST off: today\'s Welcome card, labels and order unchanged', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: false, openSignup: true });
  _setOpenSignupForTests(true);
  const { onb, card } = makeEnv();
  assert.equal(onb.creator.mode, 'welcome');
  assert.deepEqual(card.foot.children.map((c) => c.textContent), ['Sign in with your UNR email', 'Explore as a visitor'],
    'today: label from the socket only (no welcome frame yet), Sign up first');
  assert.ok(card.signIn.classList.contains('btn-primary'));
  assert.ok(card.visitor.classList.contains('onb-btn-secondary'));
  assert.equal(card.visNote.hidden, false);
  assert.equal(card.saveNote(), null, 'no play-first note is even built');
  assert.match(card.sub.textContent, /^Sign in with your UNR email to create your student/);
}));

test('PLAY_FIRST on, /health known, socket not yet: Play now first, open sign-up label right at first paint', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const { card } = makeEnv();
  assert.deepEqual(card.foot.children.map((c) => c.textContent),
    ['Play now', 'Sign up / sign in', 'Sign up any time to save your progress.']);
  assert.ok(card.visitor.classList.contains('btn-primary') && card.visitor.classList.contains('btn-play'));
  assert.ok(!card.visitor.classList.contains('onb-btn-secondary'));
  assert.ok(card.signIn.classList.contains('onb-btn-secondary') && !card.signIn.classList.contains('btn-primary'));
  assert.ok(card.visitor.classList.contains('onb-btn-visitor') && card.signIn.classList.contains('onb-btn-signin'), 'own classes kept');
  assert.equal(card.sub.textContent, 'Walk the Quad, fly a broom and finish your first quest. No sign-up needed.');
  assert.equal(card.perks.hidden, true);
  assert.equal(card.visNote.hidden, true);
  const words = visibleWords(card.box, card.foot);
  assert.ok(!words.join(' ').includes('UNR email'), 'never the UNR-email label on an open-sign-up server');
  assert.equal(words.length, 35, `about 35 words (got ${words.length}: ${words.join(' ')})`);
}));

test('PLAY_FIRST on, closed sign-up (health, or no VITE_OPEN_SIGNUP build): "Sign in with your UNR email"', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: false });
  _setOpenSignupForTests(true);
  let env = makeEnv();
  assert.equal(env.card.signIn.textContent, 'Sign in with your UNR email');
  assert.equal(env.card.visitor.textContent, 'Play now');
  assert.equal(env.card.saveNote().textContent, 'Sign in any time to save your progress.', 'no "Sign up" where sign-up is closed');
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(false);
  env = makeEnv();
  assert.equal(env.card.signIn.textContent, 'Sign in with your UNR email', 'the build switch stays AND-ed in');
}));

test('PLAY_FIRST: the socket\'s welcome frame wins once it has spoken (features arrive, no flip on a normal load)', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const { engine, emit, card } = makeEnv();
  const before = card.foot.children.map((c) => c.textContent);
  engine.net.selfId = 12;
  engine.net.features = { chat: true, pm: false, stream: false, auth: true, openSignup: true, playFirst: true };
  emit('welcome', { name: 'Visitor 12' });
  emit('features', engine.net.features);
  assert.deepEqual(card.foot.children.map((c) => c.textContent), before, 'same card after the socket speaks');

  // a server that turns it off: the socket's word wins and today's card comes back whole
  engine.net.features = { chat: true, pm: false, stream: false, auth: true };
  emit('features', engine.net.features);
  assert.deepEqual(card.foot.children.filter((c) => !c.hidden).map((c) => c.textContent), ['Sign in with your UNR email', 'Explore as a visitor']);
  assert.ok(card.signIn.classList.contains('btn-primary'));
  assert.ok(card.visitor.classList.contains('onb-btn-secondary'));
  assert.equal(card.visNote.hidden, false);
  assert.equal(card.saveNote().hidden, true);
}));

test('PLAY_FIRST: /health unknown at first paint renders today\'s card, then re-renders when /health answers or features arrive', withGlobals(async () => {
  _setPlayFirstHealthForTests(null);
  _setOpenSignupForTests(true);
  const env = makeEnv();
  assert.equal(env.card.visitor.textContent, 'Explore as a visitor');
  await probePlayFirst({
    presenceUrl: 'wss://campus.test/ws',
    location: { host: 'campus.test', protocol: 'https:' },
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, playFirst: true, openSignup: true }) }),
  });
  assert.deepEqual(env.card.foot.children.map((c) => c.textContent).slice(0, 2), ['Play now', 'Sign up / sign in']);

  _setPlayFirstHealthForTests(null);
  const env2 = makeEnv();
  assert.equal(env2.card.visitor.textContent, 'Explore as a visitor');
  env2.engine.net.selfId = 3;
  env2.engine.net.features = { chat: true, pm: false, stream: false, auth: true, openSignup: true, playFirst: true };
  env2.emit('features', env2.engine.net.features);
  assert.deepEqual(env2.card.foot.children.map((c) => c.textContent).slice(0, 2), ['Play now', 'Sign up / sign in']);
}));

test('PLAY_FIRST: "Play now" takes the focus on desktop only', withGlobals(async () => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const desk = makeEnv();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(desk.card.visitor.focused, 1);
  const phone = makeEnv({ mobile: true });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(phone.card.visitor.focused, 0);
}));

// ---------- Play now -> the compact visitor tutorial ----------

test('PLAY_FIRST on: Play now starts the compact tutorial; onboard.done fires once, after it ends', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  env.card.visitor.click();
  assert.equal(env.onb.visitorSession, true);
  env.api.onPlay();
  assert.equal(env.mounts.length, 1);
  assert.equal(env.mounts[0].opts.compact, true, 'compact list for a visitor');
  assert.equal(env.mounts[0].started, true);
  assert.equal(env.ready.length, 1);
  assert.equal(env.ready[0].visitor, true);
  assert.equal(env.ready[0].tutorialActive, true);
  assert.equal(env.done.length, 0, 'no onboard.done while the tutorial runs');
  assert.equal(env.onb.active, true);
  assert.equal(env.onb.done, false);
  env.mounts[0].finish();
  env.mounts[0].finish();
  assert.equal(env.done.length, 1, 'onboard.done exactly once');
  assert.equal(env.done[0].reason, 'visitor');
  assert.equal(env.done[0].tutorial, 'done');
  assert.equal(env.onb.active, false);
  const saved = loadOnboardState(env.storage);
  assert.equal(saved.visitorTutorial, 'done');
  assert.equal(saved.created, false, 'a visitor stays not created');
  assert.equal(saved.tutorial, 'pending', 'the account tutorial is not touched');
}));

test('PLAY_FIRST on: skipping the visitor tutorial also fires onboard.done once and is remembered', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  env.card.visitor.click();
  env.api.onPlay();
  env.onb.skipTutorial();
  assert.equal(env.done.length, 1);
  assert.equal(env.done[0].tutorial, 'skipped');
  assert.equal(env.done[0].skipped, true);
  assert.equal(loadOnboardState(env.storage).visitorTutorial, 'skipped');
}));

test('PLAY_FIRST off: Play as a visitor is today\'s (no tutorial, onboard.done at once)', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: false });
  const env = makeEnv();
  env.card.visitor.click();
  env.api.onPlay();
  assert.equal(env.mounts.length, 0);
  assert.equal(env.ready[0].tutorialActive, false);
  assert.equal(env.done.length, 1);
  assert.deepEqual([env.done[0].reason, env.done[0].tutorial], ['visitor', 'off']);
  assert.equal(loadOnboardState(env.storage).visitorTutorial, undefined);
}));

test('PLAY_FIRST: once per browser; a returning visitor goes straight to play', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const storage = memStorage();
  const first = makeEnv({ storage });
  first.card.visitor.click();
  first.api.onPlay();
  first.mounts[0].finish();
  const again = makeEnv({ storage });
  assert.equal(again.onb.creator.mode, 'welcome', 'a visitor still gets the Welcome card');
  again.card.visitor.click();
  again.api.onPlay();
  assert.equal(again.mounts.length, 0);
  assert.equal(again.done.length, 1);
  assert.deepEqual([again.done[0].reason, again.done[0].tutorial], ['visitor', 'off']);
}));

test('PLAY_FIRST: a later sign-up does not replay the tutorial (Welcome sign-up, and mid-play sign-up)', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const storage = memStorage();
  const v = makeEnv({ storage });
  v.card.visitor.click();
  v.api.onPlay();
  v.mounts[0].finish();

  // later visit: sign up on the Welcome card -> the creator -> Start: no tutorial again
  const w = makeEnv({ storage });
  w.engine.net.auth.signedIn = true;
  w.emit('auth', { state: 'signed_in', isNew: true, token: 't', account: { pid: 'p1', name: 'Keoni Kealoha' } });
  assert.equal(w.onb.creator.mode, 'step1', 'a new account still gets the character creator');
  w.api.onPlay();
  assert.equal(w.mounts.length, 0, 'no tutorial for a browser whose visitor did it');
  assert.equal(w.done.length, 1);
  assert.equal(w.done[0].tutorial, 'prior');
  const saved = loadOnboardState(storage);
  assert.equal(saved.created, true);
  assert.equal(saved.tutorial, 'done');

  // mid-play sign-up after the visitor tutorial: the in-game creator, then no tutorial on the next visit
  const storage2 = memStorage();
  const m = makeEnv({ storage: storage2 });
  m.card.visitor.click();
  m.api.onPlay();
  m.mounts[0].skip();
  m.engine.net.auth.signedIn = true;
  m.emit('auth', { state: 'signed_in', isNew: true, token: 't', account: { pid: 'p2', name: 'Ana Lee' } });
  assert.equal(m.onb.modalOpen, true, 'the in-game creator opens (openCustomize firstCreate)');
  m.onb.closeCustomize({ save: true });
  const s2 = loadOnboardState(storage2);
  assert.equal(s2.created, true);
  assert.equal(s2.tutorial, 'skipped', 'the visitor\'s skip carries over: no tutorial on the next visit');
  const next = makeEnv({ storage: storage2 });
  next.api.onPlay();
  assert.equal(next.mounts.length, 0);
}));

test('PLAY_FIRST: signing up during the visitor tutorial closes the account tutorial too when it ends', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  env.card.visitor.click();
  env.api.onPlay();
  env.engine.net.auth.signedIn = true;
  env.emit('auth', { state: 'signed_in', isNew: true, token: 't', account: { pid: 'p3', name: 'Sam Ortiz' } });
  env.onb.closeCustomize({ save: true });
  assert.equal(loadOnboardState(env.storage).tutorial, 'pending', 'not yet: the tutorial is still running');
  env.mounts[0].finish();
  assert.equal(env.done.length, 1);
  const s = loadOnboardState(env.storage);
  assert.equal(s.tutorial, 'done');
  assert.equal(s.visitorTutorial, 'done');
}));

// ---------- the broom nudge ----------

test('PLAY_FIRST: a visitor who skipped and never flew gets one broom nudge 40 s into play', withGlobals(() => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  env.card.visitor.click();
  env.api.onPlay();
  env.engine.player = { mode: 'walk' };
  env.mounts[0].skip();
  for (let i = 0; i < 78; i++) env.ui.update(0.5); // 39 s of play
  assert.equal(env.toasts.length, 0);
  for (let i = 0; i < 60; i++) env.ui.update(0.5);
  assert.deepEqual(env.toasts, [{ m: 'Try your broom: press T', o: { onboarding: true } }]);

  const phone = makeEnv({ mobile: true });
  phone.card.visitor.click();
  phone.api.onPlay();
  phone.engine.player = { mode: 'walk' };
  phone.mounts[0].skip();
  for (let i = 0; i < 90; i++) phone.ui.update(0.5);
  assert.deepEqual(phone.toasts.map((t) => t.m), ['Try your broom: tap Broom']);

  // flew once, finished the tutorial, or no broom here: no nudge
  const rode = makeEnv();
  rode.card.visitor.click();
  rode.api.onPlay();
  rode.engine.player = { mode: 'broom' };
  rode.mounts[0].skip();
  rode.ui.update(0.5);
  rode.engine.player.mode = 'walk';
  for (let i = 0; i < 120; i++) rode.ui.update(0.5);
  assert.equal(rode.toasts.length, 0);
  const fin = makeEnv();
  fin.card.visitor.click();
  fin.api.onPlay();
  fin.engine.player = { mode: 'walk' };
  fin.mounts[0].finish();
  for (let i = 0; i < 120; i++) fin.ui.update(0.5);
  assert.equal(fin.toasts.length, 0);
  const noFly = makeEnv({ fly: false });
  noFly.card.visitor.click();
  noFly.api.onPlay();
  noFly.engine.player = { mode: 'walk' };
  noFly.mounts[0].skip();
  for (let i = 0; i < 120; i++) noFly.ui.update(0.5);
  assert.equal(noFly.toasts.length, 0);
}));

// ---------- the compact step list ----------

test('compact tutorial: walk, camera, broom (mount, fly, land); walk, camera without a broom; default unchanged', () => {
  assert.deepEqual(buildTutorialSteps({ compact: true }).map((s) => s.id), ['walk', 'camera', ...STEP_IDS_BROOM]);
  assert.deepEqual(buildTutorialSteps({ compact: true, broomEnabled: false }).map((s) => s.id), ['walk', 'camera']);
  assert.deepEqual(buildTutorialSteps().map((s) => s.id), [...STEP_IDS_BASE, ...STEP_IDS_BROOM]);
  assert.deepEqual(buildTutorialSteps({ broomEnabled: false }).map((s) => s.id), [...STEP_IDS_BASE]);

  // the machine follows the real list: after camera comes broom-mount, and the counter says 5
  let finished = null;
  const m = createTutorialMachine({ compact: true, advanceDelayS: 0, onFinish: (r) => { finished = r; } });
  assert.equal(m.view().total, 5);
  const base = { x: 0, y: 0, z: 0, speed: 0, running: false, grounded: true, mode: 'walk', yaw: 0, pitch: 0, agl: 0, lastLookTime: 0 };
  m.step(0.05, base);
  m.step(0.05, { ...base, x: 3, speed: 2 });
  assert.equal(m.view().step.id, 'camera');
  m.step(0.05, { ...base, x: 3, yaw: 0.5, lastLookTime: 1 });
  assert.equal(m.view().step.id, 'broom-mount');
  assert.equal(m.view().index, 2);
  m.step(0.05, { ...base, x: 3, mode: 'broom' });
  m.step(0.05, { ...base, x: 3, mode: 'broom', agl: 5, grounded: false });
  m.step(0.05, { ...base, x: 3, mode: 'walk' });
  assert.deepEqual(finished, { status: 'done', completedSteps: ['walk', 'camera', 'broom-mount', 'broom-fly', 'broom-land'] });
});

test('tutorial-ui compact: the step counter follows the real list (5 with a broom, 2 without)', withGlobals(() => {
  for (const [fly, total] of [[true, 5], [false, 2]]) {
    const dom = makeDom();
    globalThis.document = dom.doc;
    globalThis.window = dom.win;
    const tut = mountTutorial({
      engine: { playing: true },
      api: { isMobile: false, ...(fly ? { fly: { getState: () => null } } : {}) },
      ui: { showToast() {} },
      uiRoot: dom.uiRoot,
      compact: true,
      onFinish() {},
    });
    tut.start();
    assert.equal(dom.uiRoot.querySelector('.onb-tut-prog').textContent, `Step 1 of ${total}`);
    assert.equal(tut.view().total, total);
    tut.dispose();
  }
}));

// ---------- the store ----------

test('store: visitorTutorial round-trips, survives saves and sign-out, never touches the account fields', () => {
  const s = memStorage();
  const st = loadOnboardState(s);
  assert.equal(st.visitorTutorial, undefined);
  markVisitorTutorial(st, 'bogus', s);
  assert.equal(st.visitorTutorial, undefined);
  markVisitorTutorial(st, 'done', s);
  let back = loadOnboardState(s);
  assert.equal(back.visitorTutorial, 'done');
  assert.equal(back.created, false);
  assert.equal(back.tutorial, 'pending');
  updateStoredName(back, 'Visitor Seven', s);
  assert.equal(loadOnboardState(s).visitorTutorial, 'done', 'a later save keeps it');
  clearStoredProfile(back, '', s);
  assert.equal(loadOnboardState(s).visitorTutorial, 'done', 'a sign-out keeps the browser\'s own flag');

  // a real account: its payload has no visitorTutorial and its tutorial is its own
  const a = memStorage();
  const acct = loadOnboardState(a);
  markCreated(acct, { name: 'Sienna' }, a);
  markTutorial(acct, 'skipped', a);
  assert.deepEqual(Object.keys(JSON.parse(a.getItem(ONBOARD_KEY))).sort(), ['created', 'createdAt', 'name', 'quickStart', 'tutorial', 'version']);
  assert.equal(loadOnboardState(a).tutorial, 'skipped');

  // markCreated carries the visitor's status into a still-pending account tutorial, never over a finished one
  const c = memStorage();
  const cs = loadOnboardState(c);
  markVisitorTutorial(cs, 'skipped', c);
  markCreated(cs, { name: 'Ana Lee' }, c);
  assert.equal(loadOnboardState(c).tutorial, 'skipped');
  const d = memStorage();
  const ds = loadOnboardState(d);
  markTutorial(ds, 'done', d);
  markVisitorTutorial(ds, 'skipped', d);
  markCreated(ds, { name: 'Ana Lee' }, d);
  assert.equal(loadOnboardState(d).tutorial, 'done');

  // junk in storage is dropped, not choked on
  const j = memStorage({ [ONBOARD_KEY]: JSON.stringify({ version: 1, created: false, tutorial: 'pending', visitorTutorial: { x: 1 } }) });
  assert.equal(loadOnboardState(j).visitorTutorial, undefined);
  const st2 = loadOnboardState(j);
  saveOnboardState(st2, j);
  assert.equal(JSON.parse(j.getItem(ONBOARD_KEY)).visitorTutorial, undefined);
});
