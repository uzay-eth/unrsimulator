// Phone HUD item 2 (docs/designs/phone-hud.md): the emote button beside the resting Chat pill, or not at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emotePlacement, EMOTE_SIZE, EMOTE_GAP } from './phone/emote-button.js';

// the 390x844 phone of the stills: the Chat pill at the lower left, the stick's base under it
const pill = { left: 10, top: 622, right: 86, bottom: 666 };
const joy = { left: 27, top: 688, right: 153, bottom: 814 };
const view = { vw: 390, vh: 844 };

test('beside the pill: gap to its right, centred on its height, 44 px', () => {
  const at = emotePlacement({ pill, avoid: [joy], ...view });
  assert.equal(at.show, true);
  assert.equal(at.left, pill.right + EMOTE_GAP);
  assert.equal(at.right - at.left, EMOTE_SIZE);
  assert.equal(at.bottom - at.top, EMOTE_SIZE);
  assert.equal((at.top + at.bottom) / 2, (pill.top + pill.bottom) / 2);
  assert.ok(at.bottom <= joy.top, 'clear of the stick base');
});

test('no pill on screen, or blocked (Menu list, a window): not shown', () => {
  assert.equal(emotePlacement({ pill: null, ...view }).show, false);
  assert.equal(emotePlacement({ pill, blocked: true, ...view }).show, false);
  assert.equal(emotePlacement({ pill: { left: 0, top: 0, right: 0, bottom: 0 }, ...view }).show, false);
});

test('a chip, a chat line or the stick on the spot: not shown (the old EMOTE is used instead)', () => {
  const chip = { left: 100, top: 630, right: 180, bottom: 660 };
  assert.equal(emotePlacement({ pill, avoid: [chip], ...view }).show, false);
  const line = { left: 10, top: 600, right: 300, bottom: 628 };
  assert.equal(emotePlacement({ pill, avoid: [line], ...view }).show, false);
  const highJoy = { left: 27, top: 650, right: 153, bottom: 776 };
  assert.equal(emotePlacement({ pill, avoid: [highJoy], ...view }).show, false);
  // touching edges only is not an overlap
  const above = { left: 10, top: 560, right: 300, bottom: 622 };
  assert.equal(emotePlacement({ pill, avoid: [above], ...view }).show, true);
});

test('off the screen: not shown', () => {
  assert.equal(emotePlacement({ pill: { left: 300, top: 622, right: 360, bottom: 666 }, ...view }).show, false);
  assert.equal(emotePlacement({ pill: { left: 10, top: 820, right: 86, bottom: 850 }, ...view }).show, false);
});
