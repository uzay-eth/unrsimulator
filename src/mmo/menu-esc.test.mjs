// Unit tests for Wave 3 MENU lane (VITE_MENU_ESC=1) + Wave 3C removal of 1–4 action bar & number-key actions:
// Esc menu model, slim LV/XP strip only (zero 1–4 bar/toggle/slots), Esc one-layer-at-a-time,
// YEAR character-sheet seam, Help/About copy without 1–4, and switch-off parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MENU_ESC_ENV,
  xpStripModel,
  escMenuItems,
  buildEscSystemRow,
  escMenuHelpRows,
  normalizeYearSheetData,
  fillCharacterSlot,
  patchHelpModalForMenuEsc,
  patchAboutModalForMenuEsc,
  patchLevelChipTitle,
} from './menu-esc.js';
import { GITHUB_REPO_URL } from '../../shared/links.js';
import { createActionBar } from './action-bar.js';
import { createWindowStack } from './stack.js';
import { fillHelp } from '../ui/help.js';
import { controlsRows } from '../ui/modal.js';

// Minimal DOM stub for driving fillCharacterSlot, createActionBar, and fillHelp in Node without jsdom
function fakeDoc() {
  const matchSimple = (node, tok) => {
    if (!node || typeof node !== 'object' || !node.tagName) return false;
    if (tok.startsWith('.')) return node.classList?.contains(tok.slice(1));
    const attrM = tok.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (attrM) {
      const k = attrM[1];
      if (k.startsWith('data-')) {
        const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        return node.dataset?.[dk] === attrM[2] || node.getAttribute?.(k) === attrM[2];
      }
      return node.getAttribute?.(k) === attrM[2];
    }
    return node.tagName === tok.toUpperCase();
  };
  const matchesChain = (node, parts, idx) => {
    if (!matchSimple(node, parts[idx])) return false;
    if (idx === 0) return true;
    let p = node.parentNode;
    while (p) {
      if (matchesChain(p, parts, idx - 1)) return true;
      p = p.parentNode;
    }
    return false;
  };
  const makeText = (t) => ({ nodeType: 3, parentNode: null, _text: String(t), get textContent() { return this._text; }, set textContent(v) { this._text = String(v); } });
  const makeEl = (tag) => {
    const cls = new Set();
    const attrs = {};
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      parentNode: null,
      hidden: false,
      title: '',
      _text: '',
      innerHTML: '',
      dataset: {},
      style: {},
      childNodes: [],
      offsetWidth: 44,
      scrollHeight: 0,
      clientHeight: 0,
      scrollTop: 0,
      get children() { return el.childNodes.filter((c) => c && c.nodeType === 1); },
      get nextSibling() {
        const sibs = el.parentNode?.childNodes || [];
        const i = sibs.indexOf(el);
        return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
      },
      get textContent() {
        if (!el.childNodes.length) return el._text;
        return el.childNodes.map((c) => (typeof c === 'string' ? c : (c?.textContent || ''))).join('');
      },
      set textContent(v) { el.childNodes.length = 0; el._text = String(v ?? ''); },
      classList: {
        add: (...c) => c.forEach((x) => String(x).split(/\s+/).filter(Boolean).forEach((k) => cls.add(k))),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        contains: (c) => cls.has(c),
        toggle: (c, on) => { const next = on === undefined ? !cls.has(c) : !!on; if (next) cls.add(c); else cls.delete(c); return next; },
      },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((k) => cls.add(k)); },
      get className() { return [...cls].join(' '); },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      append: (...nodes) => {
        for (const n of nodes) {
          if (n == null) continue;
          const node = typeof n === 'string' ? makeText(n) : n;
          node.parentNode = el;
          el.childNodes.push(node);
        }
      },
      remove() {
        const p = el.parentNode;
        if (!p) return;
        const i = p.childNodes.indexOf(el);
        if (i >= 0) p.childNodes.splice(i, 1);
        el.parentNode = null;
      },
      insertBefore(node, ref) {
        if (!node) return node;
        if (node.parentNode) {
          const prev = node.parentNode.childNodes;
          const oi = prev.indexOf(node);
          if (oi >= 0) prev.splice(oi, 1);
        }
        node.parentNode = el;
        const i = ref ? el.childNodes.indexOf(ref) : -1;
        if (i >= 0) el.childNodes.splice(i, 0, node);
        else el.childNodes.push(node);
        return node;
      },
      replaceChildren: (...nodes) => {
        for (const c of el.childNodes) if (c && typeof c === 'object') c.parentNode = null;
        el.childNodes.length = 0;
        el._text = '';
        el.append(...nodes);
      },
      addEventListener: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      click() { for (const fn of listeners.get('click') || []) fn({ target: el, preventDefault() {}, stopPropagation() {} }); },
      blur() {},
      closest(sel) {
        const parts = sel.trim().split(/\s+/);
        let cur = el;
        while (cur) {
          if (matchesChain(cur, parts, parts.length - 1)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelectorAll(sel) {
        const parts = sel.trim().split(/\s+/);
        const found = [];
        const walk = (node) => {
          for (const c of node.childNodes || []) {
            if (c && c.nodeType === 1) {
              if (matchesChain(c, parts, parts.length - 1)) found.push(c);
              walk(c);
            }
          }
        };
        walk(el);
        return found;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    };
    return el;
  };
  return {
    createElement: makeEl,
    createTextNode: makeText,
    documentElement: { classList: { contains: () => false } },
    querySelector: () => null,
  };
}

// ---------- switch default ----------
test('VITE_MENU_ESC switch is off by default', () => {
  assert.equal(MENU_ESC_ENV, false);
});

// ---------- Esc menu items & Help rows (no 1–4 action bar) ----------
test('Esc menu houses Character, Bag, Quests, Map, empty Inventory placeholder, and System items cleanly', () => {
  const full = escMenuItems({ hasBag: true, hasMap: true, hasAllTools: true });
  assert.deepEqual(
    full.map((x) => x.id),
    ['resume', 'character', 'bag', 'quests', 'map', 'inventory', 'options', 'blocked', 'help', 'tools', 'source', 'leave'],
  );
  const srcItem = full.find((x) => x.id === 'source');
  assert.equal(srcItem.label, 'Source code (GitHub)');
  assert.equal(srcItem.group, 'system');
  assert.equal(srcItem.href, GITHUB_REPO_URL);
  const wins = full.filter((x) => x.group === 'windows');
  assert.deepEqual(wins.map((x) => [x.id, x.key || null, x.enabled, !!x.placeholder, x.slot || null]), [
    ['character', 'C', true, false, null],
    ['bag', 'I', true, false, null],
    ['quests', 'J', true, false, null],
    ['map', 'M', true, false, null],
    ['inventory', null, false, true, 'econ-inventory'],
  ]);
  const noHunt = escMenuItems({ hasBag: false, hasMap: true, hasAllTools: false });
  assert.equal(noHunt.find((x) => x.id === 'bag').enabled, false);
  assert.equal(noHunt.find((x) => x.id === 'inventory').placeholder, true);
  assert.equal(noHunt.some((x) => x.id === 'tools'), false);
  assert.equal(noHunt.find((x) => x.id === 'source')?.href, GITHUB_REPO_URL);
});

test('Esc menu Help rows omit 1–4 action bar and document direct keys & touch paths (T broom, P photo, G emotes, F snow)', () => {
  const deskRows = escMenuHelpRows({ mobile: false, broom: true, snow: true, photo: true, pm: false });
  const desk = Object.fromEntries(deskRows);
  assert.match(desk.Esc, /one open layer/i);
  assert.match(desk['C / I / J / M'], /Character, Bag, Quests or Map/);
  assert.equal(desk.T, 'Broom on or off');
  assert.equal(desk.P, 'Photo mode');
  assert.equal(desk.F, 'Aim and throw a snowball');
  assert.equal(desk.G, 'Emotes and quick phrases');
  for (const [k, v] of deskRows) {
    assert.doesNotMatch(`${k} ${v}`, /action bar|1\s*[–-]\s*4|quick slot/i, `desktop Help must not mention 1–4: ${k} -> ${v}`);
  }
  const phoneRows = escMenuHelpRows({ mobile: true, broom: true, snow: true, photo: true, pm: false, calm: true, mmo: true });
  assert.equal(phoneRows[0][0], 'Menu button');
  const phoneMap = Object.fromEntries(phoneRows);
  assert.equal(phoneMap['Photo mode'], 'Menu, then All tools, then Photo mode');
  assert.equal(phoneMap['Emote button'], 'Emotes and quick phrases');
  assert.match(phoneMap['Broom button'], /Hop on or off/);
  for (const [k, v] of phoneRows) {
    assert.doesNotMatch(k, /^Esc$|^1|^C \/|Click/i, 'phone Help has no desktop key row: ' + k);
    assert.doesNotMatch(`${k} ${v}`, /action bar|1\s*[–-]\s*4|quick slot/i, `phone Help must not mention 1–4: ${k} -> ${v}`);
  }
});

// ---------- Esc one-layer-at-a-time stack ----------
test('Esc opens menu only when nothing else handled or blocked it, and unwinds subwindows one layer at a time', () => {
  const log = [];
  let opened = 0;
  const s = createWindowStack({ openSystem: () => { opened++; s.open('system', () => log.push('close:system')); } });
  assert.equal(s.escape({ handled: true }), 'none');
  assert.equal(s.escape({ blocked: true }), 'none');
  assert.equal(opened, 0);
  assert.equal(s.escape({ handled: false, blocked: false }), 'opened');
  assert.deepEqual(s.ids(), ['system']);
  s.open('character', () => log.push('close:character'));
  assert.deepEqual(s.ids(), ['system', 'character']);
  assert.equal(s.escape(), 'closed');
  assert.deepEqual(s.ids(), ['system']);
  assert.equal(s.escape(), 'closed');
  assert.deepEqual(s.ids(), []);
  assert.deepEqual(log, ['close:character', 'close:system']);
});

// ---------- YEAR Character sheet seam ----------
test('YEAR character sheet slot: hidden when empty, renders plain data or custom renderer, isolates errors and cleans up', () => {
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc();
  try {
    const h = (tag, cls, txt) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (txt != null) e.textContent = txt;
      return e;
    };
    const bar = (v, m, cls = '') => { const b = h('div', 'mmo-bar ' + cls); b.append(h('i')); return b; };
    const row = (l, v) => { const r = h('div', 'mmo-kv'); r.append(h('span', '', l), h('strong', '', String(v))); return r; };

    const c0 = h('section', 'mmo-char-slot');
    const r0 = fillCharacterSlot(c0, { api: {}, sections: [], h, bar, row });
    assert.equal(r0.hasContent, false);
    assert.equal(c0.hidden, true);
    assert.equal(c0.childNodes.length, 0);

    const c1 = h('section', 'mmo-char-slot');
    const r1 = fillCharacterSlot(c1, {
      api: {
        characterSheetSlot: {
          getData: () => ({
            standing: 'Freshman',
            college: 'College of Engineering',
            department: 'Computer Science & Engineering',
            credits: 15,
            creditsToNext: 30,
            nextStanding: 'Sophomore',
            note: 'Declare your department at Level 5.',
          }),
        },
      },
      h, bar, row,
    });
    assert.equal(r1.hasContent, true);
    assert.equal(c1.hidden, false);
    const sheet = c1.childNodes[0];
    assert.ok(sheet.classList.contains('mmo-year-sheet'));
    const textOf = (n) => (n.textContent || '') + (n.childNodes || []).map(textOf).join(' ');
    const txt = textOf(sheet);
    assert.match(txt, /Freshman/);
    assert.match(txt, /College of Engineering/);
    assert.match(txt, /Computer Science & Engineering/);
    assert.match(txt, /15 \/ 30/);
    assert.match(txt, /15 credits to Sophomore/);

    const norm = normalizeYearSheetData({ standing: 'Freshman', credits: 6, creditsToNext: 30 });
    assert.deepEqual(norm, { standing: 'Freshman', college: null, department: null, credits: 6, creditsToNext: 30, nextStanding: null, note: null });
    assert.equal(normalizeYearSheetData({}), null);

    const events = [];
    const c2 = h('section', 'mmo-char-slot');
    const r2 = fillCharacterSlot(c2, {
      api: {
        characterSheetSlot: (el) => {
          el.append(h('div', 'custom-year', 'From YEAR'));
          return () => events.push('clean-api');
        },
      },
      sections: [
        { id: 'late', order: 20, render: (el) => { el.append(h('div', '', 'Second')); return () => events.push('clean-late'); } },
        { id: 'broken', order: 15, render: () => { throw new Error('boom'); } },
        { id: 'early', order: 5, render: (el) => { el.append(h('div', '', 'First')); return () => events.push('clean-early'); } },
      ],
      h, bar, row,
    });
    assert.equal(r2.hasContent, true);
    assert.equal(c2.childNodes.length, 3);
    assert.equal(c2.childNodes[1].dataset.section, 'early');
    assert.equal(c2.childNodes[2].dataset.section, 'late');
    r2.cleanup();
    assert.deepEqual(events, ['clean-api', 'clean-early', 'clean-late']);

    let renderCalls = 0;
    const yearRender = (el) => { renderCalls++; el.append(h('div', 'yr-acad-slot', 'Freshman · CSE')); };
    const c3 = h('section', 'mmo-char-slot');
    const r3 = fillCharacterSlot(c3, {
      api: { characterSheetSlot: { getData: () => ({ standing: 'Freshman' }), render: yearRender } },
      sections: [{ id: 'year-academics', order: 10, render: yearRender }],
      h, bar, row,
    });
    assert.equal(r3.hasContent, true);
    assert.equal(renderCalls, 1);
    assert.equal(c3.childNodes.length, 1);
    assert.equal(c3.childNodes[0].dataset.section, 'year-academics');
  } finally {
    globalThis.document = prevDoc;
  }
});

// ---------- Live Help modal (H), About short list, and level chip patching ----------
test('patchHelpModalForMenuEsc removes 1–4 / quick-slots rows and aligns real fillHelp output (desktop & mobile) with Esc menu & slim Level bar', () => {
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc();
  try {
    const h = (tag, cls, txt) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (txt != null) e.textContent = txt;
      return e;
    };
    for (const mobile of [false, true]) {
      const uiRoot = h('div', 'unr-ui calm');
      const modal = h('div', 'modal modal-help');
      const body = h('div', 'modal-body');
      modal.append(body);
      uiRoot.append(modal);
      const api = {
        world: true, isMobile: mobile, snow: {}, fly: {}, mmo: {},
        net: { features: { chat: true, pm: true, stream: true } },
      };
      const view = fillHelp(body, api);
      view.refresh();
      const f = { mobile, snow: true, broom: true, photo: true, mmo: true, calm: true, chat: true, pm: true, chatPanel: true };
      // First call patches; second call is a pure 0-mutation no-op (prevents MutationObserver loops)
      assert.equal(patchHelpModalForMenuEsc(modal, f, h), true);
      assert.equal(patchHelpModalForMenuEsc(modal, f, h), false);

      const kbTxt = modal.querySelector('.hp-g-kb').textContent;
      assert.doesNotMatch(kbTxt, /1 2 3|1 2 3 4|Quick slots|Action bar|1 broom|1 snowball|2 wave|3 broom/i);
      assert.match(kbTxt, /Broom on or off/);
      assert.match(kbTxt, /Emotes and quick phrases/);
      assert.match(kbTxt, /CharacterLevel, record, and Change look & banner/);
      assert.match(kbTxt, /opens the Esc menu/);

      const touchTxt = modal.querySelector('.hp-g-touch').textContent;
      assert.doesNotMatch(touchTxt, /Action bar|1\s*[–-]\s*4/i);
      assert.match(touchTxt, /The Esc menu/);
      assert.match(touchTxt, /Menu › Quests lists them all/);

      const screenTxt = modal.querySelector('[data-pane="screen"]').textContent;
      assert.match(screenTxt, /Level bar/);
      assert.match(screenTxt, /slim level and XP strip/i);
      assert.doesNotMatch(screenTxt, /Action bar|1\s*[–-]\s*4|Map and System buttons|1 snowball|3 broom/i);

      const levelsTxt = modal.querySelector('[data-pane="levels"]').textContent;
      assert.match(levelsTxt, /Esc menu and Character window/);
      assert.doesNotMatch(levelsTxt, /Character sheet in Menu/);
    }

    // About modal short list (desktop & phone) has zero 1–4 / action bar rows
    for (const mobile of [false, true]) {
      const about = h('div', 'modal modal-about');
      const dl = h('dl');
      const f = { mobile, snow: true, broom: true, photo: true, mmo: true, calm: true };
      for (const [k, v] of controlsRows(mobile, f)) {
        const dt = h('dt'); dt.append(h('kbd', null, k)); dl.append(dt, h('dd', null, v));
      }
      about.append(dl);
      assert.equal(patchAboutModalForMenuEsc(about), true);
      assert.equal(patchAboutModalForMenuEsc(about), false);
      const aboutTxt = about.textContent;
      assert.doesNotMatch(aboutTxt, /Action bar|1\s*[–-]\s*4/i);
      if (!mobile) {
        assert.match(aboutTxt, /Close one layer, or open the Esc menu/);
        assert.doesNotMatch(aboutTxt, /Character sheet/);
      } else {
        assert.match(aboutTxt, /Menu, then All tools, then Photo mode/);
      }
    }

    const hudEl = h('div', 'ui-hud');
    const chip = h('button', 'chip-level');
    chip.title = 'Level 2, 10 of 60 XP. Character sheet (C)';
    hudEl.append(chip);
    assert.equal(patchLevelChipTitle(hudEl), true);
    assert.equal(chip.title, 'Level 2, 10 of 60 XP. Character (C)');
    assert.equal(patchLevelChipTitle(hudEl), false);
  } finally {
    globalThis.document = prevDoc;
  }
});

// ---------- createActionBar renders ONLY the slim LV/XP strip ----------
test('createActionBar renders only the slim LV/XP strip (zero 1–4 slots or hide/restore toggle) and opens Character on click', () => {
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc();
  try {
    let charOpened = 0;
    const progress = { level: 3, xp: 45.7, xpToNext: 120 };
    const bar = createActionBar({
      progress,
      onOpenCharacter: () => { charOpened++; },
    });
    assert.equal(bar.isHidden(), false);
    assert.ok(bar.el.classList.contains('mmo-bottom') && bar.el.classList.contains('mmo-abar'));
    // Zero 1–4 slots, zero hide/restore toggles
    assert.equal(bar.el.querySelectorAll('.mmo-slot').length, 0);
    assert.equal(bar.el.querySelector('.mmo-abar-slots'), null);
    assert.equal(bar.el.querySelector('.mmo-abar-toggle'), null);
    assert.equal(bar.el.querySelector('.mmo-abar-restore'), null);
    assert.equal(bar.slot(0), false);
    assert.equal(bar.setHidden(true), false);
    // Always-visible slim Level + XP strip renders live level/XP and opens Character on click
    const xpStrip = bar.el.querySelector('.mmo-xpstrip');
    assert.ok(xpStrip && !xpStrip.hidden);
    assert.equal(xpStrip.querySelector('.mmo-xpstrip-lv strong').textContent, '3');
    assert.equal(xpStrip.querySelector('.mmo-xpstrip-val').textContent, '45 / 120');
    assert.equal(xpStrip.querySelector('.mmo-xpstrip-track i').style.width, '37.5%');
    xpStrip.click();
    assert.equal(charOpened, 1);

    progress.level = 4;
    progress.xp = 10;
    progress.xpToNext = 160;
    bar.refresh();
    assert.equal(xpStrip.querySelector('.mmo-xpstrip-lv strong').textContent, '4');
    assert.equal(xpStrip.querySelector('.mmo-xpstrip-val').textContent, '10 / 160');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('xpStripModel normalizes edge inputs cleanly', () => {
  assert.deepEqual(xpStripModel(null), {
    level: 1, xp: 0, xpToNext: 60, pct: 0, valText: '0 / 60', ariaLabel: 'Level 1, 0 of 60 XP. Open Character',
  });
  assert.deepEqual(xpStripModel({ level: 5.9, xp: 180, xpToNext: 120 }), {
    level: 5, xp: 180, xpToNext: 120, pct: 100, valText: '180 / 120', ariaLabel: 'Level 5, 180 of 120 XP. Open Character',
  });
});

// ---------- wiring & cross-lane seam checks ----------
test('switch-off parity, Digit1-4/Numpad1-4 no-op guard, and CHAT / Hector dialogue CSS contracts stay wired', () => {
  const idx = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./mmo.css', import.meta.url), 'utf8');
  const oldHud = readFileSync(new URL('./hud.js', import.meta.url), 'utf8');
  const wheelSrc = readFileSync(new URL('../ui/wheel.js', import.meta.url), 'utf8');
  // Switch-off keeps legacy createBottomBar intact
  assert.match(oldHud, /key: '1', label: 'Snowball'/);
  assert.match(idx, /const menuEsc = MENU_ESC_ENV;/);
  // Under menuEsc, Digit1-4 / Numpad1-4 are swallowed as no-ops during play (never trigger bottom.slot or background emotes)
  assert.match(idx, /\/\^\(Digit\|Numpad\)\[1-4\]\$\/\.test\(e\.code\)/);
  assert.doesNotMatch(idx, /Show action bar \(1–4\)/);
  // Wheel copy no longer promises pressing 1-8 outside the open wheel
  assert.doesNotMatch(wheelSrc, /without the wheel|any time/);
  // CHAT seam: Esc bubble listener still respects e.defaultPrevented
  assert.match(idx, /stack\.escape\(\{ handled: e\.defaultPrevented, blocked \}\)/);
  // CHAT seam: --mmo-bar-half published on .mmo-esc-on (slim LV/XP pill footprint)
  assert.match(css, /\.mmo-esc-on\s*\{\s*--mmo-bar-half:\s*132px;/);
  // Always-visible Level/XP strip CSS contracts + wave-3 integration (#286 duel, #298 chat-box, #302 throw2, #303 guide, #297/#304 year)
  assert.match(css, /\.mmo-xpstrip\s*\{/);
  assert.doesNotMatch(css, /\.mmo-slot-lbl|\.mmo-abar-toggle|\.mmo-abar-restore/);
  assert.match(css, /\.compact\s+\.mmo-esc-on\s+\.mmo-in-duel\s+\.mmo-abar\s*\{\s*top:\s*calc\(var\(--sat,\s*0px\)\s*\+\s*66px\);/);
  assert.match(css, /\.mmo-esc-on\.has-bar\s+\.chat\.is-moba:not\(\.is-active\):not\(\.is-typing\)/);
  assert.match(css, /\.mmo-esc-on\.has-bar\s+\.snow-t2-cancel/);
  assert.match(css, /\.mmo-esc-on\s+\.mmo-pin-card/);
  assert.match(css, /\.mmo-esc-on\.mmo-guide-v3\s+\.mmo-qnote/);
  assert.match(css, /\.mmo-esc-root\s+\.yr-bldg-bar/);
  assert.match(css, /\.mmo-esc-on\.yr-has-modal\s+\.mmo-abar/);
  // #315 PLAY .mmo-land clearance above slim desktop XP strip
  assert.match(css, /\.unr-ui:not\(\.is-mobile\):not\(\.compact\)\s+\.mmo-on\.mmo-esc-on\s+\.mmo-land\s*\{\s*bottom:\s*calc\(var\(--sab,\s*0px\)\s*\+\s*52px\);/);
  assert.match(css, /\.unr-ui:not\(\.is-mobile\)\s+\.mmo-esc-on\s+\.dlg\s*\{\s*bottom:/);
  // Keyboard guards: open MMO windows swallow Digit/Numpad1-8 & KeyG; dialogue swallows Digit/Numpad1-8; retired Adventurer qbar swallows Digit/Numpad5-8
  assert.match(idx, /\(\/\^\(Digit\|Numpad\)\[1-8\]\$\/\.test\(e\.code\) \|\| e\.code === 'KeyG'\)/);
  assert.match(idx, /hud\.el\.matches\('\.has-dlg'\)/);
  assert.match(idx, /\/\^\(Digit\|Numpad\)\[5-8\]\$\/\.test\(e\.code\).*has-bar/);
  assert.match(idx, /chatBoxActive\(\)/);
  assert.match(idx, /\.yr-dir-backdrop/);
  assert.match(idx, /\.yr-has-modal/);
  // Live Help modal (H) patching wired under menuEsc
  assert.match(idx, /patchHelpModalForMenuEsc/);
  assert.match(idx, /patchAboutModalForMenuEsc/);
  assert.match(idx, /patchLevelChipTitle/);
  // Empty labelled Inventory placeholder slot in Esc menu
  assert.match(idx, /if \(it\.placeholder\) \{[\s\S]*?b\.disabled = true;[\s\S]*?b\.dataset\.slot = it\.slot/);
  assert.match(css, /\.mmo-esc-on\s+\.mmo-sysbtn\.mmo-sysinv\s*\{/);
  // Switch-off Escape still checks legacy photo mode selector
  assert.match(idx, /querySelector\('\.photo-mode, \.ph-ui:not\(\[hidden\]\)'\)/);
  const capSrc = readFileSync(new URL('../ui/caption.js', import.meta.url), 'utf8');
  assert.match(capSrc, /\.chat-feed/);
  assert.match(capSrc, /\.mmo-qnote/);
});

test('single Character page: every entry point (C, XP strip, Esc menu, phone menu, .chip-level, .tool-sheet, Bag looks) opens the exact same [data-win="character"] element with level/XP and Academic record', () => {
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc();
  try {
    const idx = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
    const hudSrc = readFileSync(new URL('../ui/hud.js', import.meta.url), 'utf8');

    assert.match(hudSrc, /function openSheet\(\) \{ if \(banner\.isOpen \|\| chat\.modalOpen\) return; if \(typeof api\.openCharacterPage === 'function'\) \{ closeAllExcept\(\); syncModal\(\); api\.openCharacterPage\(\); return; \}/);
    assert.match(hudSrc, /function openBanner\(\)/);
    assert.match(idx, /api\.openCharacterPage = \(\) => \{[\s\S]*?if \(!stack\.close\('character'\)\) openCharacter\(\);/);
    assert.match(idx, /e\.target\.closest\?\.\('\.chip-level, \.tool-sheet'\)[\s\S]*?api\.openCharacterPage\?\.\(\)/);
    assert.match(idx, /e\.code === 'KeyC'[\s\S]*?api\.openCharacterPage\(/);
    assert.match(idx, /onOpenCharacter:[\s\S]*?api\.openCharacterPage\(/);
    assert.match(idx, /character: \(\) => openCharacter\(\)/);
    const charFn = idx.slice(idx.indexOf('function openCharacter()'), idx.indexOf('function openOptions()'));
    assert.match(charFn, /hud\.openBanner\(\)/);
    assert.doesNotMatch(charFn.slice(0, charFn.indexOf('} else {')), /\.tool-sheet/);

    const h = (tag, cls, txt) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (txt != null) e.textContent = txt;
      return e;
    };
    const bar = (v, m, cls = '') => { const b = h('div', 'mmo-bar ' + cls); b.append(h('i')); return b; };
    const row = (l, v) => { const r = h('div', 'mmo-kv'); r.append(h('span', '', l), h('strong', '', String(v))); return r; };

    const layer = h('div', 'mmo-layer');
    let sheetOpens = 0;
    let activeWin = null;
    const stack = createWindowStack();
    const api = {
      characterSheetSlot: {
        getData: () => ({
          standing: 'Freshman',
          college: 'College of Engineering',
          department: 'Computer Science & Engineering',
          credits: 12,
          creditsToNext: 30,
          nextStanding: 'Sophomore',
        }),
      },
    };
    const openCharacter = () => {
      if (activeWin) stack.close('character');
      const win = h('section', 'mmo-win');
      win.dataset.win = 'character';
      const body = h('div', 'mmo-win-body');
      body.append(h('div', 'mmo-char-head', 'Level 2 · 45 / 120 XP'));
      const slot = h('section', 'mmo-char-slot');
      slot.dataset.slot = 'year-character';
      fillCharacterSlot(slot, { api, h, bar, row });
      body.append(slot);
      win.append(body);
      layer.append(win);
      activeWin = win;
      stack.open('character', () => { activeWin = null; layer.replaceChildren(); });
    };
    api.openCharacterPage = () => { if (!stack.close('character')) openCharacter(); };
    const openSheet = () => { if (typeof api.openCharacterPage === 'function') { api.openCharacterPage(); return; } sheetOpens++; };

    const actionBar = createActionBar({
      progress: { level: 2, xp: 45, xpToNext: 120 },
      onOpenCharacter: () => api.openCharacterPage(),
    });
    const entryPoints = [
      ['KeyC', () => api.openCharacterPage()],
      ['XP strip button', () => actionBar.el.querySelector('.mmo-xpstrip').click()],
      ['Esc menu Character', () => openCharacter()],
      ['Phone menu Character', () => openCharacter()],
      ['HUD .chip-level / .tool-sheet / Bag looks (openSheet)', () => openSheet()],
    ];
    for (const [label, trigger] of entryPoints) {
      stack.closeAll();
      trigger();
      const win = layer.querySelector('[data-win="character"]');
      assert.ok(win, `${label} must open [data-win="character"]`);
      assert.equal(win.dataset.win, 'character', `${label} data-win`);
      assert.match(win.textContent, /Level 2/, `${label} shows level`);
      assert.match(win.textContent, /45 \/ 120 XP/, `${label} shows XP`);
      const slot = win.querySelector('[data-slot="year-character"]');
      assert.ok(slot && !slot.hidden, `${label} shows Academic record slot`);
      assert.match(slot.textContent, /Freshman/, `${label} shows class standing`);
      assert.match(slot.textContent, /Computer Science & Engineering/, `${label} shows department`);
      assert.match(slot.textContent, /12 \/ 30/, `${label} shows academic credits`);
      assert.equal(sheetOpens, 0, `${label} must never open legacy .modal-sheet`);
    }
  } finally {
    globalThis.document = prevDoc;
  }
});
