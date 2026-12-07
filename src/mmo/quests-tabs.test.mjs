// The saved quests with the game open in several tabs (#51): a quest finished in one tab is never written over by
// another tab's save, and a pickup count only grows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTS_KEY, QUEST_LINE, loadState, saveState, mergeQuestState, absorbQuestSave, currentQuest, carryOverState } from './quests.js';
import { createProfile } from './tabs-kit.mjs';

// what src/mmo/index.js does on every save, and on every `storage` event (absorbQuestSave, the same function)
const store = (tab) => { mergeQuestState(tab.q, loadState(tab.storage)); saveState(tab.q, tab.storage); };
function openTab(profile) {
  const tab = profile.open();
  tab.q = carryOverState(loadState(tab.storage), QUEST_LINE, {});
  tab.env.on('storage', (e) => {
    if (e.key != null && e.key !== QUESTS_KEY) return;
    const r = absorbQuestSave(tab.q, e, tab.storage);
    if (r.ahead) saveState(tab.q, tab.storage);
  });
  tab.finish = (id) => { if (!tab.q.seen.includes(id)) tab.q.seen.push(id); tab.q.done.push(id); tab.q.accepted = tab.q.accepted.filter((x) => x !== id); store(tab); };
  return tab;
}

test('mergeQuestState: finished and seen quests are joined, counts take the larger, and it says who knows more', () => {
  const mine = { seen: ['a', 'b'], accepted: ['b'], done: ['a'], counts: { q1: 2 } };
  const theirs = { seen: ['a', 'c'], accepted: ['c'], done: ['a', 'b'], counts: { q1: 1, q2: 3 } };
  assert.deepEqual(mergeQuestState(mine, theirs), { changed: true, ahead: true });
  assert.deepEqual(mine, { seen: ['a', 'b', 'c'], accepted: [], done: ['a', 'b'], counts: { q1: 2, q2: 3 } });
  assert.deepEqual(mergeQuestState(mine, theirs), { changed: false, ahead: true }, 'the second time changes nothing');
  assert.deepEqual(mergeQuestState(mine, JSON.parse(JSON.stringify(mine))), { changed: false, ahead: false });
  const fresh = { seen: [], accepted: [], done: [] };
  assert.deepEqual(mergeQuestState(fresh, mine), { changed: true, ahead: false });
  assert.deepEqual(fresh.done, ['a', 'b']);
  // rubbish in the save changes nothing and does not throw
  for (const junk of [null, undefined, 7, 'x', [], { seen: 'a', done: [1, {}, ''], counts: [3] }, { counts: { q: -4, r: 'x' } }]) {
    const st = { seen: ['a'], accepted: [], done: ['a'], counts: { q1: 1 } };
    assert.equal(mergeQuestState(st, junk).changed, false);
    assert.deepEqual(st, { seen: ['a'], accepted: [], done: ['a'], counts: { q1: 1 } });
  }
});

test('#51: tab B, opened before tab A finished three quests, saves its own first quest: nothing of tab A is lost', () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  for (const id of ['first-building', 'keck', 'advising']) a.finish(id);
  // tab B has not heard of it (no event yet) and finishes the first quest itself
  b.finish('first-building');
  assert.deepEqual(loadState({ getItem: () => profile.raw(QUESTS_KEY) }).done, ["first-building"], "for a moment the save holds only tab B");
  profile.deliver();
  const saved = loadState({ getItem: () => profile.raw(QUESTS_KEY) });
  assert.deepEqual(saved.done.sort(), ['advising', 'first-building', 'keck'], 'tab A put its quests back');
  assert.deepEqual(b.q.done.slice().sort(), ['advising', 'first-building', 'keck'], 'tab B learned them');
  assert.equal(currentQuest(b.q, QUEST_LINE, {}).id, 'collect-pebbles', 'and goes on with the next quest, not the second');
  // a tab opened afterwards
  const c = openTab(profile);
  assert.equal(currentQuest(c.q, QUEST_LINE, {}).id, 'collect-pebbles');
});

test('a save in one tab after the other has saved takes the other tab in first (no event needed)', () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  a.finish('first-building');
  profile.deliver();
  a.q.counts = { 'collect-pebbles': 2 }; store(a);
  profile.deliver();
  b.q.counts = { ...b.q.counts, 'collect-pebbles': Math.max(1, b.q.counts?.['collect-pebbles'] | 0) }; store(b);
  profile.deliver();
  assert.equal(loadState({ getItem: () => profile.raw(QUESTS_KEY) }).counts['collect-pebbles'], 2, 'a count never goes back');
  const before = profile.writes;
  profile.deliver(); store(a); store(b); profile.deliver();
  assert.ok(profile.writes - before <= 2, 'the tabs do not keep writing to each other');
});

test('tab A finishes three quests, saves and is closed; tab B saves before it hears of it: the event still brings them', () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  for (const id of ['first-building', 'keck', 'advising']) a.finish(id);
  a.close();
  // tab B wrote after tab A: what it reads from the storage is its own save, and tab A is no longer there to put its quests back
  b.finish('first-building');
  assert.deepEqual(loadState(b.storage).done, ['first-building']);
  profile.deliver();
  assert.deepEqual(b.q.done.slice().sort(), ['advising', 'first-building', 'keck'], 'tab B took them from the event itself');
  assert.deepEqual(loadState({ getItem: () => profile.raw(QUESTS_KEY) }).done.sort(), ['advising', 'first-building', 'keck'], 'and saved them');
});

test('saves that are full (only a damaged save is): two tabs with different full lists do not write to each other for ever', () => {
  const ids = (p) => Array.from({ length: 64 }, (_, i) => p + i);
  const counts = (p) => Object.fromEntries(Array.from({ length: 32 }, (_, i) => [p + i, 1 + i]));
  for (const [what, mine, theirs] of [
    ['done', { seen: [], accepted: [], done: ids('a') }, { seen: [], accepted: [], done: [...ids('a').slice(1), 'other'] }],
    ['seen', { seen: ids('a'), accepted: [], done: [] }, { seen: ids('b'), accepted: [], done: [] }],
    ['counts', { seen: [], accepted: [], done: [], counts: counts('a') }, { seen: [], accepted: [], done: [], counts: { ...counts('a'), extra: 5, a0: undefined } }],
  ]) {
    const profile = createProfile();
    const a = openTab(profile), b = openTab(profile);
    a.q = structuredClone(mine); b.q = JSON.parse(JSON.stringify(theirs));
    store(a); store(b);
    const before = profile.writes;
    profile.deliver(); // throws if the events never settle
    assert.ok(profile.writes - before <= 4, `${what}: settled after ${profile.writes - before} more writes`);
    // and a list that is not full still takes what the other has
    assert.equal(mergeQuestState({ seen: [], accepted: [], done: ['x'] }, { done: ['y'] }).ahead, true);
  }
});
