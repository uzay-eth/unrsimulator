// One Esc, one layer (issue #64): what the HUD does with an Esc keypress, by where the key comes from.
// src/ui/esc.js decides; src/ui/hud.js acts. (The file sits here because the test script globs src/ui/calm/*.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { escPlan } from '../esc.js';

test('a button of a whisper window has the focus and a person is selected: the HUD leaves the key to the window', () => {
  // before: the HUD deselected the person, then the window closed itself on the same key
  const p = escPlan({ targetOpen: true, inThread: true });
  assert.equal(p.act, null, 'the person stays selected');
  assert.equal(p.stop, false, 'the key reaches the whisper window, which closes');
});

test('the next Esc, with no whisper window under the focus, deselects the person', () => {
  assert.deepEqual(escPlan({ targetOpen: true }), { act: 'target', blur: false, stop: false });
});

test('a dialogue or a panel is on top while a whisper button has the focus: it closes and the key stops there', () => {
  assert.deepEqual(escPlan({ dialogueOpen: true, targetOpen: true, inThread: true }), { act: 'dialogue', blur: false, stop: true });
  assert.deepEqual(escPlan({ panelOpen: true, targetOpen: true, inThread: true }), { act: 'panels', blur: false, stop: true });
  assert.deepEqual(escPlan({ panelOpen: true, typing: true, inThread: true }), { act: 'panels', blur: true, stop: true });
});

test('unchanged outside a whisper window: panels first, then typing, then the dialogue, then the selected person', () => {
  assert.deepEqual(escPlan({ panelOpen: true, dialogueOpen: true, targetOpen: true }), { act: 'panels', blur: false, stop: false });
  assert.deepEqual(escPlan({ typing: true, dialogueOpen: true, targetOpen: true }), { act: 'panels', blur: true, stop: false });
  assert.deepEqual(escPlan({ dialogueOpen: true, targetOpen: true }), { act: 'dialogue', blur: false, stop: false });
  assert.deepEqual(escPlan({}), { act: null, blur: false, stop: false });
});

test('typing in a whisper field with nothing else open: the field loses the focus and the key goes on to the window', () => {
  assert.deepEqual(escPlan({ typing: true, targetOpen: true, inThread: true }), { act: 'panels', blur: true, stop: false });
});
