// The people of the Quad market in the talkable list (src/npc/talkables.js), the place registry (src/npc/places.js),
// and the rule that a talk with a market-only character is not a campus deed (no XP here, nothing sent to the server).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { TalkableManager } from './talkables.js';
import { npcPlace, onNpcPlace, setNpcPlace } from './places.js';
import { createProgress, XP_RULES, totalOf } from '../progress/index.js';
import { createProfile } from '../mmo/tabs-kit.mjs';
import { HUB_PEOPLE, isHubLocalId } from '../../shared/quad-hub.js';

const LOOK = { skin: 0xd49c6e, hair: 0x2c1e16, hairStyle: 'bun', top: 0x1f5c3a, bottom: 0x3b3028, shoes: 0x3a2c20, hat: 'beanie' };
const TAG = { tagRange: [8, 12], tagGroup: 'hub', tagGroupMax: [5, 8] };
function manager() {
  const scene = new THREE.Scene();
  // ground that rises to the east, so a height that was not looked up again shows
  const ctx = { scene, heightAt: (x) => x * 0.01, building: () => null, findPlace: () => null, quality: 'low' };
  return { scene, tm: new TalkableManager(ctx, { waterAt: () => false, lake: null }) };
}
const rosa = (extra = {}) => ({ id: 'hub-market', name: 'Rosa', role: 'market keeper', level: 30, look: LOOK, lines: ['Welcome.'], x: 140, z: 530, heading: 0.5, tag: TAG, ...extra });

test('a campus character takes the exact spot of the plan, with its heading, tag fields and anchor', () => {
  const { tm } = manager();
  const before = tm.placeOf('jcsu-barista');
  const anchor = tm.anchors[tm.items.findIndex((t) => t.id === 'jcsu-barista')];
  assert.equal(tm.standers().length, 0, 'nobody is on the square until the market places them');
  assert.equal(tm.placeOnHub('jcsu-barista', { x: 146.123, z: 534.456, heading: 1.25 }, TAG), true);
  const p = tm.placeOf('Sam');
  assert.deepEqual([p.x, p.z, p.homeX, p.homeZ, p.heading], [146.123, 534.456, 146.123, 534.456, 1.25], 'no search for a safe point moves the spot');
  assert.notDeepEqual([before.x, before.z], [p.x, p.z]);
  assert.deepEqual([anchor.x, anchor.z], [146.123, 534.456], 'the walking crowd keeps clear of the new spot, in the same list object');
  const tag = tm.talkables().find((t) => t.name === 'Sam');
  assert.deepEqual([tag.x, tag.z, tag.tagRange, tag.tagGroup, tag.tagGroupMax], [146.123, 534.456, [8, 12], 'hub', [5, 8]]);
  const item = tm.items.find((t) => t.id === 'jcsu-barista');
  assert.ok(Math.abs(item.y - 1.46123) < 1e-6, 'the height of the new spot');
  assert.deepEqual(item.avatar.object.position.toArray().map((v) => +v.toFixed(3)), [146.123, 1.461, 534.456]);
  assert.equal(tm.talkableNear(146, 534.4)?.id, 'jcsu-barista');
  assert.equal(tm.talkableNear(before.x, before.z), null, 'nobody is left at the old place');
  for (const bad of [null, {}, { x: NaN, z: 1 }, { x: 1 }]) assert.equal(tm.placeOnHub('jcsu-barista', bad), false);
  assert.equal(tm.placeOnHub('nobody', { x: 1, z: 1, heading: 0 }), false);
  assert.equal(tm.items.length, 10);
});

test('a character of the market is an ordinary talkable: same list, same talk range, no duplicate', () => {
  const { tm, scene } = manager();
  assert.equal(tm.addHubPerson(rosa()), true);
  assert.equal(tm.items.length, 11);
  assert.equal(tm.talkables().length, 11);
  const tag = tm.talkables()[10];
  assert.deepEqual([tag.name, tag.role, tag.level, tag.tagGroup], ['Rosa', 'market keeper', 30, 'hub']);
  // a click on a character reaches the talk through this entry (src/mmo opens `entry.id || entry.name`): a new
  // character must arrive there under their own id, or their name would be taken for a campus character's
  assert.equal(tag.id, 'hub-market');
  assert.equal(isHubLocalId(tag.id || tag.name), true);
  assert.equal(tm.talkables().slice(0, 10).some((t) => 'id' in t), false, 'the campus characters\' entries are as they were');
  const rec = tm.talkableNear(141, 531);
  assert.deepEqual([rec.id, rec.name, rec.role, rec.lines], ['hub-market', 'Rosa', 'market keeper', ['Welcome.']]);
  assert.equal(tm.talkableNear(141, 536), null, 'the usual 3.5 m');
  const body = scene.getObjectByName('npc:talkable:hub-market');
  assert.ok(body, 'the body is in the scene under the usual name');
  assert.equal(body.userData.npcName, 'Rosa');
  assert.equal(tm.addHubPerson(rosa()), false, 'the same id twice');
  assert.equal(tm.addHubPerson(rosa({ id: 'hub-other' })), false, 'the same name twice: the game keys people by name');
  assert.equal(tm.addHubPerson(rosa({ id: 'hub-x', name: 'Sam' })), false, 'the name of a campus character');
  for (const bad of [null, {}, rosa({ id: '' }), rosa({ id: 'hub-y', name: '' }), rosa({ id: 'hub-z', name: 'Zed', x: NaN })]) assert.equal(tm.addHubPerson(bad), false);
  assert.equal(tm.items.length, 11);
});

test('standers lists the people of the square; a card has no body unless the person is busy', () => {
  const { tm } = manager();
  tm.addHubPerson(rosa());
  tm.placeOnHub('stadium-coach', { x: 141, z: 520, heading: 0 }, TAG);
  const ids = () => tm.standers().map((s) => s.id).sort();
  assert.deepEqual(ids(), ['hub-market', 'stadium-coach']);
  const s = tm.standers().find((q) => q.id === 'hub-market');
  assert.deepEqual([s.x, s.z, s.heading, s.busy], [140, 530, 0.5, false]);
  assert.ok(s.avatar && s.avatar.object, 'the body, for the module that bakes the card');
  const cam = { position: new THREE.Vector3(140, 5, 500) }, pl = { x: 140, z: 500 };
  const body = (id) => tm.items.find((t) => t.id === id).avatar.object.visible;
  tm.update(0.016, cam, pl);
  assert.equal(body('hub-market'), true);
  assert.equal(tm.setCarded('hub-market', true), true);
  assert.equal(tm.setCarded('stadium-coach', true), true);
  assert.equal(tm.setCarded('morrill-tour-guide', true), false, 'only people of the square');
  assert.equal(tm.setCarded('nobody', true), false);
  tm.update(0.016, cam, pl);
  assert.equal(body('hub-market'), false);
  assert.equal(body('stadium-coach'), false);
  assert.equal(tm.visibleCount(), tm.items.filter((t) => t.avatar.object.visible).length);
  // a snowball duel steers the coach: his body is back while he moves and while he walks home
  tm.drive('Marcus', { x: 150, z: 520, heading: 0, speed: 2 });
  tm.update(0.016, cam, pl);
  assert.equal(body('stadium-coach'), true);
  assert.equal(tm.standers().find((q) => q.id === 'stadium-coach').busy, true);
  tm.drive('Marcus', null);
  tm.update(0.016, cam, pl);
  assert.equal(body('stadium-coach'), true, 'walking home');
  assert.equal(tm.standers().find((q) => q.id === 'stadium-coach').busy, true);
  for (let i = 0; i < 2000 && tm.standers().find((q) => q.id === 'stadium-coach').busy; i++) tm.update(0.05, cam, pl);
  const home = tm.placeOf('Marcus');
  assert.deepEqual([home.x, home.z], [141, 520], 'home is the spot on the square, not the stadium');
  tm.update(0.016, cam, pl);
  assert.equal(body('stadium-coach'), false, 'a card again once he stands');
  tm.setCarded('hub-market', false);
  tm.update(0.016, cam, pl);
  assert.equal(body('hub-market'), true);
});

test('a campus character on the square says the lines it is given', () => {
  const { tm } = manager();
  const old = tm.talkableNear(tm.placeOf('Sam').x, tm.placeOf('Sam').z).lines;
  assert.equal(tm.setLines('jcsu-barista', ['one', 'two', 'three']), true);
  assert.deepEqual(tm.talkableNear(tm.placeOf('Sam').x, tm.placeOf('Sam').z).lines, ['one', 'two', 'three']);
  for (const bad of [[], ['ok', ''], ['ok', 3], 'text', null]) assert.equal(tm.setLines('jcsu-barista', bad), false);
  assert.equal(tm.setLines('nobody', ['a']), false);
  assert.equal(old.length, 3);
});

test('the place registry: a place given before or after someone listens, and taken back', () => {
  const seen = [];
  assert.equal(npcPlace('t-advisor'), null);
  const WORDS = { where: 'the stall', pin: 'Quad' };
  assert.equal(setNpcPlace('t-advisor', { x: 1, z: 2, heading: 0.5, tag: TAG, words: WORDS }), true);
  assert.deepEqual(npcPlace('t-advisor'), { x: 1, z: 2, heading: 0.5, tag: TAG, words: WORDS });
  assert.notEqual(npcPlace('t-advisor').words, WORDS, 'the words are copied, not kept by reference');
  const off = onNpcPlace((id, p) => seen.push([id, p && p.x]));
  setNpcPlace('t-advisor', { x: 3, z: 4 });
  assert.deepEqual(npcPlace('t-advisor'), { x: 3, z: 4, heading: null, tag: null, words: null });
  for (const bad of [{ x: NaN, z: 1 }, { x: 1 }, 'here', 7]) assert.equal(setNpcPlace('t-advisor', bad), false);
  assert.equal(setNpcPlace('', { x: 1, z: 1 }), false);
  assert.equal(npcPlace('t-advisor').x, 3, 'a bad place changes nothing');
  assert.equal(setNpcPlace('t-advisor', null), true);
  assert.equal(setNpcPlace('t-advisor', null), false, 'nothing to take back');
  off();
  setNpcPlace('t-advisor', { x: 9, z: 9 });
  setNpcPlace('t-advisor', null);
  assert.deepEqual(seen, [['t-advisor', 3], ['t-advisor', null]]);
  // a listener that throws does not stop the others
  const origError = console.error; console.error = () => {};
  try {
    const offBad = onNpcPlace(() => { throw new Error('boom'); }), got = [];
    const offGood = onNpcPlace((id) => got.push(id));
    assert.equal(setNpcPlace('t-x', { x: 1, z: 1 }), true);
    assert.deepEqual(got, ['t-x']);
    offBad(); offGood(); setNpcPlace('t-x', null);
  } finally { console.error = origError; }
});

test('a talk with a character of the market pays no XP and counts as nobody met; a campus character still pays once', () => {
  const tab = createProfile().open();
  const progress = createProgress({ world: { buildings: [], places: [] }, events: null }, [], tab.env);
  const total = () => totalOf(progress.level, progress.xp);
  const paid = [];
  progress.on('xp', (e) => paid.push(e));
  const local = Object.keys(HUB_PEOPLE).filter(isHubLocalId);
  assert.equal(local.length, 9);
  for (const id of local) progress.talked({ id, name: id });
  assert.equal(total(), 0);
  assert.equal(progress.discovered.npcs, 0);
  assert.equal(paid.length, 0, 'no "+30 XP Met ..." for a character of the market');
  progress.talked({ id: 'jcsu-barista', name: 'Sam' });
  progress.talked({ id: 'jcsu-barista', name: 'Sam' });
  assert.equal(total(), XP_RULES.npc);
  assert.equal(progress.discovered.npcs, 1);
  assert.equal(paid.length, 1);
});

test('the talk that goes to the server skips the characters of the market (one condition in the wrapper)', () => {
  // installAcademics needs a page; the condition is read from the source, and the walk-through in a real browser
  // counts the year_talk messages on the wire
  const src = readFileSync(new URL('../year/academics/index.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ isHubLocalId \} from '\.\.\/\.\.\/\.\.\/shared\/quad-hub-id\.js';/);
  assert.match(src, /if \(npc\?\.id && !isHubLocalId\(npc\.id\) && !advisor\?\.isAdvisorNpc\?\.\(npc\)\) client\.claimTalk\(String\(npc\.id\)\);/);
  // and neither file pulls the market's plan into a build without the market
  for (const f of ['../year/academics/index.js', '../progress/index.js', './talkables.js', './places.js', './index.js', '../year/academics/advisor/npc.js']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /shared\/quad-hub\.js|quadhub\//, f);
  }
});
