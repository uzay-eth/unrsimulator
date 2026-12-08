// Client (spec 11, the room rule at each regime's worst case): every top and floor of the ECON HUD slot in
// econ.css is a number from the worst-case probe, never a guess. tools/econ-fit/calibration.txt is the output of
//   node tools/econ-fit.mjs --ideal --jobs=2 > ideal.log && node tools/econ-fit/calibrate.mjs ideal.log
// (each neighbour's worst edge in the slot's column per regime, width bucket and shell, 8 px margin included); here
// each CSS constant is read off the rule that sets it and must equal the worst of the table rows it stands for. A
// constant edited by hand, or a table regenerated after a neighbour grew, fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync(new URL('./econ.css', import.meta.url), 'utf8');
const TABLE = readFileSync(new URL('../../tools/econ-fit/calibration.txt', import.meta.url), 'utf8');

/** Rules (selector -> body) of the CSS, flat, with the @media they sit in. */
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
    out.push({ media: inMedia, sel: sel.replace(/\s+/g, ' '), body: src.slice(open + 1, close) });
    i = close + 1;
  }
  return out;
}
const R = rules(CSS);
const ROWS = TABLE.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
  const [reg, width, el, side, value, shells] = l.split(' | ');
  const m = value.match(/^(top|floor) (sat\+|sab\+|vh-sat-|vh-sab-)(\d+)/);
  return { reg, width, el, side, form: `${m[1]} ${m[2]}`, n: Number(m[3]), shells: shells.split(', ').map((s) => s.split(' ')) };
});

const CALC = {
  'top sat+': (n) => `calc(var(--sat, 0px) + ${n}px)`,
  'floor sab+': (n) => `calc(var(--sab, 0px) + ${n}px)`,
  'floor vh-sat-': (n) => `calc(100vh - var(--sat, 0px) - ${n}px)`,
  'top vh-sab-': (n) => `calc(100vh - var(--sab, 0px) - ${n}px)`,
};
/**
 * The worst of the table rows for one constant: regime (or regimes), width buckets, elements, side, and the shell words every
 * counted shell must have (e.g. ['no-mmo', 'bar']). A sat+/sab+ value is worst at its largest, a vh- value at its
 * smallest. Fails when no row matches (a row that disappears from the table is a change to review too).
 */
function worst({ reg, widths, els, side, shells = [] }) {
  const regs = [reg].flat();
  const hit = ROWS.filter((r) => regs.includes(r.reg) && widths.includes(r.width) && els.includes(r.el) && r.side === side && r.shells.some((sh) => shells.every((w) => sh.includes(w))));
  assert.ok(hit.length, `table rows for ${reg} ${widths} ${els} ${side} ${shells}`);
  const forms = [...new Set(hit.map((r) => r.form))];
  assert.equal(forms.length, 1, `one form for ${reg} ${els}: ${forms}`);
  const ns = hit.map((r) => r.n);
  return CALC[forms[0]](forms[0].includes('vh-') ? Math.min(...ns) : Math.max(...ns));
}
const prop = (body, p) => body.match(new RegExp(`(?:^|[;{\\s])${p}:\\s*([^;]+);`))?.[1].trim() ?? null;
function css(media, sel, p) {
  const r = R.filter((x) => x.sel === sel && (media === null ? !x.media : x.media === `@media ${media}`) && prop(x.body, p) !== null);
  assert.equal(r.length, 1, `one rule ${media} ${sel} sets ${p}`);
  return prop(r[0].body, p);
}

// [what, media, selector, property, table rows]
const PORT = '(orientation: portrait)';
const W = { '..340': ['..340'], '..520': ['..340', '341..520'], '341..520': ['341..520'], '521..640': ['521..640'], '..640': ['..340', '341..520', '521..640'], '641..': ['641..700', '701..749', '750..779', '780..879', '880..1019', '1020..'], '641..700': ['641..700'], '701..': ['701..749', '750..779', '780..879', '880..1019', '1020..'], '701..1019': ['701..749', '750..779', '780..879', '880..1019'], '1020..': ['1020..'] };
const ALL = [...W['..640'], ...W['641..']], GT340 = ALL.filter((w) => w !== '..340');
const M = '.unr-ui.compact.is-mobile';
export const CONSTANTS = [
  // phone or tablet held upright
  ['portrait <=340: the core HUD\'s chips (five rows)', `${PORT} and (max-width: 340px)`, `${M}:not(.calm) .econ-col`, '--econ-t0', { reg: 'phone-port', widths: W['..340'], els: ['chip'], side: 'over', shells: ['no-calm', 'no-mmo'] }],
  ['portrait: the core HUD\'s chips', PORT, `${M}:not(.calm) .econ-col`, '--econ-t0', { reg: 'phone-port', widths: GT340, els: ['chip'], side: 'over', shells: ['no-calm', 'no-mmo'] }],
  ['portrait <=340: the core HUD\'s chips and the MMO strip', `${PORT} and (max-width: 340px)`, `${M}:not(.calm) .ui-hud.mmo-esc-on .econ-col`, '--econ-t0', { reg: 'phone-port', widths: W['..340'], els: ['chip', 'mmo-bottom'], side: 'over', shells: ['no-calm', 'mmo'] }],
  ['portrait: the core HUD\'s chips and the MMO strip', PORT, `${M}:not(.calm) .ui-hud.mmo-esc-on .econ-col`, '--econ-t0', { reg: 'phone-port', widths: GT340, els: ['chip', 'mmo-bottom'], side: 'over', shells: ['no-calm', 'mmo'] }],
  // a visitor (VITE_STUDENT_GATE=1): the Visitor chip in the chips' column, before the Level chip
  ...[['..340', `${PORT} and (max-width: 340px)`, W['..340']], ['341..520', `${PORT} and (max-width: 520px)`, W['341..520']], ['521..', PORT, ALL.filter((w) => !W['..520'].includes(w))]].flatMap(([w, media, widths]) => [
    [`portrait ${w}, a visitor: the chips' column with the Visitor chip`, media, `${M}:not(.calm):has(.hud-tl > .chip-visitor:not([hidden])) .ui-hud:not(.mmo-esc-on) .econ-col`, '--econ-t0', { reg: 'phone-port', widths, els: ['chip-visitor'], side: 'over', shells: ['no-calm', 'no-mmo'] }],
    [`portrait ${w}, a visitor: the chips' column with the Visitor chip and the MMO strip`, media, `${M}:not(.calm):has(.hud-tl > .chip-visitor:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t0', { reg: 'phone-port', widths, els: ['chip-visitor', 'mmo-bottom'], side: 'over', shells: ['no-calm', 'mmo'] }],
  ]),
  // ...and calm's corner on a phone with it (#358): the Visitor chip under the clock and the MMO strip, the Help chip under it
  ...[['<=520', `${PORT} and (max-width: 520px)`, W['..520']], ['>520', PORT, ALL.filter((w) => !W['..520'].includes(w))]].flatMap(([w, media, widths]) => [
    [`portrait ${w}, calm, a visitor: calm's Visitor chip`, media, `${M}.calm:has(.hud-tl > .chip-visitor:not([hidden])) .ui-hud:not(.mmo-esc-on) .econ-col`, '--econ-t3', { reg: 'phone-port', widths, els: ['chip-visitor'], side: 'over', shells: ['calm', 'no-mmo'] }],
    [`portrait ${w}, calm, MMO, a visitor: calm's Visitor chip under the MMO strip`, media, `${M}.calm:has(.hud-tl > .chip-visitor:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t3', { reg: 'phone-port', widths, els: ['chip-visitor'], side: 'over', shells: ['calm', 'mmo'] }],
    [`portrait ${w}, calm, a visitor: calm's Help chip under the Visitor chip`, media, `${M}.calm:has(.hud-tl > .chip-visitor:not([hidden])):has(.help-hint.show:not(.is-noroom)) .ui-hud:not(.mmo-esc-on) .econ-col`, '--econ-t3', { reg: 'phone-port', widths, els: ['chip-visitor', 'help-hint@visitor'], side: 'over', shells: ['calm', 'no-mmo'] }],
  ]),
  ['portrait: the core HUD\'s Help pill', PORT, `${M}:not(.calm):has(.help-hint.show) .ui-hud .econ-col`, '--econ-t3', { reg: 'phone-port', widths: ALL, els: ['help-hint'], side: 'over', shells: ['no-calm'] }],
  ['portrait >520: the MMO quest tracker', PORT, `:root:has(.mmo-tracker:not([hidden])) ${M} .econ-col`, '--econ-t1', { reg: 'phone-port', widths: ALL.filter((w) => !W['..520'].includes(w)), els: ['mmo-tracker'], side: 'over', shells: ['mmo'] }],
  ['portrait <=520: the MMO quest tracker', `${PORT} and (max-width: 520px)`, `:root:has(.mmo-tracker:not([hidden])) ${M} .econ-col`, '--econ-t1', { reg: 'phone-port', widths: W['..520'], els: ['mmo-tracker'], side: 'over', shells: ['mmo'] }],
  ['portrait: the MMO pin card', PORT, `:root:has(.mmo-pin-card:not([hidden])) ${M} .econ-col`, '--econ-t1', { reg: 'phone-port', widths: ALL, els: ['mmo-pin-card'], side: 'over', shells: ['mmo'] }],
  ['portrait <=340: the Advisor\'s line (MMO)', `${PORT} and (max-width: 340px)`, `:root:has(.yr-adv-tracker:not([hidden])) ${M} .ui-hud.mmo-esc-on .econ-col`, '--econ-t1', { reg: 'phone-port', widths: W['..340'], els: ['yr-adv-tracker'], side: 'over', shells: ['mmo'] }],
  ['portrait 341-520: the Advisor\'s line (MMO)', `${PORT} and (max-width: 520px)`, `:root:has(.yr-adv-tracker:not([hidden])) ${M} .ui-hud.mmo-esc-on .econ-col`, '--econ-t1', { reg: 'phone-port', widths: W['341..520'], els: ['yr-adv-tracker'], side: 'over', shells: ['mmo'] }],
  ['portrait 521-640: the Advisor\'s line (MMO)', `${PORT} and (min-width: 521px) and (max-width: 640px)`, `:root:has(.yr-adv-tracker:not([hidden])) ${M} .ui-hud.mmo-esc-on .econ-col`, '--econ-t1', { reg: 'phone-port', widths: W['521..640'], els: ['yr-adv-tracker'], side: 'over', shells: ['mmo'] }],
  ['portrait >640: the Advisor\'s line at its desktop place', `${PORT} and (min-width: 641px)`, `:root:has(.yr-adv-tracker:not([hidden])) ${M} .econ-col`, '--econ-t2', { reg: 'phone-port', widths: W['641..'], els: ['yr-adv-tracker'], side: 'over' }],
  ['portrait >640: YEAR\'s building bar at its desktop place', `${PORT} and (min-width: 641px)`, `${M}:has(.yr-bldg-bar:not([hidden])) .econ-col`, '--econ-t2', { reg: 'phone-port', widths: W['641..'], els: ['yr-bldg-bar'], side: 'over' }],
  ['portrait <=640, no MMO: above the Advisor\'s line', `${PORT} and (max-width: 640px)`, `:root:has(.yr-adv-tracker:not([hidden])) ${M} .ui-hud:not(.mmo-esc-on) .econ-col`, '--econ-floor2', { reg: 'phone-port', widths: W['..640'], els: ['yr-adv-tracker'], side: 'under', shells: ['no-mmo'] }],
  ['portrait <=640: above YEAR\'s building bar', `${PORT} and (max-width: 640px)`, `${M}:has(.yr-bldg-bar:not([hidden])) .ui-hud .econ-col`, '--econ-floor2', { reg: 'phone-port', widths: W['..640'], els: ['yr-bldg-bar'], side: 'under' }],
  ['portrait, MMO: the chat box and the joystick zone', PORT, `${M} .ui-hud.mmo-esc-on .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat', 'chat-moba-btn', 'joy-zone'], side: 'under', shells: ['mmo', 'chatbox', 'no-lines'] }],
  ['portrait, MMO: the chat box with its capped lines', PORT, `${M} .ui-hud.mmo-esc-on:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat', 'chat-line', 'chat-moba-btn', 'joy-zone'], side: 'under', shells: ['mmo', 'chatbox', 'lines'] }],
  ['portrait, MMO: the always-on chat', PORT, `${M} .ui-hud.mmo-esc-on:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat-bar', 'chat-line', 'joy-zone'], side: 'under', shells: ['mmo', 'chat-always'] }],
  ['portrait, no MMO: the Chat button', PORT, `${M} .ui-hud:not(.mmo-esc-on) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat', 'chat-moba-btn', 'joy-zone'], side: 'under', shells: ['no-mmo', 'chatbox', 'no-bar', 'no-lines'] }],
  ['portrait, no MMO: the Chat button over the quick bar', PORT, `${M} .ui-hud:not(.mmo-esc-on).has-bar .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat', 'chat-moba-btn', 'joy-zone', 'qbar'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'no-lines'] }],
  ['portrait, no MMO: the always-on chat', PORT, `${M} .ui-hud:not(.mmo-esc-on):has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat-bar', 'chat-line', 'joy-zone'], side: 'under', shells: ['no-mmo', 'chat-always', 'no-bar'] }],
  ['portrait, no MMO: the always-on chat over the quick bar', PORT, `${M} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: ALL, els: ['chat-bar', 'chat-line', 'joy-zone', 'qbar'], side: 'under', shells: ['no-mmo', 'chat-always', 'bar'] }],
  ...[['..340', '(orientation: portrait) and (max-width: 340px)'], ['341..520', '(orientation: portrait)'], ['521..640', '(orientation: portrait) and (min-width: 521px) and (max-width: 640px)'], ['641..700', '(orientation: portrait) and (min-width: 641px)'], ['701..1019', '(orientation: portrait) and (min-width: 701px)'], ['1020..', '(orientation: portrait) and (min-width: 1020px)']].flatMap(([w, media]) => [
    [`portrait ${w}, no MMO: the uncapped passive lines`, media, `${M} .ui-hud:not(.mmo-esc-on):has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: W[w], els: ['chat', 'chat-line'], side: 'under', shells: ['no-mmo', 'chatbox', 'no-bar', 'lines'] }],
    [`portrait ${w}, no MMO: the uncapped passive lines over the quick bar`, media, `${M} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'phone-port', widths: W[w], els: ['chat', 'chat-line'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'lines'] }],
  ]),
  ['portrait <=640: the Talk prompt', `${PORT} and (max-width: 640px)`, `${M} .ui-hud:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor3', { reg: 'phone-port', widths: W['..640'], els: ['talk-hint-text'], side: 'under', shells: ['no-bar'] }],
  ['portrait <=640, no MMO: the Talk prompt over the quick bar', `${PORT} and (max-width: 640px)`, `${M} .ui-hud:not(.mmo-esc-on).has-bar:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor3', { reg: 'phone-port', widths: W['..640'], els: ['talk-hint-text'], side: 'under', shells: ['no-mmo', 'bar'] }],
  ['portrait <=340: the gift prompt', `${PORT} and (max-width: 340px)`, `${M}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-floor4', { reg: 'phone-port', widths: W['..340'], els: ['xmas-prompt'], side: 'under' }],
  ['portrait: the gift prompt', PORT, `${M}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-floor4', { reg: 'phone-port', widths: GT340, els: ['xmas-prompt'], side: 'under' }],
  // a tablet held sideways: the slot at the right, as on a desktop
  ...((T, TW) => [
    ['tablet: the round map and calm\'s place line', T, `${M} .econ-col`, '--econ-t0', { reg: 'tablet-side', widths: TW, els: ['minimap', 'calm-place'], side: 'over', shells: ['calm'] }],
    ['tablet: the core HUD\'s map and tool buttons', T, `${M}:not(.calm) .econ-col`, '--econ-t0', { reg: 'tablet-side', widths: TW, els: ['minimap', 'icon-btn'], side: 'over', shells: ['no-calm'] }],
    ['tablet, MMO: calm\'s Help chip', T, `${M}.calm:has(.help-hint.show) .ui-hud.mmo-on .econ-col`, '--econ-t3', { reg: 'tablet-side', widths: TW, els: ['help-hint', 'help-hint@visitor'], side: 'over', shells: ['calm', 'mmo'] }],
    ['tablet <=1019: the Advisor\'s line', `${T} and (max-width: 1019px)`, `:root:has(.yr-adv-tracker:not([hidden])) ${M} .econ-col`, '--econ-t1', { reg: 'tablet-side', widths: TW.slice(0, 4), els: ['yr-adv-tracker'], side: 'over' }],
    ['tablet: YEAR\'s building bar', T, `${M}:has(.yr-bldg-bar:not([hidden])) .econ-col`, '--econ-t2', { reg: 'tablet-side', widths: TW, els: ['yr-bldg-bar'], side: 'over' }],
    ['tablet, MMO: the Chat button and the touch buttons', T, `${M} .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW, els: ['chat', 'chat-moba-btn', 'touch-btn'], side: 'under', shells: ['mmo', 'chatbox', 'no-lines'] }],
    ['tablet, no MMO: the Chat button and the touch buttons', T, `${M} .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW, els: ['chat', 'chat-moba-btn', 'touch-btn'], side: 'under', shells: ['no-mmo', 'chatbox', 'no-bar', 'no-lines'] }],
    ['tablet, no MMO: the Chat button over the quick bar', T, `${M} .ui-hud:not(.mmo-esc-on).has-bar .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW, els: ['chat', 'chat-moba-btn', 'touch-btn', 'qbar'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'no-lines'] }],
    ['tablet >779: the passive lines', T, `${M} .ui-hud:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW.slice(2), els: ['chat', 'chat-line'], side: 'under', shells: ['chatbox', 'no-bar', 'lines'] }],
    ['tablet >779, no MMO: the passive lines over the quick bar', T, `${M} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW.slice(2), els: ['chat', 'chat-line'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'lines'] }],
    ['tablet <=779: the passive lines', `${T} and (max-width: 779px)`, `${M} .ui-hud:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW.slice(0, 2), els: ['chat', 'chat-line'], side: 'under', shells: ['chatbox', 'no-bar', 'lines'] }],
    ['tablet <=779, no MMO: the passive lines over the quick bar', `${T} and (max-width: 779px)`, `${M} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW.slice(0, 2), els: ['chat', 'chat-line'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'lines'] }],
    ['tablet: the always-on chat', T, `${M} .ui-hud:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW, els: ['chat-bar', 'chat-line', 'touch-btn'], side: 'under', shells: ['chat-always'] }],
    ['tablet, no MMO: the always-on chat over the quick bar', T, `${M} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'tablet-side', widths: TW, els: ['chat-bar', 'chat-line', 'touch-btn', 'qbar'], side: 'under', shells: ['no-mmo', 'chat-always', 'bar'] }],
    ['tablet: the Talk prompt', T, `${M} .ui-hud:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor3', { reg: 'tablet-side', widths: TW, els: ['talk-hint-text', 'talk-btn'], side: 'under' }],
    ['tablet: the gift prompt', T, `${M}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-floor4', { reg: 'tablet-side', widths: TW, els: ['xmas-prompt'], side: 'under' }],
  ])('(orientation: landscape) and (min-height: 521px)', ['701..749', '750..779', '780..879', '880..1019', '1020..']),
  // a landscape phone: one strip between the touch zones (its top row is no neighbour of the strip: 64 px, below)
  ...((L, LW, P) => [
    ['landscape: calm\'s Talk prompt', L, `${P}.calm .ui-hud:has(.talk-hint:not([hidden])) .econ-col`, '--econ-t1', { reg: 'phone-land', widths: LW, els: ['talk-btn', 'talk-hint-text'], side: 'over', shells: ['calm'] }],
    ['landscape <=1019: the core HUD\'s Talk prompt', `${L} and (max-width: 1019px)`, `${P}:not(.calm) .ui-hud:has(.talk-hint:not([hidden])) .econ-col`, '--econ-t1', { reg: 'phone-land', widths: LW.slice(0, 4), els: ['talk-btn', 'talk-hint-text'], side: 'over', shells: ['no-calm'] }],
    ['landscape, a visitor: the core HUD\'s Visitor chip', L, `${P}:not(.calm):has(.hud-tl > .chip-visitor:not([hidden])) .econ-col`, '--econ-t0', { reg: 'phone-land', widths: LW, els: ['chip-visitor'], side: 'over', shells: ['no-calm'] }],
    ['landscape: the gift prompt', L, `${P}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-t3', { reg: 'phone-land', widths: LW, els: ['xmas-prompt'], side: 'over' }],
    ['landscape, no MMO: YEAR\'s building bar', L, `${P}:has(.yr-bldg-bar:not([hidden])) .ui-hud:not(.mmo-esc-on) .econ-col`, '--econ-t2', { reg: 'phone-land', widths: LW, els: ['yr-bldg-bar'], side: 'over', shells: ['no-mmo'] }],
    ['landscape <=779, MMO: YEAR\'s building bar', L, `${P}:has(.yr-bldg-bar:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t2', { reg: 'phone-land', widths: LW.slice(0, 2), els: ['yr-bldg-bar'], side: 'over', shells: ['mmo'] }],
    ['landscape >=780, MMO: YEAR\'s building bar', `${L} and (min-width: 780px)`, `${P}:has(.yr-bldg-bar:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t2', { reg: 'phone-land', widths: ['780..879'], els: ['yr-bldg-bar'], side: 'over', shells: ['mmo'] }],
    ['landscape >=880, MMO: YEAR\'s building bar', `${L} and (min-width: 880px)`, `${P}:has(.yr-bldg-bar:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t2', { reg: 'phone-land', widths: ['880..1019'], els: ['yr-bldg-bar'], side: 'over', shells: ['mmo'] }],
    ['landscape >=1020, MMO: YEAR\'s building bar', `${L} and (min-width: 1020px)`, `${P}:has(.yr-bldg-bar:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t2', { reg: 'phone-land', widths: ['1020..'], els: ['yr-bldg-bar'], side: 'over', shells: ['mmo'] }],
    ['landscape: the Chat button', L, `${P} .ui-hud .econ-col`, '--econ-floor', { reg: 'phone-land', widths: LW, els: ['chat', 'chat-moba-btn'], side: 'under', shells: ['chatbox', 'no-bar', 'no-lines'] }],
    ['landscape, no MMO: the Chat button over the quick bar', L, `${P} .ui-hud:not(.mmo-esc-on).has-bar .econ-col`, '--econ-floor', { reg: 'phone-land', widths: LW, els: ['chat', 'chat-moba-btn', 'qbar'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'no-lines'] }],
    ['landscape, MMO: the capped passive lines', L, `${P} .ui-hud.mmo-esc-on:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'phone-land', widths: LW, els: ['chat', 'chat-line', 'chat-moba-btn'], side: 'under', shells: ['mmo', 'chatbox', 'lines'] }],
    ['landscape: the always-on chat', L, `${P} .ui-hud:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'phone-land', widths: LW, els: ['chat-bar', 'chat-line'], side: 'under', shells: ['chat-always', 'no-bar'] }],
    ['landscape, MMO: the always-on chat (the quick bar folds into the MMO strip)', L, `${P} .ui-hud.mmo-esc-on.has-bar:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'phone-land', widths: LW, els: ['chat-bar', 'chat-line', 'qbar'], side: 'under', shells: ['mmo', 'chat-always', 'bar'] }],
    ['landscape, no MMO: the always-on chat over the quick bar', L, `${P} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'phone-land', widths: LW, els: ['chat-bar', 'chat-line', 'qbar'], side: 'under', shells: ['no-mmo', 'chat-always', 'bar'] }],
    ['landscape >=1020, no MMO: the uncapped passive lines', `${L} and (min-width: 1020px)`, `${P} .ui-hud:not(.mmo-esc-on):has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'phone-land', widths: ['1020..'], els: ['chat', 'chat-line'], side: 'under', shells: ['no-mmo', 'chatbox', 'no-bar', 'lines'] }],
    ['landscape >=1020, no MMO: the uncapped passive lines over the quick bar', `${L} and (min-width: 1020px)`, `${P} .ui-hud:not(.mmo-esc-on).has-bar:has(.chat.is-moba .chat-feed:not([hidden])) .econ-col`, '--econ-floor', { reg: 'phone-land', widths: ['1020..'], els: ['chat', 'chat-line'], side: 'under', shells: ['no-mmo', 'chatbox', 'bar', 'lines'] }],
    ['landscape: the core HUD\'s Help pill', L, `${P}:not(.calm):has(.help-hint.show) .ui-hud .econ-col`, '--econ-floor4', { reg: 'phone-land', widths: LW, els: ['help-hint'], side: 'under', shells: ['no-calm'] }],
  ])('(max-height: 520px) and (orientation: landscape)', ['701..749', '750..779', '780..879', '880..1019', '1020..'], M),
  // a desktop window narrow or short enough for the compact HUD (no touch): at the right
  ...((C, TALL, SHORT, tall, CT, CS) => {
    const t = (w) => `(min-height: 521px) and (max-width: ${w}px), (orientation: portrait) and (max-width: ${w}px)`;
    const both = (widthsT, widthsS, rest) => [{ reg: 'desk-compact', widths: widthsT, ...rest }, { reg: 'desk-compact-land', widths: widthsS, ...rest }].filter((x) => x.widths.length);
    const AT = W['..640'].concat(['641..700']), AS = ['341..520', '521..640', '641..700', '701..749', '750..779', '780..879', '880..1019', '1020..'];
    const TOPS = ['minimap', 'search-field', 'calm-menu-btn', 'calm-clock', 'calm-place', 'mmo-bottom', 'mmo-tracker', 'mmo-pin-card'];
    const keys = (sh) => ({ els: ['hud-hint'], side: 'under', shells: sh });
    return [
      // ...and a visitor's chip (the Visitor chip in .hud-tl) under them: calm's at every width it reaches the column,
      // the core HUD's chips' column from 341 px (under 341 px it is lower: its own top below)
      ['compact: the round map, calm\'s place line and the MMO strip', null, `${C} .econ-col`, '--econ-t0', [...both(AT, AS, { els: TOPS, side: 'over', shells: ['calm'] }), ...both(['..340', '341..520', '521..640'], ['341..520', '521..640'], { els: ['chip-visitor'], side: 'over', shells: ['calm'] })]],
      ['compact: the core HUD\'s map, chips and tool buttons', null, `${C}:not(.calm) .econ-col`, '--econ-t0', [...both(AT, AS, { els: [...TOPS, 'chip', 'icon-btn'], side: 'over', shells: ['no-calm'] }), ...both(['341..520', '521..640'], ['341..520', '521..640'], { els: ['chip-visitor'], side: 'over', shells: ['no-calm'] })]],
      ['compact tall <=340, a visitor: the chips\' column with the Visitor chip', t(340), `${C}:not(.calm):has(.hud-tl > .chip-visitor:not([hidden])) .econ-col`, '--econ-t0', { reg: 'desk-compact', widths: ['..340'], els: [...TOPS, 'chip', 'icon-btn', 'chip-visitor'], side: 'over', shells: ['no-calm'] }],
      ['compact >640: YEAR\'s building bar', null, `${C}:has(.yr-bldg-bar:not([hidden])) .ui-hud .econ-col`, '--econ-t2', [{ reg: 'desk-compact', widths: ['641..700'], els: ['yr-bldg-bar'], side: 'over' }, { reg: 'desk-compact-land', widths: ['641..700', '701..749', '750..779', '780..879', '880..1019', '1020..'], els: ['yr-bldg-bar'], side: 'over', shells: ['no-mmo'] }, { reg: 'desk-compact-land', widths: ['880..1019', '1020..'], els: ['yr-bldg-bar'], side: 'over', shells: ['mmo'] }]],
      ['compact <=640: YEAR\'s building bar', '(max-width: 640px)', `${C}:has(.yr-bldg-bar:not([hidden])) .ui-hud .econ-col`, '--econ-t2', [{ reg: 'desk-compact', widths: ['521..640'], els: ['yr-bldg-bar'], side: 'over' }, { reg: 'desk-compact-land', widths: ['..340', '341..520', '521..640'], els: ['yr-bldg-bar'], side: 'over', shells: ['no-mmo'] }]],
      ['compact tall <=520: YEAR\'s building bar', t(520), `${C}:has(.yr-bldg-bar:not([hidden])) .ui-hud .econ-col`, '--econ-t2', { reg: 'desk-compact', widths: W['..520'], els: ['yr-bldg-bar'], side: 'over' }],
      ...[['879', ['750..779', '780..879']], ['749', ['701..749']], ['700', ['641..700']], ['640', ['..340', '341..520', '521..640']]].map(([w, ws]) => [`compact short <=${w}, MMO: YEAR's building bar between the zones`, `${SHORT} and (max-width: ${w}px)`, `${C}:has(.yr-bldg-bar:not([hidden])) .ui-hud.mmo-esc-on .econ-col`, '--econ-t2', { reg: 'desk-compact-land', widths: ws, els: ['yr-bldg-bar'], side: 'over', shells: ['mmo'] }]),
      ...[[TALL, ['641..700']], [t(640), ['521..640']], [t(520), ['341..520']], [t(340), ['..340']]].map(([m, ws]) => [`compact tall ${ws}: the Advisor's line`, `${m}`, `:root:has(.yr-adv-tracker:not([hidden])) ${C} .ui-hud .econ-col`, '--econ-t1', { reg: 'desk-compact', widths: ws, els: ['yr-adv-tracker'], side: 'over' }]),
      ['compact tall <=520: the core HUD\'s Help pill', t(520), `${C}:has(.help-hint.show) .ui-hud .econ-col`, '--econ-t3', { reg: 'desk-compact', widths: W['..520'], els: ['help-hint', 'help-hint@visitor'], side: 'over' }],
      ['compact short <=879: the gift prompt mid-screen', `${SHORT} and (max-width: 879px)`, `${C}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-t3', { reg: 'desk-compact-land', widths: AS.slice(0, 6), els: ['xmas-prompt'], side: 'over' }],
      ['compact, no MMO: the quick bar', null, `${C} .ui-hud:not(.mmo-esc-on).has-bar .econ-col`, '--econ-floor', both(AT, AS, { els: ['qbar'], side: 'under', shells: ['no-mmo', 'bar'] })],
      ['compact tall: the always-on chat', TALL, `${C} .ui-hud:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'desk-compact', widths: AT, els: ['chat-panel', 'chat-line'], side: 'under', shells: ['no-mmo', 'chat-always'] }],
      ['compact tall, MMO: the always-on chat', TALL, `${C} .ui-hud.mmo-esc-on:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'desk-compact', widths: AT, els: ['chat-panel', 'chat-line'], side: 'under', shells: ['mmo', 'chat-always'] }],
      ['compact short <=879: the always-on chat', `${SHORT} and (max-width: 879px)`, `${C} .ui-hud:not(.mmo-esc-on):has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'desk-compact-land', widths: AS.slice(0, 6), els: ['chat-panel', 'chat-line'], side: 'under', shells: ['no-mmo', 'chat-always'] }],
      ['compact short <=779, MMO: the always-on chat', `${SHORT} and (max-width: 779px)`, `${C} .ui-hud.mmo-esc-on:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'desk-compact-land', widths: AS.slice(0, 5), els: ['chat-panel', 'chat-line'], side: 'under', shells: ['mmo', 'chat-always'] }],
      ['compact: the Talk prompt', null, `${C} .ui-hud:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor2', both(AT, AS, { els: ['talk-hint-text'], side: 'under', shells: ['no-mmo'] })],
      ['compact, MMO: the Talk prompt', null, `${C} .ui-hud.mmo-esc-on:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor2', both(AT, AS, { els: ['talk-hint-text'], side: 'under', shells: ['mmo'] })],
      ['compact 641-700: calm\'s key list', null, `${C}.calm .ui-hud.calm-hints .econ-col`, '--econ-floor3', both(['641..700'], ['641..700'], keys(['calm']))],
      ['compact 641-700: the core HUD\'s key list', null, `${C}:not(.calm) .ui-hud:has(.hud-hint.show) .econ-col`, '--econ-floor3', both(['641..700'], ['641..700'], keys(['no-calm', 'no-bar']))],
      ['compact 641-700: the core HUD\'s key list over the quick bar', null, `${C}:not(.calm) .ui-hud.has-bar:has(.hud-hint.show) .econ-col`, '--econ-floor3', both(['641..700'], ['641..700'], keys(['no-calm', 'bar']))],
      ...[['calm\'s key list', `${C}.calm .ui-hud.calm-hints .econ-col`, ['calm']], ['the core HUD\'s key list', `${C}:not(.calm) .ui-hud:has(.hud-hint.show) .econ-col`, ['no-calm', 'no-bar']], ['the core HUD\'s key list over the quick bar', `${C}:not(.calm) .ui-hud.has-bar:has(.hud-hint.show) .econ-col`, ['no-calm', 'bar']]].flatMap(([what, sel, sh]) => [
        [`compact <=640: ${what}`, '(max-width: 640px)', sel, '--econ-floor3', both(['521..640'], ['..340', '341..520', '521..640'], keys(sh))],
        [`compact tall <=520: ${what}`, t(520), sel, '--econ-floor3', { reg: 'desk-compact', widths: ['341..520'], ...keys(sh) }],
        [`compact tall <=340: ${what}`, t(340), sel, '--econ-floor3', { reg: 'desk-compact', widths: ['..340'], ...keys(sh) }],
      ]),
      ['compact short 701-749: calm\'s key list', '(min-width: 701px)', `${C}.calm .ui-hud.calm-hints .econ-col`, '--econ-floor3', { reg: 'desk-compact-land', widths: ['701..749'], ...keys(['calm']) }],
      ['compact short >749: calm\'s key list', '(min-width: 750px)', `${C}.calm .ui-hud.calm-hints .econ-col`, '--econ-floor3', { reg: 'desk-compact-land', widths: ['750..779', '780..879', '880..1019', '1020..'], ...keys(['calm']) }],
      ['compact short 701-1019: the core HUD\'s key list', '(min-width: 701px)', `${C}:not(.calm) .ui-hud:has(.hud-hint.show) .econ-col`, '--econ-floor3', { reg: 'desk-compact-land', widths: ['701..749', '750..779', '780..879', '880..1019'], ...keys(['no-calm', 'no-bar']) }],
      ['compact short >1019: the core HUD\'s key list', '(min-width: 1020px)', `${C}:not(.calm) .ui-hud:has(.hud-hint.show) .econ-col`, '--econ-floor3', { reg: 'desk-compact-land', widths: ['1020..'], ...keys(['no-calm', 'no-bar']) }],
      ['compact short 701-1019: the core HUD\'s key list over the quick bar', '(min-width: 701px)', `${C}:not(.calm) .ui-hud.has-bar:has(.hud-hint.show) .econ-col`, '--econ-floor3', { reg: 'desk-compact-land', widths: ['701..749', '750..779', '780..879', '880..1019'], ...keys(['no-calm', 'bar']) }],
      ['compact short >1019: the core HUD\'s key list over the quick bar', '(min-width: 1020px)', `${C}:not(.calm) .ui-hud.has-bar:has(.hud-hint.show) .econ-col`, '--econ-floor3', { reg: 'desk-compact-land', widths: ['1020..'], ...keys(['no-calm', 'bar']) }],
      ['compact tall 521-700: the gift prompt', TALL, `${C}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-floor4', { reg: 'desk-compact', widths: ['521..640', '641..700'], els: ['xmas-prompt'], side: 'under' }],
      ['compact tall <=520: the gift prompt', t(520), `${C}:has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-floor4', { reg: 'desk-compact', widths: W['..520'], els: ['xmas-prompt'], side: 'under' }],
    ];
  })('.unr-ui.compact:not(.is-mobile)', '(min-height: 521px), (orientation: portrait)', '(max-height: 520px) and (orientation: landscape)'),
  // a desktop window: at the right under the round map
  ...((D, DW) => {
    const LE879 = ['701..749', '750..779', '780..879'], GT879 = ['880..1019', '1020..'], LE779 = ['701..749', '750..779'], GT749 = ['750..779', '780..879', ...GT879];
    const hint = (sel, sh, widths, media = null, what = '') => [what, media, sel, '--econ-floor3', { reg: 'desk', widths, els: ['hud-hint'], side: 'under', shells: sh }];
    return [
      ['desktop: the round map and calm\'s place line', null, '.econ-col', '--econ-t0', { reg: 'desk', widths: DW, els: ['minimap', 'calm-menu-btn', 'calm-clock', 'calm-place', 'yr-bldg-bar'], side: 'over', shells: ['calm'] }],
      ['desktop: the core HUD\'s map and tool row', null, `${D}:not(.calm):not(.compact) .econ-col`, '--econ-t0', { reg: 'desk', widths: DW, els: ['minimap', 'search-field', 'icon-btn', 'yr-bldg-bar'], side: 'over', shells: ['no-calm'] }],
      ['desktop: the core HUD\'s Help pill', null, `${D}:not(.calm):not(.compact):has(.help-hint.show) .econ-col`, '--econ-t2', { reg: 'desk', widths: DW, els: ['help-hint'], side: 'over', shells: ['no-calm'] }],
      ['desktop <=1019: the Help pill', '(max-width: 1019px)', `${D}:not(.compact):has(.help-hint.show) .econ-col`, '--econ-t2', { reg: 'desk', widths: [...LE879, '880..1019'], els: ['help-hint', 'help-hint@visitor'], side: 'over' }],
      ['desktop <=879: the Advisor\'s line', '(max-width: 879px)', `:root:has(.yr-adv-tracker:not([hidden])) ${D}:not(.compact) .econ-col`, '--econ-t1', { reg: 'desk', widths: LE879, els: ['yr-adv-tracker'], side: 'over' }],
      ['desktop, no MMO: the quick bar', null, `${D}:not(.compact) .ui-hud:not(.mmo-esc-on).has-bar .econ-col`, '--econ-floor', { reg: 'desk', widths: DW, els: ['qbar'], side: 'under', shells: ['no-mmo', 'bar'] }],
      ['desktop <=879, MMO: the MMO strip', '(max-width: 879px)', `${D}:not(.compact) .ui-hud.mmo-esc-on .econ-col`, '--econ-floor', { reg: 'desk', widths: LE879, els: ['mmo-bottom'], side: 'under', shells: ['mmo'] }],
      ['desktop: the Talk prompt', null, `${D}:not(.compact) .ui-hud:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor2', { reg: 'desk', widths: DW, els: ['talk-hint-text'], side: 'under', shells: ['no-mmo'] }],
      ['desktop, MMO: the Talk prompt', null, `${D}:not(.compact) .ui-hud.mmo-esc-on:has(.talk-hint:not([hidden])) .econ-col`, '--econ-floor2', { reg: 'desk', widths: DW, els: ['talk-hint-text'], side: 'under', shells: ['mmo'] }],
      hint(`${D}.calm:not(.compact) .ui-hud.mmo-esc-on.calm-hints .econ-col`, ['calm', 'mmo'], GT749, null, 'desktop >749, MMO: calm\'s key list'),
      hint(`${D}.calm:not(.compact) .ui-hud:not(.mmo-esc-on).calm-hints .econ-col`, ['calm', 'no-mmo'], GT749, null, 'desktop >749: calm\'s key list'),
      hint(`${D}.calm:not(.compact) .ui-hud.mmo-esc-on.calm-hints .econ-col`, ['calm', 'mmo'], ['701..749'], '(max-width: 749px)', 'desktop <=749, MMO: calm\'s key list'),
      hint(`${D}.calm:not(.compact) .ui-hud:not(.mmo-esc-on).calm-hints .econ-col`, ['calm', 'no-mmo'], ['701..749'], '(max-width: 749px)', 'desktop <=749: calm\'s key list'),
      hint(`${D}:not(.calm):not(.compact) .ui-hud.mmo-esc-on:has(.hud-hint.show) .econ-col`, ['no-calm', 'mmo'], ['1020..'], null, 'desktop >1019, MMO: the core HUD\'s key list'),
      hint(`${D}:not(.calm):not(.compact) .ui-hud:not(.mmo-esc-on):has(.hud-hint.show) .econ-col`, ['no-calm', 'no-mmo', 'no-bar'], ['1020..'], null, 'desktop >1019: the core HUD\'s key list'),
      hint(`${D}:not(.calm):not(.compact) .ui-hud:not(.mmo-esc-on).has-bar:has(.hud-hint.show) .econ-col`, ['no-calm', 'no-mmo', 'bar'], ['1020..'], null, 'desktop >1019: the core HUD\'s key list over the quick bar'),
      hint(`${D}:not(.calm):not(.compact) .ui-hud.mmo-esc-on:has(.hud-hint.show) .econ-col`, ['no-calm', 'mmo'], [...LE879, '880..1019'], '(max-width: 1019px)', 'desktop <=1019, MMO: the core HUD\'s key list'),
      hint(`${D}:not(.calm):not(.compact) .ui-hud:not(.mmo-esc-on):has(.hud-hint.show) .econ-col`, ['no-calm', 'no-mmo', 'no-bar'], [...LE879, '880..1019'], '(max-width: 1019px)', 'desktop <=1019: the core HUD\'s key list'),
      hint(`${D}:not(.calm):not(.compact) .ui-hud:not(.mmo-esc-on).has-bar:has(.hud-hint.show) .econ-col`, ['no-calm', 'no-mmo', 'bar'], [...LE879, '880..1019'], '(max-width: 1019px)', 'desktop <=1019: the core HUD\'s key list over the quick bar'),
      ['desktop <=879: the gift prompt', '(max-width: 879px)', `${D}:not(.compact):has(.xmas-prompt:not([hidden])) .ui-hud:not(.has-dlg, .has-modal, .chat-typing, .mmo-has-win, .yr-has-modal) .econ-col`, '--econ-floor4', { reg: 'desk', widths: LE879, els: ['xmas-prompt'], side: 'under' }],
      ['desktop <=779, no MMO: the always-on chat', '(max-width: 779px)', `${D}:not(.compact) .ui-hud:not(.mmo-on):has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'desk', widths: LE779, els: ['chat-panel', 'chat-line'], side: 'under', shells: ['no-mmo', 'chat-always'] }],
      ['desktop <=749, MMO: the always-on chat', '(max-width: 749px)', `${D}:not(.compact) .ui-hud.mmo-on.mmo-esc-on:has(.chat.is-always) .econ-col`, '--econ-floor', { reg: 'desk', widths: ['701..749'], els: ['chat-panel', 'chat-line'], side: 'under', shells: ['mmo', 'chat-always'] }],
    ];
  })('.unr-ui', ['701..749', '750..779', '780..879', '880..1019', '1020..']),
];

/** The worst over several row sets (one constant that stands for, say, a tall window's widths and a short one's). */
function worstOf(specs) {
  const ws = [specs].flat().map(worst);
  const vh = ws[0].includes('100vh');
  const n = (w) => Number(w.match(/(\d+)px\)$/)[1]);
  assert.ok(ws.every((w) => w.includes('100vh') === vh && w.replace(/\d+px\)$/, '') === ws[0].replace(/\d+px\)$/, '')), `one form: ${ws}`);
  return ws.reduce((a, b) => ((vh ? n(b) < n(a) : n(b) > n(a)) ? b : a));
}

test('every top and floor of the ECON HUD slot is the worst-case edge from the probe plus 8 px (tools/econ-fit/calibration.txt)', () => {
  const off = [];
  for (const [what, media, sel, p, rows] of CONSTANTS) { const a = css(media, sel, p), w = worstOf(rows); if (a !== w) off.push(`${what}: ${a}, the table says ${w}`); }
  assert.deepEqual(off, [], 'every constant is the table\'s');
});

// the probe's worst case for calm's place line (tools/econ-fit/harness.js WORST_PLACE) is the longest place name the
// world holds: a longer one added to the map makes the calm tops stale until the probe runs again
test('the probe\'s calm place line is the longest place name in public/data/world.json', () => {
  const harness = readFileSync(new URL('../../tools/econ-fit/harness.js', import.meta.url), 'utf8');
  const worst = harness.match(/const WORST_PLACE = '([^']+)';/)?.[1];
  const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
  const longest = Math.max(...world.places.map((p) => p.name.length));
  assert.equal(worst?.length, longest, worst);
});

// a constant scoped narrower than its element (a media query or a shell selector) stands on the table having no row
// for that element outside the scope: the probe never saw it in the slot's column there
test('the scoped tops: no tablet Advisor\'s line in the column from 1020 px, no tablet calm Help chip in it without the MMO strip, no Help pill in a short compact window\'s, no core Talk prompt in a landscape phone\'s from 1020 px, no gift prompt in a short compact window\'s from 880 px', () => {
  const rows = (reg, el, keep) => ROWS.filter((r) => r.reg === reg && r.el === el && keep(r));
  assert.deepEqual(rows('tablet-side', 'yr-adv-tracker', (r) => r.width === '1020..'), []);
  assert.deepEqual(rows('tablet-side', 'help-hint', (r) => r.shells.some((sh) => sh.includes('calm') && sh.includes('no-mmo'))), []);
  // ...and a short compact window has the core HUD's Help pill beside the slot at every width (its top is tall-only)
  assert.deepEqual(rows('desk-compact-land', 'help-hint', () => true), []);
  // ...and a landscape phone has the core HUD's Talk prompt beside the slot from 1020 px (its top is <=1019 only)
  assert.deepEqual(rows('phone-land', 'talk-hint-text', (r) => r.width === '1020..' && r.shells.some((sh) => sh.includes('no-calm'))), []);
  assert.deepEqual(rows('phone-land', 'talk-btn', (r) => r.width === '1020..' && r.shells.some((sh) => sh.includes('no-calm'))), []);
  // ...and a short compact window has the gift prompt beside the slot from 880 px (its top is <=879 only)
  assert.deepEqual(rows('desk-compact-land', 'xmas-prompt', (r) => ['880..1019', '1020..'].includes(r.width)), []);
});

// the strict room rule's boundary (tools/econ-fit/table.js fits): a fold is a failure only where the part would fit;
// the full sweep's 520x1180 case (strip 112 px, the dock's 38 + 8 taken, the prompt's 66.1 px) is a right fold
test('the strict room rule\'s boundary: a part fits at exactly its height, not 0.1 px short of it', async () => {
  const { fits, FIT_EPS } = await import('../../tools/econ-fit/table.js');
  assert.equal(fits(66.1, 66.1), true, 'exactly the need: it fits, so a fold there is a failure');
  assert.equal(fits(66.1 - 0.04, 66.1), true, 'within float noise');
  assert.equal(fits(66, 66.1), false, '0.1 px short: it does not fit, the fold is right');
  assert.equal(fits(112 - (38 + 8), 66.1), false, 'the 520x1180 case');
  assert.ok(FIT_EPS < 0.1);
});

// a visitor's Visitor chip (src/ui/social/student.js, in .hud-tl before the Level chip; the probe's dock:'visitor'
// state, chip-visitor: that column of chips) reaches the slot's column only where a top above stands for it: a phone
// held upright and a landscape phone (their own visitor tops; calm's corner on a phone: --calm-col-bottom), a compact
// window up to 640 px (under 341 px its own top, above the tool row's top). Anywhere else a row is a new place the chip
// reaches: the scope grows with it
test('the Visitor chip reaches the slot\'s column only where a visitor top or a top over it stands', () => {
  const where = new Set(ROWS.filter((r) => r.el === 'chip-visitor').map((r) => `${r.reg} ${r.width}`));
  assert.ok(where.size, 'the probe saw the Visitor chip');
  const scoped = [...ALL.map((w) => `phone-port ${w}`), ...['701..749', '750..779', '780..879', '880..1019', '1020..'].map((w) => `phone-land ${w}`),
    ...['..340', '341..520', '521..640'].map((w) => `desk-compact ${w}`), ...['341..520', '521..640'].map((w) => `desk-compact-land ${w}`)];
  assert.deepEqual([...where].filter((k) => !scoped.includes(k)), [], 'no Visitor chip in the column outside the scope');
  // its calm rows: no row where calm's top is a constant (tablet, desktop: the chip is never in the column there)
  assert.deepEqual(ROWS.filter((r) => r.el === 'chip-visitor' && ['tablet-side', 'desk'].includes(r.reg)), []);
});
