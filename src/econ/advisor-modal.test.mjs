// The Academic Advisor (#347, VITE_ADVISOR=1): its advising dialogue (src/year/academics/advisor/dialogue.js, a
// full-screen .yr-adv-backdrop) is a YEAR modal to ECON, like the Declare window it replaces (layers.js modalShowing):
// while it shows, open ECON windows close, none opens, the dock, the task dialogue and the Joe's Market prompt step
// aside, and ECON's Esc does nothing; when it closes they come back. Its Level-5 tracker line (tracker.js) never shares
// the screen with the study tasks dock (one needs a declaration, the other a department, on the same YEAR change), and
// the Joe prompt on a phone keeps clear of it. The real dialogue and tracker run here, on the test DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState, item, AT_BOARD } from './testkit.mjs';
import { installEcon } from './install.js';
import { createLayers, modalShowing } from './layers.js';
import { mountAdvisorDialogue } from '../year/academics/advisor/dialogue.js';
import { mountAdvisorTracker } from '../year/academics/advisor/tracker.js';

function boot() {
  const dom = setupDom();
  const root = dom.el('div'); root.setAttribute('id', 'ui');
  const hud = dom.el('div'); hud.className = 'ui-hud';
  root.append(hud); dom.doc.body.append(root);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const ui = { showToast() {}, update() {}, closeMap() {}, syncModal() {} };
  const api = { academics: year, places: [], getPlayer: () => AT_BOARD, guide: { setPin() {} }, isMobile: false, net };
  const engine = { playing: true, input: { keys: new Set() }, net, world: { places: [], buildings: [] } };
  const econ = installEcon(engine, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  // the Advisor's chunk loads after ECON's (src/year/academics/advisor/index.js, lazy)
  const adv = mountAdvisorDialogue({ engine, api, ui, client: year, deptUI: {}, uiRoot: root, toast() {} });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  const daily = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
  net.recv(econState({ enrol: [{ courseId: 'cse-1' }], daily, atJoe: true, silver: 10, mkt: { canList: true }, items: [item(1, 'book.cse', 0)] }));
  return { ...dom, root, hud, econ, adv, daily, yearClient: year, tick: () => ui.update(0.3) };
}

test('modalShowing: the Advisor backdrop counts while shown, not while [hidden]', () => {
  const dom = setupDom();
  const b = dom.el('div'); b.className = 'yr-adv-backdrop'; b.hidden = true; dom.doc.body.append(b);
  assert.equal(modalShowing(dom.doc), false);
  b.hidden = false;
  assert.equal(modalShowing(dom.doc), true);
});

test('the Advisor dialogue open: ECON windows close, none opens, the dock, task dialogue and prompt hide; back after', async () => {
  const t = boot();
  await t.econ.marketReady;
  const { dock, market: mi } = t.econ._;
  t.tick();
  assert.equal(dock.el.hidden, false);
  assert.equal(mi.prompt.hidden, false, 'the prompt at the Joe');
  dock.showDlg(t.daily[0]); // (no tick: this test DOM has no places, so the next tick would take it down again)
  assert.equal(dock.dlg.hidden, false);
  assert.equal(dock.el.hidden, true, 'the card gives way to its dialogue in the one slot (econ.css)');
  assert.equal(mi.prompt.hidden, true, 'so does the prompt');
  assert.equal(t.econ.toggleInventory(), true);

  assert.equal(t.adv.open(), true);
  assert.equal(t.adv._.backdrop.hidden, false);
  assert.ok(t.hud.classList.contains('yr-has-modal'), 'the dialogue marks the HUD (econ.css hides the dock by it too)');
  t.tick();
  await Promise.resolve();
  assert.equal(t.econ._.layers.count, 0, 'the inventory closed');
  assert.equal(dock.el.hidden, true, 'dock hidden');
  assert.equal(dock.dlg.hidden, true, 'task dialogue hidden');
  assert.equal(mi.prompt.hidden, true, 'prompt hidden');
  assert.equal(t.econ.toggleInventory(), false, 'no inventory over it');
  assert.equal(t.econ.openMarket('buy'), false, 'no Market over it');
  t.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(t.econ._.layers.count, 0);

  t.adv.close();
  assert.equal(t.adv._.backdrop.hidden, true);
  t.tick();
  assert.equal(dock.el.hidden, false, 'dock back');
  assert.equal(mi.prompt.hidden, false, 'prompt back at the Joe');
  assert.equal(t.econ.toggleInventory(), true, 'the inventory opens again');
  t.econ.dispose(); t.adv.dispose();
});

test('the Advisor tracker and the study tasks dock never show together: one YEAR change flips both, both ways', async () => {
  const t = boot();
  const { dock } = t.econ._;
  const y = t.yearClient;
  const client = Object.assign(Object.create(y), { advisorActive: true });
  const tr = mountAdvisorTracker({ engine: { playing: true }, api: { getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {}, getPin: () => null } },
    ui: {}, client, uiRoot: t.root, getAdvisorPos: () => ({ x: 57, z: 366 }) });
  t.tick();
  assert.equal(dock.el.hidden, false, 'declared: the dock');
  assert.equal(tr.el.hidden, true, 'declared: no tracker');
  // a stale save asks again (the server: needsDeclaration = Level 5+ and no department)
  y.set({ level: 5, department: null, needsDeclaration: true });
  assert.equal(tr.el.hidden, false, 'the tracker at once');
  assert.equal(dock.el.hidden, true, 'the dock gone in the same change');
  // declared with the Advisor: year_state brings the department and clears needsDeclaration together
  y.set({ department: 'cse', needsDeclaration: false });
  assert.equal(tr.el.hidden, true, 'the tracker gone at once');
  assert.equal(dock.el.hidden, false, 'the dock back in the same change');
  tr.dispose(); t.econ.dispose(); t.adv.dispose();
});

// The Joe prompt stands in the ECON column (econ.css): on a portrait phone the column's slot goes under the Advisor's
// line while it shows (with the MMO shell, under the quest tracker and the strip; without it the slot ends above the
// line), and above the Talk prompt; class and DOM state only, never a measured box. The sweep measures it.
const ECON_CSS = readFileSync(new URL('./econ.css', import.meta.url), 'utf8');
// every portrait block (orientation: portrait ...) of econ.css, each with its query
const PORTRAIT = [...ECON_CSS.matchAll(/@media (\(orientation: portrait\)[^{]*) \{([\s\S]*?)\n\}/g)].map((m) => ({ q: m[1], body: m[2] }));
const inPortrait = (q, re) => PORTRAIT.filter((b) => b.q === q).some((b) => re.test(b.body));

test('portrait phone: the ECON column (the Joe prompt in it) goes under the Advisor tracker line while it shows (state, not boxes)', () => {
  // with the MMO shell the slot starts under the line, by width (it wraps: the numbers are the probe's,
  // calibration.test.mjs), never measured here
  for (const q of ['(orientation: portrait) and (max-width: 340px)', '(orientation: portrait) and (max-width: 520px)', '(orientation: portrait) and (min-width: 521px) and (max-width: 640px)']) {
    assert.ok(inPortrait(q, /:root:has\(\.yr-adv-tracker:not\(\[hidden\]\)\) \.unr-ui\.compact\.is-mobile \.ui-hud\.mmo-esc-on \.econ-col \{ --econ-t1: calc\(var\(--sat, 0px\) \+ \d+px\); \}/), q);
  }
  // without the MMO shell (up to 640 px wide, where the line is 178 px down): the slot ends above it, calm or not (the
  // core HUD's corner ends below its top, so there the slot folds)
  assert.ok(inPortrait('(orientation: portrait) and (max-width: 640px)', /:root:has\(\.yr-adv-tracker:not\(\[hidden\]\)\) \.unr-ui\.compact\.is-mobile \.ui-hud:not\(\.mmo-esc-on\) \.econ-col \{ --econ-floor2: calc\(100vh - var\(--sat, 0px\) - 170px\); \}/));
  // the prompt is in that column (hud-busy.test.mjs: install.js hands the market the dock's column)
});

test('econ.css: on a portrait phone the ECON slot ends above the Talk prompt (236 px up, about 109 px tall)', () => {
  const rule = PORTRAIT.filter((b) => b.q === '(orientation: portrait) and (max-width: 640px)').map((b) => b.body.match(/\.unr-ui\.compact\.is-mobile \.ui-hud:has\(\.talk-hint:not\(\[hidden\]\)\) \.econ-col \{ --econ-floor3: ([^;]+); \}/)).find(Boolean);
  assert.ok(rule, 'the Talk prompt rule, portrait only');
  const px = Number(rule[1].match(/var\(--sab, 0px\) \+ (\d+)px/)?.[1]);
  assert.ok(px >= 236 + 109 + 8, `the slot's floor (${px}) clears the Talk prompt's top`);
});
