// Toasts always paint over the ECON HUD: its column (the study-tasks card and the Joe's Market prompt in it) and the
// task dialogue. The z values are read from the stylesheets (src/ui/social.css .toast, src/ui/hunt.css .hunt-toasts),
// so the rule holds if either side changes. The card and the prompt have no z of their own: they paint with the column.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules, cascade, decl } from './csstest.mjs';
import { setupDom } from './testdom.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ECON = cssRules(read('./econ.css'));
const HUNT = cssRules(read('../ui/hunt.css'));
const SOCIAL = cssRules(read('../ui/social.css'));

/** Every z-index a selector containing `part` declares in `rules` (in or out of @media), as numbers. */
function zs(rules, part) {
  const re = new RegExp(`(^|[\\s,>+~])${part.replace(/[.-]/g, '\\$&')}(?![\\w-])`);
  return rules.filter((r) => r.sel.split(',').some((s) => re.test(s))).map((r) => decl(r.body, 'z-index')).filter((v) => v != null).map(Number);
}

test('the ECON slot sits below .hunt-toasts and .toast at every width; the dialogue, the card and the prompt have no z', () => {
  const toast = zs(SOCIAL, '.toast'), hunt = zs(HUNT, '.hunt-toasts');
  assert.ok(toast.length && hunt.length, 'both toast z values are found');
  const under = Math.min(...toast, ...hunt);
  const MARKET = cssRules(read('./market.css'));
  assert.deepEqual(zs(ECON, '.econ-dock'), [], 'the card paints with its column');
  assert.deepEqual(zs(MARKET, '.econ-mkt-prompt'), [], 'the prompt paints with its column (it was z 29, over modals)');
  // the slot (.econ-col) carries the z; the dialogue, the card and the prompt paint inside it
  const z = zs(ECON, '.econ-col');
  assert.ok(z.length, '.econ-col declares a z-index');
  for (const v of z) assert.ok(v < under, `.econ-col z ${v} is below the toasts (${under})`);
  assert.deepEqual(zs(ECON, '.econ-task-dlg'), [], 'the dialogue paints with the slot');
});

// Portrait phone (390 x 844): the size where the toasts and the dock share the same rows.
function phone(media) {
  const vw = 390, vh = 844;
  const conds = media.replace(/^@media\s*/, '').split(/\s*,\s*/); // any of the comma list
  return conds.some((c) => c.split(/\s+and\s+/).every((q) => {
    const m = /\(\s*([\w-]+)\s*:\s*([\w.]+)\s*\)/.exec(q);
    if (!m) return /^(screen|all)$/.test(q.trim());
    const [, k, v] = m, n = parseFloat(v);
    if (k === 'max-width') return vw <= n;
    if (k === 'min-width') return vw >= n;
    if (k === 'max-height') return vh <= n;
    if (k === 'min-height') return vh >= n;
    if (k === 'orientation') return v === 'portrait';
    return false; // hover, pointer, reduced motion: not assumed
  }));
}

test('portrait phone, in .ui-hud: toasts, full map, open calm menu and modal over the ECON column; the YEAR HUD, help hint and chips under it', () => {
  const rules = [...cssRules(read('../ui/ui.css')), ...cssRules(read('../ui/adventurer.css')), ...SOCIAL, ...HUNT,
    ...cssRules(read('../ui/calm/calm.css')), ...cssRules(read('../year/screens/screens.css')), ...ECON];
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui compact calm';
  const hud = dom.el('div'); hud.className = 'ui-hud calm-hud calm-menu-open'; // the calm HUD with its menu open
  root.append(hud); dom.doc.body.append(root);
  // the real order: hud.js builds its parts first, YEAR inserts .yr-hud before the full map, ECON appends last
  const order = ['hud-tl', 'hud-tr', 'help-hint', 'toast', 'hunt-toasts', 'yr-hud', 'fullmap', 'modal', 'econ-col', 'econ-task-dlg'];
  const el = {};
  for (const c of order) { el[c] = dom.el('div'); el[c].className = c; hud.append(el[c]); }
  const z = (c) => { const v = cascade(el[c], rules, 'z-index', { media: phone }); return v == null || v === 'auto' ? 0 : Number(v); };
  const painted = order.map((c, i) => ({ c, z: z(c), i })).sort((a, b) => a.z - b.z || a.i - b.i).map((x) => x.c);
  const at = (c) => painted.indexOf(c);
  for (const top of ['toast', 'hunt-toasts', 'hud-tr', 'fullmap', 'modal']) {
    assert.ok(at(top) > at('econ-col') && at(top) > at('econ-task-dlg'), `${top} paints over the ECON column (${painted.join(' < ')})`);
  }
  for (const low of ['hud-tl', 'help-hint', 'yr-hud']) assert.ok(at(low) < at('econ-col'), `${low} paints under the ECON column`);
});
