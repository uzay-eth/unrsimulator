// Nothing in the inventory or the Market rows is cut off (on 0104c898): at MAX_SILVER (100,000,000), at
// Joe's ("8 Wolf Bucks a book · 6 left today"), at 1440x900, 390x844 and 844x390 with and without 47 px safe areas,
// in the glass and the wood tone.
// The test DOM has no layout engine and cannot measure text, so this file checks two things it can compute:
//   1. box arithmetic from the declared lengths (every stylesheet in game order, the real cascade on the real nodes):
//      the slot grid plus the body padding plus the window border fits the window, and the Market list's own width
//      decides the short label (the container query), not the viewport;
//   2. on the worst-case nodes (the longest balance, Joe's counter line), the rules that make a long line wrap
//      instead of widening the window: one shrinkable body column, min-width 0, the footer and Joe's head wrap.
// The pixel widths of the text itself are measured in Chromium by tools/econ-fit.mjs (not part of npm test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_SILVER, COUNTER } from '../../shared/econ.js';
import { cssRules, cascade, evalLength } from './csstest.mjs';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { installEcon } from './install.js';

const readCss = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ALL = [...cssRules(readCss('../ui/ui.css')), ...cssRules(readCss('../mmo/mmo.css')), ...cssRules(readCss('./econ.css')), ...cssRules(readCss('./market.css'))];
const LANDSCAPE = (m) => m.includes('orientation: landscape') && m.includes('max-height: 520px');

const SIZES = [
  { name: '1440x900', vw: 1440, vh: 900, compact: false, sal: 0, sar: 0 },
  { name: '390x844', vw: 390, vh: 844, compact: true, sal: 0, sar: 0 },
  { name: '844x390', vw: 844, vh: 390, compact: true, sal: 0, sar: 0, land: true },
  { name: '844x390 notched (47/47)', vw: 844, vh: 390, compact: true, sal: 47, sar: 47, land: true },
  { name: '667x375', vw: 667, vh: 375, compact: true, sal: 0, sar: 0, land: true },
];
const TONES = ['glass', 'wood'];

/** The inventory at Joe's with MAX_SILVER, the Market prices button and a counter row, in one tone and size. */
async function openInv({ compact, tone }) {
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui' + (compact ? ' compact' : '');
  const hud = dom.el('div'); hud.className = 'ui-hud mmo-on' + (tone === 'wood' ? ' mmo-theme-a' : ' mmo-theme-b');
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  hud.append(layer); root.append(hud); dom.doc.body.append(root);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: compact };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, { showToast() {}, update() {}, closeMap() {} },
    { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ silver: MAX_SILVER, atJoe: true, rack: ['wear.bottom.truckee-joggers'], caps: { bonusLeft: 3, counterLeft: 6, listingsLeft: 7 },
    items: [item(1, 'book.cse', 0, { qty: 6 })], mkt: { canList: true } }));
  await econ.marketReady;
  econ.toggleInventory();
  const inv = econ._.inv.el;
  if (!inv.parentNode) layer.append(inv);
  return { dom, root, hud, inv, econ, q: (s) => inv.querySelector(s) };
}

function vars({ vw, sal, sar }) {
  return { '--sal': sal + 'px', '--sar': sar + 'px', '--sab': '0px', '--sat': '0px' };
}
/** A custom property's declared value on el (null when unset). */
const custom = (el, name, land) => cascade(el, ALL, name, { media: (m) => land && LANDSCAPE(m) });
function withCustom(el, base, names, land) {
  const v = { ...base };
  for (const n of names) { const d = custom(el, n, land); if (d != null) v[n] = d; }
  return v;
}
const borderW = (el, land) => parseFloat(cascade(el, ALL, 'border', { media: (m) => land && LANDSCAPE(m) }) || '0');
const padX = (el, land) => { const p = (cascade(el, ALL, 'padding', { media: (m) => land && LANDSCAPE(m) }) || '0').split(/\s+/).map(parseFloat); return p.length === 1 ? p[0] : p[1]; };

for (const size of SIZES) {
  for (const tone of TONES) {
    test(`inventory ${size.name}, ${tone}: 5 slots, the body padding and the window border fit the window`, async () => {
      const t = await openInv({ compact: size.compact, tone });
      const land = !!size.land;
      const v = withCustom(t.inv, vars(size), ['--e-slot', '--e-gap', '--e-bw', '--econ-mid', '--econ-joy', '--econ-btn-col', '--econ-side', '--econ-side-r'], land);
      const L = (p, el = t.inv) => evalLength(cascade(el, ALL, p, { media: (m) => land && LANDSCAPE(m) }), { vars: v, vw: size.vw, vh: size.vh });
      const wDecl = cascade(t.inv, ALL, 'width', { media: (m) => land && LANDSCAPE(m) });
      const W = wDecl === 'auto' ? size.vw - L('left') - L('right') : L('width');
      const slot = evalLength(v['--e-slot'], { vars: v, vw: size.vw, vh: size.vh });
      const gap = evalLength(v['--e-gap'], { vars: v, vw: size.vw, vh: size.vh });
      const grid = slot * 5 + gap * 4;
      const body = t.q('.econ-inv-body');
      const need = grid + 2 * padX(body, land) + 2 * borderW(t.inv, land);
      assert.ok(need <= W + 0.01, `${size.name} ${tone}: slots ${grid} + padding ${2 * padX(body, land)} + border ${2 * borderW(t.inv, land)} = ${need} > window ${W}`);
      assert.ok(slot >= (land ? 36 : 40), `slots stay ${slot} px`);
      t.econ.dispose();
    });
  }
}

for (const compact of [false, true]) {
  for (const tone of TONES) {
    test(`inventory ${compact ? 'phone' : 'desktop'}, ${tone}, at Joe's with ${MAX_SILVER.toLocaleString('en-US')}: long lines wrap, nothing widens the window`, async () => {
      const t = await openInv({ compact, tone });
      const get = (el, p) => cascade(el, ALL, p, { media: () => false });
      // the worst cases are on screen
      const silver = t.q('.econ-silver');
      assert.equal(silver.textContent, '100,000,000 Wolf Bucks');
      assert.equal(t.q('.econ-counter-left').textContent, `${COUNTER.bookPrice} Wolf Bucks a book · 6 left today`);
      assert.ok(t.q('.econ-mkt-open') && !t.q('.econ-mkt-open').hidden, 'Market prices is in the footer');
      assert.ok(t.q('.econ-sell-all'), 'Sell 6 is there');
      // one column no wider than the body
      assert.equal(get(t.q('.econ-inv-body'), 'grid-template-columns'), 'minmax(0, 1fr)');
      // the footer wraps: Market prices and Sort go to a second line, right-aligned, rather than past the edge
      const foot = t.q('.econ-foot');
      assert.equal(get(foot, 'flex-wrap'), 'wrap');
      assert.equal(get(foot, 'justify-content'), 'flex-end');
      assert.equal(get(silver, 'margin-right'), 'auto');
      assert.equal(get(silver, 'min-width'), '0');
      assert.equal(get(t.q('.econ-mkt-open'), 'margin-right'), null, 'no extra margin on Market prices');
      // Joe's: no part may widen the window; the counter's head wraps its small line under the title
      assert.equal(get(t.q('.econ-joe'), 'min-width'), '0');
      assert.equal(get(t.q('.econ-joe'), 'grid-template-columns'), 'minmax(0, 1fr)');
      for (const part of t.inv.querySelectorAll('.econ-joe-part')) {
        assert.equal(get(part, 'min-width'), '0');
        assert.equal(get(part, 'grid-template-columns'), 'minmax(0, 1fr)');
      }
      // a row wraps its price and buttons under the name, right-aligned, when they do not fit beside it
      for (const row of t.inv.querySelectorAll('.econ-joe-row')) {
        assert.equal(get(row, 'min-width'), '0');
        assert.equal(get(row, 'flex-wrap'), 'wrap');
        assert.equal(get(row, 'justify-content'), 'flex-end');
      }
      const head = t.q('.econ-counter .econ-joe-head');
      assert.equal(get(head, 'flex-wrap'), 'wrap');
      assert.equal(get(head, 'min-width'), '0');
      const small = t.q('.econ-counter-left');
      assert.equal(get(small, 'min-width'), '0');
      assert.notEqual(get(small, 'white-space'), 'nowrap');
      // the rows: the name shrinks by wrapping (never an ellipsis: the whole name stays readable), the price and buttons
      // keep their size
      for (const row of t.inv.querySelectorAll('.econ-joe-row')) {
        const name = row.querySelector('.econ-joe-name');
        assert.equal(get(name, 'min-width'), '0');
        assert.notEqual(get(name, 'white-space'), 'nowrap', 'the name wraps');
        assert.notEqual(get(name, 'text-overflow'), 'ellipsis', 'no ellipsis');
        assert.equal(get(name, 'overflow-wrap'), 'anywhere', 'a long word breaks rather than widen the window');
      }
      t.econ.dispose();
    });
  }
}

test('Market rows: the short label follows the list\'s own width (container query); narrow lists get WB, desktop keeps the name', () => {
  const css = readCss('./market.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const q = /@container econ-mkt-list \(max-width: (\d+)px\)/.exec(css);
  assert.ok(q, 'a container query on the list');
  const limit = Number(q[1]);
  const dom = setupDom();
  for (const size of SIZES) {
    for (const tone of TONES) {
      const root = dom.el('div'); root.className = 'unr-ui' + (size.compact ? ' compact' : '');
      const hud = dom.el('div'); hud.className = 'ui-hud mmo-on' + (tone === 'wood' ? ' mmo-theme-a' : '');
      const win = dom.el('section'); win.className = 'mmo-win econ-mkt';
      const body = dom.el('div'); body.className = 'econ-mkt-body';
      const list = dom.el('ul'); list.className = 'econ-mkt-list';
      body.append(list); win.append(body); hud.append(win); root.append(hud); dom.doc.body.append(root);
      const land = !!size.land;
      assert.equal(cascade(list, ALL, 'container', { media: () => false }), 'econ-mkt-list / inline-size');
      const v = withCustom(win, vars(size), ['--econ-joy', '--econ-btn-col'], land);
      const L = (p) => evalLength(cascade(win, ALL, p, { media: (m) => land && LANDSCAPE(m) }), { vars: v, vw: size.vw, vh: size.vh });
      const wDecl = cascade(win, ALL, 'width', { media: (m) => land && LANDSCAPE(m) });
      const W = wDecl === 'auto' ? size.vw - L('left') - L('right') : L('width');
      const listW = W - 2 * borderW(win, land) - 2 * padX(body, land);
      const short = listW <= limit;
      const tag = `${size.name} ${tone}: list ${listW} px`;
      if (!size.compact) assert.equal(short, false, `${tag}: desktop keeps "Wolf Bucks"`);
      if (size.vw === 390 || size.sal === 47) assert.equal(short, true, `${tag}: WB (the case that crushed the name)`);
      root.remove();
    }
  }
});
