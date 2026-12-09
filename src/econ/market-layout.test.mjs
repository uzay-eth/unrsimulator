// Market layout (market.css, market-install.js): the window keeps its head and tabs and never grows wider than it is
// (the department chips scroll inside), and on phones the Joe prompt stays clear of the touch controls and on screen.
// Own file, beside layout.test.mjs, so the two branches merge without touching the same test file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installMarket } from './market-install.js';
import { createLayers } from './layers.js';
import { ready, econState, AT_BOARD } from './testkit.mjs';

const CSS = readFileSync(new URL('./market.css', import.meta.url), 'utf8');

/** Rules (selector -> body) of the CSS, flat, with the @media they sit in (as layout.test.mjs reads econ.css). */
function rules(css, inMedia = null) {
  const out = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const sel = src.slice(i, open).trim();
    if (sel.startsWith('@')) {
      let depth = 1, j = open + 1;
      while (depth && j < src.length) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
      if (sel.startsWith('@media')) out.push(...rules(src.slice(open + 1, j - 1), sel));
      i = j;
      continue;
    }
    const close = src.indexOf('}', open);
    out.push({ media: inMedia, sels: sel.split(',').map((x) => x.trim()), body: src.slice(open + 1, close) });
    i = close + 1;
  }
  return out;
}
const R = rules(CSS);
/** Every declaration of prop for exactly this selector (outside @media unless media is given), last one wins. */
function decl(sel, prop, media = null) {
  let v = null;
  for (const r of R) {
    if (!r.sels.includes(sel)) continue;
    if (media === null ? r.media : !r.media?.includes(media)) continue;
    for (const d of r.body.split(';')) {
      const k = d.indexOf(':');
      if (k > 0 && d.slice(0, k).trim() === prop) v = d.slice(k + 1).trim();
    }
  }
  return v;
}

test('the window is a flex column whose head, tabs, banner and foot keep their height; only the body scrolls', () => {
  assert.equal(decl('.econ-mkt.mmo-win', 'display'), 'flex');
  assert.equal(decl('.econ-mkt.mmo-win', 'flex-direction'), 'column');
  for (const s of ['.econ-mkt .mmo-win-head', '.econ-mkt-tabs', '.econ-mkt-line', '.econ-mkt-foot']) assert.equal(decl(s, 'flex'), 'none', s);
  assert.equal(decl('.econ-mkt-body', 'flex'), '1 1 auto');
  assert.equal(decl('.econ-mkt-body', 'min-height'), '0', 'the body, not the tab bar, gives way');
  assert.equal(decl('.econ-mkt-body', 'overflow'), 'auto');
});

test('the Buy tab is no wider than the window: one shrinkable grid column, the department chips scroll inside', () => {
  assert.equal(decl('.econ-mkt-body', 'grid-template-columns'), 'minmax(0, 1fr)');
  assert.equal(decl('.econ-mkt-body', 'align-content'), 'start');
  for (const s of ['.econ-mkt-buy', '.econ-mkt-sell', '.econ-mkt-mine', '.econ-mkt-hist']) assert.equal(decl(s, 'min-width'), '0', s);
  assert.equal(decl('.econ-chips-dept', 'min-width'), '0');
  assert.equal(decl('.econ-chips-dept', 'overflow-x'), 'auto');
  assert.equal(decl('.econ-chips-dept', 'flex-wrap'), 'nowrap');
  assert.equal(decl('.econ-chips-dept', 'touch-action'), 'pan-x pan-y', 'a finger can swipe the chips sideways');
  assert.match(decl('.econ-mkt.mmo-win', 'width'), /min\(560px, calc\(100vw - 32px\)\)/);
});

test('phones: the sheet ends above the touch controls; the landscape panel stands between the joystick and the buttons', () => {
  assert.match(CSS, /--econ-ctl-bottom: calc\(var\(--sab, 0px\) \+ 236px\);/);
  assert.match(CSS, /--econ-btn-col: calc\(var\(--sar, 0px\) \+ 176px\);/);
  assert.match(CSS, /--econ-joy: calc\(var\(--sal, 0px\) \+ 230px\);/);
  assert.equal(decl('.compact .econ-mkt.mmo-win', 'bottom'), 'var(--econ-ctl-bottom)');
  assert.equal(decl('.compact .econ-mkt.mmo-win', 'transform'), 'none');
  assert.equal(decl('.compact .econ-mkt.mmo-win', 'right', 'max-height: 520px'), 'var(--econ-btn-col)');
  assert.equal(decl('.compact .econ-mkt.mmo-win', 'width', 'max-height: 520px'), 'min(440px, calc(100vw - var(--econ-joy) - var(--econ-btn-col) - 16px))');
});

test('the prompt is a part of the ECON column: no position, no z-index, no centring of its own (econ.css places the column)', () => {
  assert.equal(decl('.econ-mkt-prompt', 'position'), 'relative', 'in the column flow, under the study-tasks card');
  for (const p of ['z-index', 'left', 'top', 'transform', 'max-width']) assert.equal(decl('.econ-mkt-prompt', p), null, p);
  assert.equal(R.filter((r) => /\.econ-mkt-prompt\.is-compact/.test(r.sel)).length, 0, 'no phone class set by script');
  assert.match(CSS, /@keyframes econ-mkt-in \{ from \{ opacity: 0; \} \}/, 'its entry fades, never slides it');
  assert.equal(R.filter((r) => /has-modal/.test(r.sel) && /econ-mkt-prompt/.test(r.sel)).length, 0, 'hidden under a modal with the column (econ.css)');
});

test('the prompt goes into the column it is given (host), never into an inline position, on a phone or a desktop', () => {
  for (const compact of [true, false]) {
    const k = ready();
    k.net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
    const col = k.el('div'); col.className = 'econ-col'; k.hud.append(col);
    const mi = installMarket({ client: k.client, layers: createLayers({ api: {}, doc: k.doc, win: k.win }), doc: k.doc, win: k.win, autoFocus: () => false, isCompact: () => compact, host: () => col, player: () => AT_BOARD });
    k.net.recv(econState({ atJoe: true, silver: 10, mkt: { canList: true } }));
    assert.equal(mi.prompt.hidden, false, 'shown as soon as the state comes, at the board');
    assert.equal(mi.prompt.parentNode, col);
    for (const p of ['left', 'top', 'right', 'bottom', 'width', 'transform', '--econ-mkt-prompt-w', '--econ-mkt-prompt-top']) {
      assert.equal(mi.prompt.style.getPropertyValue?.(p) || mi.prompt.style[p] || '', '', p);
    }
    assert.equal(mi.layout, undefined, 'nothing to lay out');
    mi.dispose();
  }
});

// ---- paint order is stack order (one Esc closes the window on top, the one you see)
const MMO_CSS = readFileSync(new URL('../mmo/mmo.css', import.meta.url), 'utf8');

test('on the MMO layer the market window takes DOM order (z auto); the prompt (in the ECON column) sits under the layer', () => {
  assert.equal(decl('.mmo-layer .econ-mkt.mmo-win', 'z-index'), 'auto');
  assert.equal(decl('.mmo-layer .mmo-win + .econ-mkt.mmo-win', 'z-index'), 'auto', 'as specific as the stacked-offset rule');
  assert.equal(decl('.econ-mkt.mmo-win', 'z-index'), '31', 'kept for the no-MMO case (appended to .ui-hud)');
  const layerZ = Number(/\.mmo-layer \{[^}]*z-index: (\d+)/.exec(MMO_CSS)[1]);
  assert.equal(layerZ, 30);
  assert.equal(decl('.econ-mkt-prompt', 'z-index'), null, 'the prompt paints with the ECON column (z 6 in .ui-hud): under the layer');
});

test('a plain MMO window opened after the market is last in DOM order and top of the stack: Esc closes it first', async () => {
  const { createWindowStack } = await import('../mmo/stack.js');
  const k = ready();
  k.net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  k.net.recv(econState({ atJoe: true, silver: 10, mkt: { canList: true } }));
  const layer = k.el('div'); layer.className = 'mmo-layer'; k.hud.append(layer);
  const stack = createWindowStack();
  // the same wiring as src/mmo/index.js api.mmo.windows
  const windows = {
    open(el, { onClose, id }) { layer.append(el); stack.open(id, () => { el.remove(); onClose?.(); }); return id; },
    close: (id) => stack.close(id), top: () => stack.top(),
  };
  const layers = createLayers({ api: { mmo: { windows } }, doc: k.doc, win: k.win });
  const mi = installMarket({ client: k.client, layers, doc: k.doc, win: k.win, autoFocus: () => false, player: () => AT_BOARD });
  mi.open('buy');
  const quests = k.el('section'); quests.className = 'mmo-win';
  windows.open(quests, { id: 'quests' });
  const wins = [...layer.children].filter((n) => n.classList.contains('mmo-win'));
  assert.equal(wins.at(-1), quests, 'painted last (z auto for both)');
  assert.equal(stack.top(), 'quests');
  stack.escape();
  assert.equal(quests.parentNode, null, 'Esc closed the window on top');
  assert.ok(mi.market.isOpen, 'the market stays');
  stack.escape();
  assert.equal(mi.market.isOpen, false);
  mi.dispose();
});

test('the Joe prompt hides while an ECON layer or an MMO window is open, and comes back after', async () => {
  const { setupDom } = await import('./testdom.mjs');
  const { fakeNet, fakeYear } = await import('./testkit.mjs');
  const { installEcon } = await import('./install.js');
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  let mmoTop = null;
  const api = { academics: fakeYear({ level: 6 }), places: [], getPlayer: () => AT_BOARD, isMobile: false, mmo: { windows: { top: () => mmoTop } } };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  await econ.marketReady;
  net.recv(econState({ atJoe: true, silver: 10, mkt: { canList: true } }));
  const prompt = hud.querySelector('.econ-mkt-prompt');
  assert.equal(prompt.hidden, false);
  mmoTop = 'quests'; // an MMO window (Quests) opened
  ui.update(1);
  assert.equal(prompt.hidden, true, 'not over an MMO window');
  mmoTop = null;
  ui.update(1);
  assert.equal(prompt.hidden, false);
  econ.openInventory(); // an ECON layer (no MMO stack here: our own)
  ui.update(1);
  assert.equal(prompt.hidden, true, 'not over the inventory');
  dom.win.dispatch('keydown', { key: 'Escape' });
  ui.update(1);
  assert.equal(prompt.hidden, false, 'back when it closes');
  econ.dispose();
});

// ---- with every stylesheet in game order (ui.css, mmo.css, econ.css, then the market chunk's market.css): the
// cascade on the real market nodes (csstest.mjs)
const { cssRules, cascade, decl: declOf, evalLength } = await import('./csstest.mjs');
const readCss = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ALL = [...cssRules(readCss('../ui/ui.css')), ...cssRules(readCss('../mmo/mmo.css')), ...cssRules(readCss('./econ.css')), ...cssRules(CSS)];
const zIn = (el, media) => { const v = cascade(el, ALL, 'z-index', media ? { media } : {}); return v == null || v === 'auto' ? 0 : Number(v); };
const paintOrder = (parent) => parent.children.map((el, i) => ({ el, z: zIn(el), i })).sort((a, b) => a.z - b.z || a.i - b.i).map((x) => x.el);

async function marketOn({ mmo }) {
  const { setupDom } = await import('./testdom.mjs');
  const { fakeNet, fakeYear } = await import('./testkit.mjs');
  const { installEcon } = await import('./install.js');
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui';
  const hud = dom.el('div'); hud.className = 'ui-hud mmo-on';
  root.append(hud); dom.doc.body.append(root);
  const stack = [];
  let layer = null;
  const api = { academics: fakeYear({ level: 6 }), places: [], getPlayer: () => AT_BOARD, isMobile: false };
  if (mmo) {
    layer = dom.el('div'); layer.className = 'mmo-layer'; hud.append(layer);
    api.mmo = { windows: { // as src/mmo/index.js: layer.append, then the stack
      open(el, { onClose, id } = {}) { layer.append(el); stack.push({ id, close: () => { el.remove(); onClose?.(); } }); return id; },
      close(id) { const i = stack.findIndex((w) => w.id === id); if (i < 0) return false; const [w] = stack.splice(i, 1); w.close(); return true; },
      top: () => stack[stack.length - 1]?.id || null,
    } };
  }
  const net = fakeNet();
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, { showToast() {}, update() {}, closeMap() {} }, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, market: 'on' });
  await econ.marketReady;
  net.recv(econState({ atJoe: true, silver: 500, mkt: { canList: true }, caps: { listingsLeft: 5 } }));
  econ.openMarket('buy');
  net.recv({ t: 'econ_mkt_page', page: 0, total: 1, median: {}, rows: [{ id: 41, kind: 'book.nursing', qty: 3, unit: 19, sellerName: 'Ada', expires: Date.now() + 3600_000, own: false }] });
  econ._.market.market.el.querySelector('.econ-mkt-buybtn').click();
  const dlg = hud.querySelector('[data-win="econ-mkt-buy"]');
  assert.ok(dlg, 'the buy dialog');
  return { ...dom, root, hud, layer, stack, api, econ, dlg, win: econ._.market.market.el };
}

test('MMO layer: Market, its buy dialog, then a plain MMO window: painted in stack order, the top is what Esc closes', async () => {
  const t = await marketOn({ mmo: true });
  const quests = t.el('section'); quests.className = 'mmo-win'; quests.setAttribute('data-win', 'quests');
  t.api.mmo.windows.open(quests, { id: 'quests' });
  assert.deepEqual(t.stack.map((w) => w.id), ['econ-market', 'econ-mkt-buy', 'quests']);
  const painted = paintOrder(t.layer).filter((el) => el.classList.contains('mmo-win'));
  assert.deepEqual(painted, [t.win, t.dlg, quests], 'paint order equals stack order');
  for (const el of painted) assert.equal(zIn(el), 0, (el.getAttribute('data-win') || 'market') + ': no z-index of its own in the layer');
  t.api.mmo.windows.close(t.api.mmo.windows.top());
  assert.equal(paintOrder(t.layer).filter((el) => el.classList.contains('mmo-win')).at(-1), t.dlg);
  assert.equal(t.api.mmo.windows.top(), 'econ-mkt-buy');
  t.econ.dispose();
});

test('no MMO layer: the market (31) and its dialog (32) sit straight in .ui-hud above the full map (7); the prompt\'s column 6 below', async () => {
  const t = await marketOn({ mmo: false });
  const map = t.el('div'); map.className = 'fullmap'; t.hud.append(map);
  assert.equal(t.win.parentNode, t.hud);
  assert.equal(t.dlg.parentNode, t.hud);
  assert.equal(zIn(map), 7);
  assert.equal(zIn(t.win), 31);
  assert.equal(zIn(t.dlg), 32);
  const prompt = t.hud.querySelector('.econ-mkt-prompt');
  assert.equal(prompt.parentNode.className, 'econ-col');
  assert.equal(zIn(prompt.parentNode), 6, 'the column, under every window, the full map, the modal (8) and the toasts');
  assert.equal(zIn(prompt), 0, 'no z of its own: it paints with its column');
  t.econ.dispose();
});

test('landscape phone: the buy and cancel dialogs stand between the joystick zone and the button column, low, capped', async () => {
  const t = await marketOn({ mmo: true });
  t.root.classList.add('compact');
  const landscape = (m) => m.includes('orientation: landscape') && m.includes('max-height: 520px');
  const get = (el, p) => cascade(el, ALL, p, { media: landscape });
  const cancel = t.el('section'); cancel.className = 'mmo-win econ-confirm econ-mkt-dlg'; t.layer.append(cancel); // as market.js builds it
  const base = cssRules(readCss('./econ.css')).find((r) => !r.media && r.sel.startsWith('.econ-inv, .econ-confirm') && /--econ-joy:/.test(r.body)); // the touch controls' zones
  const room = cssRules(readCss('./econ.css')).find((r) => r.media && landscape(r.media) && /--econ-mid:/.test(r.body));
  for (const dlg of [t.dlg, cancel]) {
    assert.equal(get(dlg, 'transform'), 'none', 'not centred, and no .mmo-win + .mmo-win offset');
    assert.equal(get(dlg, 'top'), 'auto');
    assert.equal(get(dlg, 'overflow-y'), 'auto', 'a tall buy dialog scrolls inside its cap');
    for (const [vw, vh, sal, sar, sab, sat] of [[844, 390, 0, 0, 0, 0], [844, 390, 47, 47, 21, 0], [667, 375, 0, 0, 0, 0]]) {
      const vars = { '--sal': sal + 'px', '--sar': sar + 'px', '--sab': sab + 'px', '--sat': sat + 'px',
        '--econ-joy': declOf(base.body, '--econ-joy'), '--econ-btn-col': declOf(base.body, '--econ-btn-col'),
        '--econ-joy-edge': declOf(room.body, '--econ-joy-edge'), '--econ-mid': declOf(room.body, '--econ-mid') };
      const L = (p) => evalLength(get(dlg, p), { vars, vw, vh });
      const left = L('left'), right = L('right'), maxW = L('max-width');
      const avail = vw - left - right;
      const w = Math.min(maxW, avail);
      const x = left + (avail - w) / 2; // margin: 0 auto
      const tag = `${dlg.getAttribute('data-win') || 'cancel'} ${vw}x${vh} sal ${sal}`;
      assert.ok(x >= sal + 230, `${tag}: starts at ${x}, right of the joystick zone (${sal + 230})`);
      assert.ok(x + w <= vw - (sar + 18 + 148), `${tag}: ends at ${x + w}, left of the buttons (${vw - (sar + 18 + 148)})`);
      assert.ok(w >= 200, `${tag}: ${w} px wide`);
      const bottom = L('bottom'), maxH = L('max-height');
      assert.ok(bottom >= sab, `${tag}: above the bottom safe area`);
      assert.ok(vh - bottom - maxH >= sat, `${tag}: its tallest form stays below the top safe area`);
    }
  }
  // 844 x 390, sal = sar = 47, sab 21: x 285..613, bottom 33, at most 345 px tall
  const vars = { '--sal': '47px', '--sar': '47px', '--sab': '21px', '--sat': '0px', '--econ-joy': declOf(base.body, '--econ-joy'), '--econ-btn-col': declOf(base.body, '--econ-btn-col'),
    '--econ-joy-edge': declOf(room.body, '--econ-joy-edge'), '--econ-mid': declOf(room.body, '--econ-mid') };
  const L = (p) => evalLength(get(t.dlg, p), { vars, vw: 844, vh: 390 });
  assert.deepEqual([L('left'), 844 - L('right'), L('bottom'), L('max-height')], [285, 613, 33, 345]);
  t.econ.dispose();
});
