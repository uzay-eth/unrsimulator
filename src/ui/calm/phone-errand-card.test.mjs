// The professor errand card on a phone (docs/designs/phone-hud.md, 6): the "Show me the way" row is whole, the box
// scrolls by touch. The conversation box's own CSS (src/npcdialog) is shared; the fix is in phone/overlaps.css and the
// .allow-scroll hook in phone/overlaps.js. Read as text (node cannot import CSS).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installOverlaps } from './phone/overlaps.js';

const css = fs.readFileSync(new URL('./phone/overlaps.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel) => { const i = css.indexOf(sel); if (i < 0) return ''; return css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i)); };

test('a page with a card: the phone choice list is no longer capped (the 100 px cap cut "Show me the way")', () => {
  const r = rule('.unr-ui.compact .npcdlg.npcdlg:has(.npcdlg-card:not([hidden])) .npcdlg-choices');
  assert.match(r, /max-height:\s*none/);
  assert.match(r, /flex:\s*none/);
  assert.ok(css.includes('.npcdlg.npcdlg.is-touch:has(.npcdlg-card:not([hidden])) .npcdlg-choices'));
});

test('the box scrolls as a whole where even the shrunk card does not leave room (320x568)', () => {
  assert.match(rule('.unr-ui.compact .npcdlg, .npcdlg.is-touch {'.slice(0, -2)), /overflow-y:\s*auto/);
});

test('the destination under a choice wraps instead of being clamped on a phone', () => {
  const r = rule('.unr-ui.compact .npcdlg-sub, .npcdlg.is-touch .npcdlg-sub');
  assert.match(r, /line-clamp:\s*unset/);
  assert.match(r, /overflow:\s*visible/);
});

test('every phone rule of the box is scoped to a phone (desktop unchanged)', () => {
  for (const m of css.matchAll(/([^{}]*npcdlg[^{}]*)\{/g)) {
    for (const sel of m[1].split(',')) assert.match(sel.trim(), /^(\.unr-ui\.compact |\.npcdlg(\.npcdlg)?\.is-touch)/, sel);
  }
});

test('overlaps.js gives the conversation box .allow-scroll (src/ui/touch.js blocks touchmove outside it)', () => {
  const had = globalThis.window;
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  const doc = globalThis.document; globalThis.document = {};
  try {
    const cls = new Set(['npcdlg']);
    const dlg = { classList: { contains: (c) => cls.has(c), add: (c) => cls.add(c) } };
    const root = {
      classList: Object.assign([], { contains: () => false, remove() {}, add() {}, toggle() {} }), style: { setProperty() {}, removeProperty() {} },
      querySelector: (s) => (s.startsWith('.npcdlg') && !cls.has('allow-scroll') ? dlg : null), querySelectorAll: () => [],
    };
    const part = installOverlaps({ uiRoot: root });
    part.update(1);
    assert.ok(cls.has('allow-scroll'));
  } finally { globalThis.window = had; globalThis.document = doc; }
});

test('the cap rule beats the box\'s own sheet whatever the load order (npcdialog.css loads later with the same selector)', () => {
  const own = fs.readFileSync(new URL('../../npcdialog/npcdialog.css', import.meta.url), 'utf8');
  // the box's own cap: two classes and a :has on the box; ours doubles the class, so it is more specific
  assert.ok(own.includes('.npcdlg.is-touch:has(.npcdlg-card:not([hidden])) .npcdlg-choices'));
  assert.ok(!own.includes('.npcdlg.npcdlg'));
  const spec = (sel) => (sel.match(/\.[\w-]+|:not\(\[[^\]]+\]\)/g) || []).length;
  assert.ok(spec('.npcdlg.npcdlg.is-touch:has(.npcdlg-card:not([hidden])) .npcdlg-choices') > spec('.npcdlg.is-touch:has(.npcdlg-card:not([hidden])) .npcdlg-choices'));
  assert.ok(spec('.unr-ui.compact .npcdlg.npcdlg:has(.npcdlg-card:not([hidden])) .npcdlg-choices') > spec('.unr-ui.compact .npcdlg:has(.npcdlg-card:not([hidden])) .npcdlg-choices'));
});

test('a card page may grow up to under the clock row on a phone, so the card is not squeezed by the whole choices', () => {
  assert.match(rule('.npcdlg.npcdlg.is-touch:has(.npcdlg-card:not([hidden])) {'.slice(0, -2)), /--npcdlg-top:\s*64px/);
});
