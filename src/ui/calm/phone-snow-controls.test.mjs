// Phone HUD item 1 (docs/designs/phone-hud.md): the carry row and THROW only while there is snow to use, on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { snowControlsShown, snowControlsState } from '../../snow/ui.js';

const idle = { carry: 0, maxCarry: 5, infinite: false, nearPile: null, gathering: false, charging: false, aiming: false, activeDuel: null };
const phone = { phone: true };

test('phone, nothing to use: not drawn', () => {
  assert.equal(snowControlsShown(idle, phone), false);
  assert.equal(snowControlsShown({ ...idle, carry: 0 }, phone), false);
  assert.equal(snowControlsShown(null, phone), false);
  assert.equal(snowControlsState(idle, phone), 'hidden');
});

test('phone: each reason on its own shows them', () => {
  assert.equal(snowControlsShown({ ...idle, carry: 1 }, phone), true, 'the first snowball carried');
  assert.equal(snowControlsShown({ ...idle, carry: 5 }, phone), true);
  assert.equal(snowControlsShown({ ...idle, infinite: true }, phone), true, 'infinite-snow perk, from the first render');
  assert.equal(snowControlsShown({ ...idle, nearPile: { id: 'p1', stock: 3, maxStock: 5 } }, phone), true, 'a pile in scoop reach');
  assert.equal(snowControlsShown({ ...idle, nearPile: { id: 'p1', stock: 0, maxStock: 5 } }, phone), true, 'a depleted pile in reach (its hint shows)');
  assert.equal(snowControlsShown({ ...idle, gathering: true }, phone), true, 'scooping');
  assert.equal(snowControlsShown({ ...idle, charging: true }, phone), true, 'charging a throw');
  assert.equal(snowControlsShown({ ...idle, aiming: true }, phone), true, 'aiming');
  assert.equal(snowControlsShown({ ...idle, activeDuel: { active: true } }, phone), true, 'a duel running');
  assert.equal(snowControlsShown({ ...idle, activeDuel: { active: false } }, phone), false, 'a finished duel does not count');
});

test('desktop: always shown, as today', () => {
  assert.equal(snowControlsShown(idle), true);
  assert.equal(snowControlsShown(idle, { phone: false }), true);
  assert.equal(snowControlsShown(null, { phone: false }), true);
  assert.equal(snowControlsState(idle, { phone: false, tallyShown: false }), 'shown');
});

test('phone, the last snowball thrown and hit, no pile: the tally pill keeps its place (row and THROW keep their room)', () => {
  assert.equal(snowControlsState(idle, { phone: true, tallyShown: true }), 'room');
  assert.equal(snowControlsState({ ...idle, carry: 2 }, { phone: true, tallyShown: true }), 'shown');
  assert.equal(snowControlsState(idle, { phone: true, tallyShown: false }), 'hidden');
});
