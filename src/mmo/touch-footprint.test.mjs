// The touch controls' footprint (src/ui/ui.css): the variables other rules read say what the stick and the buttons
// really take, at every size the controls have, and the window lane on a sideways phone is made from them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../ui/ui.css', import.meta.url), 'utf8');
const mmo = readFileSync(new URL('./mmo.css', import.meta.url), 'utf8');
const vars = (block) => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
// a tiny calc(): var() looked up in `v`, px numbers, + and *
const px = (expr, v) => {
  const e = expr.replace(/var\((--[\w-]+)\)/g, (_, n) => `(${px(v[n], v)})`).replace(/calc/g, '').replace(/px/g, '');
  assert.match(e, /^[\d\s+*().]+$/, 'only numbers, + and * : ' + e);
  return Function(`"use strict"; return (${e});`)();
};
const base = vars(ui.match(/\/\* -+ touch controls -+ \*\/[\s\S]*?\n\.unr-ui \{([\s\S]*?)\n\}/)[1]);
const narrow = vars(ui.match(/@media \(max-width: 340px\) and \(orientation: portrait\) \{ \.unr-ui \{([^}]*)\}/)[1]);
const short = vars(ui.match(/@media \(max-height: 420px\) \{\s*\.unr-ui \{([^}]*)\}/)[1]);
const foot = (v) => ({ stickW: px(v['--touch-stick-w'], v), stickH: px(v['--touch-stick-h'], v), btnsW: px(v['--touch-btns-w'], v), btnsH: px(v['--touch-btns-h'], v) });

test('the footprint follows the controls: full size, a narrow upright phone, a short screen', () => {
  assert.deepEqual(foot(base), { stickW: 154, stickH: 158, btnsW: 166, btnsH: 218 });
  assert.deepEqual(foot({ ...base, ...narrow }), { stickW: 154, stickH: 158, btnsW: 152, btnsH: 200 });
  assert.deepEqual(foot({ ...base, ...short }), { stickW: 134, stickH: 126, btnsW: 152, btnsH: 188 });
});

test('the controls are placed from the same variables, which are set on .unr-ui only', () => {
  assert.match(ui, /\.unr-ui \.joy-base \{\s*position: absolute; left: calc\(var\(--sal\) \+ var\(--joy-l\)\); bottom: calc\(var\(--sab\) \+ var\(--joy-b\)\); width: var\(--joy-d\); height: var\(--joy-d\);/);
  assert.match(ui, /position: absolute; right: calc\(var\(--sar\) \+ 18px\); bottom: calc\(var\(--sab\) \+ var\(--tb-b\)\);\s*width: calc\(var\(--tj\) \+ var\(--tg\) \+ var\(--ts\)\); height: calc\(3 \* var\(--ts\) \+ 2 \* var\(--tg\)\);/);
  assert.match(base['--touch-btns-w'], /^calc\(18px \+ /, 'the same 18 px the buttons stand in from the right edge');
  // a size set on the controls themselves would leave the footprint behind
  for (const m of ui.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (!/--(tj|tr|ts|tg|tb-b|joy-d|joy-l|joy-b)\s*:/.test(m[2])) continue;
    assert.match(m[1].trim().replace(/^@media[^{]*\{\s*/, ''), /^(\/\*[\s\S]*\*\/\s*)?\.unr-ui$/, 'set on .unr-ui: ' + m[1].trim().slice(-60));
  }
});

test('the window lane on a sideways phone keeps 12 px clear of the wider of the stick and the buttons', () => {
  assert.match(mmo, /--mmo-win-lane: calc\(100vw - 2 \* \(max\(var\(--touch-stick-w\), var\(--touch-btns-w\)\) \+ 12px \+ max\(var\(--sal, 0px\), var\(--sar, 0px\)\)\)\);/);
  assert.equal((mmo.match(/--mmo-win-lane:/g) || []).length, 1, 'one lane rule');
});
