// The words that say where the academic advisor stands: unchanged without a given place, the Quad's stall with one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVISOR_NPC } from '../../../shared/advisor.js';
import { setNpcPlace, npcPlace } from '../../npc/places.js';
import { advisorMoved, advisorWhere, advisorPinPlace, advisorDeskLine, advisorWelcome } from './advisor/where.js';
import { guideToAdvisorTarget } from './advisor/tracker.js';

test('without a given place every text names the centre, word for word as before', () => {
  assert.equal(npcPlace(ADVISOR_NPC.id), null);
  assert.equal(advisorMoved(), false);
  assert.equal(advisorWhere(), 'the Pennington Student Achievement Center');
  assert.equal(advisorWhere({ the: false }), 'Pennington Student Achievement Center');
  assert.equal(advisorPinPlace(), 'PSAC');
  assert.equal(advisorDeskLine(), 'Exploratory & Pre-Professional Advising · Pennington Student Achievement Center');
  assert.equal(advisorWelcome(), 'Welcome to Advising at the Pennington Student Achievement Center!');
  let pin = null;
  guideToAdvisorTarget({ guide: { setPin: (p) => { pin = p; } } }, null, { x: 1, z: 2 });
  assert.equal(pin.label, 'Academic Advisor · PSAC');
});

test('with a place on the Quad the texts send the player to the stall, and she says where her office is', () => {
  const words = { where: 'the Advising stall on the Quad', pin: 'Quad', desk: 'Advising stall, the Quad', welcome: 'Welcome to Advising! My office is still at the Pennington Student Achievement Center; for the market I am out here on the Quad.' };
  assert.equal(setNpcPlace(ADVISOR_NPC.id, { x: 140, z: 520, heading: 0, words }), true);
  try {
    assert.equal(advisorMoved(), true);
    assert.equal(advisorWhere(), 'the Advising stall on the Quad');
    assert.equal(advisorWhere({ the: false }), 'the Advising stall on the Quad');
    assert.equal(advisorPinPlace(), 'Quad');
    assert.match(advisorDeskLine(), /Advising stall, the Quad$/);
    assert.match(advisorWelcome(), /office is still at the Pennington Student Achievement Center/);
    let pin = null;
    guideToAdvisorTarget({ guide: { setPin: (p) => { pin = p; } } }, null, { x: 140, z: 520 });
    assert.equal(pin.label, 'Academic Advisor · Quad');
  } finally {
    setNpcPlace(ADVISOR_NPC.id, null);
  }
  assert.equal(advisorMoved(), false);
  assert.equal(advisorPinPlace(), 'PSAC');
});

test('a place without words, or with words that are not text, keeps the old texts', () => {
  setNpcPlace(ADVISOR_NPC.id, { x: 1, z: 1 });
  try {
    assert.equal(advisorMoved(), true);
    assert.equal(advisorWhere(), 'the Pennington Student Achievement Center');
    assert.equal(advisorPinPlace(), 'PSAC');
  } finally { setNpcPlace(ADVISOR_NPC.id, null); }
  setNpcPlace(ADVISOR_NPC.id, { x: 1, z: 1, words: { where: 7, pin: '', welcome: null } });
  try {
    assert.equal(advisorWhere({ the: false }), 'Pennington Student Achievement Center');
    assert.equal(advisorPinPlace(), 'PSAC');
    assert.equal(advisorWelcome(), 'Welcome to Advising at the Pennington Student Achievement Center!');
  } finally { setNpcPlace(ADVISOR_NPC.id, null); }
});

test('a place given to someone else changes nothing for her', () => {
  setNpcPlace('kc-librarian', { x: 1, z: 1 });
  try { assert.equal(advisorWhere(), 'the Pennington Student Achievement Center'); } finally { setNpcPlace('kc-librarian', null); }
});

test('the two toasts that send a player to her read as before without a given place', async () => {
  const fs = await import('node:fs');
  const tracker = fs.readFileSync(new URL('./advisor/tracker.js', import.meta.url), 'utf8');
  const index = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(tracker, /at \$\{advisorWhere\(\{ the: false \}\)\}\./);
  assert.match(index, /See your academic advisor at \$\{advisorWhere\(\{ the: false \}\)\} to declare your major\./);
  setNpcPlace(ADVISOR_NPC.id, null);
  assert.equal(`Guided to Miriam (Academic Advisor) at ${advisorWhere({ the: false })}.`, 'Guided to Miriam (Academic Advisor) at Pennington Student Achievement Center.');
  assert.equal(` See your academic advisor at ${advisorWhere({ the: false })} to declare your major.`, ' See your academic advisor at Pennington Student Achievement Center to declare your major.');
});
