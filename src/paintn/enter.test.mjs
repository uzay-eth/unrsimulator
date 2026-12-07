import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { enterStartsPaintN, OVERLAY_SEL } from './enter.js';

// a keydown on an element, with what was done to the two of them
function press(tagName, cls = '') {
  const did = { prevented: false, blurred: false };
  const target = tagName && { tagName, classList: { contains: (c) => cls.split(' ').includes(c) }, blur: () => { did.blurred = true; } };
  const starts = enterStartsPaintN({ target, preventDefault: () => { did.prevented = true; } });
  return { starts, ...did };
}

test('Enter on the calm Menu button starts Paint the N and does not press the button', () => {
  assert.deepEqual(press('BUTTON', 'calm-menu-btn'), { starts: true, prevented: true, blurred: true });
});

test('Enter with nothing focused starts Paint the N and is otherwise left alone', () => {
  const plain = { starts: true, prevented: false, blurred: false };
  assert.deepEqual(press(null), plain);
  assert.deepEqual(press('BODY'), plain);
});

test('another button or a typing field keeps its Enter', () => {
  const kept = { starts: false, prevented: false, blurred: false };
  assert.deepEqual(press('BUTTON'), kept);
  assert.deepEqual(press('BUTTON', 'calm-clock'), kept);
  assert.deepEqual(press('INPUT'), kept);
  assert.deepEqual(press('TEXTAREA'), kept);
});

test('an MMO window or the calm menu list counts as open on top of the trailhead card, like the map and the panels', () => {
  const parts = OVERLAY_SEL.split(',').map((x) => x.trim());
  for (const sel of ['.unr-ui .fullmap:not([hidden])', '.unr-ui .modal:not([hidden])', '.unr-ui .wheel:not([hidden])', '.unr-ui .dlg:not([hidden])']) assert.ok(parts.includes(sel), 'as on main: ' + sel);
  assert.ok(parts.includes('.unr-ui .mmo-has-win'), 'an MMO window (not the person menu or an invite)');
  assert.ok(parts.includes('.unr-ui .calm-hud.calm-menu-open'), 'the calm menu list');
  // the wiring: the card's frame loop asks with this selector, and src/mmo still sets the class it names
  assert.match(fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8'), /overlayOpen = !!document\.querySelector\(OVERLAY_SEL\);/);
  assert.match(fs.readFileSync(new URL('../mmo/index.js', import.meta.url), 'utf8'), /classList\.toggle\('mmo-has-win'/);
  assert.match(fs.readFileSync(new URL('../ui/calm/hud.js', import.meta.url), 'utf8'), /classList\.toggle\('calm-menu-open'/);
});
