// #50: a collecting quest must not hold the quest line while the campus server is away or the connection keeps
// dropping. The hunt's availability as the quest line sees it goes through createHuntPatience.
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUEST_LINE, currentQuest, questProgress, createHuntPatience, carryOverState, saveState, loadState, newScrolls, applyCollectPickup, pickupForQuests, collectProgress } from './quests.js';

// the saved game of a player whose current quest is the first collecting quest
const state = () => ({ seen: ['first-building', 'keck', 'advising', 'collect-pebbles'], accepted: ['collect-pebbles'], done: ['first-building', 'keck', 'advising'], counts: { 'collect-pebbles': 2 } });
// play `seconds` of a connection: status(t) says what the hunt's availability is at second t; asked four times a second
function play(patience, from, seconds, status) {
  let last = null;
  for (let t = from; t < from + seconds; t += 0.25) last = patience.read(status(t), t * 1000);
  return last;
}
const cur = (hunt) => currentQuest(state(), QUEST_LINE, { hunt })?.id;

// a localStorage of its own, to save a state and load it again
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };
const reload = (st) => { const s = store(); assert.equal(saveState(st, s), true); return loadState(s); };

test('the server never answers: after 20 s the next quest takes over, and the collecting quest keeps its count', () => {
  const p = createHuntPatience();
  assert.equal(cur(play(p, 0, 19, () => 'pending')), 'collect-pebbles', 'still waiting at 19 s');
  const hunt = play(p, 19, 2, () => 'pending');
  assert.equal(hunt, 'off');
  assert.equal(cur(hunt), 'first-meal', 'the line goes on with the next errand');
  // one saved game, taken through what the game does with it: carried over, saved and loaded again
  const st = reload(carryOverState(state(), QUEST_LINE, { hunt }));
  assert.equal(questProgress(st, QUEST_LINE, { hunt }).current.id, 'first-meal');
  assert.deepEqual(st.accepted, ['first-meal']);
  assert.equal(st.counts['collect-pebbles'], 2, 'the two pebbles found are still counted');
  assert.deepEqual(st.done, ['first-building', 'keck', 'advising']);
});

test('the quest in hand goes back and forth: one scroll each, nothing finished or counted is lost', () => {
  let st = state();
  const drops = [];
  // what the game does when the quest in hand changes: a scroll for a quest not seen before, then a save
  const turn = (hunt) => { for (const q of newScrolls(1, st, QUEST_LINE, { hunt })) { drops.push(q.id); st.seen.push(q.id); } st = reload(carryOverState(st, QUEST_LINE, { hunt })); return st.accepted[0]; };
  assert.equal(turn('off'), 'first-meal');
  assert.equal(turn('on'), 'collect-pebbles');
  assert.equal(turn('off'), 'first-meal');
  assert.equal(turn('pending'), 'collect-pebbles');
  assert.equal(turn('off'), 'first-meal');
  assert.deepEqual(drops, ['first-meal'], 'the next quest dropped in once; the collecting quest, seen before, never again');
  assert.deepEqual(st.done, ['first-building', 'keck', 'advising']);
  assert.equal(st.counts['collect-pebbles'], 2);
  assert.deepEqual(st.seen, ['first-building', 'keck', 'advising', 'collect-pebbles', 'first-meal']);
});

test('a find picked up while the line has moved on: it counts when the hunt itself is on again', () => {
  const p = createHuntPatience();
  play(p, 0, 25, () => 'pending');
  const lineSees = play(p, 25, 10, () => 'on');
  assert.equal(lineSees, 'off', 'ten seconds back: the line still shows the next quest');
  // the saved count is ahead of the bag (a new season emptied it): only the pickup itself can add to it
  const st = state();
  const missed = applyCollectPickup(structuredClone(st), 'pebble', QUEST_LINE, { hunt: lineSees, bagItems: { pebble: 1 }, bagCount: 1 });
  assert.equal(missed.matched, false, 'asked with what the line sees, the pickup would not be counted: the game asks with the hunt itself');
  const got = applyCollectPickup(st, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: { pebble: 1 }, bagCount: 1 });
  assert.equal(got.matched, true);
  assert.equal(st.counts['collect-pebbles'], 3);
  assert.equal(got.completed, true, 'the third pebble finishes the quest');
  // one short of the count: counted, saved, and still there when the quest is back in hand
  const st2 = state(); st2.counts['collect-pebbles'] = 1;
  assert.equal(applyCollectPickup(st2, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: {}, bagCount: 0 }).have, 2);
  const back = reload(st2);
  assert.deepEqual(collectProgress(QUEST_LINE.find((q) => q.id === 'collect-pebbles'), back, {}), { have: 2, count: 3, done: false });
});

// what the game does with a pickup the server confirmed (onPickup in index.js hands it to pickupForQuests)
test('a confirmed pickup: counted for the quest in hand that the player has seen, and for nothing else', () => {
  const pebbles = QUEST_LINE.find((q) => q.id === 'collect-pebbles');
  // seen and in hand, one of three: counted, not finished
  let st = state(); st.counts['collect-pebbles'] = 1;
  let r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: { pebble: 1 }, bagCount: 2 });
  assert.deepEqual([r.matched, r.active, r.have, r.count, r.completed, st.counts['collect-pebbles']], [true, true, 2, 3, false, 2]);
  // the third: finished, and the quest is handed back for the reward
  r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: { pebble: 2 }, bagCount: 3 });
  assert.deepEqual([r.matched, r.have, r.completed, r.quest.id, st.counts['collect-pebbles']], [true, 3, true, 'collect-pebbles', 3]);
  // the line shows the next quest (the connection is back for ten seconds), the hunt itself is on: counted
  st = state(); st.counts['collect-pebbles'] = 1; st.seen.push('first-meal'); st.accepted = ['first-meal'];
  r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: {}, bagCount: 1 });
  assert.deepEqual([r.matched, r.have, st.counts['collect-pebbles']], [true, 2, 2]);
  // the hunt itself is not there (the pickup message is an old one): nothing counted, nothing shown as needed
  st = state();
  r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'off', bagItems: { pebble: 3 }, bagCount: 3 });
  assert.deepEqual([r.matched, r.active, r.completed, st.counts['collect-pebbles']], [false, false, false, 2]);
  // the scroll of the collecting quest has not reached the player yet: nothing counted, no "0 of 3 for Hector"
  st = state(); st.seen = st.seen.filter((id) => id !== 'collect-pebbles'); st.accepted = []; st.counts = {};
  assert.equal(currentQuest(st, QUEST_LINE, { hunt: 'on' }).id, 'collect-pebbles', 'it is the quest in hand, not yet seen');
  r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: {}, bagCount: 1 });
  assert.deepEqual([r.matched, r.active, r.completed, r.id, st.counts['collect-pebbles'] ?? 0], [false, false, false, 'collect-pebbles', 0]);
  // the next scroll is on its way (the quest before was just finished): the same
  st = state();
  r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'on', bagItems: {}, bagCount: 3, pendingNext: true });
  assert.deepEqual([r.matched, r.active, r.completed, st.counts['collect-pebbles']], [false, false, false, 2]);
  // a First Year chapter is running: it is the quest in hand, the pebble is not counted
  st = state();
  r = pickupForQuests(st, 'pebble', QUEST_LINE, { hunt: 'on', runningYear: { title: 'September', objective: 'Go to class' }, bagItems: {}, bagCount: 3 });
  assert.deepEqual([r.matched, r.active, st.counts['collect-pebbles']], [false, false, 2]);
  // a kind another collecting quest asks for, and a kind no quest asks for
  st = state();
  const other = QUEST_LINE.find((q) => q.kind === 'collect' && q.collectKind !== pebbles.collectKind);
  if (other) { r = pickupForQuests(st, other.collectKind, QUEST_LINE, { hunt: 'on', bagItems: {}, bagCount: 1 }); assert.deepEqual([r.matched, r.active, r.id], [false, false, other.id]); }
  assert.equal(pickupForQuests(st, 'no-such-kind', QUEST_LINE, { hunt: 'on' }), null);
  assert.deepEqual(st, state(), 'none of these changed the saved game');
});

test('a clock that steps back counts nothing, then or later', () => {
  const p = createHuntPatience();
  p.read('pending', 5000);
  for (let i = 0; i < 40; i++) { p.read('pending', 4000); p.read('pending', 5000); }
  assert.equal(p.awayS, 0, 'forty times back and forth between the same two times: no second has passed');
  assert.equal(p.gaveUp, false);
  assert.equal(p.read('pending', 5500), 'pending');
  assert.equal(p.awayS, 0.5);
});

test('29 s connected and then one drop: the half minute starts again; a hunt that is off in between ends the steady count, not the waiting', () => {
  const p = createHuntPatience();
  play(p, 0, 25, () => 'pending');
  assert.equal(play(p, 25, 29, () => 'on'), 'off');
  assert.equal(p.read('pending', 54 * 1000), 'off', 'the drop');
  assert.equal(play(p, 54.25, 29, () => 'on'), 'off', '29 s after the drop: not yet');
  assert.equal(play(p, 83.25, 2, () => 'on'), 'on', 'half a minute after the drop');
  // waiting, then the server says the hunt is off, then waiting again: the seconds waited before still count
  const q = createHuntPatience();
  play(q, 0, 15, () => 'pending');
  assert.equal(play(q, 15, 60, () => 'off'), 'off');
  assert.equal(q.gaveUp, false);
  assert.equal(play(q, 75, 4, () => 'pending'), 'pending');
  assert.equal(play(q, 79, 3, () => 'pending'), 'off');
});

test('a connection that is off one second in five: the quest is let go after the drops add up, not held for ever', () => {
  const p = createHuntPatience();
  const flap = (t) => (Math.floor(t) % 5 === 0 ? 'pending' : 'on');
  assert.equal(cur(play(p, 0, 60, flap)), 'collect-pebbles', 'a minute of it: still the quest in hand');
  const hunt = play(p, 60, 60, flap);
  assert.equal(hunt, 'off', 'two minutes of it: 20 s of waiting have added up');
  assert.equal(cur(hunt), 'first-meal');
  // it keeps dropping: the quest does not come back for the seconds it is connected
  assert.equal(play(p, 120, 4, () => 'on'), 'off');
  assert.equal(play(p, 124, 120, flap), 'off');
});

test('the connection holds again for half a minute: the collecting quest is back in hand', () => {
  const p = createHuntPatience();
  play(p, 0, 25, () => 'pending');
  assert.equal(play(p, 25, 29, () => 'on'), 'off', 'not yet');
  const hunt = play(p, 54, 2, () => 'on');
  assert.equal(hunt, 'on');
  assert.equal(cur(hunt), 'collect-pebbles');
  // and a short drop after that is waited for again
  assert.equal(play(p, 56, 5, () => 'pending'), 'pending');
  assert.equal(cur('pending'), 'collect-pebbles');
});

test('a short wait changes nothing; a hunt that is off stays off; a tab that was not drawing has not been waiting', () => {
  const p = createHuntPatience();
  assert.equal(play(p, 0, 5, () => 'pending'), 'pending');
  assert.equal(play(p, 5, 40, () => 'on'), 'on');
  assert.equal(play(p, 45, 10, () => 'off'), 'off');
  assert.equal(p.gaveUp, false, 'the server saying the hunt is off is not giving up');
  assert.equal(play(p, 55, 1, () => 'on'), 'on');
  const q = createHuntPatience();
  q.read('pending', 0);
  assert.equal(q.read('pending', 10 * 60 * 1000), 'pending', 'ten minutes between two frames count as one second');
  assert.ok(q.awayS <= 1);
  assert.equal(q.read('pending', NaN), 'pending', 'a clock that is not a number is ignored');
});
