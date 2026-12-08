// Item 7: the Esc menu's Collection entry, the hunt's one way in now the Bag is ECON's one grid (no Finds tab). With
// ECON on (VITE_ECON=1 and the server's ECON active) and a treasure hunt on, Collection stands in the windows grid where
// the empty Inventory placeholder was, with an icon and no key, and opens the hunt's own window (src/ui/hud.js
// openHuntBag: Things, Sets, Looks, Standing). No hunt: no entry (never greyed). ECON off: main's menu exactly.
// The real src/mmo/index.js menu runs here on a stand-in DOM (as src/mmo/theme-removal.test.mjs does); a loader gives
// src/'s modules an import.meta.env (Vite's build switches), which node does not have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

globalThis.__TEST_ENV = { VITE_MENU_ESC: '1', VITE_ECON: '1' };
register(
  'data:text/javascript,' +
    encodeURIComponent(
      "export async function load(url, ctx, next) {" +
      " if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };" +
      " const r = await next(url, ctx);" +
      " if (url.startsWith('file:') && url.includes('/src/') && /\\.m?js$/.test(url) && r.source) return { ...r, source: String(r.source).replace(/import\\.meta\\.env/g, 'globalThis.__TEST_ENV'), shortCircuit: true };" +
      " return r; }",
    ),
);

function makeFakeDom() {
  const makeText = (t) => ({ nodeType: 3, parentNode: null, _t: String(t), get textContent() { return this._t; }, set textContent(v) { this._t = String(v); } });
  const matchSimple = (el, tok) => {
    if (!el || el.nodeType !== 1) return false;
    if (tok.startsWith('.')) return el.classList.contains(tok.slice(1));
    const m = tok.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (m) return el.getAttribute(m[1]) === m[2] || el[m[1]] === m[2] || el.dataset[m[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())] === m[2];
    return el.tagName === tok.toUpperCase();
  };
  const matchCompound = (el, part) => {
    const toks = part.match(/\[[^\]]+\]|\.[A-Za-z0-9_-]+|[A-Za-z0-9_-]+/g) || [];
    return toks.length > 0 && toks.every((t) => matchSimple(el, t));
  };
  const matchesOne = (el, sel) => {
    const parts = sel.trim().split(/\s+/);
    if (!matchCompound(el, parts.at(-1))) return false;
    let idx = parts.length - 2;
    let p = el.parentNode;
    while (idx >= 0 && p) {
      if (matchCompound(p, parts[idx])) idx--;
      p = p.parentNode;
    }
    return idx < 0;
  };
  const matches = (el, sel) => sel.split(',').some((s) => matchesOne(el, s));
  const walk = (root, fn) => {
    for (const c of root.childNodes) {
      if (c && c.nodeType === 1) {
        if (fn(c) === true) return true;
        if (walk(c, fn) === true) return true;
      }
    }
    return false;
  };
  const makeEl = (tag) => {
    const cls = new Set();
    const attrs = {};
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      parentNode: null,
      hidden: false,
      disabled: false,
      checked: false,
      type: '',
      title: '',
      _text: '',
      _html: '',
      dataset: {},
      style: {},
      childNodes: [],
      get children() { return el.childNodes.filter((c) => c && c.nodeType === 1); },
      get parentElement() { return el.parentNode; },
      get firstChild() { return el.childNodes[0] || null; },
      getContext: () => ({
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
        save() {}, restore() {}, translate() {}, scale() {},
      }),
      get isConnected() { return true; },
      get textContent() { return el.childNodes.length ? el.childNodes.map((c) => c?.textContent || '').join('') : el._text; },
      set textContent(v) { el.childNodes.length = 0; el._text = String(v ?? ''); },
      get innerHTML() { return el._html; },
      set innerHTML(v) { el.childNodes.length = 0; el._html = String(v ?? ''); },
      classList: {
        add: (...a) => a.forEach((x) => String(x).split(/\s+/).filter(Boolean).forEach((k) => cls.add(k))),
        remove: (...a) => a.forEach((x) => cls.delete(x)),
        contains: (k) => cls.has(k),
        toggle: (k, on) => { const next = on === undefined ? !cls.has(k) : !!on; if (next) cls.add(k); else cls.delete(k); return next; },
      },
      get className() { return [...cls].join(' '); },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((k) => cls.add(k)); },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => { delete attrs[k]; },
      append: (...nodes) => {
        for (const n of nodes) {
          if (n == null) continue;
          const node = typeof n === 'string' ? makeText(n) : n;
          if (node.parentNode) node.remove?.();
          node.parentNode = el;
          el.childNodes.push(node);
        }
      },
      appendChild: (n) => { el.append(n); return n; },
      insertBefore: (n, ref) => {
        if (n.parentNode) n.remove?.();
        n.parentNode = el;
        const i = ref ? el.childNodes.indexOf(ref) : -1;
        if (i >= 0) el.childNodes.splice(i, 0, n); else el.childNodes.push(n);
        return n;
      },
      replaceChildren: (...nodes) => { el.childNodes.length = 0; el.append(...nodes); },
      remove: () => {
        const p = el.parentNode;
        if (!p) return;
        const i = p.childNodes.indexOf(el);
        if (i >= 0) p.childNodes.splice(i, 1);
        el.parentNode = null;
      },
      addEventListener: (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener: (t, fn) => { listeners.get(t)?.delete(fn); },
      dispatchEvent: (ev) => { for (const fn of listeners.get(ev.type) || []) fn(ev); return true; },
      click: () => { for (const fn of listeners.get('click') || []) fn({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} }); },
      focus: () => {},
      matches: (sel) => matches(el, sel),
      closest: (sel) => { let cur = el; while (cur) { if (cur.nodeType === 1 && matches(cur, sel)) return cur; cur = cur.parentNode; } return null; },
      querySelector: (sel) => { let found = null; walk(el, (c) => { if (matches(c, sel)) { found = c; return true; } }); return found; },
      querySelectorAll: (sel) => { const res = []; walk(el, (c) => { if (matches(c, sel)) res.push(c); }); return res; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    };
    return el;
  };
  const body = makeEl('body');
  const docListeners = new Map();
  return {
    body,
    documentElement: makeEl('html'),
    createElement: makeEl,
    createTextNode: makeText,
    addEventListener: (t, fn) => { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(fn); },
    removeEventListener: (t, fn) => { docListeners.get(t)?.delete(fn); },
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };
}

async function boot() {
  const doc = makeFakeDom();
  const store = new Map();
  Object.assign(globalThis, {
    document: doc,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    addEventListener() {}, removeEventListener() {}, innerWidth: 1440, innerHeight: 900,
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    MutationObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  globalThis.window = { addEventListener() {}, removeEventListener() {}, innerWidth: 1440, innerHeight: 900, matchMedia: globalThis.matchMedia };
  const { installMmo } = await import('../mmo/index.js');
  const root = doc.createElement('div'); root.className = 'unr-ui';
  const hudEl = doc.createElement('div'); hudEl.className = 'hud';
  const tools = doc.createElement('div'); tools.className = 'hud-tools';
  hudEl.append(tools); root.append(hudEl); doc.body.append(root);
  const calls = [];
  const hud = { el: hudEl, isVisible: false, closeAll() {}, update() {}, openMap() {}, openBanner() {}, openHuntBag: (...a) => calls.push(a) };
  const engine = {
    events: new EventTarget(), net: null,
    progress: { level: 3, xp: 40, xpToNext: 120, next: 120, found: new Set(), discovered: new Set(), places: [], on() {} },
    world: { places: [], buildings: [] }, player: { x: 0, y: 0, z: 0, heading: 0, mode: 'walk' }, npcs: { talkables: () => [] },
    quality: 'high', settings: { clickToMove: true, classicCamera: false, targetSelect: true },
    renderer: { domElement: doc.createElement('canvas') }, camera: null, playing: true, step() {},
  };
  const api = { progress: engine.progress, places: [], setSetting() {}, econ: { active: true }, hunt: { on: true, bag: () => null, on: () => () => {} } };
  api.hunt.on = true;
  const mmo = installMmo(engine, api, { hud, update() {}, showToast() {} });
  const menu = () => {
    mmo._.stack.closeAll();
    mmo._.openSystem();
    const grid = doc.querySelector('.mmo-sysgrid');
    return { grid, items: grid.children.map((b) => b.dataset.item), entry: (id) => grid.children.find((b) => b.dataset.item === id) };
  };
  return { doc, api, mmo, calls, menu };
}

test('ECON and a hunt on: Collection (an icon, no key) where the Inventory placeholder was; it opens the hunt\'s window', async () => {
  const t = await boot();
  try {
    const m = t.menu();
    assert.deepEqual(m.items, ['character', 'bag', 'quests', 'map', 'collection']);
    const c = m.entry('collection');
    assert.equal(c.querySelector('.mmo-syslbl').textContent, 'Collection');
    assert.match(c.innerHTML, /<svg/, 'an icon like the other entries');
    assert.equal(c.querySelector('kbd'), null, 'no key');
    assert.equal(c.disabled, false);
    assert.equal(c.classList.contains('is-off'), false);
    c.click();
    assert.equal(t.calls.length, 1, 'ui.hud.openHuntBag, the window the old Finds tab reached');
    assert.deepEqual(t.mmo._.stack.ids(), [], 'the menu closes first');
  } finally { t.mmo.dispose?.(); }
});

test('no hunt (off, or ended): no Collection entry, not even greyed; the Bag entry as before', async () => {
  const t = await boot();
  try {
    t.api.hunt = null;
    const m = t.menu();
    assert.deepEqual(m.items, ['character', 'bag', 'quests', 'map']);
    assert.equal(t.doc.querySelector('[data-item="collection"]'), null);
    // the hunt starts: the next opening has it
    t.api.hunt = { on: true };
    assert.ok(t.menu().entry('collection'));
  } finally { t.mmo.dispose?.(); }
});

test('ECON off (the build without VITE_ECON, or the server\'s ECON not active): main\'s menu exactly, no Collection', async () => {
  const t = await boot();
  try {
    t.api.econ = { active: false };
    let m = t.menu();
    assert.deepEqual(m.items, ['character', 'bag', 'quests', 'map', 'inventory']);
    assert.equal(m.entry('inventory').disabled, true, 'main\'s Inventory placeholder');
    t.api.econ = { active: true };
    globalThis.__TEST_ENV.VITE_ECON = undefined;
    m = t.menu();
    assert.deepEqual(m.items, ['character', 'bag', 'quests', 'map', 'inventory']);
    assert.equal(t.doc.querySelector('[data-item="collection"]'), null);
  } finally { globalThis.__TEST_ENV.VITE_ECON = '1'; t.mmo.dispose?.(); }
});
