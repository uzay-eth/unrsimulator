// Quad market pages, characters, lines and story-text tests: professors, hosted stalls, bookstore guide,
// fortune isolation, choice limits, and text invariants.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEPARTMENTS, QUEST_REWARDS, departmentById } from '../../shared/academics.js';
import { HUB_MOVED_IDS, HUB_PEOPLE, isHubLocalId } from '../../shared/quad-hub.js';
import { registerNpcAction } from '../npcdialog/actions.js';
import { MAX_CHOICES, createDialogModel } from '../npcdialog/model.js';
import { GIVER_IDS, HAND_IN, STORY_CRANES, STORY_QUESTS } from '../mmo/story/data.js';
import { ERRANDS } from '../mmo/quests.js';
import { HUB_NEW_PEOPLE, hubPersonById } from './people.js';
import { HUB_LINES } from './lines.js';
import { HUB_GIVER_PLACES, HUB_GIVER_SPOTS, HUB_STORY_LINES } from './story-text.js';
import { conversationFor, giverConversation } from './content.js';

const DEC8_NOON = Date.UTC(2026, 11, 8, 20, 0, 0);
const JOE_PLACE = QUEST_REWARDS['the-joe'].place;

function makeEnv(overrides = {}) {
  const deptGuides = [];
  const placeGuides = [];
  let charmGrants = 0;
  return {
    deptGuides,
    placeGuides,
    get charmGrants() { return charmGrants; },
    env: {
      api: overrides.api ?? {},
      playerKey: overrides.playerKey ?? (() => 'acct-7'),
      guideDept: overrides.guideDept ?? ((id) => { deptGuides.push(id); return true; }),
      guidePlace: overrides.guidePlace ?? ((name) => { placeGuides.push(name); return true; }),
      declaredDept: overrides.declaredDept ?? (() => null),
      charm: overrides.charm ?? { grant() { charmGrants++; return true; } },
      now: overrides.now ?? (() => DEC8_NOON),
    },
  };
}

/** Walk every reachable page of a conversation graph without looping back through Back links. */
function collectPages(firstPage) {
  const pages = [];
  const seen = new Set();
  const sig = (p) => `${p.text}|${p.card?.title || ''}|${(p.choices || []).map((c) => c.label).join(',')}`;
  function walk(page) {
    if (!page || typeof page !== 'object') return;
    const key = sig(page);
    if (seen.has(key)) return;
    seen.add(key);
    pages.push(page);
    for (const ch of page.choices || []) {
      if (ch.label === 'Back' || ch.label === 'Goodbye' || ch.label === 'Thank you') continue;
      if (typeof ch.run !== 'function') continue;
      const next = ch.run();
      if (next && typeof next === 'object' && !('then' in next)) walk(next);
    }
  }
  walk(firstPage);
  return pages;
}

test('HUB_NEW_PEOPLE: frozen list of 9 characters matching hub-local ids of HUB_PEOPLE with distinct looks', () => {
  assert.equal(Object.isFrozen(HUB_NEW_PEOPLE), true);
  assert.equal(HUB_NEW_PEOPLE.length, 9);

  const expectedIds = Object.keys(HUB_PEOPLE).filter(isHubLocalId).sort();
  assert.deepEqual(HUB_NEW_PEOPLE.map((p) => p.id).sort(), expectedIds);

  const tops = new Set();
  const names = new Set();
  const validHair = new Set(['short', 'long', 'bun', 'ponytail', 'curly', 'none']);
  const validHat = new Set(['none', 'beanie', 'cap']);
  const validMarkers = new Set(['market', 'fortune', 'outfits', 'brooms', 'faculty']);

  for (const p of HUB_NEW_PEOPLE) {
    assert.equal(Object.isFrozen(p), true, `${p.id} is frozen`);
    assert.equal(Object.isFrozen(p.look), true, `${p.id} look is frozen`);
    assert.equal(Object.isFrozen(p.lines), true, `${p.id} lines are frozen`);
    assert.equal(hubPersonById(p.id), p);
    assert.ok(p.name && !names.has(p.name), `unique name ${p.name}`);
    assert.ok(!Object.hasOwn(GIVER_IDS, p.name), `${p.name} does not collide with a campus giver`);
    names.add(p.name);
    assert.ok(validMarkers.has(p.marker), `valid marker on ${p.id}`);
    assert.ok(p.lines.length >= 2 && p.lines.length <= 3, `2 or 3 Talk lines on ${p.id}`);
    assert.ok(Number.isInteger(p.level) && p.level > 0);
    for (const field of ['skin', 'hair', 'top', 'bottom', 'shoes']) {
      assert.equal(typeof p.look[field], 'number', `${p.id}.look.${field}`);
    }
    assert.ok(validHair.has(p.look.hairStyle), `${p.id} hairStyle`);
    assert.ok(validHat.has(p.look.hat), `${p.id} hat`);
    tops.add(p.look.top);
  }
  assert.equal(tops.size, 9, 'every new character wears a visibly different top colour');

  // Fortune reader wears deep purple (red and blue above green, dark overall).
  const reader = hubPersonById('hub-reader');
  const r = (reader.look.top >> 16) & 0xff;
  const g = (reader.look.top >> 8) & 0xff;
  const b = reader.look.top & 0xff;
  assert.ok(b > g && r > g && b >= r && b < 0x90, 'Madame Sierra wears deep purple');

  assert.equal(conversationFor('unknown-id', makeEnv().env), null);
  assert.equal(conversationFor('jcsu-barista', makeEnv().env), null);
  assert.equal(conversationFor('psac-academic-advisor', makeEnv().env), null);
  assert.equal(conversationFor(null, makeEnv().env), null);
});

test('professors: all nine majors from shared/academics.js covered once each, cards match academics, Your major only on declared', () => {
  const profs = HUB_NEW_PEOPLE.filter((p) => p.marker === 'faculty');
  assert.equal(profs.length, 5);

  const offered = [];
  for (const prof of profs) {
    assert.ok(Array.isArray(prof.depts) && prof.depts.length >= 1);
    for (const deptId of prof.depts) offered.push(deptId);
  }
  assert.equal(offered.length, DEPARTMENTS.length);
  assert.deepEqual([...offered].sort(), DEPARTMENTS.map((d) => d.id).sort(), 'every major offered by exactly one professor');

  // Check cards and guide behaviour for every major.
  for (const prof of profs) {
    const h = makeEnv();
    const conv = conversationFor(prof.id, h.env);
    assert.ok(conv);
    assert.equal(conv.name, prof.name);
    assert.equal(conv.title, prof.role);
    assert.equal(conv.look, prof.look);
    assert.equal(conv.page.choices.some((c) => /quest/i.test(c.label)), false, 'no professor offers a quest');

    for (const deptId of prof.depts) {
      const dept = departmentById(deptId);
      const row = conv.page.choices.find((c) => c.label.includes(dept.name));
      assert.ok(row, `${prof.id} offers Lessons for ${dept.name}`);
      assert.equal(row.sub, undefined, 'no Your major when undeclared');

      const lessonPage = row.run();
      assert.equal(lessonPage.card.title, dept.name);
      assert.deepEqual(lessonPage.card.rows, [
        ['Major', dept.name],
        ['College', dept.college],
        ['Building', dept.building],
      ]);

      const way = lessonPage.choices.find((c) => c.label === 'Show me the way');
      assert.ok(way);
      assert.equal(way.run(), null, 'guide returns true -> closes box');
      assert.equal(h.deptGuides.at(-1), dept.id);
    }

    // Guide returns false -> stays open with the unavailable message.
    const unavailable = makeEnv({ guideDept: () => false });
    const convOff = conversationFor(prof.id, unavailable.env);
    const dept = departmentById(prof.depts[0]);
    const lessonPage = convOff.page.choices.find((c) => c.label.includes(dept.name)).run();
    const stayPage = lessonPage.choices.find((c) => c.label === 'Show me the way').run();
    assert.ok(stayPage && typeof stayPage === 'object');
    assert.equal(stayPage.text, 'The guide is not available right now.');
  }

  // "Your major" appears only on the declared major across all nine majors.
  for (const declared of DEPARTMENTS) {
    let tagged = 0;
    for (const prof of profs) {
      const conv = conversationFor(prof.id, makeEnv({ declaredDept: () => declared.id }).env);
      for (const ch of conv.page.choices) {
        if (ch.sub === 'Your major') {
          assert.ok(ch.label.includes(declared.name), `Your major tagged on ${ch.label} for ${declared.id}`);
          tagged++;
        }
      }
    }
    assert.equal(tagged, 1, `exactly one Your major row when declared=${declared.id}`);
  }
});

test('hosted choices: close when action returns true, show closed line when unregistered or returning false', () => {
  const cases = [
    { id: 'hub-market', label: 'Open the Market', action: 'openMarket', expectedTab: 'buy', closed: 'The board opens soon.' },
    { id: 'hub-market', label: 'Sell something', action: 'openMarket', expectedTab: 'sell', closed: 'The board opens soon.' },
    { id: 'hub-outfits', label: 'Christmas outfits', action: 'openSeasonShop', expectedTab: undefined, closed: 'The racks are still being unpacked. Come back soon.' },
    { id: 'hub-brooms', label: 'Brooms', action: 'openBroomMaster', expectedTab: undefined, closed: 'My brooms are not ready yet.' },
  ];

  for (const tc of cases) {
    const fakeApi = { tag: tc.action };
    const { env } = makeEnv({ api: fakeApi });
    const conv = conversationFor(tc.id, env);
    const choice = conv.page.choices.find((c) => c.label === tc.label);
    assert.ok(choice, `choice "${tc.label}" on ${tc.id}`);

    // No handler registered -> stays open with closed line.
    const noHandler = choice.run();
    assert.ok(noHandler && typeof noHandler === 'object');
    assert.equal(noHandler.text, tc.closed);

    // Handler returns false -> stays open with closed line.
    const seenFalse = [];
    let off = registerNpcAction(tc.action, (ctx) => { seenFalse.push(ctx); return false; });
    try {
      const falseRes = choice.run();
      assert.ok(falseRes && typeof falseRes === 'object');
      assert.equal(falseRes.text, tc.closed);
      assert.equal(seenFalse.length, 1);
      assert.equal(seenFalse[0].npcId, tc.id);
      assert.equal(seenFalse[0].api, fakeApi);
      if (tc.expectedTab) assert.equal(seenFalse[0].tab, tc.expectedTab);
    } finally {
      off();
    }

    // Handler returns true -> closes box (returns null).
    const seenTrue = [];
    off = registerNpcAction(tc.action, (ctx) => { seenTrue.push(ctx); return true; });
    try {
      assert.equal(choice.run(), null);
      assert.equal(seenTrue.length, 1);
      if (tc.expectedTab) assert.equal(seenTrue[0].tab, tc.expectedTab);
    } finally {
      off();
    }
  }
});

test('Rosa bookstore answer tries Bookstore counter first, then the Joe, and stays open if both fail', () => {
  const first = makeEnv({ guidePlace: (name) => { first.placeGuides.push(name); return name === 'Bookstore counter'; } });
  const p1 = conversationFor('hub-market', first.env).page.choices.find((c) => c.label === 'Where do I sell Skill Books?').run();
  assert.match(p1.text, /Joe Crowley Student Union/);
  assert.equal(p1.choices.find((c) => c.label === 'Show me the way').run(), null);
  assert.deepEqual(first.placeGuides, ['Bookstore counter']);

  const second = makeEnv({ guidePlace: (name) => { second.placeGuides.push(name); return name === JOE_PLACE; } });
  const p2 = conversationFor('hub-market', second.env).page.choices.find((c) => c.label === 'Where do I sell Skill Books?').run();
  assert.equal(p2.choices.find((c) => c.label === 'Show me the way').run(), null);
  assert.deepEqual(second.placeGuides, ['Bookstore counter', JOE_PLACE]);

  const neither = makeEnv({ guidePlace: (name) => { neither.placeGuides.push(name); return false; } });
  const p3 = conversationFor('hub-market', neither.env).page.choices.find((c) => c.label === 'Where do I sell Skill Books?').run();
  const stayed = p3.choices.find((c) => c.label === 'Show me the way').run();
  assert.equal(stayed.text, 'The guide is not available right now.');
  assert.deepEqual(neither.placeGuides, ['Bookstore counter', JOE_PLACE]);
});

test('reading a fortune calls nothing but the charm and the guide (a recording api sees no other call)', () => {
  const apiTouches = [];
  const recordingApi = new Proxy({}, {
    get(_target, prop) { apiTouches.push(`get:${String(prop)}`); return () => {}; },
    set(_target, prop) { apiTouches.push(`set:${String(prop)}`); return true; },
    apply() { apiTouches.push('apply'); },
  });

  const h = makeEnv({ api: recordingApi });
  const conv = conversationFor('hub-reader', h.env);
  const whatIsThis = conv.page.choices.find((c) => c.label === 'What is this?').run();
  assert.ok(whatIsThis.text.length > 0);
  assert.equal(h.charmGrants, 0);

  const readingPage = conv.page.choices.find((c) => c.label === 'Read my fortune').run();
  assert.equal(h.charmGrants, 1, 'charm.grant called once on reading');
  assert.ok(readingPage.card && readingPage.card.stars >= 2 && readingPage.card.stars <= 5);
  const placeRow = readingPage.card.rows.find(([k]) => k === 'Lucky place');
  assert.ok(placeRow && placeRow[1]);

  const guideChoice = readingPage.choices.find((c) => c.label === 'Show me my lucky place');
  assert.ok(guideChoice);
  assert.equal(guideChoice.run(), null);
  assert.deepEqual(h.placeGuides, [placeRow[1]]);
  assert.deepEqual(apiTouches, [], `fortune must never touch api, saw: ${apiTouches.join(', ')}`);

  // When guidePlace returns false, lucky-place button keeps the box open cleanly.
  const noGuide = makeEnv({ api: recordingApi, guidePlace: () => false });
  const r2 = conversationFor('hub-reader', noGuide.env).page.choices.find((c) => c.label === 'Read my fortune').run();
  const stayed = r2.choices.find((c) => c.label === 'Show me my lucky place').run();
  assert.equal(stayed.text, 'The guide is not available right now.');
  assert.deepEqual(apiTouches, []);
});

test('every character conversation opens and steps cleanly through createDialogModel', () => {
  const model = createDialogModel();
  for (const p of HUB_NEW_PEOPLE) {
    const { env } = makeEnv({ declaredDept: () => 'cse' });
    const conv = conversationFor(p.id, env);
    assert.equal(model.open(conv), true, `model accepts ${p.id}`);
    assert.equal(model.conversation.id, p.id);
    assert.equal(model.conversation.name, p.name);
    assert.equal(model.conversation.title, p.role);
    assert.ok(model.page.choices.length >= 1 && model.page.choices.length <= MAX_CHOICES);
    // Choose the last choice (Goodbye) and confirm the box closes cleanly.
    assert.equal(model.choose(model.page.choices.length - 1), true);
    assert.equal(model.isOpen, false);
  }
});

test('no page of any character has more than nine choices, an unlabelled choice, an em dash, or gambling words', () => {
  const forbidden = /\b(gambl\w*|wagers?|stakes?|winnings?|jackpot|casino|bet|bets|betting)\b/i;

  function checkPage(who, page) {
    assert.ok(Array.isArray(page.choices) && page.choices.length >= 1 && page.choices.length <= MAX_CHOICES,
      `${who}: expected 1..${MAX_CHOICES} choices, got ${page.choices?.length}`);
    assert.equal(page.text.includes('\u2014'), false, `${who}: no em dash in text`);
    assert.doesNotMatch(page.text, forbidden, `${who}: forbidden word in text`);
    if (page.card) {
      for (const s of [page.card.kicker, page.card.title, page.card.text, ...(page.card.rows || []).flat()]) {
        if (typeof s === 'string') {
          assert.equal(s.includes('\u2014'), false, `${who}: no em dash in card`);
          assert.doesNotMatch(s, forbidden, `${who}: forbidden word in card`);
        }
      }
    }
    for (const ch of page.choices) {
      assert.equal(typeof ch.label, 'string', `${who}: choice label is string`);
      assert.ok(ch.label.trim().length > 0, `${who}: choice label is non-empty`);
      assert.equal(ch.label.includes('\u2014'), false, `${who}: no em dash in label`);
      assert.doesNotMatch(ch.label, forbidden, `${who}: forbidden word in label`);
      if (ch.sub) {
        assert.equal(ch.sub.includes('\u2014'), false, `${who}: no em dash in sub`);
        assert.doesNotMatch(ch.sub, forbidden, `${who}: forbidden word in sub`);
      }
    }
  }

  for (const p of HUB_NEW_PEOPLE) {
    const conv = conversationFor(p.id, makeEnv().env);
    const pages = collectPages(conv.page);
    assert.ok(pages.length >= 2, `${p.id} has reachable pages`);
    for (const pg of pages) checkPage(p.id, pg);
  }

  // Also check a giver with duel and with null quest.
  const giver = giverConversation(
    { id: 'jcsu-barista', name: 'Sam', role: 'barista', lines: HUB_LINES['jcsu-barista'] },
    { quest: null, duel: { label: 'Snowball duel', run: () => {} } },
    makeEnv().env,
  );
  for (const pg of collectPages(giver.page)) checkPage('giver:Sam', pg);
});

test('HUB_LINES and story-text.js cover all ten givers cleanly with sourced facts and no em dashes', () => {
  const facts = readFileSync(new URL('../../docs/NPC-FACTS.md', import.meta.url), 'utf8');
  const giverIds = Object.values(GIVER_IDS).sort();
  assert.deepEqual(Object.keys(HUB_LINES).sort(), giverIds);

  const movedGivers = new Set(HUB_MOVED_IDS.filter((id) => id !== 'psac-academic-advisor'));
  assert.equal(movedGivers.size, 9);

  for (const [id, lines] of Object.entries(HUB_LINES)) {
    assert.equal(lines.length, 3, `${id} has 3 lines`);
    for (let i = 0; i < 3; i++) {
      assert.equal(typeof lines[i], 'string');
      assert.ok(lines[i].trim().length > 0);
      assert.equal(lines[i].includes('\u2014'), false, `${id}[${i}] has no em dash`);
      for (const n of lines[i].match(/\d[\d,]*/g) || []) {
        assert.ok(facts.includes(n), `"${n}" in HUB_LINES[${id}][${i}] is in docs/NPC-FACTS.md`);
      }
    }
    if (movedGivers.has(id)) {
      for (const i of [0, 1]) {
        assert.doesNotMatch(lines[i], /\b(here|this)\b/i, `moved giver ${id}[${i}] avoids "here"/"this"`);
      }
    }
  }

  // HUB_GIVER_SPOTS and HUB_GIVER_PLACES cover all ten givers by name.
  const giverNames = Object.keys(GIVER_IDS).sort();
  assert.deepEqual(Object.keys(HUB_GIVER_SPOTS).sort(), giverNames);
  assert.deepEqual(Object.keys(HUB_GIVER_PLACES).sort(), giverNames);
  assert.equal(HUB_GIVER_SPOTS.Clara, 'Morrill Hall');
  assert.equal(HUB_GIVER_PLACES.Clara, 'Morrill Hall');
  for (const name of giverNames) {
    if (name === 'Clara') continue;
    assert.equal(HUB_GIVER_SPOTS[name], 'the Quad market', `${name} spot does not double "at "`);
    assert.equal(HUB_GIVER_PLACES[name], 'The Quad');
  }
  // Every moved giver's errand place differs from HUB_GIVER_PLACES so turnin reads "Return to <giver>".
  for (const e of ERRANDS) {
    if (e.giver === 'Clara') continue;
    assert.notEqual(HUB_GIVER_PLACES[e.giver], e.place, `${e.id}: moved giver is not at errand place`);
  }

  // HUB_STORY_LINES keys match src/mmo/story/data.js and keep phone length, sourced numbers, and clue chain.
  const STORY_OWN = new Set(['212', '388', '517', '640', '999', '41', '3']);
  for (const key of Object.keys(HUB_STORY_LINES.handIn)) {
    assert.ok(Object.hasOwn(HAND_IN, key), `HAND_IN key ${key} exists`);
  }
  const questMap = new Map(STORY_QUESTS.map((q) => [q.id, q]));
  for (const key of Object.keys(HUB_STORY_LINES.quests)) {
    assert.ok(questMap.has(key), `STORY_QUESTS key ${key} exists`);
  }

  const allStoryStrings = [
    ...Object.values(HUB_STORY_LINES.handIn).flatMap((h) => [...h.before, ...h.after]),
    HUB_STORY_LINES.cranes.ask,
    ...HUB_STORY_LINES.cranes.remind,
    ...HUB_STORY_LINES.cranes.handIn,
    ...Object.values(HUB_STORY_LINES.quests).flatMap((q) => [q.ask, ...(q.handIn || [])].filter(Boolean)),
  ];
  for (const line of allStoryStrings) {
    assert.ok(line.length > 0 && line.length <= 210, `short for phone: (${line.length}) ${line}`);
    assert.equal(line.includes('\u2014'), false, `no em dash in ${line}`);
    assert.doesNotMatch(line, /Welcome to the Joe!|Look up at that roof|through my doors|Bring them to me here/);
    for (const n of line.match(/\d[\d,]*/g) || []) {
      if (STORY_OWN.has(n)) continue;
      assert.ok(facts.includes(n), `"${n}" in "${line}" is in docs/NPC-FACTS.md`);
    }
  }
  // Clue chain: each rewritten story beat still names the next character to talk to.
  const chain = [
    [HUB_STORY_LINES.cranes.handIn, 'Sam'],
    [HUB_STORY_LINES.quests['story-fireside'].handIn, 'Jordan'],
    [HUB_STORY_LINES.quests['story-stairs'].handIn, 'Hector'],
    [HUB_STORY_LINES.quests['story-ducks'].handIn, 'Clara'],
    [HUB_STORY_LINES.quests['story-firsttour'].handIn, 'Tessa'],
    [HUB_STORY_LINES.quests['story-trail'].handIn, 'Nadia'],
  ];
  for (const [beat, nextWho] of chain) {
    assert.ok(beat.join(' ').includes(nextWho), `clue chain names ${nextWho}`);
  }
});
