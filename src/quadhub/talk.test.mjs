// Talk wrapper tests (section 4.4): hub-local characters, givers, blocked givers, advisor, unknown records,
// missing talkOptions fallback, and safe disposal when wrapped further.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HUB_NEW_PEOPLE } from './people.js';
import { HUB_LINES } from './lines.js';
import { installHubTalk } from './talk.js';

function harness({ talkOptions = undefined, advisor = null } = {}) {
  const passthrough = [];
  const opened = [];
  const origShow = function (npc) { passthrough.push(npc); return 'orig'; };
  const ui = { showDialogue: origShow };
  const api = {
    ...(talkOptions !== undefined ? { mmo: { talkOptions } } : {}),
    ...(advisor ? { academics: { advisor } } : {}),
  };
  const openBox = (conv) => { opened.push(conv); return true; };
  const handle = installHubTalk({ ui, api, env: { api }, openBox });
  return { ui, origShow, passthrough, opened, handle };
}

test('a new character of the square opens the box with conversationFor and does not call the previous handler', () => {
  const h = harness({ talkOptions: () => ({ quest: null, duel: null }) });
  for (const p of HUB_NEW_PEOPLE) {
    h.ui.showDialogue({ id: p.id, name: p.name, role: p.role, lines: p.lines, x: 10, z: 20 });
  }
  assert.equal(h.passthrough.length, 0);
  assert.equal(h.opened.length, HUB_NEW_PEOPLE.length);
  assert.deepEqual(h.opened.map((c) => c.id), HUB_NEW_PEOPLE.map((p) => p.id));
  assert.deepEqual(h.opened[0].at, { x: 10, z: 20 });
  h.handle.dispose();
});

test('a giver opens the box with Quest, Talk, Goodbye, optional Snowball duel, and Ready to hand in', () => {
  let handInOpened = 0;
  let duelStarted = 0;
  const nadia = { id: 'kc-librarian', name: 'Nadia', role: 'librarian', lines: HUB_LINES['kc-librarian'], look: { skin: 0xf7d7bd } };
  const devon = { id: 'mackay-geology-student', name: 'Devon', role: 'geology student', lines: HUB_LINES['mackay-geology-student'] };
  const clara = { id: 'morrill-tour-guide', name: 'Clara', role: 'tour guide', lines: HUB_LINES['morrill-tour-guide'] };

  const h = harness({
    talkOptions: (npc) => {
      if (npc.id === 'kc-librarian') {
        return {
          quest: { act: 'handin', open: () => { handInOpened++; return true; } },
          duel: null,
        };
      }
      if (npc.id === 'mackay-geology-student') {
        return {
          quest: { act: 'remind', open: () => false },
          duel: { label: 'Snowball duel', run: () => { duelStarted++; } },
        };
      }
      return { quest: null, duel: null };
    },
  });

  // Nadia: hand-in ready, no duel.
  h.ui.showDialogue(nadia);
  assert.equal(h.passthrough.length, 0);
  assert.equal(h.opened.length, 1);
  const c1 = h.opened[0];
  assert.equal(c1.id, 'kc-librarian');
  assert.equal(c1.name, 'Nadia');
  assert.equal(c1.title, 'Librarian');
  assert.equal(c1.page.text, nadia.lines[0]);
  assert.deepEqual(c1.page.choices.map((c) => c.label), ['Quest', 'Talk', 'Goodbye']);
  assert.equal(c1.page.choices[0].sub, 'Ready to hand in');
  assert.equal(c1.page.choices[0].run(), null, 'quest.open returning true closes the box');
  assert.equal(handInOpened, 1);

  // Talk steps through remaining lines (Go on, Back, Goodbye).
  const talk1 = c1.page.choices[1].run();
  assert.equal(talk1.text, nadia.lines[1]);
  assert.deepEqual(talk1.choices.map((c) => c.label), ['Go on', 'Back', 'Goodbye']);
  const talk2 = talk1.choices[0].run();
  assert.equal(talk2.text, nadia.lines[2]);
  assert.deepEqual(talk2.choices.map((c) => c.label), ['Back', 'Goodbye']);
  assert.equal(talk2.choices[0].run().text, nadia.lines[0], 'Back returns to root page');

  // Devon: remind (no Ready to hand in), Snowball duel offered, quest.open returning false keeps box open.
  h.ui.showDialogue(devon);
  const c2 = h.opened[1];
  assert.deepEqual(c2.page.choices.map((c) => c.label), ['Quest', 'Talk', 'Snowball duel', 'Goodbye']);
  assert.equal(c2.page.choices[0].sub, undefined);
  const stayed = c2.page.choices[0].run();
  assert.ok(stayed && stayed.text === devon.lines[0], 'quest.open returning false keeps the box open');
  assert.equal(c2.page.choices[2].run(), null, 'Snowball duel starts duel and closes box');
  assert.equal(duelStarted, 1);

  // Clara (and click-path giver record with id = name): quest is null -> shows the nothing line.
  h.ui.showDialogue(clara);
  const c3 = h.opened[2];
  assert.equal(c3.page.choices[0].sub, undefined);
  const nothing = c3.page.choices[0].run();
  assert.equal(nothing.text, 'Nothing for you right now. New work arrives as a letter in your scrolls.');
  assert.deepEqual(nothing.choices.map((c) => c.label), ['Back', 'Goodbye']);

  h.ui.showDialogue({ id: 'Sam', name: 'Sam', role: 'barista', lines: HUB_LINES['jcsu-barista'] });
  assert.equal(h.opened.length, 4, 'click-path giver record (id = name) opens the box');
  h.handle.dispose();
});

test('a blocked giver (talkOptions returns null) opens nothing at all', () => {
  const h = harness({ talkOptions: () => null });
  h.ui.showDialogue({ id: 'jcsu-barista', name: 'Sam', role: 'barista', lines: HUB_LINES['jcsu-barista'] });
  assert.equal(h.opened.length, 0);
  assert.equal(h.passthrough.length, 0);
  h.handle.dispose();
});

test('the advisor and unknown records pass through unchanged', () => {
  const customAdvisor = { id: 'custom-advisor', name: 'Advisor' };
  const h = harness({
    talkOptions: () => ({ quest: null, duel: null }),
    advisor: { isAdvisorNpc: (npc) => npc === customAdvisor },
  });

  const miriamById = { id: 'psac-academic-advisor', name: 'Miriam', role: 'academic advisor', lines: [] };
  const miriamByName = { id: 'Miriam', name: 'Miriam', role: 'academic advisor', lines: [] };
  const stranger = { id: 'campus-stranger', name: 'Stranger', role: 'student', lines: ['Hi'] };
  const unknownHub = { id: 'hub-nonexistent', name: 'Ghost', role: '', lines: ['Boo'] };

  h.ui.showDialogue(miriamById);
  h.ui.showDialogue(miriamByName);
  h.ui.showDialogue(customAdvisor);
  h.ui.showDialogue(stranger);
  h.ui.showDialogue(unknownHub);
  h.ui.showDialogue(null);

  assert.equal(h.opened.length, 0);
  assert.deepEqual(h.passthrough, [miriamById, miriamByName, customAdvisor, stranger, unknownHub, null]);
  h.handle.dispose();
});

test('with api.mmo.talkOptions missing, a giver passes through unchanged while new characters still open the box', () => {
  const h = harness({ talkOptions: undefined });
  const sam = { id: 'jcsu-barista', name: 'Sam', role: 'barista', lines: HUB_LINES['jcsu-barista'] };
  const rosa = { id: 'hub-market', name: 'Rosa', role: 'Market keeper', lines: [] };

  h.ui.showDialogue(sam);
  h.ui.showDialogue(rosa);

  assert.deepEqual(h.passthrough, [sam]);
  assert.equal(h.opened.length, 1);
  assert.equal(h.opened[0].id, 'hub-market');
  h.handle.dispose();
});

test('dispose restores showDialogue if unwrapped, and becomes a pass-through if another wrapper was added after it', () => {
  // Case 1: nobody wrapped after installHubTalk.
  const h1 = harness({ talkOptions: () => ({ quest: null, duel: null }) });
  assert.notEqual(h1.ui.showDialogue, h1.origShow);
  h1.handle.dispose();
  assert.equal(h1.ui.showDialogue, h1.origShow);
  const rosa = { id: 'hub-market', name: 'Rosa', role: 'Market keeper', lines: [] };
  h1.ui.showDialogue(rosa);
  assert.equal(h1.opened.length, 0);
  assert.deepEqual(h1.passthrough, [rosa]);

  // Case 2: another module wrapped ui.showDialogue after installHubTalk.
  const h2 = harness({ talkOptions: () => ({ quest: null, duel: null }) });
  const mid = h2.ui.showDialogue;
  const outerSeen = [];
  const outer = function (npc) { outerSeen.push(npc.id); return mid.call(this, npc); };
  h2.ui.showDialogue = outer;

  h2.handle.dispose();
  assert.equal(h2.ui.showDialogue, outer, 'does not clobber the later wrapper');
  h2.ui.showDialogue(rosa);
  assert.deepEqual(outerSeen, ['hub-market'], 'outer wrapper still runs');
  assert.equal(h2.opened.length, 0, 'disposed hub wrapper does not open the box');
  assert.deepEqual(h2.passthrough, [rosa], 'disposed hub wrapper passes straight through to origShow');
});

test('a clicked giver (a name-tag entry without lines) still speaks: the lines and the look come from the character', () => {
  const opened = [];
  const sam = { id: 'jcsu-barista', name: 'Sam', role: 'barista', look: { hair: 2 }, lines: ['First.', 'Second.'] };
  const ui = { showDialogue() { throw new Error('the old bubble must not open'); } };
  const api = { mmo: { talkOptions: () => ({ quest: null, duel: null }) } };
  const env = { engine: { npcs: { talkablePlace: (n) => (n === 'Sam' ? { x: 5, z: 6 } : null), talkableNear: () => sam } } };
  installHubTalk({ ui, api, env, openBox: (c) => { opened.push(c); return true; } });
  ui.showDialogue({ id: 'Sam', name: 'Sam', role: '', lines: [] });
  assert.equal(opened[0].page.text, 'First.');
  assert.deepEqual(opened[0].look, { hair: 2 });
  assert.deepEqual(opened[0].at, { x: 5, z: 6 });
  assert.equal(opened[0].title.toLowerCase(), 'barista');
  // nobody found at the place (or someone else): the square's own lines for that giver, never "Hello there."
  env.engine.npcs.talkableNear = () => ({ name: 'Jordan', lines: ['Wrong person.'] });
  ui.showDialogue({ id: 'Sam', name: 'Sam', role: 'barista', lines: [] });
  assert.equal(opened[1].page.text, HUB_LINES['jcsu-barista'][0]);
  env.engine.npcs.talkablePlace = () => { throw new Error('gone'); };
  ui.showDialogue({ id: 'Sam', name: 'Sam', role: 'barista', lines: [] });
  assert.equal(opened[2].page.text, HUB_LINES['jcsu-barista'][0]);
});
