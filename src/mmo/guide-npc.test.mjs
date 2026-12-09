// Story NPCs are walked to and talked to. Players keep the menu. The student gate hides quests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isStoryNpc, leftClickPlan, rightClickPlan, talkReady, talkOptionsFor } from './guide/npc-talk.js';
import { isVisitor, _setStudentGateForTests } from '../ui/social/student.js';

const clara = { kind: 'npc', name: 'Clara', x: 10, z: 20, lines: ['Welcome.'] };
const student = { kind: 'player', name: 'Mina', x: 12, z: 20 };

test('a story NPC is not a whisper menu: left click approaches, right click is the camera', () => {
  assert.equal(isStoryNpc(clara), true);
  assert.equal(isStoryNpc(student), false);
  assert.equal(leftClickPlan(clara), 'approach');
  assert.equal(rightClickPlan(clara), 'camera');
  assert.equal(leftClickPlan(student), 'menu');
  assert.equal(rightClickPlan(student), 'menu');
  assert.equal(talkReady({ x: 10, z: 21, mode: 'walk' }, clara), true);
  assert.equal(talkReady({ x: 10, z: 21, mode: 'broom' }, clara), false);
  assert.equal(talkReady({ x: 40, z: 20, mode: 'walk' }, clara), false);
});

test('a visitor is only a non-student while CHATON\'s gate frame is on', () => {
  _setStudentGateForTests(false);
  assert.equal(isVisitor(null), false);
  assert.equal(isVisitor({ student: { gate: true, student: false } }), false, 'build switch off');
  _setStudentGateForTests(true);
  assert.equal(isVisitor(null), false, 'no frame yet: the server has not said, so quests stay');
  assert.equal(isVisitor({ student: { gate: false, student: false } }), false);
  assert.equal(isVisitor({ student: { gate: true, student: false } }), true);
  assert.equal(isVisitor({ student: { gate: true, student: true } }), false);
  _setStudentGateForTests(false);
});

test('a student frame refreshes the guide and does not write net.student', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /net\?\.on\?\.\('student', \(s\) => \{ if \(s && typeof s === 'object'\) refreshStudy\(\); \}\)/);
  assert.equal(src.includes('engine.net.student ='), false);
});

test('talk options for a conversation box: blocked or already talking opens nothing; the story and the duel come as choices', () => {
  assert.equal(talkOptionsFor({ blocked: true, act: 'handin', openQuest: () => true }), null);
  assert.equal(talkOptionsFor({ talking: true, act: 'handin', openQuest: () => true }), null);
  assert.deepEqual(talkOptionsFor(), { quest: null, duel: null });

  let opened = 0;
  const o = talkOptionsFor({ act: 'handin', openQuest: () => { opened++; return true; } });
  assert.equal(o.quest.act, 'handin');
  assert.equal(opened, 0, 'asking what there is opens nothing');
  assert.equal(o.quest.open(), true);
  assert.equal(opened, 1);
  assert.equal(o.duel, null);
  assert.equal(talkOptionsFor({ act: 'remind', openQuest: () => 'yes' }).quest.open(), false, 'only a real true counts as taken over');
  assert.equal(talkOptionsFor({ act: 'handin' }).quest, null, 'no way to open it: no choice');
  assert.equal(talkOptionsFor({ act: 'dance', openQuest: () => true }).quest, null, 'an unknown act is nothing');

  const started = [];
  const d = talkOptionsFor({ person: clara, duelOn: true, startDuel: (p) => started.push(p) });
  assert.equal(d.quest, null);
  assert.equal(d.duel.label, 'Snowball duel');
  d.duel.run();
  assert.deepEqual(started, [clara]);
  assert.equal(talkOptionsFor({ person: clara, duelOn: false, startDuel: () => {} }).duel, null);
  assert.equal(talkOptionsFor({ person: student, duelOn: true, startDuel: () => {} }).duel, null, 'a player is not a campus character');
});
