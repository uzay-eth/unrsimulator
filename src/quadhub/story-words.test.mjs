// The story's words while the Quad market is on: the tables of src/quadhub/story-text.js reach the tracker, the quest
// letter and the givers' lines through src/mmo/story/variant.js, and without them every string is the game's own.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ERRANDS, COLLECT_QUESTS, buildQuestLine } from '../mmo/quests.js';
import { storyParts, questView, handInLines, remindLines, talkPlan, markReady, askOf, turnInAction } from '../mmo/story/turnin.js';
import { GIVER_SPOTS, HAND_IN, STORY_CRANES, STORY_QUESTS, CRANES_ID } from '../mmo/story/data.js';
import { setStoryVariant, storyVariant } from '../mmo/story/variant.js';
import { HUB_GIVER_SPOTS, HUB_GIVER_PLACES, HUB_STORY_LINES } from './story-text.js';

const LINE = buildQuestLine(storyParts({ errands: ERRANDS, collectQuests: COLLECT_QUESTS }));
const byId = (id) => LINE.find((q) => q.id === id);
const fresh = () => ({ seen: [], accepted: [], done: [] });
const SQUARE = { spots: HUB_GIVER_SPOTS, places: HUB_GIVER_PLACES, lines: HUB_STORY_LINES };
const ready = (id) => { const s = fresh(); markReady(s, id); return s; };

afterEach(() => setStoryVariant(null));

test('no variant: nothing is set, and a quest outside its turn-in phase comes back as the same object', () => {
  assert.equal(storyVariant(), null);
  const cranes = byId(CRANES_ID);
  assert.equal(questView(cranes, fresh()), cranes);
  assert.equal(askOf(cranes), STORY_CRANES.ask);
  assert.deepEqual(handInLines(byId('the-joe')).slice(0, 1), HAND_IN['the-joe'].before);
});

test('an errand done at the old building reads "Return to" the giver at the Quad market, and points at the Quad', () => {
  const joe = byId('the-joe');
  const before = questView(joe, ready('the-joe'));
  assert.equal(before.action, 'Talk to Sam', 'today: Sam stands at the errand\'s own place');
  assert.ok(before.ask.endsWith(`Go and tell Sam at ${GIVER_SPOTS.Sam}.`), before.ask);
  assert.equal(before.place, joe.place);

  setStoryVariant(SQUARE);
  const v = questView(joe, ready('the-joe'));
  assert.equal(v.action, 'Return to Sam');
  assert.equal(turnInAction(joe, 'return'), 'Return to Sam');
  assert.ok(v.ask.endsWith('Go and tell Sam at the Quad market.'), v.ask);
  assert.equal(v.place, 'The Quad');
  assert.equal(v.storyTalkTo, 'Sam');
});

test('Clara did not move: her errand at Morrill Hall still reads "Talk to Clara"', () => {
  setStoryVariant(SQUARE);
  const first = byId('first-building');
  const v = questView(first, ready('first-building'));
  assert.equal(v.action, 'Talk to Clara');
  assert.ok(v.ask.endsWith('Go and tell Clara at Morrill Hall.'), v.ask);
  assert.equal(v.place, 'Morrill Hall');
});

test('hand-in lines: every rewritten errand, the cranes quest and every story quest say the square\'s words', () => {
  setStoryVariant(SQUARE);
  for (const [id, h] of Object.entries(HUB_STORY_LINES.handIn)) {
    const q = byId(id);
    assert.ok(q, id);
    const lines = handInLines(q);
    assert.equal(lines[0], h.before[0], id);
    assert.equal(lines[lines.length - 1], h.after[h.after.length - 1], id);
    if (q.fact) assert.ok(lines.includes(q.fact), `${id}: the sourced fact stays in between`);
  }
  assert.deepEqual(handInLines(byId(CRANES_ID)), [...HUB_STORY_LINES.cranes.handIn]);
  for (const [id, t] of Object.entries(HUB_STORY_LINES.quests)) {
    const q = byId(id);
    assert.ok(q, id);
    if (t.handIn) assert.deepEqual(handInLines(q), [...t.handIn], id);
    else assert.deepEqual(handInLines(q), STORY_QUESTS.find((x) => x.id === id).handIn, `${id}: no other lines, the game's own`);
  }
  // an errand the table does not name keeps the game's lines
  assert.deepEqual(handInLines(byId('keck')).slice(0, 1), HAND_IN.keck.before);
});

test('asks: the tracker, the letter and the reminders use the square\'s ask for every quest the table names', () => {
  setStoryVariant(SQUARE);
  const cranes = byId(CRANES_ID);
  const open = questView(cranes, fresh());
  assert.notEqual(open, cranes, 'a copy, the quest line itself is not changed');
  assert.equal(open.ask, HUB_STORY_LINES.cranes.ask);
  assert.equal(cranes.ask, STORY_CRANES.ask);
  assert.equal(open.area, cranes.area, 'still its search area: only the words differ');
  assert.deepEqual(remindLines(cranes, fresh()), [...HUB_STORY_LINES.cranes.remind]);
  assert.ok(questView(cranes, ready(CRANES_ID)).ask.endsWith('Bring them back to Nadia at the Quad market.'));

  for (const [id, t] of Object.entries(HUB_STORY_LINES.quests)) {
    if (!t.ask) continue;
    const q = byId(id);
    assert.equal(askOf(q), t.ask, id);
    assert.equal(questView(q, fresh()).ask, t.ask, `${id}: what the tracker shows`);
  }
  // the fetch quest: its giver reminds with the square's ask until the box is fetched
  const box = byId('story-box');
  const plan = talkPlan(box.giverId, box, fresh(), { seen: true });
  assert.equal(plan.act, 'remind');
  assert.deepEqual(plan.lines, [HUB_STORY_LINES.quests['story-box'].ask]);
});

test('taking the variant away gives every string back', () => {
  setStoryVariant(SQUARE);
  setStoryVariant(null);
  const joe = byId('the-joe');
  assert.equal(questView(joe, ready('the-joe')).action, 'Talk to Sam');
  assert.equal(questView(byId(CRANES_ID), fresh()), byId(CRANES_ID));
  assert.deepEqual(handInLines(byId('story-fireside')), STORY_QUESTS[0].handIn);
  assert.deepEqual(remindLines(byId(CRANES_ID), fresh()), STORY_CRANES.remind);
});

test('a variant with holes or wrong shapes falls back key by key', () => {
  setStoryVariant({ spots: { Sam: 'the cocoa stall' }, lines: { quests: { 'story-fireside': { ask: '', handIn: [] } }, cranes: { remind: 'no' } } });
  assert.ok(questView(byId('the-joe'), ready('the-joe')).ask.endsWith('Go and tell Sam at the cocoa stall.'));
  assert.equal(questView(byId('the-joe'), ready('the-joe')).action, 'Talk to Sam', 'no places given: the game\'s own');
  assert.equal(askOf(byId('story-fireside')), STORY_QUESTS[0].ask);
  assert.deepEqual(handInLines(byId('story-fireside')), STORY_QUESTS[0].handIn);
  assert.deepEqual(remindLines(byId(CRANES_ID), fresh()), STORY_CRANES.remind);
  setStoryVariant('nonsense');
  assert.equal(storyVariant(), null);
});

test('a view of a view is the same view: the letter opened from the tracker reads as the tracker does', () => {
  const joe = byId('the-joe');
  const once = questView(joe, ready('the-joe'));
  assert.equal(questView(once, ready('the-joe')), once, 'the game\'s own words');
  assert.ok(once.ask.startsWith('You found '), once.ask);
  assert.ok(!once.ask.startsWith('You found Sam'), once.ask);
  setStoryVariant(SQUARE);
  const v = questView(joe, ready('the-joe'));
  const again = questView(v, ready('the-joe'));
  assert.equal(again, v);
  assert.equal(again.action, 'Return to Sam');
  assert.ok(!again.ask.startsWith('You found Sam'), again.ask);
});
