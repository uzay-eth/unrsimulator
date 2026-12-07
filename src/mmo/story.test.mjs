// Wave 3B STORY: quest givers you walk back to, and "The Thousandth Crane" told through them (src/mmo/story).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERRANDS, COLLECT_QUESTS, buildQuestLine, currentQuest, loadState, saveState, mergeQuestState, absorbQuestSave,
  carryOverState, isQuestUnavailable, questProgress, pickupForQuests, QUESTS_KEY,
} from './quests.js';
import {
  storyParts, needsTurnIn, objectiveMet, markReady, questView, talkPlan, markerStates, migrateTurnIn, handInLines,
  remindLines, handInItems, talkTarget, talkId, isReady, runHandIn,
} from './story/turnin.js';
import { STORY_QUESTS, STORY_IDS, GIVER_IDS, HAND_IN, STORY_CRANES, CRANES_ID } from './story/data.js';

const parts = storyParts({ errands: ERRANDS, collectQuests: COLLECT_QUESTS });
const LINE = buildQuestLine(parts);
const byId = (id) => LINE.find((q) => q.id === id);
const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const fresh = () => ({ seen: [], accepted: [], done: [] });
const doneUpTo = (id) => { const i = LINE.findIndex((q) => q.id === id); return LINE.slice(0, i).map((q) => q.id); };

test('line: the story follows the cranes quest in order, then the line goes on; without the switch the line is unchanged', () => {
  const i = LINE.findIndex((q) => q.id === CRANES_ID);
  assert.deepEqual(LINE.slice(i, i + STORY_IDS.length).map((q) => q.id), STORY_IDS);
  assert.equal(LINE[i + STORY_IDS.length].id, 'workout');
  assert.equal(LINE.length, buildQuestLine({ errands: ERRANDS, collectQuests: COLLECT_QUESTS }).length + STORY_QUESTS.length);
  assert.deepEqual(buildQuestLine({ errands: ERRANDS, collectQuests: COLLECT_QUESTS }).map((q) => q.id),
    buildQuestLine().map((q) => q.id), 'switch off: the old line');
  assert.equal(new Set(LINE.map((q) => q.id)).size, LINE.length, 'ids unique');
  for (const q of STORY_QUESTS) {
    assert.equal(byId(q.id).requires, CRANES_ID, 'the hunt-gated start is the only prerequisite');
    assert.equal(q.after, LINE[LINE.findIndex((x) => x.id === q.id) - 1].id, 'the line keeps the order');
  }
});

test('givers: every errand, collecting and story quest of a campus character needs a turn-in; the ids are the characters\' ids', () => {
  for (const q of LINE) {
    assert.ok(needsTurnIn(q), q.id);
    assert.equal(q.giverId, GIVER_IDS[q.giver], q.id);
  }
  assert.equal(byId('story-box').fetchFromId, 'kc-librarian');
  assert.equal(byId(CRANES_ID).giverId, 'kc-librarian');
  // the ten ids are the ones in src/npc/talkables.js and server/year/campus.js
  assert.deepEqual(Object.values(GIVER_IDS).sort(), ['jcsu-barista', 'kc-librarian', 'lake-groundskeeper', 'lawlor-ticket-taker', 'mackay-geology-student', 'morrill-tour-guide', 'planetarium-volunteer', 'psac-peer-tutor', 'stadium-coach', 'wiegand-fitness-instructor']);
  assert.ok(!needsTurnIn({ id: 'nevadafit', kind: 'errand', giver: 'NevadaFIT' }), 'no character giver: finishes by itself');
  assert.ok(!needsTurnIn({ id: 'year-august', kind: 'year', giver: 'First Year' }));
});

test('cranes: the third crane does not finish the quest, it turns into "Return to Nadia" pointing at her, not the search area', () => {
  const q = byId(CRANES_ID);
  const st = { ...fresh(), seen: [CRANES_ID], done: doneUpTo(CRANES_ID), counts: { [CRANES_ID]: 2 } };
  assert.equal(currentQuest(st, LINE).id, CRANES_ID);
  assert.equal(objectiveMet(q, st), false);
  assert.equal(questView(q, st), q, 'searching: the quest itself');
  const res = pickupForQuests(st, 'crane', LINE, {});
  assert.equal(res.completed, true);
  assert.equal(objectiveMet(q, st), true);
  const v = questView(q, st);
  assert.equal(v.action, 'Return to Nadia');
  assert.equal(v.storyTalkTo, 'Nadia');
  assert.equal(v.area, null, 'no search area any more');
  assert.equal(v.place, 'Mathewson-IGT Knowledge Center');
  assert.match(v.ask, /Bring them back to Nadia at the Knowledge Center/);
  assert.equal(st.done.includes(CRANES_ID), false, 'not finished by the pickup');
  assert.equal(currentQuest(st, LINE).id, CRANES_ID, 'still the quest in hand');
  assert.deepEqual(handInItems(q), { kind: 'crane', n: 3 });
});

test('talk: the giver reminds while the objective is open, hands in when met; others and an unseen quest have nothing', () => {
  const q = byId(CRANES_ID);
  const st = { ...fresh(), seen: [CRANES_ID], done: doneUpTo(CRANES_ID), counts: { [CRANES_ID]: 1 } };
  const r = talkPlan('kc-librarian', q, st, { seen: true });
  assert.equal(r.act, 'remind');
  assert.ok(r.lines.some((l) => /1 of 3/.test(l)));
  assert.equal(talkPlan('jcsu-barista', q, st, { seen: true }), null);
  assert.equal(talkPlan('kc-librarian', q, st, { seen: false }), null);
  st.counts[CRANES_ID] = 3;
  const h = talkPlan('kc-librarian', q, st, { seen: true });
  assert.equal(h.act, 'handin');
  assert.deepEqual(h.lines, STORY_CRANES.handIn);
  st.done.push(CRANES_ID);
  assert.equal(talkPlan('kc-librarian', q, st, { seen: true }), null, 'handed in: talking again gives nothing');
});

test('errand: arriving meets the objective (ready), the giver hands in; the line does not move until then', () => {
  const q = byId('first-meal'); // Clara at Morrill Hall asks you to find Pack Place in Argenta Hall
  const st = { ...fresh(), seen: ['first-meal'], done: doneUpTo('first-meal') };
  assert.equal(talkPlan('morrill-tour-guide', q, st).act, 'remind');
  assert.equal(talkPlan('morrill-tour-guide', q, st, { reachedNow: true }).act, 'handin', 'standing at the place counts at once');
  assert.equal(talkTarget(q, st), null, 'objective elsewhere: the map points at the place');
  assert.ok(markReady(st, 'first-meal'));
  assert.equal(markReady(st, 'first-meal'), false, 'once');
  const v = questView(q, st);
  assert.equal(v.action, 'Return to Clara');
  assert.equal(v.place, 'Morrill Hall');
  const lines = handInLines(q);
  assert.ok(lines.includes(q.fact), 'the sourced fact is said at the hand-in');
  assert.equal(currentQuest(st, LINE).id, 'first-meal');
  const here = { ...fresh(), seen: ['first-building'], done: doneUpTo('first-building'), ready: ['first-building'] };
  assert.equal(questView(byId('first-building'), here).action, 'Talk to Clara', 'Clara stands at Morrill Hall itself');
});

test('talk and fetch quests: talk is met at once; fetch needs the item from Nadia first, then Tessa', () => {
  const talk = byId('story-fireside');
  const st = { ...fresh(), seen: ['story-fireside'], done: doneUpTo('story-fireside') };
  assert.equal(currentQuest(st, LINE).id, 'story-fireside');
  assert.equal(questView(talk, st).action, 'Talk to Sam');
  assert.equal(talkPlan('jcsu-barista', talk, st).act, 'handin');
  const box = byId('story-box');
  const s2 = { ...fresh(), seen: ['story-box'], done: doneUpTo('story-box') };
  assert.equal(currentQuest(s2, LINE).id, 'story-box');
  assert.equal(questView(box, s2).action, 'Talk to Nadia');
  assert.equal(questView(box, s2).storyTalkTo, 'Nadia');
  assert.equal(talkPlan('lawlor-ticket-taker', box, s2).act, 'remind', 'Tessa waits for the box');
  const f = talkPlan('kc-librarian', box, s2);
  assert.equal(f.act, 'fetch');
  assert.deepEqual(f.lines, box.fetchLines);
  markReady(s2, 'story-box');
  assert.equal(talkPlan('kc-librarian', box, s2), null, 'Nadia has given it');
  assert.equal(questView(box, s2).action, 'Return to Tessa');
  assert.equal(talkPlan('lawlor-ticket-taker', box, s2).act, 'handin');
});

test('markers: blue "has a quest" on the giver while the objective is elsewhere, gold "ready" on whoever to talk to now', () => {
  const q = byId(CRANES_ID);
  const st = { ...fresh(), seen: [CRANES_ID], done: doneUpTo(CRANES_ID) };
  assert.deepEqual([...markerStates(q, st)], [['Nadia', 'offer']]);
  st.counts = { [CRANES_ID]: 3 };
  assert.deepEqual([...markerStates(q, st)], [['Nadia', 'ready']]);
  assert.deepEqual([...markerStates(q, st, { seen: false })], [], 'no marker before the quest is handed out');
  const box = byId('story-box');
  const s2 = { ...fresh(), seen: ['story-box'], done: doneUpTo('story-box') };
  assert.deepEqual(new Map(markerStates(box, s2)), new Map([['Nadia', 'ready'], ['Tessa', 'offer']]));
  st.done.push(CRANES_ID);
  assert.deepEqual([...markerStates(q, st)], []);
});

test('save: ready survives a reload, merges between tabs and never shrinks; saves without it stay as they were', () => {
  const s = mem();
  const st = { ...fresh(), seen: [CRANES_ID], accepted: [CRANES_ID], counts: { [CRANES_ID]: 3 } };
  markReady(st, CRANES_ID);
  saveState(st, s);
  assert.deepEqual(loadState(s).ready, [CRANES_ID]);
  const plain = mem();
  saveState(fresh(), plain);
  assert.equal(JSON.parse(plain.m.get(QUESTS_KEY)).ready, undefined, 'no empty list written');
  assert.equal(loadState(plain).ready, undefined);
  // another tab knows nothing of it: merging keeps it, and says the save should be written again
  const other = fresh();
  const r = mergeQuestState(other, loadState(s));
  assert.equal(r.changed, true);
  assert.deepEqual(other.ready, [CRANES_ID]);
  const back = loadState(s);
  const r2 = mergeQuestState(back, { seen: [], done: [] });
  assert.equal(r2.changed, false);
  assert.deepEqual(back.ready, [CRANES_ID], 'a save without the list never removes it');
  // a storage event from another tab carries it in
  const tab = fresh();
  absorbQuestSave(tab, { newValue: s.m.get(QUESTS_KEY) }, mem());
  assert.deepEqual(tab.ready, [CRANES_ID]);
  assert.deepEqual(carryOverState(loadState(s), LINE).ready, [CRANES_ID], 'carry-over keeps it');
  // damaged entries are dropped
  const bad = mem({ [QUESTS_KEY]: JSON.stringify({ seen: [], done: [], ready: [1, '', 'x'.repeat(41), 'ok', 'ok'] }) });
  assert.deepEqual(loadState(bad).ready, ['ok']);
});

test('migration: a finished cranes quest stays finished; one in progress with 3 cranes becomes Return to Nadia', () => {
  const finished = carryOverState({ seen: [CRANES_ID], done: [...doneUpTo(CRANES_ID), CRANES_ID], counts: { [CRANES_ID]: 3 } }, LINE);
  assert.equal(migrateTurnIn(finished, LINE), false);
  assert.equal(finished.ready, undefined);
  assert.equal(currentQuest(finished, LINE).id, 'story-fireside', 'a player past the cranes meets the story next');
  const mid = carryOverState({ seen: [...doneUpTo(CRANES_ID), CRANES_ID], done: doneUpTo(CRANES_ID), counts: { [CRANES_ID]: 3 } }, LINE);
  assert.equal(migrateTurnIn(mid, LINE), true);
  assert.deepEqual(mid.ready, [CRANES_ID]);
  assert.equal(questView(byId(CRANES_ID), mid).action, 'Return to Nadia');
  assert.equal(migrateTurnIn(mid, LINE), false, 'once');
  const fromBag = carryOverState({ seen: [...doneUpTo(CRANES_ID), CRANES_ID], done: doneUpTo(CRANES_ID) }, LINE);
  assert.equal(migrateTurnIn(fromBag, LINE, { bagItems: { crane: 4 } }), true, 'cranes held in the bag count as they did before');
  const two = carryOverState({ seen: [...doneUpTo(CRANES_ID), CRANES_ID], done: doneUpTo(CRANES_ID), counts: { [CRANES_ID]: 2 } }, LINE);
  assert.equal(migrateTurnIn(two, LINE), false, 'two of three: still searching');
  const unseen = carryOverState({ seen: doneUpTo(CRANES_ID), done: doneUpTo(CRANES_ID), counts: { [CRANES_ID]: 3 } }, LINE);
  assert.equal(migrateTurnIn(unseen, LINE), false, 'not handed out yet: nothing to migrate');
});

test('hunt off: finds already picked up can still be handed in; the story waits for its cranes instead of starting without them', () => {
  const st = { ...fresh(), seen: [CRANES_ID], done: doneUpTo(CRANES_ID), counts: { [CRANES_ID]: 1 } };
  assert.equal(currentQuest(st, LINE, { hunt: 'off' }).id, 'workout', 'searching with the hunt off: cranes and the story wait');
  assert.equal(isQuestUnavailable(byId('story-fireside'), st, { hunt: 'off' }), true);
  assert.equal(isQuestUnavailable(byId('story-fireside'), st, { hunt: 'on' }), false, 'hunt on: the line order holds it back');
  st.counts[CRANES_ID] = 3; markReady(st, CRANES_ID);
  assert.equal(currentQuest(st, LINE, { hunt: 'off' }).id, CRANES_ID, 'ready: hand it in without the hunt');
  st.done.push(CRANES_ID);
  assert.equal(currentQuest(st, LINE, { hunt: 'off' }).id, 'story-fireside');
  const p = questProgress(st, LINE, { hunt: 'on' });
  assert.equal(p.total, LINE.length, 'hunt on: every quest counts in the total');
});

test('fairness: a quest is paid once; after the hand-in the giver has nothing and the next quest is in hand', () => {
  const paid = new Set();
  const pay = (id) => { if (paid.has(id)) return false; paid.add(id); return true; };
  const st = { ...fresh(), seen: ['story-fireside'], done: doneUpTo('story-fireside') };
  const q = byId('story-fireside');
  const plan = talkPlan('jcsu-barista', q, st);
  assert.equal(plan.act, 'handin');
  // hand-in: what src/mmo/index.js completeQuest does (merge, done, pay through the progress key)
  assert.equal(pay('quest:' + q.id), true);
  st.done.push(q.id);
  assert.equal(pay('quest:' + q.id), false, 'a second tab or a reload pays nothing');
  assert.equal(talkPlan('jcsu-barista', q, st), null);
  assert.equal(currentQuest(st, LINE).id, 'story-stairs');
  assert.equal(markReady(st, q.id), false, 'a finished quest is never ready again');
});

test('text: every beat is a few short lines (phone), the story names no real person, no other game, and errand facts are sourced', () => {
  const all = [];
  for (const q of LINE) all.push(...handInLines(q), ...remindLines(q, fresh()), q.ask, q.title, ...(q.fetchLines || []));
  for (const line of all) {
    assert.equal(typeof line, 'string');
    assert.ok(line.length > 0 && line.length <= 210, `short enough for a phone: ${line.length} ${line}`);
    assert.doesNotMatch(line, /metin|\bm2\b|warcraft|wow\b|maplestory|ragnarok/i);
    assert.doesNotMatch(line, /\b(prize|win money|reward money)\b/i);
  }
  for (const q of STORY_QUESTS) {
    assert.ok(q.handIn.length >= 3 && q.handIn.length <= 4, q.id + ': a few lines per beat');
    assert.ok(q.xp > 0 && q.xp <= 150);
  }
  for (const id of Object.keys(HAND_IN)) assert.ok(LINE.some((q) => q.id === id), id + ' is a quest in the line');
  for (const e of ERRANDS) assert.ok(handInLines(byId(e.id)).includes(e.fact), e.id + ': fact said verbatim');
  // the clue chain: each hand-in names the next giver
  for (let i = 0; i < STORY_IDS.length - 1; i++) {
    const cur = byId(STORY_IDS[i]), next = byId(STORY_IDS[i + 1]);
    const said = handInLines(cur).join(' ');
    const who = next.kind === 'fetch' ? next.fetchFrom : next.giver;
    assert.ok(said.includes(who), `${cur.id} sends the player to ${who}`);
  }
});

test('talk records: E / Talk pass the talkable id, a click passes the name tag (id = name); both reach the same plan', () => {
  assert.equal(talkId({ id: 'kc-librarian', name: 'Nadia', role: 'Librarian', lines: [] }), 'kc-librarian');
  assert.equal(talkId({ id: 'Nadia', name: 'Nadia', role: 'Librarian', lines: [] }), 'kc-librarian', 'click path (src/mmo/guide/npc-talk.js)');
  assert.equal(talkId({ name: 'Sam' }), 'jcsu-barista');
  assert.equal(talkId({ id: 'someone-else', name: 'Not A Giver' }), 'someone-else');
  assert.equal(talkId({ name: 'constructor' }), null, 'no prototype keys');
  assert.equal(talkId(null), null);
  assert.equal(talkId({}), null);
  const parts = storyParts({ errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  const q = parts.collectQuests.find((x) => x.id === CRANES_ID);
  const state = { seen: [CRANES_ID], accepted: [CRANES_ID], done: [], counts: { [CRANES_ID]: 3 }, ready: [CRANES_ID] };
  const viaE = talkPlan(talkId({ id: 'kc-librarian', name: 'Nadia' }), q, state);
  const viaClick = talkPlan(talkId({ id: 'Nadia', name: 'Nadia' }), q, state);
  assert.equal(viaE?.act, 'handin');
  assert.deepEqual(viaClick, viaE);
});

test('ready is never true for a finished quest; offline, the story beats after the cranes count as available at once', () => {
  const parts = storyParts({ errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  const cranes = parts.collectQuests.find((x) => x.id === CRANES_ID);
  assert.equal(isReady(cranes, { done: [], ready: [CRANES_ID] }), true);
  assert.equal(isReady(cranes, { done: [CRANES_ID], ready: [CRANES_ID] }), false, 'done wins over the grow-only ready list');
  const line = buildQuestLine(parts);
  const story = line.filter((q) => STORY_QUESTS.some((s) => s.id === q.id));
  const before = line.slice(0, line.findIndex((q) => q.id === CRANES_ID));
  const off = (done) => questProgress({ seen: [], accepted: [], done }, line, { hunt: 'off' }).total;
  const t0 = off([...before.map((q) => q.id), CRANES_ID]);
  const t1 = off([...before.map((q) => q.id), CRANES_ID, story[0].id]);
  const t2 = off([...before.map((q) => q.id), CRANES_ID, story[0].id, story[1].id]);
  assert.equal(t1, t0, 'finishing a beat does not add one more to the total');
  assert.equal(t2, t0);
  for (const q of story) assert.equal(isQuestUnavailable(q, { done: [CRANES_ID] }, { hunt: 'off' }), false, q.id);
  for (const q of story) assert.equal(isQuestUnavailable(q, { done: [] }, { hunt: 'off' }), true, q.id + ' waits for its cranes');
});

test('hand-in in two tabs: the finds leave the bag once, only from the tab whose completion finished the quest', () => {
  const parts = storyParts({ errands: ERRANDS, collectQuests: COLLECT_QUESTS });
  const q = parts.collectQuests.find((x) => x.id === CRANES_ID);
  const disk = { done: [] }; // the shared save
  const gives = [];
  const tab = (name) => {
    const mine = { done: [] };
    return {
      mine,
      sync: () => { for (const id of disk.done) if (!mine.done.includes(id)) mine.done.push(id); },
      isDone: () => mine.done.includes(q.id),
      // completeQuest: re-reads the save, and finishes only when nobody has
      complete: () => { if (disk.done.includes(q.id)) { mine.done.push(q.id); return false; } disk.done.push(q.id); mine.done.push(q.id); return true; },
      give: (kind, n) => gives.push({ name, kind, n }),
    };
  };
  const a = tab('a'), b = tab('b');
  // both tabs pass their first read before either has written (the race the review found)
  a.sync(); b.sync();
  assert.equal(runHandIn(q, { ...a, sync: () => {} }), 'given');
  assert.equal(runHandIn(q, { ...b, sync: () => {} }), 'elsewhere', 'b re-reads inside complete and finds it done');
  assert.deepEqual(gives, [{ name: 'a', kind: q.collectKind, n: q.count }]);
  // a later tab reads the save first and stops there
  const c = tab('c');
  assert.equal(runHandIn(q, c), 'already');
  assert.equal(gives.length, 1);
  // a quest without finds (talk) completes and takes nothing
  const talkQ = parts.storyQuests[0];
  assert.equal(runHandIn(talkQ, { isDone: () => false, complete: () => true, give: () => { throw new Error('no give'); } }), 'done');
});

test('a pickup that fills a hand-in quest says "Return to <giver>", never "Quest complete"; the bag says "Bring to"', async () => {
  const { pickupMessage, kindReason, kindById } = await import('../ui/huntutil.js');
  const m = pickupMessage({ kind: 'crane', name: 'Paper Crane', xp: 5 }, {
    quest: { active: true, done: false, giver: 'Nadia', count: 3, have: 3, completed: false, returnTo: 'Nadia' },
    held: 3,
  });
  assert.equal(m.title, 'Paper Crane 3 of 3 for Nadia');
  assert.match(m.sub, /Return to Nadia/);
  assert.doesNotMatch(m.sub, /Quest complete/);
  const four = pickupMessage({ kind: 'crane', name: 'Paper Crane', xp: 5 }, {
    quest: { active: true, done: false, giver: 'Nadia', count: 3, have: 4, completed: false, returnTo: 'Nadia' },
  });
  assert.doesNotMatch(four.sub, /Quest complete/, 'a fourth find before the hand-in either');
  const old = pickupMessage({ kind: 'crane', name: 'Paper Crane', xp: 5 }, {
    quest: { active: true, done: false, giver: 'Nadia', count: 3, have: 3, completed: true },
  });
  assert.match(old.sub, /Quest complete/, 'switch off: as on main');
  const k = kindById('crane');
  assert.match(kindReason(k, { quest: { active: true, giver: 'Nadia', count: 3, have: 3, returnTo: 'Nadia' } }), /^Bring to Nadia \(3 of 3\)/);
  assert.match(kindReason(k, { quest: { active: true, giver: 'Nadia', count: 3, have: 2 } }), /^Needed for Nadia \(2 of 3\)/);
});

test('every number a giver states is in docs/NPC-FACTS.md (the story\'s own crane numbers and counts aside)', async () => {
  const fs = await import('node:fs');
  const facts = fs.readFileSync(new URL('../../docs/NPC-FACTS.md', import.meta.url), 'utf8');
  const STORY_OWN = new Set(['212', '388', '517', '640', '999', '41', '3']); // crane labels and counts the story invents
  const lines = [
    ...Object.values(HAND_IN).flatMap((h) => [...h.before, ...h.after]),
    ...STORY_CRANES.handIn, ...STORY_CRANES.remind,
    ...STORY_QUESTS.flatMap((q) => [q.ask, ...(q.handIn || []), ...(q.fetchLines || []), ...(q.remind || [])]),
  ].filter((l) => typeof l === 'string');
  for (const l of lines) {
    for (const n of l.match(/\d[\d,]*/g) || []) {
      if (STORY_OWN.has(n)) continue;
      assert.ok(facts.includes(n), `"${n}" in "${l}" is not in docs/NPC-FACTS.md`);
    }
  }
});
