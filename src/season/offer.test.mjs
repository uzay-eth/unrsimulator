// The offer to open a held Christmas Gift (src/season/offer.js): when the HUD's dialogue box comes up, what it says,
// and what its button does. A stand-in HUD and clock; no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GIFT_LIST_TEXT } from '../../shared/season.js';
import {
  AFTER_ANSWER_MS, AFTER_REFUSAL_MS, OFFER_ACTION, OFFER_AGAIN_MS, OFFER_ID, OFFER_NAME, OFFER_ROLE, STILL_MS,
  createGiftOffer, offerAction, offerText,
} from './offer.js';

function setup() {
  const w = {
    t: 1_000_000, busy: false, box: null, shows: [], closes: 0, opens: 0, openOk: true,
    in: { held: 1, opening: false, refusedAt: null, playing: true, onFoot: true, x: 10, z: 20 },
  };
  w.offer = createGiftOffer({
    now: () => w.t,
    show: (npc) => { w.box = npc; w.shows.push(npc); },
    close: () => { w.box = null; w.closes++; },
    isBusy: () => w.busy || w.box !== null,
    isOurs: () => !!w.box && w.box.name === OFFER_NAME,
    open: () => { w.opens++; return w.openOk; },
  });
  /** one check, a quarter of a second later */
  w.tick = (over = {}) => { w.t += 250; Object.assign(w.in, over); return w.offer.update(w.in); };
  /** stands still until the box has come up, or for at most `ms` */
  w.stand = (ms = STILL_MS + 1000) => { for (let k = 0; k < ms / 250; k++) if (w.tick()) return true; return false; };
  return w;
}

test('the text: the date and the plain list of contents, no chances; the button says how many are held', () => {
  assert.equal(offerText(1), `Open it by Jan 13. ${GIFT_LIST_TEXT}`);
  assert.equal(offerText(3), `Open them by Jan 13. ${GIFT_LIST_TEXT}`);
  assert.equal(offerText(0), offerText(1));
  assert.deepEqual([offerAction(1), offerAction(2), offerAction(12), offerAction(0)], ['Open gift', 'Open 1 of 2', 'Open 1 of 12', 'Open gift']);
  assert.ok(offerText(3).length <= offerText(1).length + 2, 'several gifts do not make the box taller');
  for (const n of [1, 2, 9]) assert.ok(!/%|chance|rare|lucky|odds/i.test(offerText(n)));
});

test('a held gift is offered once the player has stood on foot for a moment', () => {
  const w = setup();
  assert.equal(w.tick(), false, 'the first check has no earlier place to compare with');
  assert.equal(w.tick(), false, 'standing, but not yet for long enough');
  assert.equal(w.stand(), true);
  assert.equal(w.shows.length, 1);
  const npc = w.shows[0];
  assert.deepEqual([npc.id, npc.name, npc.role, npc.lines, npc.action.label], [OFFER_ID, OFFER_NAME, OFFER_ROLE, [offerText(1)], OFFER_ACTION]);
  assert.equal(w.offer.shown, true);
  assert.equal(w.stand(5000), false, 'not twice while it is up');
  assert.equal(w.shows.length, 1);
});

test('no offer: nothing held, not playing, on a mount, moving, or while the HUD is busy', () => {
  for (const over of [{ held: 0 }, { playing: false }, { onFoot: false }]) {
    const w = setup();
    Object.assign(w.in, over);
    assert.equal(w.stand(4000), false, JSON.stringify(over));
  }
  const w = setup();
  for (let k = 0; k < 20; k++) assert.equal(w.tick({ x: w.in.x + 1 }), false, 'walking');
  w.busy = true;
  assert.equal(w.stand(4000), false, 'a window is open');
  w.busy = false;
  assert.equal(w.stand(), true, 'offered as soon as the HUD is free; the player already stands');
  // a teleport or a step resets the standing time
  const v = setup();
  v.tick(); v.tick(); v.tick({ x: 500 });
  assert.equal(v.tick(), false);
  assert.equal(v.stand(), true);
});

test('the button: closes the box, asks once, and the next gift is offered after the answer', () => {
  const w = setup();
  w.in.held = 2;
  w.stand();
  assert.deepEqual([w.shows[0].lines[0], w.shows[0].action.label], [offerText(2), 'Open 1 of 2']);
  w.shows[0].action.run();
  assert.deepEqual([w.box, w.opens, w.offer.waiting, w.offer.shown], [null, 1, true, false]);
  w.in.opening = true; // the request is on its way
  assert.equal(w.stand(3000), false, 'nothing while the answer is on its way');
  // the answer: one gift fewer
  w.in.opening = false; w.in.held = 1;
  const t0 = w.t;
  assert.equal(w.stand(AFTER_ANSWER_MS + 2000), true);
  assert.ok(w.t - t0 >= AFTER_ANSWER_MS, 'a moment to read what came out');
  assert.deepEqual([w.shows[1].lines[0], w.shows[1].action.label], [offerText(1), OFFER_ACTION]);
  w.shows[1].action.run();
  w.in.held = 0;
  assert.equal(w.stand(10_000), false, 'nothing left');
  assert.equal(w.opens, 2);
});

test('a refusal puts the offer off for a minute; a request that could not be sent does not wait for an answer', () => {
  const w = setup();
  w.stand();
  w.shows[0].action.run();
  w.in.refusedAt = w.t; // the server said try later
  const t0 = w.t;
  assert.equal(w.stand(AFTER_REFUSAL_MS - 2000), false);
  assert.equal(w.stand(4000), true);
  assert.ok(w.t - t0 >= AFTER_REFUSAL_MS);
  // offline: the press closes the box and nothing waits
  w.openOk = false;
  w.shows[1].action.run();
  assert.deepEqual([w.box, w.offer.waiting], [null, false]);
});

test('closed without opening: the offer comes back after five minutes, at a standstill', () => {
  const w = setup();
  w.stand();
  const t0 = w.t;
  w.box = null; // Done, Esc, or walked away
  assert.equal(w.stand(OFFER_AGAIN_MS - 5000), false);
  assert.equal(w.offer.shown, false);
  assert.equal(w.stand(8000), true);
  assert.ok(w.t - t0 >= OFFER_AGAIN_MS - 250);
  // replaced by another talk: that box is never closed by the offer
  w.box = { name: 'Professor' };
  w.in.held = 0;
  w.tick();
  assert.deepEqual([w.box.name, w.offer.shown], ['Professor', false]);
});

test('a gift caught later is offered at the next standstill, whatever was put off', () => {
  const w = setup();
  w.stand();
  w.box = null;
  assert.equal(w.stand(3000), false, 'put off for five minutes');
  w.offer.noteCaught();
  w.in.held = 2;
  assert.equal(w.stand(), true);
  assert.equal(w.shows[1].lines[0], offerText(2));
});

test('the offer on screen goes away when nothing is held any more, and on a reset', () => {
  const w = setup();
  w.stand();
  w.tick({ held: 0 }); // opened in another tab
  assert.deepEqual([w.box, w.closes, w.offer.shown], [null, 1, false]);
  const v = setup();
  v.stand();
  v.offer.reset(); // the sign-in changed
  assert.deepEqual([v.box, v.closes, v.offer.shown, v.offer.waiting], [null, 1, false, false]);
  // a reset never closes somebody else's box
  const u = setup();
  u.stand();
  u.box = { name: 'Professor' };
  u.offer.reset();
  assert.equal(u.box.name, 'Professor');
  // and after a reset the gifts of the new sign-in are offered at once
  u.box = null;
  assert.equal(u.stand(), true);
});
