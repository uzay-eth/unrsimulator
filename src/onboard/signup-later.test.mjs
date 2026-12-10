// "Enter it later" on the Welcome screen's sign-in dialog (docs/designs/signup-compact.md): the title dialog's onLater
// enters the game through the Welcome card's own play button (Play now with PLAY_FIRST, Explore as a visitor without),
// then one forced toast says where the code went. Driven through installOnboard with a DOM stand-in (the same stand-in as
// play-first.test.mjs), the real sign-in dialog, and a title whose start() calls api.onPlay as src/ui/title.js does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_OPTIONS } from '../avatar/index.js';
import { loadOnboardState } from './store.js';
import { _setOpenSignupForTests } from '../ui/social/student.js';
import { _setPlayFirstHealthForTests } from '../playfirst/flag.js';
import { installOnboard } from './controller.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import * as pending from '../ui/signup/pending.js';
import { codeSentToast } from '../ui/signup/codesent.js';

const TOAST = 'Code sent to me@example.com. Tap Sign up / sign in when you have it.';
const flush = () => new Promise((r) => setTimeout(r, 0));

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

function withGlobals(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  return async () => {
    try { await fn(); } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      _setPlayFirstHealthForTests(null);
      _setOpenSignupForTests(false);
      pending.clear();
    }
  };
}

/** a pending sign-up, as if its code had been asked for (on this dialog or the in-game one: they share the store) */
function codeAskedFor(email = 'me@example.com', ttlMs = 600000) {
  const n = Date.now();
  pending.set({ email, consent: { terms: TERMS_VERSION, age: true }, sentAt: n, resendAt: n + 60000, expiresAt: n + ttlMs });
}

function makeEnv({ storage = memStorage() } = {}) {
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
      features: { chat: false, pm: false, stream: false, auth: true },
      auth: { signedIn: false, hasToken: false, account: null, start() { return true; }, code() { return true; } },
      setVisitor(v) { this.visitor = v; },
      setLocalName() {},
      setName() { return true; },
      setLookEdited() {},
      on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
    },
  };
  const plays = [];
  const api = {
    isMobile: true, look, lookOptions: LOOK_OPTIONS, defaultLook: { ...look }, onLookChange() {},
    onPlay(l) { plays.push(l); engine.start(); },
    fly: { getState: () => null },
  };
  api.net = engine.net;
  const toasts = [];
  const ui = { showTitle() {}, showHUD() {}, showToast(m, o) { toasts.push({ m, o }); }, update() {} };
  const mounts = [];
  const mockMount = (opts) => {
    const runner = { opts, started: false, start() { this.started = true; }, update() {}, dispose() {}, active: true };
    mounts.push(runner);
    return runner;
  };
  const onb = installOnboard(engine, api, ui, dom.uiRoot, new URLSearchParams(''), { storage, look, mountTutorial: mockMount });
  const titleCtx = dom.makeTitleCtx(look);
  // as src/ui/title.js: start() runs once, past the onboarding guard, and calls the (wrapped) api.onPlay
  let started = false;
  titleCtx.start = () => {
    if (started) return;
    if (api._canStartTitle && !api._canStartTitle()) return;
    started = true;
    api.onPlay({ ...look });
  };
  api._onTitleBuild(titleCtx);
  ui.showTitle();
  const q = (sel) => dom.uiRoot.querySelector(sel);
  const ready = [];
  const done = [];
  engine.events.addEventListener('onboard.ready', (e) => ready.push(e.detail));
  engine.events.addEventListener('onboard.done', (e) => done.push(e.detail));
  const env = {
    dom, engine, api, ui, onb, toasts, mounts, plays, ready, done, storage, q,
    get signIn() { return q('.onb-btn-signin'); },
    get visitor() { return q('.onb-btn-visitor'); },
    get dialog() { return q('.modal-signin'); },
    get later() { return q('.si-code-later'); },
    /** the Welcome card's sign-up button, the title dialog on its code step (a code is pending) */
    async openOnCode() { env.signIn.click(); await flush(); },
  };
  return env;
}

for (const playFirst of [true, false]) {
  const second = playFirst ? 'Play now' : 'Explore as a visitor';
  test(`PLAY_FIRST ${playFirst ? 'on' : 'off'}: "Enter it later" enters the game through "${second}", one forced toast, and nothing on a second call`, withGlobals(async () => {
    _setPlayFirstHealthForTests({ playFirst, openSignup: true });
    _setOpenSignupForTests(true);
    const env = makeEnv();
    assert.equal(env.onb.creator.mode, 'welcome');
    assert.equal(env.visitor.textContent, second);
    codeAskedFor();
    await env.openOnCode();
    assert.equal(env.dialog.hidden, false);
    assert.equal(env.later.hidden, false);
    assert.equal(env.later.textContent, 'Enter it later');

    env.later.click();
    assert.equal(env.dialog.hidden, true);
    assert.equal(env.plays.length, 1, 'the game was entered once');
    assert.equal(env.engine.playing, true);
    assert.equal(env.onb.visitorSession, true, 'as a visitor, as the Welcome card\'s play button does');
    assert.equal(env.engine.net.visitor, true);
    assert.equal(env.ready.length, 1);
    assert.equal(env.ready[0].visitor, true);
    assert.equal(env.ready[0].tutorialActive, playFirst);
    assert.equal(env.mounts.length, playFirst ? 1 : 0, playFirst ? 'the compact visitor tutorial runs' : 'no tutorial');
    if (playFirst) assert.equal(env.mounts[0].opts.compact, true);
    assert.equal(env.done.length, playFirst ? 0 : 1);
    assert.deepEqual(env.toasts, [{ m: TOAST, o: { force: true } }], 'one toast, forced past the tutorial gate');
    assert.equal(env.toasts[0].m, codeSentToast('me@example.com'), 'the same line the dialog shows');
    assert.equal(pending.get(Date.now()).email, 'me@example.com', 'the pending sign-up is kept');
    assert.equal(loadOnboardState(env.storage).created, false, 'still a visitor');

    // a second press (the dialog opened again by any route): nothing more
    await env.openOnCode();
    assert.equal(env.dialog.hidden, false);
    env.later.click();
    assert.equal(env.plays.length, 1, 'never enters the game twice');
    assert.equal(env.ready.length, 1);
    assert.equal(env.mounts.length, playFirst ? 1 : 0);
    assert.equal(env.toasts.length, 1, 'never toasts twice');
  }));
}

test('"Enter it later" with no pending address (the code died meanwhile): the game is entered, no toast', withGlobals(async () => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  codeAskedFor('me@example.com');
  await env.openOnCode();
  assert.equal(env.later.hidden, false);
  pending.clear(); // no clock in this test: the pending sign-up is simply gone by the time the button is pressed
  env.later.click();
  assert.equal(env.plays.length, 1);
  assert.deepEqual(env.toasts, []);
}));

test('"Enter it later" off the Welcome card or once signed in does nothing: no game, no toast, no throw', withGlobals(async () => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  codeAskedFor();
  await env.openOnCode();
  // the card moved on while the dialog was open (e.g. Step 1 of a new account)
  env.onb.creator.setMode('step1');
  env.later.click();
  assert.equal(env.dialog.hidden, true, 'the dialog still closes');
  assert.equal(env.plays.length, 0);
  assert.equal(env.onb.visitorSession, false);
  assert.equal(env.onb.creator.mode, 'step1');
  assert.deepEqual(env.toasts, []);

  // back on the Welcome card, but this page is signed in now
  env.onb.creator.setMode('welcome');
  env.engine.net.auth.signedIn = true;
  await env.openOnCode();
  env.later.click();
  assert.equal(env.plays.length, 0);
  assert.equal(env.onb.visitorSession, false);
  assert.deepEqual(env.toasts, []);
}));

test('the X and the scrim on the title dialog only close: no game, no toast', withGlobals(async () => {
  _setPlayFirstHealthForTests({ playFirst: true, openSignup: true });
  _setOpenSignupForTests(true);
  const env = makeEnv();
  codeAskedFor();
  await env.openOnCode();
  env.dialog.querySelector('.icon-btn').click();
  assert.equal(env.dialog.hidden, true);
  await env.openOnCode();
  env.dialog.querySelector('.modal-scrim').click();
  assert.equal(env.dialog.hidden, true);
  assert.equal(env.plays.length, 0);
  assert.equal(env.onb.creator.mode, 'welcome');
  assert.deepEqual(env.toasts, [], 'the title dialog has no host toast of its own');
  assert.ok(pending.get(Date.now()));
}));
