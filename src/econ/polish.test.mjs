// ECON v1 polish: the Bag's locked page reads as a price (never as money owned), the Esc menu has one Bag entry with
// ECON on (main's menu with it off), and a visitor's Bag says once that signing up keeps its Wolf Bucks and items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { installEcon } from './install.js';
import { PAGE_PRICES } from '../../shared/econ.js';
import { escMenuItems, escMenuEconItems } from '../mmo/menu-esc.js';
import { _setOpenSignupForTests } from '../ui/social/student.js';

const ECON_CSS = readFileSync(new URL('./econ.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const MMO_INDEX = readFileSync(new URL('../mmo/index.js', import.meta.url), 'utf8');
const ruleOf = (sel) => {
  const m = ECON_CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : null;
};

function boot({ state = {}, account = null, features = { auth: true, openSignup: true }, holderKind = account ? 'account' : 'guest' } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  net.features = features;
  net.auth.account = account;
  const year = fakeYear({ holderKind });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  net.recv(econState({ silver: 0, ...state }));
  econ.openInventory();
  const q = (sel) => hud.querySelector(sel);
  return { dom, hud, net, year, econ, inv: econ._.inv, q };
}

// ---- 1. the locked page is a price ----

test('the locked page tab says what its price buys ("Page II locked: 2,000 Wolf Bucks"); the balance is the only money owned', () => {
  const t = boot({ state: { silver: 0, pages: 1 } });
  try {
    const p2 = t.inv._.pageBtns[1];
    assert.ok(p2.classList.contains('is-locked'));
    const price = p2.querySelector('.econ-page-price');
    assert.equal(price.textContent, `Page II locked: 2,000 Wolf Bucks`);
    assert.equal(p2.title, 'Page II is locked: 45 more slots for 2,000 Wolf Bucks');
    assert.equal(p2.querySelector('.econ-page-n'), null, 'no bare numeral beside the price');
    // the open page says its name in words, never a bare numeral
    const p1 = t.inv._.pageBtns[0];
    assert.equal(p1.querySelector('.econ-page-n').textContent, 'Page I');
    assert.equal(p1.title, 'Page I of the Bag');
    assert.equal(PAGE_PRICES[1], 2000);
    assert.equal(p2.getAttribute('aria-label'), 'Page II: locked. The next page costs 2,000 Wolf Bucks');
    // the price carries no money-owned styling: not the balance's class, no coin, not its gold
    assert.equal(p2.querySelector('.econ-silver'), null);
    assert.equal(t.hud.querySelectorAll('.econ-silver').length, 1, 'one balance: the footer');
    assert.equal(t.q('.econ-silver').getAttribute('aria-label'), 'You have 0 Wolf Bucks');
    const css = ruleOf('.econ-page-price');
    assert.ok(css, 'econ.css styles the price');
    assert.match(css, /color:\s*var\(--e-dim\)/, 'the dim ink of a label');
    assert.doesNotMatch(css, /--e-gold|gold/, 'never the gold of the balance');
    assert.match(ruleOf('.econ-silver'), /color:\s*var\(--e-gold\)/, 'the balance keeps its gold');
    assert.doesNotMatch(ECON_CSS, /\.econ-page-price::before/, 'no coin before the price');
  } finally { t.econ.dispose(); }
});

test('with page II bought there is no locked tab and no price in the Bag', () => {
  const t = boot({ state: { silver: 50, pages: 2 } });
  try {
    assert.equal(t.hud.querySelectorAll('.econ-page-price').length, 0);
    assert.equal(t.inv._.pageBtns[1].classList.contains('is-locked'), false);
    assert.equal(t.inv._.pageBtns[2].hidden, true, 'page III shows only once the server grants it');
  } finally { t.econ.dispose(); }
});

// ---- 2. the Esc menu ----

test('Esc menu with ECON on: one Bag entry (I), no Inventory placeholder; with ECON off main\'s list exactly', () => {
  for (const hasBag of [true, false]) {
    const main = escMenuItems({ hasBag, hasMap: true, hasAllTools: true });
    const wins = (items) => items.filter((x) => x.group === 'windows').map((x) => x.id);
    // off: escMenuItems is main's, untouched; the placeholder is there as on main
    assert.deepEqual(wins(main), ['character', 'bag', 'quests', 'map', 'inventory']);
    assert.equal(main.find((x) => x.id === 'inventory').placeholder, true);
    const on = escMenuEconItems(main);
    assert.deepEqual(wins(on), ['character', 'bag', 'quests', 'map']);
    assert.equal(on.filter((x) => /bag|inventory/i.test(x.id + ' ' + x.label)).length, 1, 'exactly one entry for the Bag');
    assert.equal(on.find((x) => x.id === 'bag').key, 'I');
    assert.deepEqual(on.filter((x) => x.group !== 'windows'), main.filter((x) => x.group !== 'windows'), 'nothing else changes');
  }
  // src/mmo/index.js applies it only inside the VITE_ECON fold, and only while ECON is active
  assert.match(MMO_INDEX, /for \(const it of \(import\.meta\.env\.VITE_ECON === '1' && api\.econ\?\.active \? escMenuEconItems\(items, \{ hunt: huntActive\(api\) \}\) : items\)\) \{/);
  assert.equal((MMO_INDEX.match(/escMenuEconItems\(/g) || []).length, 1, 'one call site');
  // the Bag entry clicks the HUD's Bag tool, which with ECON on opens the ECON inventory (src/ui/hud.js openBag)
  assert.match(MMO_INDEX, /bag: \(\) => \{\s*const t = hudTool\('\.tool-bag'\);\s*if \(t && !t\.hidden\) \{ stack\.closeAll\(\); t\.click\(\); \}/);
  const HUD = readFileSync(new URL('../ui/hud.js', import.meta.url), 'utf8');
  assert.match(HUD, /function openBag\(tab\) \{ if \(econOn\(\) && !bag\.isOpen\) \{[^}]*api\.econ\.toggleInventory\(tab\); return; \}/);
});

test('the Bag entry\'s path ends in the ECON inventory: toggleInventory opens the same window as I and the Bag button', () => {
  const t = boot({ state: { silver: 10 } });
  try {
    t.econ.closeInventory();
    assert.equal(t.econ.inventoryOpen, false);
    assert.equal(t.econ.toggleInventory(), true);
    assert.equal(t.econ.inventoryOpen, true);
    assert.ok(t.hud.querySelector('[data-win="econ-inventory"]'));
  } finally { t.econ.dispose(); }
});

// ---- 4. a visitor's line ----

const OPEN_LINE = 'Visitors have no saved progress: sign up with any email to keep your Wolf Bucks and items.';
const CLOSED_LINE = 'Visitors have no saved progress: sign in with your UNR e-mail to keep your Wolf Bucks and items.';

test('a visitor\'s Bag shows the one sign-up line (open sign-up words); a signed-in account\'s never does', () => {
  _setOpenSignupForTests(true);
  try {
    const g = boot({ state: { silver: 120, items: [item(1, 'wear.top.a', 0)] } });
    try {
      const line = g.q('.econ-visitor-note');
      assert.equal(line.hidden, false);
      assert.equal(line.textContent, OPEN_LINE);
      assert.equal(g.hud.querySelectorAll('.econ-visitor-note').length, 1);
      // over the slot grid (the body scrolls; on a phone's sheet a line under the grid is out of view)
      const kids = [...line.parentElement.children];
      assert.ok(kids.indexOf(line) < kids.indexOf(g.q('.econ-grid')), 'the line comes before the slots');
    } finally { g.econ.dispose(); }
    const a = boot({ account: { pid: 'p1', name: 'Alice' }, state: { silver: 120 } });
    try {
      assert.equal(a.q('.econ-visitor-note').hidden, true);
      assert.equal(a.q('.econ-visitor-note').textContent, '');
    } finally { a.econ.dispose(); }
  } finally { _setOpenSignupForTests(false); }
});

test('the visitor line goes with the sign-in and is not there on the account\'s Bag', () => {
  _setOpenSignupForTests(true);
  const t = boot({ state: { silver: 120 } });
  try {
    const line = () => t.q('.econ-visitor-note');
    assert.equal(line().hidden, false);
    // the sign-in: the link's auth names the account, YEAR re-binds the socket to it, the account's state comes
    t.net.auth.account = { pid: 'p1', name: 'Alice' };
    t.net.emit('auth', { state: 'signed_in', account: t.net.auth.account });
    assert.equal(line().hidden, true, 'gone at once: no state shows while the client waits for YEAR');
    t.year.set({ holderKind: 'account' }, 'account_merged');
    t.net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
    t.net.recv(econState({ rev: 5, silver: 120 }));
    assert.equal(t.econ.state.silver, 120, 'the account\'s state shows');
    assert.equal(line().hidden, true);
    assert.equal(line().textContent, '');
    // and back to a visitor on a sign-out
    t.net.auth.account = null;
    t.net.emit('auth', { state: 'signed_out' });
    t.year.set({ holderKind: 'guest' }, 'signed_out');
    t.net.recv(econState({ rev: 6, silver: 0 }));
    assert.equal(line().hidden, false);
    assert.equal(line().textContent, OPEN_LINE);
  } finally { t.econ.dispose(); _setOpenSignupForTests(false); }
});

test('without open sign-up on the server the line names the UNR e-mail; with no sign-in on the server there is no line', () => {
  _setOpenSignupForTests(true);
  const c = boot({ features: { auth: true, openSignup: false }, state: { silver: 1 } });
  try { assert.equal(c.q('.econ-visitor-note').textContent, CLOSED_LINE); } finally { c.econ.dispose(); }
  const off = boot({ features: { auth: false }, state: { silver: 1 } });
  try { assert.equal(off.q('.econ-visitor-note').hidden, true); } finally { off.econ.dispose(); }
  const none = boot({ features: null, state: { silver: 1 } });
  try { assert.equal(none.q('.econ-visitor-note').hidden, true); } finally { none.econ.dispose(); _setOpenSignupForTests(false); }
});

// ---- 3. layout: an open window and the right-hand column; the study tasks wait for the loading chip on a phone ----

import { hudBusy, loadingShowing, LOADING_WAIT_MS } from './layers.js';

const DAILY = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
async function bootHud({ compact }, { kc }) {
  const dom = setupDom();
  globalThis.innerWidth = compact ? 390 : 1440; globalThis.innerHeight = compact ? 844 : 900;
  const root = dom.el('div'); root.className = 'unr-ui calm' + (compact ? ' compact is-mobile' : '');
  const hud = dom.el('div'); hud.className = 'ui-hud calm-hud mmo-on mmo-guide-v3';
  const tl = dom.el('div'); tl.className = 'hud-tl';
  const chip = dom.el('small'); chip.className = 'real-loading-status'; chip.textContent = 'Loading campus details…';
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  tl.append(chip); hud.append(tl, layer); root.append(hud); dom.doc.body.append(root);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const api = { academics: year, places: [{ name: 'Knowledge Center', x: kc, z: 0 }], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: compact };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: DAILY, atJoe: true, silver: 10, mkt: { canList: true } }));
  await econ.marketReady;
  const dock = econ._.dock, prompt = econ._.market.prompt;
  const shown = () => { ui.update(0.3); return { dock: !dock.el.hidden, dlg: !dock.dlg.hidden, prompt: !prompt.hidden }; };
  return { ...dom, root, chip, econ, shown };
}

test('on a phone the study tasks, their dialogue and the Joe prompt wait while "Loading campus details…" is drawn, and come back after', async () => {
  for (const kc of [0, 400]) {
    const t = await bootHud({ compact: true }, { kc });
    try {
      const before = t.shown();
      assert.ok(before.dock || before.dlg || before.prompt, 'something of the ECON HUD shows before');
      t.root.classList.add('is-streaming-campus');
      assert.equal(loadingShowing(t.doc), true);
      assert.equal(hudBusy(t.doc), true);
      assert.equal(hudBusy(t.root), true, 'the .unr-ui root as the scope (market-install.js) reads it too');
      assert.deepEqual(t.shown(), { dock: false, dlg: false, prompt: false }, 'all three wait');
      // calm keeps the chip out this moment (no room): nothing waits for a chip that is not drawn
      t.chip.classList.add('is-noroom');
      assert.equal(hudBusy(t.doc), false);
      assert.deepEqual(t.shown(), before);
      t.chip.classList.remove('is-noroom');
      assert.deepEqual(t.shown(), { dock: false, dlg: false, prompt: false });
      // the campus is in: the chip goes (its class off the root), the study tasks come back as they were
      t.root.classList.remove('is-streaming-campus');
      assert.equal(loadingShowing(t.doc), false);
      assert.deepEqual(t.shown(), before);
    } finally { t.econ.dispose(); }
  }
});

test('on a desktop, calm or not, the study tasks and the Joe prompt wait while the loading chip is drawn (without calm it stands at the bottom-right corner, where a short window\'s ECON column ends)', async () => {
  for (const calm of [true, false]) {
    const t = await bootHud({ compact: false }, { kc: 400 });
    try {
      if (!calm) t.root.classList.remove('calm');
      const before = t.shown();
      assert.ok(before.dock || before.dlg || before.prompt, 'something of the ECON HUD shows before');
      t.root.classList.add('is-streaming-campus');
      assert.equal(loadingShowing(t.doc), true);
      assert.equal(hudBusy(t.doc), true);
      assert.deepEqual(t.shown(), { dock: false, dlg: false, prompt: false }, 'all three wait');
      t.root.classList.remove('is-streaming-campus');
      assert.equal(loadingShowing(t.doc), false);
      assert.deepEqual(t.shown(), before);
    } finally { t.econ.dispose(); }
  }
});

test('a chip that never goes (a load that never settles) holds the study tasks and the Joe prompt back for LOADING_WAIT_MS at most; a new showing waits again', async () => {
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  try { for (const compact of [true, false]) {
    const t = await bootHud({ compact }, { kc: 400 });
    try {
      if (!compact) t.root.classList.remove('calm');
      const before = t.shown();
      assert.ok(before.dock || before.dlg || before.prompt, 'something of the ECON HUD shows before');
      t.root.classList.add('is-streaming-campus');
      assert.deepEqual(t.shown(), { dock: false, dlg: false, prompt: false }, 'all three wait');
      clock += LOADING_WAIT_MS - 1;
      assert.deepEqual(t.shown(), { dock: false, dlg: false, prompt: false }, 'still waiting just before the bound');
      clock += 1;
      assert.equal(loadingShowing(t.doc), false, 'the chip no longer counts as busy');
      assert.deepEqual(t.shown(), before, 'back at the bound, the chip still drawn');
      clock += 60_000;
      assert.deepEqual(t.shown(), before, 'and they stay');
      // the chip goes, then a new load shows it again: the wait starts over
      t.root.classList.remove('is-streaming-campus');
      assert.deepEqual(t.shown(), before);
      t.root.classList.add('is-streaming-campus');
      assert.deepEqual(t.shown(), { dock: false, dlg: false, prompt: false }, 'a new showing waits again');
      clock += LOADING_WAIT_MS;
      assert.deepEqual(t.shown(), before);
      t.root.classList.remove('is-streaming-campus');
    } finally { t.econ.dispose(); }
  } } finally { Date.now = realNow; }
});

test('an open window and the right-hand column: CSS only (econ.css), the Bag left of the column on a desktop, the column and the passing cards waiting on a phone', () => {
  const css = ECON_CSS.replace(/\s+/g, ' ');
  // desktop: the column's width as a constant per HUD, the Bag's right edge past it
  assert.match(css, /\.unr-ui\.calm:not\(\.compact\) \{ --econ-rcol: calc\(var\(--k-gap, 16px\) \+ var\(--mm, 148px\) \+ 10px \+ 44px \+ 16px\); \}/);
  assert.match(css, /\.unr-ui:not\(\.calm\):not\(\.compact\) \{ --econ-rcol: calc\(14px \+ 376px \+ 16px\); \}/);
  assert.match(css, /\.unr-ui:not\(\.compact\) \.econ-inv\.mmo-win, \.unr-ui:not\(\.compact\) \.mmo-win \+ \.econ-inv\.mmo-win \{ right: calc\(var\(--sar, 0px\) \+ var\(--econ-rcol\)\); \}/);
  // the Character window's place is the MMO shell's (src/mmo): econ.css does not place it
  assert.doesNotMatch(css, /\.mmo-win\[data-win="character"\]/);
  // a window open: the snow cluster's passing lines wait everywhere; on a phone the map's column and the cluster wait
  const open = ':is(.mmo-has-win, :has(> .econ-inv.mmo-win, > .econ-confirm.mmo-win))';
  assert.ok(css.includes(`.unr-ui .ui-hud${open} :is(.snow-pile-hint, .snow-tally-pill, .snow-tally-card) { visibility: hidden; }`));
  assert.ok(css.includes(`.unr-ui.compact .ui-hud${open} :is(.hud-tr, .snow-throw-wrap, .real-loading-status) { visibility: hidden; pointer-events: none; }`));
  // and the ECON column (the study tasks, their dialogue, the Joe prompt) waits under any window, on every screen
  assert.ok(css.includes(`.unr-ui .ui-hud${open} .econ-col { visibility: hidden; }`));
  // the core HUD on a narrow desktop: the windows under its tool row (a breakpoint the fit sweep's grid reads)
  assert.match(css, /@media \(max-width: 781px\) \{ \.unr-ui:not\(\.calm\):not\(\.compact\) \{ --econ-rcol: calc\(14px \+ 180px \+ 16px\); \}/);
  // nothing in it is measured: no script places the windows or the column
  for (const f of ['install.js', 'inventory.js', 'layers.js']) assert.doesNotMatch(readFileSync(new URL('./' + f, import.meta.url), 'utf8'), /econ-rcol/);
});

test('a Bag slot is one flat fill from the panel token, opaque enough that the scene never shows through', () => {
  const slot = ruleOf('.econ-slot'), empty = ruleOf('.econ-slot.is-empty');
  for (const css of [slot, empty]) {
    const m = /background:\s*color-mix\(in srgb, var\(--e-bg-hi\) ([\d.]+)%, #fff\)/.exec(css);
    assert.ok(m, 'the fill mixes the panel token: ' + css);
    // --panel-bg-hi is .98 opaque: the mix keeps at least that much
    assert.ok(0.98 * Number(m[1]) / 100 + (1 - Number(m[1]) / 100) >= 0.98);
    assert.doesNotMatch(css, /gradient|rgba\(255, 255, 255/, 'flat, and no see-through white');
  }
});
