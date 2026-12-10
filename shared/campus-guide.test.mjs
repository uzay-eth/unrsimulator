// Campus Guide shared module: the intent matcher, the answer table, the frames and Sage's place on the real map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CG_CHOICES, CG_GREETER, CG_GREETER_TOPICS, CG_GREETING, CG_LIMITS, CG_MSG, CG_POINTER_KEYS, CG_PROTOCOL_V, CG_SENDER,
  CG_TOPICS, cgAnswer, cgCfgFrame, cgReplyFrame, cgVariants, greeterSpot, isCgTopic, matchHelpIntent, parseCgReply,
} from './campus-guide.js';
import { HUB_NORTH_EDGE, quadFrame, quadOutline } from './quad-hub.js';
import { GOLEM_WAVE_RADIUS, resolveGolemSpot } from './golem.js';
import { quadFunSpots } from './quadfun.js';
import { SNOW_PILES } from '../server/snow/protocol.js';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'));
const frame = quadFrame(quadOutline(world));

// ---- matchHelpIntent ------------------------------------------------------------------------------------------------
const POSITIVE = [
  ['where do i go for my first class', 'first_class'],
  ['Hey! Where do I go for my first class?', 'first_class'],
  ['how do i start a class', 'first_class'],
  ['where is geol 101', 'first_class'],
  ['where are classes', 'first_class'],
  ['how do i take a class', 'first_class'],
  ['Where is my first class?', 'first_class'],
  ['which building is my class in', 'first_class'],
  ['how can i join a course', 'first_class'],
  ['how do i find my class?', 'first_class'],
  ['WHERE IS THE GEOLOGY LECTURE', 'first_class'],
  ['im lost, where is my class', 'first_class'],
  ['how do i fly', 'fly'],
  ['how to fly', 'fly'],
  ['where do i get a broom', 'fly'],
  ['can i fly here', 'fly'],
  ['how do you use the broom', 'fly'],
  ['How do I fly???', 'fly'],
  ['how does the broom work', 'fly'],
  ['can we fly?', 'fly'],
  ['what is there to do', 'things'],
  ['what can i do here', 'things'],
  ['what do i do', 'things'],
  ['what should i do now', 'things'],
  ["what's there to do", 'things'],
  ['whats there to do', 'things'],
  ['anything to do here?', 'things'],
  ['what is fun here', 'things'],
  ['help', 'ask'],
  ['Help me!', 'ask'],
  ['i need help', 'ask'],
  ['can someone help me', 'ask'],
  ['can anyone help', 'ask'],
  ['i am lost', 'ask'],
  ["I'm lost", 'ask'],
  ['im lost', 'ask'],
  ['where do i go', 'ask'],
  ['where do i start?', 'ask'],
  ['what now', 'ask'],
  ['i am new here what should i do first', 'things'],
  ['im new here, where do i go?', 'ask'],
  ['i am new here what is this', 'ask'],
  ['how does this game work', 'ask'],
  ['how do i play', 'ask'],
  ['  hélp  ', 'ask'],
];

const NEGATIVE = [
  'i love this class', 'class was boring today', 'nice weather today', 'that broom is fast', 'lol', 'hello everyone',
  'great, adding it to my list', 'the fly on the wall', 'i can fly', 'this is fun', 'who wants a snowball fight', 'gg',
  'what is your major', 'where are you from', 'how are you', 'what time is it', 'how was class today',
  'anyone at the library', 'help yourself to cocoa', 'no help needed', 'my first class was great', 'flying is awesome',
  'brooms are cool', 'i took geol 101 last year', 'hi', 'see you in class', 'thanks for the help', 'that was helpful',
  'i know what i am doing', 'nice broom', '12345', '🙂🙂🙂', '', '   ', '?!?!', 'where are you guys',
  // ordinary second-person or group chatter from new accounts (review)
  'where did you go after class', 'which class are you in', 'where is everyone after class?', 'where are you flying to',
  'how did you fly so fast', 'can we fly to the lake', 'im new, how are you?', 'where was that class yesterday',
  'how was your first class', 'which course is hardest',
  'x'.repeat(201), `where do i go for my first class ${'x'.repeat(190)}`,
];

test('matchHelpIntent: the help questions', () => {
  assert.ok(POSITIVE.length >= 30);
  for (const [text, want] of POSITIVE) assert.equal(matchHelpIntent(text), want, text);
});

test('matchHelpIntent: statements, small talk and junk return null', () => {
  assert.ok(NEGATIVE.length >= 30);
  for (const text of NEGATIVE) assert.equal(matchHelpIntent(text), null, text);
});

test('matchHelpIntent: non-strings return null, length limit counts after trimming', () => {
  for (const v of [null, undefined, 0, 12, {}, [], true, Symbol.iterator]) assert.equal(matchHelpIntent(v), null);
  const q = 'where do i go for my first class';
  assert.equal(matchHelpIntent(`${' '.repeat(100)}${q}${' '.repeat(100)}`), 'first_class');
  assert.equal(matchHelpIntent(q.padEnd(CG_LIMITS.maxTextLen, '!')), 'first_class');
  assert.equal(matchHelpIntent(q.padEnd(CG_LIMITS.maxTextLen + 1, '!')), null);
});

test('matchHelpIntent always returns a topic id or null', () => {
  for (const [text] of POSITIVE) assert.ok(isCgTopic(matchHelpIntent(text)));
});

// ---- constants -------------------------------------------------------------------------------------------------------
test('constants', () => {
  assert.equal(CG_PROTOCOL_V, 1);
  assert.deepEqual({ ...CG_MSG }, { cfg: 'cg_cfg', reply: 'cg_reply' });
  assert.equal(CG_SENDER, 'Campus Guide');
  assert.equal(CG_GREETER.id, 'hub-guide');
  assert.equal(CG_GREETER.name, 'Sage');
  assert.deepEqual({ lx: CG_GREETER.lx, lz: CG_GREETER.lz, faceDeg: CG_GREETER.faceDeg }, { lx: -2.9, lz: 14.4, faceDeg: 191 });
  assert.equal(CG_LIMITS.globalPerMin, 300);
  assert.ok(CG_GREETING.length <= 80);
  assert.deepEqual([...CG_TOPICS], ['first_class', 'fly', 'things', 'ask']);
  assert.deepEqual([...CG_GREETER_TOPICS], ['first_class', 'fly', 'things']);
  assert.deepEqual(Object.keys(CG_CHOICES), [...CG_GREETER_TOPICS]);
  for (const t of CG_TOPICS) for (const v of cgVariants(t)) assert.ok(CG_POINTER_KEYS.includes(v.key), v.key);
  assert.deepEqual(cgVariants('nope'), []);
  assert.ok(Object.isFrozen(CG_LIMITS) && Object.isFrozen(CG_GREETER));
});

// ---- cgAnswer --------------------------------------------------------------------------------------------------------
const PLACES = { geology: [10, 20], broom_master: [11, 21], market: [12, 22], morrill: [13, 23], quad: [14, 24], greeter: [15, 25] };
const all = (key) => (PLACES[key] ? { x: PLACES[key][0], z: PLACES[key][1], name: `N:${key}` } : null);
const few = (key) => (['quad', 'morrill', 'greeter'].includes(key) ? all(key) : null);

function checkLines(a) {
  assert.equal(a.lines.length, 2);
  for (const l of a.lines) assert.ok(!/gold/i.test(l), `the pin is not gold: ${l}`);
  for (const l of a.lines) { assert.equal(typeof l, 'string'); assert.ok(l.length > 0 && l.length <= 80, `${l.length}: ${l}`); }
}

test('cgAnswer: every topic x phone/desktop x visitor/classes with a resolver that knows everything', () => {
  for (const topic of CG_TOPICS) for (const mobile of [true, false]) for (const visitor of [true, false]) for (const classes of [true, false]) {
    const a = cgAnswer(topic, { mobile, visitor, classes, resolve: all });
    assert.ok(a, topic);
    assert.equal(a.topic, topic);
    checkLines(a);
    const want = { first_class: 'geology', fly: 'broom_master', things: 'market', ask: 'greeter' }[topic];
    assert.equal(a.pointer.key, want);
    assert.equal(a.pointer.x, PLACES[want][0]);
    assert.equal(a.pointer.z, PLACES[want][1]);
    assert.equal(a.pointer.name, `N:${want}`);
    assert.equal(typeof a.pointer.label, 'string');
    if (topic === 'first_class') {
      assert.equal(a.lines[0], 'Your first class is GEOL 101 at Paul Laxalt Mineral Engineering.');
      assert.equal(a.lines[1], visitor ? 'Follow the pointer. Sign up to take the class.'
        : classes ? 'Follow the pointer, or open Menu > Classes.' : 'Follow the pointer and start the class at the door.');
      assert.equal(a.pointer.label, 'Paul Laxalt Mineral Engineering');
    }
    if (topic === 'fly') {
      assert.equal(a.lines[0], mobile ? 'Tap BROOM to get on your broom, then hold CLIMB to rise.' : 'Press T to get on your broom, then hold Space to climb.');
      assert.equal(a.lines[1], 'The Broom Master at the BROOMS stall upgrades it.');
      assert.equal(a.pointer.label, 'Broom Master');
    }
    if (topic === 'things') assert.equal(a.pointer.label, 'The Quad Market');
    if (topic === 'ask') assert.equal(a.pointer.label, 'Sage, the Campus Guide');
  }
});

test('cgAnswer: fallbacks with a resolver that knows only the Quad, Morrill Hall and Sage', () => {
  for (const mobile of [true, false]) for (const visitor of [true, false]) for (const classes of [true, false]) {
    const ctx = { mobile, visitor, classes, resolve: few };
    assert.equal(cgAnswer('first_class', ctx), null);
    const fly = cgAnswer('fly', ctx);
    assert.equal(fly.pointer.key, 'quad');
    assert.equal(fly.pointer.label, 'The Quad');
    assert.equal(fly.lines[1], 'The open lawn of the Quad is a good place to take off.');
    checkLines(fly);
    const things = cgAnswer('things', ctx);
    assert.equal(things.pointer.key, 'morrill');
    assert.equal(things.lines[0], 'Start with a walk down the Quad to Morrill Hall, the oldest building here.');
    checkLines(things);
    const ask = cgAnswer('ask', ctx);
    assert.equal(ask.pointer.key, 'greeter');
    checkLines(ask);
  }
});

test('cgAnswer: unknown topic, missing or throwing resolver, bad points', () => {
  assert.equal(cgAnswer('nope', { resolve: all }), null);
  assert.equal(cgAnswer(undefined, { resolve: all }), null);
  assert.equal(cgAnswer('fly', {}), null);
  assert.equal(cgAnswer('fly', null), null);
  assert.equal(cgAnswer('fly', { resolve: () => { throw new Error('x'); } }), null);
  assert.equal(cgAnswer('fly', { resolve: () => ({ x: NaN, z: 1 }) }), null);
  const a = cgAnswer('ask', { resolve: () => ({ x: 1, z: 2 }) });
  assert.equal(a.pointer.name, 'Sage, the Campus Guide'); // no name: the label
});

test('no answer line can carry player text: cgAnswer reads only booleans and the resolver', () => {
  const marker = 'ZZ_MARKER_ZZ';
  for (const topic of CG_TOPICS) {
    const a = cgAnswer(topic, { mobile: marker, visitor: '', classes: marker, text: marker, resolve: all });
    for (const l of a.lines) assert.ok(!l.includes(marker));
  }
});

// ---- frames ----------------------------------------------------------------------------------------------------------
test('frames: build, parse, reject', () => {
  assert.deepEqual(cgCfgFrame(true), { t: 'cg_cfg', on: true, v: 1 });
  assert.deepEqual(cgCfgFrame(0), { t: 'cg_cfg', on: false, v: 1 });
  for (const topic of CG_TOPICS) for (const ch of ['campus', 'near']) {
    const f = cgReplyFrame(topic, ch);
    assert.deepEqual(Object.keys(f), ['t', 'topic', 'ch']);
    assert.deepEqual(f, { t: 'cg_reply', topic, ch });
    assert.deepEqual(parseCgReply(JSON.parse(JSON.stringify(f))), { topic, ch });
  }
  for (const [topic, ch] of [['nope', 'campus'], ['fly', 'pm'], ['fly', ''], [null, 'near'], ['fly', undefined], ['toString', 'campus'], ['__proto__', 'near']]) {
    assert.equal(cgReplyFrame(topic, ch), null, `${topic}/${ch}`);
  }
  for (const m of [null, undefined, 'cg_reply', 5, {}, { t: 'cg_cfg', topic: 'fly', ch: 'campus' }, { t: 'cg_reply', topic: 'x', ch: 'campus' },
    { t: 'cg_reply', topic: 'fly', ch: 'pm' }, { t: 'cg_reply', topic: 'fly' }]) {
    assert.equal(parseCgReply(m), null, JSON.stringify(m));
  }
  assert.deepEqual(parseCgReply({ t: 'cg_reply', topic: 'fly', ch: 'near', text: 'extra' }), { topic: 'fly', ch: 'near' });
});

// ---- Sage's place on the released map ---------------------------------------------------------------------------------
// src/snow/quad.js FORT_SPECS / SNOWMAN_SPECS (not exported; that module needs three.js), copied: world x/z.
const SNOW_TARGETS = [
  ['fort-south', 145.0, 521.5], ['fort-west', 134.5, 518.5],
  ['snowman-near', 137.2, 517.8], ['snowman-fort', 145.6, 523.4], ['snowman-far', 142.8, 529.8],
];

test('greeterSpot: null without a usable outline', () => {
  assert.equal(greeterSpot(null), null);
  assert.equal(greeterSpot({}), null);
  assert.equal(greeterSpot({ areas: [{ id: 'w354410223', ring: [[0, 0], [1, 1]] }] }), null);
});

test('greeterSpot on the released map: clear of the spawn arc, the Golem, the attractions and the snow', () => {
  assert.ok(frame);
  const g = greeterSpot(world);
  assert.ok(g && [g.x, g.z, g.heading].every(Number.isFinite));
  const [ox, oz] = frame.toWorld(0, 0);
  assert.ok(Math.abs(ox - 139.88) < 0.05 && Math.abs(oz - 507.26) < 0.05, `origin ${ox},${oz}`);
  const d = (x, z) => Math.hypot(g.x - x, g.z - z);
  assert.ok(d(ox, oz) >= 8, `origin ${d(ox, oz)}`);
  const golem = resolveGolemSpot(world);
  assert.ok(d(golem.x, golem.z) > 25.5, `golem ${d(golem.x, golem.z)}`); // outside the Golem's 25 m label-hide radius
  assert.ok(d(golem.x, golem.z) > GOLEM_WAVE_RADIUS * 2);
  for (const opts of [{ profErrands: true }, {}]) {
    for (const s of quadFunSpots(opts)) {
      const [sx, sz] = frame.toWorld(s.lx, s.lz);
      assert.ok(d(sx, sz) >= 15, `${s.id} ${d(sx, sz)}`);
    }
  }
  for (const p of SNOW_PILES) assert.ok(d(p.x, p.z) - p.radius >= 2.5, `${p.id} ${d(p.x, p.z) - p.radius}`);
  for (const [id, x, z] of SNOW_TARGETS) assert.ok(d(x, z) >= 4.5, `${id} ${d(x, z)}`);
  assert.ok(CG_GREETER.lz < HUB_NORTH_EDGE);
});

test('greeterSpot is on a phone screen from the origin and every spawn candidate of the arc', () => {
  const g = greeterSpot(world);
  const golem = resolveGolemSpot(world);
  const [ox, oz] = frame.toWorld(0, 0);
  const points = [[ox, oz]];
  for (const r of [3.2, 4.3, 5.4]) for (let i = 0; i < 36; i++) {
    const a = (i * 10 * Math.PI) / 180;
    points.push([ox + r * Math.sin(a), oz + r * Math.cos(a)]);
  }
  let checked = 0, worst = 0;
  for (const [px, pz] of points) {
    if (Math.hypot(px - golem.x, pz - golem.z) < 10.5) continue; // too near the Golem: not a spawn candidate
    const cx = px, cz = pz - 6.17; // the camera, 6.17 m behind the point along world -z, looking along +z
    const off = (Math.atan2(Math.abs(g.x - cx), g.z - cz) * 180) / Math.PI;
    assert.ok(g.z > cz, 'in front of the camera');
    assert.ok(off <= 16.5, `(${px.toFixed(2)}, ${pz.toFixed(2)}) ${off.toFixed(2)} deg`);
    worst = Math.max(worst, off);
    checked++;
  }
  assert.ok(checked >= 60, `checked ${checked}`);
  assert.ok(worst > 0);
});
