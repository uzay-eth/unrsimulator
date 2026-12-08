// Phone layout: ECON stays clear of the touch controls (joystick zone 230 px bottom left, button column right, chat
// line 236 px up); the long-press ring keeps still under reduced motion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync(new URL('./econ.css', import.meta.url), 'utf8');
const UI_CSS = readFileSync(new URL('../ui/ui.css', import.meta.url), 'utf8');

/** Rules (selector -> body) of the CSS, flat, with the @media they sit in. */
function rules(css, inMedia = null) {
  const out = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const sel = src.slice(i, open).trim();
    if (sel.startsWith('@')) { // @media (its rules are read), @keyframes / @property (skipped whole)
      let depth = 1, j = open + 1;
      while (depth && j < src.length) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
      if (sel.startsWith('@media')) out.push(...rules(src.slice(open + 1, j - 1), sel));
      i = j;
      continue;
    }
    const close = src.indexOf('}', open);
    out.push({ media: inMedia, sel, body: src.slice(open + 1, close) });
    i = close + 1;
  }
  return out;
}
const R = rules(CSS);

// a stray '}' at the top level makes the browser read the next @media block as a bad selector and drop it whole (the
// rules() reader above would not notice): every brace outside the comments closes one that was opened
test('econ.css: the braces balance (a stray one drops the block after it)', () => {
  let depth = 0;
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')); // the comments blanked, lines kept
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; assert.ok(depth >= 0, `a '}' that closes nothing, line ${src.slice(0, i).split('\n').length}`); }
  }
  assert.equal(depth, 0, 'every block closed');
});
const find = (selPart, media = null) => R.filter((r) => r.sel.includes(selPart) && (media === null ? !r.media : r.media?.includes(media)));

test('the control-zone numbers match src/ui/ui.css and are CSS variables', () => {
  assert.match(UI_CSS, /\.joy-zone \{[^}]*width: calc\(var\(--sal\) \+ 230px\)/);
  assert.match(UI_CSS, /\.touch-btns \{[^}]*right: calc\(var\(--sar\) \+ 18px\)/);
  assert.match(CSS, /--econ-ctl-bottom: calc\(var\(--sab, 0px\) \+ 236px\);/);
  assert.match(CSS, /--econ-btn-col: calc\(var\(--sar, 0px\) \+ 176px\);/);
  assert.match(CSS, /--econ-joy: calc\(var\(--sal, 0px\) \+ 230px\);/);
});

test('portrait phone: the inventory sheet ends above the touch controls, its height capped to the room above', () => {
  const sheet = find('.compact .econ-inv.mmo-win').find((r) => /bottom:/.test(r.body));
  assert.ok(sheet);
  assert.match(sheet.body, /bottom: var\(--econ-ctl-bottom\)/);
  assert.match(sheet.body, /max-height: min\(74vh, calc\(100vh - var\(--econ-ctl-bottom\) - var\(--sat, 0px\) - 56px\)\)/);
});

test('landscape phone: the side panel stands left of the button column; the task dialogue between the two zones', () => {
  const panel = find('.compact .econ-inv.mmo-win', 'max-height: 520px').find((r) => /right:/.test(r.body));
  assert.ok(panel);
  assert.match(panel.body, /right: var\(--econ-btn-col\)/);
  assert.match(panel.body, /width: min\(372px, var\(--econ-mid\)\)/);
  const mid = find('.compact .econ-inv', 'max-height: 520px').find((r) => /--econ-mid/.test(r.body) && /--e-slot/.test(r.body));
  assert.match(mid.body, /--econ-mid: max\(calc\(100vw - var\(--econ-joy\) - var\(--econ-btn-col\) - 16px\),/);
});

test('the long-press ring does not sweep under reduced motion', () => {
  const ring = find('.econ-ring.is-on', 'prefers-reduced-motion');
  assert.equal(ring.length, 1);
  assert.match(ring[0].body, /animation: none/);
});

// ---- the ECON HUD slot (econ.css): fixed per HUD regime, moved only by classes, media queries and DOM state; nothing
// measured. tools/econ-fit.mjs measures it in every state on the real CSS; these pin the numbers the slot is made of.
const PORTRAIT = 'not all and (max-height: 520px) and (orientation: landscape)';
const LAND = '(max-height: 520px) and (orientation: landscape)';
const px = (body, prop) => { const m = body.match(new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+);`)); return m ? m[1].trim() : null; };
const only = (sel, media = null) => R.filter((r) => r.sel.trim() === sel && (media === null ? !r.media : r.media === `@media ${media}` || r.media?.includes(media)));

test('one slot: the dialogue, the card and the prompt in one clipped wrapping column; what does not fit folds away', () => {
  const col = only('.econ-col')[0];
  assert.equal(px(col.body, 'z-index'), '6');
  assert.equal(px(col.body, 'display'), 'flex');
  assert.equal(px(col.body, 'flex-flow'), 'column wrap');
  assert.equal(px(col.body, 'overflow'), 'hidden');
  assert.equal(px(col.body, 'pointer-events'), 'none', 'the empty slot lets clicks through');
  assert.equal(px(col.body, '--econ-top'), 'max(var(--econ-t0), var(--econ-t1), var(--econ-t2))');
  assert.equal(px(col.body, 'height'), 'max(0px, calc(100vh - var(--econ-top) - max(var(--econ-floor), var(--econ-floor2, 0px), var(--econ-floor3, 0px), var(--econ-floor4, 0px))))');
  // the 0 px lead item: every part that does not fit wraps out of the box, none overflows it
  const lead = only('.econ-col::before')[0];
  assert.equal(px(lead.body, 'height'), '0');
  assert.equal(px(lead.body, 'width'), '100%');
  assert.equal(px(only('.econ-col > .econ-dock')[0].body, 'flex'), '1 1 38px', 'the card: at least its head');
  assert.equal(px(only('.econ-col > .econ-task-dlg')[0].body, 'flex'), '1 1 var(--econ-dlg-min)');
  assert.equal(px(only('.econ-col > *')[0].body, 'flex'), 'none', 'the prompt: whole or not at all');
});

test('desktop: the slot stands at the right under the round map; every top and floor counts', () => {
  const col = only('.econ-col')[0];
  assert.equal(px(col.body, 'right'), 'calc(var(--sar, 0px) + 16px)');
  assert.equal(px(col.body, 'width'), '300px');
  assert.equal(px(col.body, '--econ-floor'), 'calc(var(--sab, 0px) + 8px)', 'the bare floor: the 8 px gap');
  assert.equal(px(col.body, 'height'), 'max(0px, calc(100vh - var(--econ-top) - max(var(--econ-floor), var(--econ-floor2, 0px), var(--econ-floor3, 0px), var(--econ-floor4, 0px))))', 'every floor counts');
  // the numbers are the probe's (calibration.test.mjs); a desktop rule never reaches the compact HUD
  const desk = R.filter((r) => /\.econ-col\b/.test(r.sel) && /--econ-(t\d|floor\d?)\s*:/.test(r.body) && !/(?<!:not\()\.compact\b/.test(r.sel) && r.sel !== '.econ-col');
  assert.ok(desk.length >= 10, 'the desktop tops and floors');
  for (const r of desk) assert.match(r.sel, /:not\(\.compact\)/, `${r.sel}: desktop only`);
  const dc = only('.unr-ui.compact:not(.is-mobile) .econ-col')[0];
  assert.equal(px(dc.body, 'right'), 'calc(var(--sar, 0px) + 16px)', 'a compact desktop window: at the right too');
  assert.equal(px(dc.body, 'height'), 'max(0px, calc(100vh - var(--econ-top) - max(var(--econ-floor), var(--econ-floor2), var(--econ-floor3), var(--econ-floor4))))', 'every floor counts');
  assert.equal(R.filter((r) => /\.econ-(dock|mkt-prompt)\.is-compact/.test(r.sel)).length, 0, 'no script-set phone class left');
  assert.equal(R.filter((r) => r.sel.trim() === '.econ-task-dlg' && /(^|;)\s*(left|bottom|position):/.test(r.body)).length, 0, 'the dialogue has no place of its own');
});

// the numbers (every top and floor) are the probe's (calibration.test.mjs); these pin where the slot stands and how
test('phone portrait: the slot at the left, under the corner and the trackers, above the chat', () => {
  const base = only('.unr-ui.compact .econ-col')[0];
  assert.equal(px(base.body, '--econ-t0'), 'calc(var(--calm-col-bottom, calc(var(--sat, 0px) + 56px)) + 8px)', 'calm: 8 px under its corner');
  assert.match(px(base.body, '--econ-w'), /var\(--mm, 112px\) - 8px/, 'never into the right column');
  assert.equal(px(base.body, 'left'), 'calc(var(--sal, 0px) + 12px)');
  assert.equal(px(base.body, 'height'), 'max(0px, calc(100vh - var(--econ-top) - max(var(--econ-floor), var(--econ-floor2), var(--econ-floor3), var(--econ-floor4))))', 'every floor counts');
  assert.equal(px(base.body, '--econ-top'), 'max(var(--econ-t0), var(--econ-t1), var(--econ-t2), var(--econ-t3))', 'every top counts');
  // every portrait rule is keyed on the touch HUD (.is-mobile) inside a portrait query: none reaches a landscape strip
  // or a desktop window (the F3 class: a portrait top that out-specified the landscape strip's)
  for (const r of R.filter((x) => x.media?.includes('orientation: portrait') && /\.econ-col/.test(x.sel))) assert.match(r.sel, /\.is-mobile/, r.sel);
  assert.ok(!R.some((r) => !r.media && /\.unr-ui\.compact(\.is-mobile)?:not\(\.calm\)[^,]* \.econ-col$/.test(r.sel) && /--econ-t0/.test(r.body)), 'no calm-off top outside a regime query');
  // the dialogue's words scroll inside the slot; with YEAR's building bar up it is one line
  assert.match(only('.unr-ui.compact .econ-task-dlg .econ-dlg-text')[0].body, /font-size/);
  assert.match(only('.econ-task-dlg .econ-dlg-text')[0].body, /overflow-y: auto/);
  assert.equal(px(only('.unr-ui.compact:has(.yr-bldg-bar:not([hidden])) .econ-col')[0].body, '--econ-dlg-min'), '54px');
  assert.ok(only('.unr-ui.compact:has(.yr-bldg-bar:not([hidden])) .econ-task-dlg')[0].body.includes('grid-template-columns'));
});

test('phone landscape: one strip between the joystick zone and the button column; the card and prompt at its top, the dialogue at its bottom', () => {
  const strip = R.find((r) => r.media?.includes(LAND) && r.sel.trim() === '.unr-ui.compact .econ-col' && /--econ-w/.test(r.body));
  assert.equal(px(strip.body, 'left'), 'calc(var(--sal, 0px) + 248px)', 'right of the 230 px joystick zone');
  assert.equal(px(strip.body, '--econ-w'), 'min(320px, calc(100vw - var(--sal, 0px) - var(--sar, 0px) - 432px))', 'left of the 176 px button column');
  assert.equal(px(strip.body, '--econ-t0'), 'calc(var(--sat, 0px) + 64px)', 'the HUD\'s top row (56 px) and 8 px');
  assert.match(px(strip.body, 'height'), /\(var\(--econ-w\) - 200px\) \* 1000/, 'a strip under 200 px is no slot');
  const dlg = R.find((r) => r.media?.includes(LAND) && r.sel.trim() === '.unr-ui.compact .econ-task-dlg');
  assert.equal(px(dlg.body, 'margin-top'), 'auto', 'at the strip\'s bottom');
  // the Talk prompt and YEAR's bar stand over the strip: it starts under them, never hides for them
  assert.ok(!R.some((r) => r.media?.includes(LAND) && /talk-hint|yr-bldg-bar/.test(r.sel) && /visibility: hidden/.test(r.body)), 'no hide for the Talk prompt or the bar');
});

// client worst case: a phone's passive lines without the MMO shell have no cap but their number (3 x 200
// characters): upright the floors stand over them (calibration.test.mjs); on a landscape phone they fill the strip and
// the slot gives way to them up to 1019 px (from 1020 px they wrap less and its floor stands over them,
// calibration.test.mjs); a tablet held sideways has its slot at the right, clear of them
test('phone, no MMO shell: the slot gives way to the passive chat lines on a landscape phone up to 1019 px only', () => {
  const rule = R.filter((r) => r.sel.trim() === '.unr-ui.compact.is-mobile .ui-hud:not(.mmo-esc-on):has(.chat.is-moba .chat-feed:not([hidden])) .econ-col' && /visibility/.test(r.body));
  assert.equal(rule.length, 1, 'one rule');
  assert.equal(rule[0].media, `@media ${LAND} and (max-width: 1019px)`);
  assert.match(rule[0].body, /visibility: hidden/);
  assert.ok(!R.some((r) => /\.ui-hud\.mmo-esc-on[^,]*\.chat-feed:not\(\[hidden\]\)/.test(r.sel) && /visibility: hidden/.test(r.body)), 'the MMO shell caps the lines: no hide there');
});

// client (QA P3 follow-up): the phone's wrapped one-line dialogue (88 px at 375-390 px) must not reach YEAR's
// building bar (244 px down up to 640 px wide): while the bar shows the slot ends 8 px above it
test('portrait phone up to 640 px: while YEAR\'s building bar shows the slot ends 8 px above it', () => {
  const rule = R.find((r) => r.media === '@media (orientation: portrait) and (max-width: 640px)' && r.sel.trim() === '.unr-ui.compact.is-mobile:has(.yr-bldg-bar:not([hidden])) .ui-hud .econ-col');
  assert.ok(rule, 'the rule');
  assert.equal(px(rule.body, '--econ-floor2'), 'calc(100vh - var(--sat, 0px) - 236px)', 'the bar\'s top (sat + 244) less 8 px');
});

test('under a HUD modal the column and the dialogue are hidden in every build (no .mmo-on needed)', () => {
  const m = find('.ui-hud.has-modal .econ-col');
  assert.equal(m.length, 1);
  assert.match(m[0].sel, /^\.ui-hud\.has-modal \.econ-col, \.ui-hud\.has-modal \.econ-task-dlg$/);
  assert.match(m[0].body, /visibility: hidden/);
  assert.equal(R.filter((r) => /\.mmo-on\.has-modal/.test(r.sel) && /econ/.test(r.sel)).length, 0);
});

test('landscape phone: a confirm (Destroy, page) stays clear of the joystick zone and the button column (sal 0 and 47)', async () => {
  const { cssRules, cascade, decl, evalLength } = await import('./csstest.mjs');
  const { setupDom } = await import('./testdom.mjs');
  const rules = [...cssRules(readFileSync(new URL('../mmo/mmo.css', import.meta.url), 'utf8')), ...cssRules(CSS)];
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui compact';
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  const inv = dom.el('section'); inv.className = 'mmo-win econ-inv';
  const dlg = dom.el('section'); dlg.className = 'mmo-win econ-confirm';
  layer.append(inv, dlg); root.append(layer); dom.doc.body.append(root);
  const landscape = (m) => m.includes('orientation: landscape') && m.includes('max-height: 520px');
  const get = (p) => cascade(dlg, rules, p, { media: landscape });
  assert.equal(get('transform'), 'none', 'not centred on the screen (and no .mmo-win + .mmo-win offset)');
  assert.equal(get('top'), 'auto');
  const base = R.find((r) => !r.media && r.sel.startsWith('.econ-inv, .econ-confirm') && /--econ-joy:/.test(r.body)); // the touch controls' zones
  const room = R.find((r) => r.media && landscape(r.media) && /--econ-mid:/.test(r.body));
  for (const [vw, vh, sal, sar, sab, sat] of [[844, 390, 0, 0, 0, 0], [844, 390, 47, 47, 21, 0], [667, 375, 0, 0, 0, 0]]) {
    const vars = { '--sal': sal + 'px', '--sar': sar + 'px', '--sab': sab + 'px', '--sat': sat + 'px',
      '--econ-joy': decl(base.body, '--econ-joy'), '--econ-btn-col': decl(base.body, '--econ-btn-col'),
      '--econ-joy-edge': decl(room.body, '--econ-joy-edge'), '--econ-mid': decl(room.body, '--econ-mid') };
    const L = (p) => evalLength(get(p), { vars, vw, vh });
    const left = L('left'), right = L('right'), maxW = L('max-width');
    const avail = vw - left - right;
    const w = Math.min(maxW, avail);
    const x = left + (avail - w) / 2; // margin: 0 auto
    const joyEnd = sal + 230; // .joy-zone: calc(var(--sal) + 230px) wide
    const btnStart = vw - (sar + 18 + 148); // .touch-btns: right sar + 18, 148 wide
    const tag = `${vw}x${vh} sal ${sal}`;
    assert.ok(x >= joyEnd, `${tag}: starts at ${x}, right of the joystick zone (${joyEnd})`);
    assert.ok(x + w <= btnStart, `${tag}: ends at ${x + w}, left of the buttons (${btnStart})`);
    assert.ok(w >= 200, `${tag}: still ${w} px wide`);
    const bottom = L('bottom'), maxH = L('max-height');
    assert.ok(bottom >= sab, `${tag}: above the bottom safe area`);
    assert.ok(vh - bottom - maxH >= sat, `${tag}: its tallest form stays below the top safe area`);
  }
});
