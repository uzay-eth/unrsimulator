// The Bag ends above the key list (src/ui/hud.js .hud-hint) while it shows on a desktop: the first minute of a first
// visit, and H. Seen live at 1440x900 as a visitor: the Bag ran under the list. (The Character window's shell is the
// MMO shell's, src/mmo, which fits it above the list itself.)
// The test DOM has no layout engine and cannot wrap text, so the list's top is the measured one: Chromium on Linux
// and on the Studio Mac (macOS fonts), the public build's HUD (calm, the MMO shell with the Esc menu) with its full
// key list (hud.js's keys, the broom's T, the snowball's Ctrl and F), with and without the chat (it moves the list),
// the most of the four at each width. The Bag's box comes from the declared lengths in econ.css (the rules read from
// the source; csstest.mjs evaluates their calc / min / max / var): standing from its top it ends at top + max-height,
// centred at the middle + half its max-height; its pages are longer than it can show, so it is at its max-height.
// The rows of the list at each width are also checked by tools/econ-fit.mjs over every CSS breakpoint (not npm test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules, decl, evalLength } from './csstest.mjs';

const readCss = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ECON = cssRules(readCss('./econ.css'));
const MMO = cssRules(readCss('../mmo/mmo.css'));

// the list's top, px from the bottom of the screen, at the public build's HUD (measured, the most of Linux / macOS,
// with / without the chat): 3 rows of 13 px keys at 1181 px and wider (it stands centred on half the screen), more below
const MEASURED = [
  { vw: 1920, vh: 1080, top: 120 },
  { vw: 1440, vh: 900, top: 147 }, // the live check: 3 rows, 95 px tall over the 52 px of the Level strip
  { vw: 1366, vh: 768, top: 147 },
  { vw: 1280, vh: 800, top: 147 },
  { vw: 1024, vh: 768, top: 175 },
  { vw: 900, vh: 700, top: 198 },
  { vw: 800, vh: 720, top: 225 },
];

const maxW = (media) => { const m = /max-width:\s*(\d+)px/.exec(media || ''); return m ? +m[1] : null; };
const applies = (r, vw) => !r.media || (maxW(r.media) != null && vw <= maxW(r.media) && !/height|orientation|min-width/.test(r.media));
/** The last value of prop among the rules whose selector is exactly sel (in source order, their @media applying). */
const valueAt = (rules, sel, prop, vw) => {
  let v = null;
  for (const r of rules) if (r.sel === sel && applies(r, vw)) v = decl(r.body, prop) ?? v;
  return v;
};
const px = (expr, { vw, vh, vars }) => evalLength(String(expr).replace(/(-?[\d.]+)%/g, (_, n) => `${(n * vh) / 100}px`), { vars, vw, vh });

/** The calm desktop HUD's key list room (econ.css), or null where the stylesheet has none. */
function hintRoom(vw, vh) {
  const room = valueAt(ECON, '.unr-ui:not(.is-mobile) .ui-hud', '--econ-hint-room', vw);
  if (!room) return null;
  const vars = {
    '--sat': '0px', '--sab': '0px',
    '--econ-hint-b': valueAt(ECON, '.unr-ui:not(.is-mobile):not(.compact) .ui-hud.mmo-on.mmo-esc-on', '--econ-hint-b', vw),
    '--econ-hint-rows': valueAt(ECON, '.unr-ui.calm:not(.is-mobile) .ui-hud', '--econ-hint-rows', vw),
  };
  return { px: px(room, { vw, vh, vars }), vars: { ...vars, '--econ-hint-room': room } };
}

/** The Bag's bottom while the key list shows (calm, desktop): its rule for that moment, else its usual one. */
function windowBottom(vw, vh) {
  const room = hintRoom(vw, vh);
  const vars = { '--sat': '0px', '--sab': '0px', ...(room?.vars || {}) };
  const hintRule = ECON.find((r) => !r.media && r.sel.startsWith('.unr-ui:not(.is-mobile):not(.compact) .ui-hud')
    && r.sel.includes('.calm-hud.calm-hints') && r.sel.includes('.econ-inv.mmo-win'));
  if (hintRule) {
    const top = px(decl(hintRule.body, 'top'), { vw, vh, vars });
    const max = px(decl(hintRule.body, 'max-height'), { vw, vh, vars });
    assert.equal(decl(hintRule.body, 'transform'), 'none', 'it stands from its top');
    return top + max;
  }
  // its usual place: centred on the screen (econ.css .econ-inv.mmo-win)
  const base = ECON.find((r) => r.sel.startsWith('.econ-inv.mmo-win, .mmo-win + .econ-inv.mmo-win'));
  assert.equal(decl(base.body, 'top'), '50%');
  return vh / 2 + px(decl(base.body, 'max-height'), { vw, vh, vars }) / 2;
}

for (const { vw, vh, top } of MEASURED) {
  test(`${vw}x${vh}: the key list's room covers the list as drawn (its top ${top} px from the bottom)`, () => {
    const room = hintRoom(vw, vh);
    assert.ok(room, 'econ.css gives the key list a room on a desktop');
    assert.ok(room.px >= top, `room ${room.px} px < the list's ${top} px`);
  });
  test(`${vw}x${vh}: the Bag ends above the key list`, () => {
    const bottom = windowBottom(vw, vh);
    assert.ok(bottom <= vh - top, `the Bag ends at ${Math.round(bottom)} px; the list starts at ${vh - top} px`);
  });
}

// The measured rows are Chromium's (Linux, macOS). Another engine, a minimum font size or zoom may wrap the list into
// more, so while the Bag is open the list keeps to its room's rows (max-height, overflow
// hidden): its top, the bottom offset plus that height (border-box), is never above the room at any band's width.
const CLAMP_SEL = '.unr-ui:not(.is-mobile):not(.compact) .ui-hud:has(.econ-inv.mmo-win) > .hud-hint';
const BANDS = [
  // the public build's calm HUD (each band of --econ-hint-rows) and the core HUD's; with the MMO shell's Esc menu
  ...[1920, 1440, 1165, 1164, 909, 908, 821, 820, 701].map((vw) => ({ hud: 'calm', vw })),
  ...[1920, 1220, 1219, 832, 831, 701].map((vw) => ({ hud: 'core', vw })),
];
for (const { hud, vw } of BANDS) {
  test(`${hud} ${vw} px: with a window open the key list is clamped to its room's rows and stays inside the room`, () => {
    const clamp = ECON.find((r) => !r.media && r.sel === CLAMP_SEL);
    assert.ok(clamp, 'econ.css clamps the key list while the Bag is open');
    assert.equal(decl(clamp.body, 'overflow'), 'hidden');
    const rowsSel = hud === 'calm' ? '.unr-ui.calm:not(.is-mobile) .ui-hud' : '.unr-ui:not(.calm):not(.is-mobile) .ui-hud';
    const vars = {
      '--sab': '0px',
      '--econ-hint-b': valueAt(ECON, '.unr-ui:not(.is-mobile):not(.compact) .ui-hud.mmo-on.mmo-esc-on', '--econ-hint-b', vw),
      '--econ-hint-rows': valueAt(ECON, rowsSel, '--econ-hint-rows', vw),
    };
    const vh = 900;
    const listTop = px(vars['--econ-hint-b'], { vw, vh, vars }) + px(decl(clamp.body, 'max-height'), { vw, vh, vars });
    const room = px(valueAt(ECON, '.unr-ui:not(.is-mobile) .ui-hud', '--econ-hint-room', vw), { vw, vh, vars });
    assert.ok(listTop <= room, `the clamped list reaches ${listTop} px from the bottom; the room is ${room} px`);
  });
}

test('the Bag\'s body scrolls and its head (title and ×) stays outside the scrolling part', () => {
  // src/mmo/mmo.css: the window is a flex column, the head a sibling of the body, and the body is the part that
  // scrolls (flex 1 1 auto, min-height 0, overflow-y auto). With the MMO shell that rule alone scrolls the Bag's body:
  // econ.css declares no overflow on it there
  const win = MMO.find((r) => r.sel === '.mmo-win');
  assert.equal(decl(win.body, 'display'), 'flex');
  assert.equal(decl(win.body, 'flex-direction'), 'column');
  const mBody = MMO.find((r) => r.sel === '.mmo-win-body').body;
  assert.equal(decl(mBody, 'overflow-y'), 'auto');
  assert.equal(decl(mBody, 'min-height'), '0');
  assert.equal(decl(mBody, 'flex'), '1 1 auto');
  assert.equal(decl(MMO.find((r) => r.sel === '.mmo-win-head').body, 'flex'), 'none');
  const own = ECON.find((r) => r.sel === '.econ-inv-body').body;
  for (const p of ['overflow', 'overflow-y', 'flex', 'min-height']) assert.equal(decl(own, p), null, `.econ-inv-body sets no ${p}`);
  // without the MMO shell (no mmo.css) the Bag's body gets the same scroll from econ.css, only outside .mmo-on
  const noMmo = ECON.find((r) => r.sel === '.econ-inv-body:not(.mmo-on *)');
  assert.ok(noMmo, 'a no-MMO scroll rule');
  for (const p of ['overflow-y', 'min-height', 'flex']) assert.equal(decl(noMmo.body, p), decl(mBody, p), p + ' as the shell\'s');
});

test('a compact desktop window (a sheet): the key list waits while a window is open', () => {
  const r = ECON.find((x) => x.sel.startsWith('.unr-ui.compact .ui-hud:is(.mmo-has-win') && x.sel.endsWith('.hud-hint'));
  assert.ok(r, 'econ.css hides the key list on compact while a window is open');
  assert.equal(decl(r.body, 'visibility'), 'hidden');
});
