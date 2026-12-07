// src/mmo pure parts: the Esc stack, the person menu on real and simulated people, block persistence, the scroll
// unlock rule, picking, simulated answers and the duel stub. The server side (invites, rate limits, blocks) is in
// server/mmo/mmo.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindowStack } from './stack.js';
import { createBlocks, BLOCKS_KEY, MAX_BLOCKS } from './blocks.js';
import { menuRows, T } from './menu-model.js';
import { ERRANDS, scrollsFor, newScrolls, errandReached, loadState, saveState, yearQuest, MAX_SCROLLS } from './quests.js';
import { createPeople, playerRows, npcRows } from './people.js';
import { acceptsDuel, simAnswer, temperament, PLAYER_LINES } from './sim.js';
import { DUEL, snowDuelAvailable, startDuel, activeDuel, adapt, clockText, endWords, markerPlace } from './duel.js';
import * as duelModule from './duel.js';
import { readFileSync } from 'node:fs';

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

// ---------- Esc stack ----------
test('Esc closes the topmost window, then the next, then opens the system window', () => {
  const closed = []; let opened = 0;
  const s = createWindowStack({ openSystem: () => opened++ });
  s.open('system', () => closed.push('system'));
  s.open('quests', () => closed.push('quests'));
  s.open('pmenu', () => closed.push('pmenu'));
  assert.equal(s.top(), 'pmenu');
  assert.equal(s.escape(), 'closed'); assert.deepEqual(closed, ['pmenu']);
  assert.equal(s.escape(), 'closed'); assert.deepEqual(closed, ['pmenu', 'quests']);
  assert.equal(s.escape(), 'closed'); assert.equal(s.size, 0);
  assert.equal(opened, 0);
  assert.equal(s.escape(), 'opened'); assert.equal(opened, 1);
});
test('Esc does not open the system window when another handler used the key or a HUD modal is open', () => {
  let opened = 0;
  const s = createWindowStack({ openSystem: () => opened++ });
  assert.equal(s.escape({ handled: true }), 'none');
  assert.equal(s.escape({ blocked: true }), 'none');
  assert.equal(opened, 0);
  // but an open MMO window is still the topmost thing and closes
  s.open('help', () => {});
  assert.equal(s.escape({ handled: true }), 'closed');
});
test('re-opening a window moves it to the top once; forget drops it without running close', () => {
  let runs = 0;
  const s = createWindowStack();
  s.open('a', () => runs++); s.open('b', () => runs++); s.open('a', () => runs++);
  assert.deepEqual(s.ids(), ['b', 'a']);
  assert.equal(s.forget('a'), true); assert.equal(runs, 0);
  s.closeAll(); assert.equal(runs, 1); assert.equal(s.size, 0);
  assert.equal(s.close('nope'), false);
});

// ---------- blocks ----------
test('a block survives a reload (a second list on the same storage) and is removable', () => {
  const st = memStore();
  const a = createBlocks(st);
  assert.equal(a.add('Wren', 'Wren'), true);
  assert.equal(a.add('npc:Clara', 'Clara'), true);
  assert.equal(a.add('Wren', 'Wren'), false);
  const b = createBlocks(st); // "reload"
  assert.equal(b.has('Wren'), true);
  assert.equal(b.has({ blockKey: 'npc:Clara' }), true);
  assert.equal(b.hasAny('pid123', 'Wren'), true);
  assert.equal(b.remove('Wren'), true);
  assert.equal(createBlocks(st).has('Wren'), false);
});
test('block storage: garbage, oversize keys and blocked storage do not break it', () => {
  assert.equal(createBlocks(memStore({ [BLOCKS_KEY]: '{not json' })).list().length, 0);
  const odd = createBlocks(memStore({ [BLOCKS_KEY]: JSON.stringify([{ key: 'x'.repeat(40) }, { key: 7 }, null, { key: 'ok', name: 'Ok' }]) }));
  assert.deepEqual(odd.keys(), ['ok']);
  const thrower = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const c = createBlocks(thrower);
  assert.equal(c.add('A', 'A'), true); assert.equal(c.has('A'), true); assert.equal(c.persistent, false);
  const big = createBlocks(memStore());
  for (let i = 0; i < MAX_BLOCKS + 5; i++) big.add('k' + i, 'k' + i);
  assert.equal(big.keys().length, MAX_BLOCKS);
});

// ---------- person menu ----------
const player = { key: 'player:12', kind: 'player', id: 12, name: 'Wren', level: 4, simulated: null, blockKey: 'Wren' };
const npc = { key: 'npc:Clara', kind: 'npc', id: 'Clara', name: 'Clara', role: 'tour guide', level: 18, simulated: true, blockKey: 'npc:Clara' };
const ctx = (over = {}) => ({ blocked: () => false, friend: () => false, actions: {}, features: { pm: false, signedIn: false, mmoServer: false, report: false, snow: true }, ...over });
const ids = (rows) => rows.map((r) => r.id);
const byId = (rows, id) => rows.find((r) => r.id === id);

test('person menu on a real player in the public build: whisper, duel and report show why they are unavailable', () => {
  const rows = menuRows(player, ctx());
  assert.deepEqual(ids(rows), ['whisper', 'duel', 'friend', 'profile', 'block', 'report']);
  assert.equal(byId(rows, 'whisper').enabled, T.whisperOff);
  assert.equal(byId(rows, 'duel').enabled, T.duelOff);
  assert.equal(byId(rows, 'report').enabled, T.reportOff);
  assert.equal(byId(rows, 'block').enabled, true);
  assert.equal(byId(rows, 'friend').label, 'Add friend');
});
test('person menu on a real player in a private build with chat and the MMO server on', () => {
  const on = { pm: true, signedIn: true, mmoServer: true, report: true, snow: true };
  const rows = menuRows(player, ctx({ features: on, canWhisper: () => true }));
  for (const id of ['whisper', 'duel', 'report']) assert.equal(byId(rows, id).enabled, true, id);
  assert.equal(byId(menuRows(player, ctx({ features: { ...on, signedIn: false } })), 'whisper').enabled, T.whisperSignIn);
  assert.equal(byId(menuRows(player, ctx({ features: on, canWhisper: () => T.whisperNoAddress })), 'whisper').enabled, T.whisperNoAddress);
});
test('person menu on a simulated person: whisper and duel work without any server, report explains', () => {
  const rows = menuRows(npc, ctx());
  assert.equal(byId(rows, 'whisper').enabled, true);
  assert.equal(byId(rows, 'duel').enabled, true);
  assert.equal(byId(rows, 'report').enabled, T.reportNpc);
  assert.equal(byId(menuRows(npc, ctx({ features: { snow: false } })), 'duel').enabled, T.duelNoSnow);
});
test('a blocked person gets only Unblock and Report; registered rows are hidden for them', () => {
  const extra = [{ id: 'snow-at', label: 'Throw a snowball at', order: 35, run() {} }];
  assert.deepEqual(ids(menuRows(npc, ctx({ blocked: () => true, extra }))), ['unblock', 'report']);
  const rows = menuRows(npc, ctx({ extra }));
  assert.deepEqual(ids(rows), ['whisper', 'duel', 'friend', 'snow-at', 'profile', 'block', 'report']);
});
test('registered rows: when() hides, enabled() strings grey out, a throwing row is skipped', () => {
  const extra = [
    { id: 'only-players', label: 'X', order: 50, when: (p) => p.kind === 'player', run() {} },
    { id: 'greyed', label: (p) => 'Hi ' + p.name, order: 60, enabled: () => 'not now', run() {} },
    { id: 'broken', label: 'B', when() { throw new Error('x'); }, run() {} },
  ];
  const rows = menuRows(npc, ctx({ extra }));
  assert.equal(byId(rows, 'only-players'), undefined);
  assert.equal(byId(rows, 'greyed').label, 'Hi Clara'); assert.equal(byId(rows, 'greyed').enabled, 'not now');
  assert.equal(byId(rows, 'broken'), undefined);
});

// ---------- picking ----------
test('pick finds a real player and a simulated person under the pointer, nearest first, and skips self and far', () => {
  const net = { selfId: 1, players: new Map([
    [1, { id: 1, name: 'Me', hasPos: true, x: 0, y: 0, z: 0 }],
    [12, { id: 12, name: 'Wren', hasPos: true, x: 10, y: 0, z: 0, level: 4 }],
    [13, { id: 13, name: 'Far', hasPos: true, x: 500, y: 0, z: 0 }],
    [14, { id: 14, name: 'NoPos', hasPos: false, x: 3, y: 0, z: 0 }],
  ]) };
  const talk = [{ x: 0, y: 2.2, z: 10, name: 'Clara', role: 'tour guide', level: 18 }];
  // a flat "camera": screen x = 100 + 10*x, screen y = 100 + 10*z
  const project = (x, y, z) => ({ x: 100 + 10 * x, y: 100 + 10 * z, visible: true });
  const people = createPeople({ selfPos: () => ({ x: 0, z: 0 }), project });
  people.register((me) => playerRows(net, me));
  people.register((me) => npcRows(talk, me));
  assert.equal(people.pick(201, 100).key, 'player:12');
  assert.equal(people.pick(100, 199).key, 'npc:Clara');
  assert.equal(people.pick(100, 199).simulated, true);
  assert.equal(people.pick(201, 100).simulated, null); // the client never claims to know who is simulated
  assert.equal(people.pick(100, 100), null); // self
  assert.equal(people.pick(130, 100), null); // NoPos
  assert.equal(people.list().some((r) => r.name === 'Far'), false);
  assert.equal(people.get('player:12').level, 4);
});

// ---------- linear one-at-a-time scroll rule ----------
test('at most one quest scroll at a time, fixed order, never gated by level, next drops only after finishing current', () => {
  const st = { seen: [], accepted: [], done: [] };
  assert.equal(MAX_SCROLLS, 1);
  // Level 1 and Level 99 both get ONLY the first quest in the fixed line
  assert.deepEqual(scrollsFor(1, st).map((q) => q.id), [ERRANDS[0].id]);
  assert.deepEqual(scrollsFor(99, st).map((q) => q.id), [ERRANDS[0].id]);
  const drop1 = newScrolls(1, st);
  assert.deepEqual(drop1.map((q) => q.id), [ERRANDS[0].id]);
  st.seen.push(ERRANDS[0].id);
  // Leveling up never unlocks extra scrolls while the current quest is unfinished
  assert.deepEqual(newScrolls(5, st), []);
  assert.deepEqual(scrollsFor(5, st).map((q) => q.id), [ERRANDS[0].id]);
  // Finishing the current quest advances to the second quest in the fixed line
  st.done.push(ERRANDS[0].id);
  assert.deepEqual(scrollsFor(1, st).map((q) => q.id), [ERRANDS[1].id]);
  assert.deepEqual(newScrolls(1, st).map((q) => q.id), [ERRANDS[1].id]);
});
test('quest state persists and tolerates bad storage', () => {
  const st = memStore();
  saveState({ seen: ['a'], accepted: ['b'], done: ['c'] }, st);
  assert.deepEqual(loadState(st), { seen: ['a'], accepted: ['b'], done: ['c'] });
  assert.deepEqual(loadState(memStore({ 'unr.mmo.quests.v1': '[1,2' })), { seen: [], accepted: [], done: [] });
});
test('an errand completes within its radius of the place', () => {
  const q = ERRANDS[0];
  assert.equal(errandReached(q, { x: 0, z: 0 }, { x: q.r - 1, z: 0 }), true);
  assert.equal(errandReached(q, { x: 0, z: 0 }, { x: q.r + 1, z: 0 }), false);
  assert.equal(errandReached(q, null, { x: 0, z: 0 }), false);
});
test('every errand names a place that exists in the world data and cites a source', () => {
  const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
  const names = new Set(world.places.map((p) => p.name));
  assert.ok(ERRANDS.length >= 8 && ERRANDS.length <= 10);
  for (const q of ERRANDS) {
    assert.ok(names.has(q.place), q.place);
    assert.match(q.src, /NPC §\d+|S\d+/);
    assert.ok(q.xp > 0);
  }
  assert.equal(new Set(ERRANDS.map((q) => q.id)).size, ERRANDS.length);
});
test('First Year chapter is shown read-only from its saved state', () => {
  const ch = JSON.parse(readFileSync(new URL('../year/chapter/august.json', import.meta.url), 'utf8'));
  const q0 = yearQuest(ch, null);
  assert.equal(q0.readOnly, true); assert.equal(q0.steps.every((s) => !s.done), true);
  const q2 = yearQuest(ch, { ticks: 2 });
  assert.deepEqual(q2.steps.map((s) => s.done), [true, true, false, false]);
  assert.equal(yearQuest(ch, { ticks: 4 }).done, true);
});

// ---------- simulated people ----------
test('simulated temperament is stable per name and answers come from the person\'s own lines', () => {
  assert.equal(temperament('Clara'), temperament('Clara'));
  assert.equal(acceptsDuel('Clara'), acceptsDuel('Clara'));
  const names = ['Clara', 'Devon', 'Hector', 'Maya', 'Nadia', 'Sam', 'Jordan', 'Tessa', 'Kenji', 'Marcus'];
  const yes = names.filter(acceptsDuel).length;
  assert.ok(yes > 0 && yes < names.length, 'some accept, some decline');
  assert.match(simAnswer(npc, 0, ['L1', 'L2']), /Clara, tour guide/);
  assert.equal(simAnswer(npc, 1, ['L1', 'L2'], 0), 'L1');
  assert.equal(simAnswer(npc, 1, ['L1', 'L2'], 1), 'L2');
  assert.equal(PLAYER_LINES.length, 4);
});
test('a duel is a snowball fight or nothing: no stand-in, and without snow the Duel row is off', () => {
  assert.equal('stubDuel' in duelModule, false, 'the "practice rules" stand-in is gone');
  assert.equal(snowDuelAvailable({}, npc), false, 'no snow: no duel');
  assert.equal(snowDuelAvailable({ snow: {} }, npc), false, 'snow without canDuel: no duel');
  assert.equal(startDuel({}, npc), null);
  assert.equal(startDuel({ snow: {} }, npc), null);
  assert.equal(activeDuel({}), null);
  assert.deepEqual(DUEL, { firstTo: 3, seconds: 60 });
  // with snow off the menu row says why
  const rows = menuRows(npc, { blocked: () => false, friend: () => false, features: { snow: false }, actions: {} });
  assert.equal(rows.find((r) => r.id === 'duel').enabled, T.duelNoSnow);
});
test('the duel panel reads lane S\'s live handle: score, start count, clock, end', () => {
  const handlers = {};
  let count = 2.4, left = 60, active = true;
  const real = { id: 'duel-1', opponentId: 'player:7', firstTo: 3, seconds: 60, score: { self: 0, opponent: 0 },
    get countdown() { return count; }, get remainingSeconds() { return left; }, get active() { return active; },
    on(ev, fn) { handlers[ev] = fn; return () => { delete handlers[ev]; }; }, abort(r) { active = false; handlers.abort?.({ reason: r, score: { self: 0, opponent: 1 } }); } };
  const hnd = activeDuel({ snow: { activeDuel: real } });
  assert.equal(hnd.opponentId, 'player:7');
  assert.equal(hnd.countdown, 2.4); assert.equal(hnd.remainingSeconds, 60); assert.equal(hnd.active, true);
  count = 0; left = 41.2;
  assert.equal(hnd.countdown, 0); assert.equal(clockText(hnd.remainingSeconds), '0:42');
  real.score = { self: 2, opponent: 1 };
  assert.deepEqual(hnd.read(), { me: 2, them: 1 });
  let ended = null; hnd.on('abort', (d) => { ended = d; }); hnd.abort();
  assert.equal(ended.reason, 'aborted'); assert.equal(ended.them, 1); assert.equal(hnd.active, false);
  assert.equal(clockText(0), '0:00'); assert.equal(clockText(60), '1:00'); assert.equal(clockText(-3), '0:00'); assert.equal(clockText(59.01), '1:00');
  void adapt;
});
test('every way a duel ends has its own words: win, lose, time, draw, the other side left, you left', () => {
  const s = { me: 3, them: 1 };
  assert.deepEqual(endWords('win', 'score', s, 'Wren'), { title: 'You won', line: '3 – 1 against Wren', tone: 'win' });
  assert.deepEqual(endWords('lose', 'score', { me: 1, them: 3 }, 'Wren'), { title: 'Wren won', line: '1 – 3', tone: 'lose' });
  assert.match(endWords('win', 'time', { me: 2, them: 1 }, 'Wren').line, /^Time\. 2 – 1/);
  assert.match(endWords('lose', 'time', { me: 0, them: 1 }, 'Wren').line, /^Time\. 0 – 1/);
  assert.equal(endWords('abort', 'tie', { me: 1, them: 1 }, 'Wren').title, 'A draw');
  assert.equal(endWords('abort', 'left', s, 'Wren').title, 'Wren left the duel');
  assert.equal(endWords('abort', 'aborted', s, 'Wren').title, 'You left the duel');
  assert.equal(endWords('abort', 'no_start', s, 'Wren').title, 'The duel could not start');
  for (const r of ['broom', 'blocked', 'opted_out', 'season_off', 'ended', undefined]) {
    const w = endWords('abort', r, s, 'Wren');
    assert.ok(w.title && w.line && w.tone === 'off', 'reason ' + r);
  }
});
test('the opponent marker sits over the head when it is in view and on the screen edge when it is not', () => {
  const w = 1440, hgt = 900;
  assert.deepEqual(markerPlace({ x: 700, y: 300, visible: true }, w, hgt), { x: 700, y: 300, edge: false, angle: Math.PI });
  const right = markerPlace({ x: 1900, y: 300, visible: false }, w, hgt);
  assert.equal(right.edge, true); assert.ok(right.x > w - 80); assert.equal(right.angle, Math.PI / 2);
  const left = markerPlace({ x: -300, y: 300, visible: false }, w, hgt);
  assert.equal(left.edge, true); assert.ok(left.x < 80); assert.equal(left.angle, -Math.PI / 2);
  // behind the camera: the side it is nearer to
  assert.ok(markerPlace({ behind: true }, w, hgt, 2.5).x > w / 2);
  assert.ok(markerPlace({ behind: true }, w, hgt, -2.5).x < w / 2);
  // under the top bar or the bottom bar counts as out of view too: the arrow never hides under the HUD
  assert.equal(markerPlace({ x: 700, y: 10, visible: true }, w, hgt).edge, true);
  // a phone
  const ph = markerPlace({ x: 500, y: 400, visible: false }, 390, 844);
  assert.ok(ph.x <= 390 - 40 && ph.x >= 40 && ph.y >= 100 && ph.y <= 744);
});
test('the server is told both the key and the display name of a blocked player, never campus characters', () => {
  const b = createBlocks(memStore());
  b.add('pidAbc123', 'Wren'); b.add('npc:Clara', 'Clara'); b.add('Moss', 'Moss');
  assert.deepEqual(b.serverKeys().sort(), ['Moss', 'Wren', 'pidAbc123']);
  assert.equal(b.hasName('Wren'), true); assert.equal(b.hasName('Clara'), true); assert.equal(b.hasName('Nobody'), false);
});
test('lane S duel handles are adapted to the panel\'s score shape; a refused duel gives null', async () => {
  const handlers = {};
  const real = { firstTo: 3, seconds: 90, score: { self: 0, opponent: 0 }, on(ev, fn) { handlers[ev] = fn; return () => {}; }, abort() { handlers.abort?.({ reason: 'aborted', score: { self: 1, opponent: 2 } }); } };
  const api = { snow: { canDuel: (k) => k !== 'npc:Blocked', startDuel: (o) => (o.opponentId === 'npc:Clara' ? real : null) } };
  assert.equal(snowDuelAvailable(api, npc), true);
  assert.equal(snowDuelAvailable(api, { key: 'npc:Blocked' }), false);
  assert.equal(startDuel(api, { key: 'npc:Other', name: 'O' }), null);
  const h = startDuel(api, npc);
  const seen = [];
  h.on('hit', (d) => seen.push([d.me, d.them]));
  handlers.hit({ by: 'self', score: { self: 1, opponent: 0 } });
  assert.deepEqual(seen, [[1, 0]]); assert.deepEqual(h.score, { me: 1, them: 0 });
  let ended = null; h.on('abort', (d) => { ended = d; }); h.abort();
  assert.equal(ended.them, 2);
});
test('a browser that throws on localStorage access does not stop the MMO: blocks and quests live for the page', async () => {
  const { loadState, saveState } = await import('./quests.js');
  const d = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  try {
    const b = createBlocks();
    assert.equal(b.add('A', 'A'), true);
    assert.equal(b.has('A'), true);
    assert.deepEqual(loadState(), { seen: [], accepted: [], done: [] });
    assert.equal(saveState({ seen: [], accepted: [], done: [] }), false);
  } finally {
    if (d) Object.defineProperty(globalThis, 'localStorage', d); else delete globalThis.localStorage;
  }
});
test('a full block list refuses the next block (the caller then says so), and every blocked player\'s key reaches the server', () => {
  const b = createBlocks(memStore());
  for (let i = 0; i < MAX_BLOCKS; i++) assert.equal(b.add('pid' + String(i).padStart(9, '0'), 'Name ' + i), true);
  assert.equal(b.full, true);
  assert.equal(b.add('pidOneMore', 'One More'), false);
  assert.equal(b.has('pidOneMore'), false);
  const keys = b.serverKeys();
  assert.equal(keys.length, 400);
  for (let i = 0; i < MAX_BLOCKS; i++) assert.ok(keys.includes('pid' + String(i).padStart(9, '0')), 'primary key ' + i);
});
test('the hello is split by UTF-8 bytes: every frame stays under 4096 bytes, nothing is lost, at most 8 parts', async () => {
  const { helloParts } = await import('./blocks.js');
  const keys = [];
  for (let i = 0; i < 400; i++) keys.push(('ü✓' + i).padEnd(16, 'é')); // 2 and 3 byte characters
  const parts = helloParts(keys);
  assert.ok(parts.length > 1 && parts.length <= 8);
  assert.deepEqual(parts.flat(), keys);
  for (const [i, p] of parts.entries()) {
    const bytes = new TextEncoder().encode(JSON.stringify({ t: 'mmo_hello', blocks: p, part: i, of: parts.length, sync: 123 })).length;
    assert.ok(bytes <= 4096, `part ${i}: ${bytes} bytes`);
  }
  assert.deepEqual(helloParts([]), [[]]);
});

// ---------- review round 2 (Codex) ----------
function fakeTimers() {
  let now = 0, id = 0; const q = new Map();
  return {
    setTimeout(fn, ms) { q.set(++id, { at: now + ms, fn }); return id; },
    clearTimeout(t) { q.delete(t); },
    advance(ms) { const end = now + ms; for (;;) { let next = null; for (const [k, v] of q) if (v.at <= end && (!next || v.at < next[1].at)) next = [k, v]; if (!next) break; q.delete(next[0]); now = next[1].at; next[1].fn(); } now = end; },
  };
}
test('an answer to an older list never cancels a newer edit: the edit is still sent', async () => {
  const { createBlockSync } = await import('./sync.js');
  const { helloParts } = await import('./blocks.js');
  const timers = fakeTimers();
  let list = [];
  const sent = [];
  const s = createBlockSync({ send: (m) => sent.push(m), keys: () => list, parts: helloParts, isOnline: () => true, timers });
  s.connected();
  assert.deepEqual(sent.at(-1).blocks, []);
  const firstSync = sent.at(-1).sync;
  list = ['guest'];
  s.changed(); // the edit waits 300 ms
  s.ack({ t: 'mmo_blocks', n: 0, sync: firstSync }); // the empty list's answer arrives during that pause
  timers.advance(400);
  assert.deepEqual(sent.at(-1).blocks, ['guest']);
  // and that list is resent until its own answer arrives, then no more
  const before = sent.length;
  timers.advance(3100);
  assert.equal(sent.length, before + 1);
  s.ack({ t: 'mmo_blocks', n: 1, sync: sent.at(-1).sync });
  timers.advance(60000);
  assert.equal(sent.length, before + 1);
});
test('a list that would need more than 8 hello parts is refused, never cut short', async () => {
  const { helloParts } = await import('./blocks.js');
  const big = [];
  for (let i = 0; i < 400; i++) big.push(String(i).padStart(4, '0') + '✓'.repeat(28)); // 32 characters, 88 bytes
  assert.equal(helloParts(big), null);
  const b = createBlocks(memStore());
  let added = 0;
  for (let i = 0; i < MAX_BLOCKS; i++) if (b.add('k' + String(i).padStart(3, '0') + '✓'.repeat(28), 'n' + String(i).padStart(3, '0') + '✓'.repeat(28))) added++;
  const keys = b.serverKeys();
  const parts = helloParts(keys);
  assert.ok(parts && parts.length <= 8, 'what the store accepted always fits');
  assert.deepEqual(parts.flat(), keys, 'nothing dropped');
  assert.ok(added < MAX_BLOCKS, 'the store refused the rows that would not fit');
  for (const r of b.list()) assert.ok(keys.includes(r.key));
});
test('blocked speech is matched by identity and in every preview form', async () => {
  const { blockedNames, previewBlocked } = await import('./blocks.js');
  const b = createBlocks(memStore());
  b.add('pidWren00001', 'Wren');
  const names = blockedNames(b, [{ pid: 'pidWren00001', name: 'Brave Badger 21' }, { pid: 'other', name: 'Calm Elk 10' }]);
  assert.ok(names.has('Wren') && names.has('Brave Badger 21') && !names.has('Calm Elk 10'));
  assert.equal(previewBlocked('Brave Badger 21: hello', names), true);
  assert.equal(previewBlocked('Wren (private): hello', names), true);
  assert.equal(previewBlocked('Calm Elk 10: hello', names), false);
  assert.equal(previewBlocked('Wrenfield: hi', names), false);
});
test('a list without storage says it is not kept on the device', () => {
  assert.equal(createBlocks(null).persistent, false);
  const b = createBlocks(null); b.add('A', 'A');
  assert.equal(b.persistent, false);
});

// ---------- QA step runner and invite tracker regressions ----------
test('QA: a failed step fails the run (exit code 1) after the others ran', async () => {
  const { createSteps } = await import('./qa/steps.mjs');
  const lines = [];
  const s = createSteps({ log: (l) => lines.push(l) });
  await s.step('good', async () => {});
  await s.step('bad', async () => { throw new Error('nope'); });
  await s.step('after', async () => {});
  assert.equal(s.finish(), 1);
  assert.deepEqual(s.failed, ['bad']);
  assert.ok(lines.some((l) => l.startsWith('ok   after')));
  const ok = createSteps({ log: () => {} }); await ok.step('x', async () => {});
  assert.equal(ok.finish(), 0);
});
test('invites: a cancel before mmo_sent still reaches the server, and a late reply never resolves the next invite', async () => {
  const { createInviteTracker } = await import('./invites.js');
  const t = createInviteTracker();
  const A = { id: 10, name: 'Sierra Trout 97' }, B = { id: 11, name: 'Silver Trout 36' };
  const ra = t.start(A);
  const c = t.cancel(); // before mmo_sent
  assert.equal(c.send, null);
  const rb = t.start(B);
  // A's late acknowledgement: cancel it on the server, do not touch B
  assert.deepEqual(t.sent({ t: 'mmo_sent', inv: 'a1', to: 10, req: ra }), { type: 'cancel', send: { t: 'mmo_cancel', inv: 'a1' } });
  // A's late acceptance does not resolve B
  assert.equal(t.result({ t: 'mmo_result', inv: 'a1', to: 10, state: 'accepted' }).type, 'ignore');
  // a late early refusal for A (by its request number) does not resolve B either
  assert.equal(t.result({ t: 'mmo_result', inv: null, to: 10, state: 'limited', req: ra }).type, 'ignore');
  // B's own refusal ends B and names B
  const end = t.result({ t: 'mmo_result', inv: null, to: 11, state: 'limited', req: rb });
  assert.equal(end.type, 'end'); assert.equal(end.person.name, 'Silver Trout 36');
  // after mmo_sent, results match on the invite id; a cancel then goes at once
  const rc = t.start(A);
  assert.equal(t.sent({ t: 'mmo_sent', inv: 'c1', to: 10, req: rc }).type, 'sent');
  assert.equal(t.result({ t: 'mmo_result', inv: 'zz', to: 10, state: 'accepted' }).type, 'ignore');
  assert.deepEqual(t.cancel().send, { t: 'mmo_cancel', inv: 'c1' });
});
test('blocked speech stays hidden after a renamed, pid-blocked sender has left; the Messages list form is covered', async () => {
  const { blockedNames } = await import('./blocks.js');
  const b = createBlocks(memStore());
  b.add('pidWren00001', 'Wren');
  const seen = new Set();
  blockedNames(b, [{ pid: 'pidWren00001', name: 'Brave Badger 21' }], seen); // while present
  const later = blockedNames(b, [], seen); // the sender has left
  assert.ok(later.has('Brave Badger 21') && later.has('Wren'));
});
test('a block list saved by an older version that no longer fits says so (the Duel row gives the reason)', () => {
  const rows = [];
  for (let i = 0; i < 200; i++) rows.push({ key: 'k' + String(i).padStart(3, '0') + '✓'.repeat(28), name: 'n' + String(i).padStart(3, '0') + '✓'.repeat(28), at: i });
  const b = createBlocks(memStore({ [BLOCKS_KEY]: JSON.stringify(rows) }));
  assert.equal(b.list().length, 200);
  assert.equal(b.fits(), false);
  const rowsOut = menuRows(player, ctx({ features: { pm: false, mmoServer: true, snow: true, listTooLong: true } }));
  assert.equal(byId(rowsOut, 'duel').enabled, T.duelListTooLong);
  assert.equal(createBlocks(memStore()).fits(), true);
});

test('a cancelled invite stays cancelled, and only that invite: the memory of a cancel is tied to it, not to a clock', async () => {
  const { createCancelRace, createInviteTracker } = await import('./invites.js');
  const c = createCancelRace();
  // cancelled after the server gave the invite its id; the other side accepted in the same moment. The start frame
  // may be processed any time later (a busy tab): the duel that begins is left, also seven seconds or a minute on.
  c.note('player:7', 1, 'inv-a');
  assert.equal(c.shouldLeave('player:7'), true);
  assert.equal(c.shouldLeave('player:7'), true, 'until the server reports that invite');
  assert.equal(c.resolved({ t: 'mmo_result', inv: 'inv-a', to: 7, state: 'accepted' }), true);
  assert.equal(c.shouldLeave('player:7'), false, 'that invite is over: a later duel with them is a new matter');
  // the server confirms the cancel: nothing is left to leave
  c.note('player:7', 2, 'inv-b');
  assert.equal(c.resolved({ t: 'mmo_result', inv: 'inv-b', to: 7, state: 'cancelled' }), true);
  assert.equal(c.shouldLeave('player:7'), false);
  // a result for another invite does not resolve this one
  c.note('player:7', 3, 'inv-c');
  assert.equal(c.resolved({ t: 'mmo_result', inv: 'inv-zz', to: 7, state: 'declined' }), false);
  assert.equal(c.shouldLeave('player:7'), true);
  // cancelled, then they invite this side and this side accepts: that duel is wanted, and the cancel record stays
  // (the cancelled invite may still start; see the crossed-invite test below)
  assert.equal(c.shouldLeave('player:7', true), false);
  assert.equal(c.shouldLeave('player:7', true, 'inv-c'), true, 'the cancelled invite itself is still left');
  assert.equal(c.resolved({ t: 'mmo_result', inv: 'inv-c', to: 7, state: 'cancelled' }), true);
  // cancelled, then this side sends them a new invite: the old record stays (the old invite may still be accepted),
  // but with a new invite out a duel with them is wanted
  c.note('player:8', 4, 'inv-d');
  assert.equal(c.shouldLeave('player:8', true), false);
  assert.equal(c.has('player:8'), true, 'the record is kept until its own invite resolves');
  assert.equal(c.shouldLeave('player:8', false), true);
  // cancelled before the server's mmo_sent: the record gets its id when mmo_sent comes, and resolves by it
  const t = createInviteTracker();
  const P = { key: 'player:9', id: 9, name: 'Ash' };
  const req = t.start(P);
  const cancel = t.cancel();
  assert.equal(cancel.req, req); assert.equal(cancel.inv, null); assert.equal(cancel.send, null);
  c.note(P.key, cancel.req, cancel.inv);
  assert.deepEqual(t.sent({ t: 'mmo_sent', inv: 'inv-e', to: 9, req }), { type: 'cancel', send: { t: 'mmo_cancel', inv: 'inv-e' } });
  c.bind(req, 'inv-e');
  assert.equal(c.shouldLeave(P.key), true);
  assert.equal(c.resolved({ t: 'mmo_result', inv: 'inv-e', to: 9, state: 'cancelled' }), true);
  assert.equal(c.has(P.key), false);
  // refused before it had an id (limited, unavailable): resolved by the request number
  c.note('player:10', 77, null);
  assert.equal(c.resolved({ t: 'mmo_result', inv: null, to: 10, state: 'limited', req: 77 }), true);
  // the list says when it is full (the shell then sends no new invite; nothing is thrown away) and is cleared on
  // disconnect
  for (let i = 0; i < 32; i++) c.note('player:' + (100 + i), 1000 + i, null);
  assert.equal(c.full, true);
  assert.equal(c.has('player:100'), true, 'the oldest is kept');
  c.clear(); assert.equal(c.size, 0); assert.equal(c.full, false);
});
test('a blocked presence player is blocked under their person key too (snow knows them only as player:<id>)', async () => {
  const { personKeyBlocked } = await import('./blocks.js');
  const b = createBlocks(memStore());
  const players = new Map([[7, { id: 7, pid: 'pidWren1234', name: 'Wren' }], [8, { id: 8, pid: null, name: 'Moss' }], [9, { id: 9, pid: 'pidOther', name: 'Ash' }]]);
  assert.equal(personKeyBlocked(b, 'player:7', players), false);
  b.add('pidWren1234', 'Wren');            // a signed-in player: blocked by pid
  b.add('Moss', 'Moss');                   // a guest: blocked by name
  b.add('npc:Clara', 'Clara');             // a campus character
  assert.equal(personKeyBlocked(b, 'player:7', players), true);
  assert.equal(personKeyBlocked(b, 'player:8', players), true);
  assert.equal(personKeyBlocked(b, 'player:9', players), false);
  assert.equal(personKeyBlocked(b, 'npc:Clara', players), true);
  assert.equal(personKeyBlocked(b, 'npc:Devon', players), false);
  assert.equal(personKeyBlocked(b, 'player:404', players), false, 'someone not in view is not known to be blocked');
  assert.equal(personKeyBlocked(b, 'player:7', null), false);
  assert.equal(personKeyBlocked(b, '', players), false);
  assert.equal(personKeyBlocked(b, 'pidWren1234', players), true, 'a plain block key still works');
  // a renamed pid-blocked player is still blocked
  players.get(7).name = 'Wren the Second';
  assert.equal(personKeyBlocked(b, 'player:7', players), true);
});

test('QA: a WebSocket to an outside host counts as a third-party request, like any other address', async () => {
  const { outsideRequests } = await import('./qa/steps.mjs');
  const allowed = ['http://127.0.0.1:8932/', 'ws://127.0.0.1:8933/ws'];
  const own = ['http://127.0.0.1:8932/assets/index-abc.js', 'http://127.0.0.1:8932/', 'ws://127.0.0.1:8933/ws', 'http://127.0.0.1:8933/healthz', 'data:image/png;base64,AAAA', 'blob:http://127.0.0.1:8932/1b2c'];
  assert.deepEqual(outsideRequests(own, allowed), []);
  // an outside socket, secure or not, and the same host on another port
  assert.deepEqual(outsideRequests([...own, 'wss://example.org/socket'], allowed), ['wss://example.org/socket']);
  assert.deepEqual(outsideRequests(['ws://example.org/ws', 'ws://127.0.0.1:9999/ws', 'https://fonts.example/css'], allowed), ['ws://example.org/ws', 'ws://127.0.0.1:9999/ws', 'https://fonts.example/css']);
  // the allowed presence address is that scheme pair only: plain ws allows http, not https
  assert.deepEqual(outsideRequests(['wss://127.0.0.1:8933/ws'], allowed), ['wss://127.0.0.1:8933/ws']);
  // what cannot be parsed is outside; a repeated address is listed once
  assert.deepEqual(outsideRequests(['not a url', 'wss://example.org/a', 'wss://example.org/a'], allowed), ['not a url', 'wss://example.org/a']);
});

test('going live: a duel start names its invite, so a cancelled invite\'s start is left even with a new invite to the same person out', async () => {
  const { createCancelRace } = await import('./invites.js');
  const race = createCancelRace();
  const B = 'player:7';
  // A invites B (request 1, the server calls it i1); B accepts; the start is still on its way to A when A cancels...
  race.note(B, 1, 'i1');
  // ...and A invites B again at once (request 2, not acknowledged yet): `wanted` is true for B from now on
  const wanted = true;
  // the old start arrives, naming invite i1: left, whatever `wanted` says
  assert.equal(race.shouldLeave(B, wanted, 'i1'), true, 'the cancelled invite\'s fight is not entered');
  // the new invite is accepted later and its own start arrives, naming i2: entered
  assert.equal(race.shouldLeave(B, wanted, 'i2'), false);
  // a start for an invite this side never cancelled is entered also while the old record is still unresolved
  assert.equal(race.shouldLeave(B, false, 'i9'), false);
  // the cancelled invite's result arrives: its record goes, nothing is left behind
  assert.equal(race.resolved({ t: 'mmo_result', inv: 'i1', state: 'accepted' }), true);
  assert.equal(race.size, 0);
  assert.equal(race.shouldLeave(B, false, 'i1'), false);
  // cancelled before the server gave it an id: bound when mmo_sent arrives, then matched by that id
  race.note(B, 3, null);
  race.bind(3, 'i3');
  assert.equal(race.shouldLeave(B, true, 'i3'), true);
  // a start that names no invite (an older server): the earlier rule by person still holds
  assert.equal(race.shouldLeave(B, false, null), true);
  assert.equal(race.shouldLeave(B, true, null), false);
  // the shell passes the id on: the duel event's inviteId goes into shouldLeave
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /cancelRace\.shouldLeave\(key, wanted, dd\.inviteId \?\? null\)/);
});

test('going live: the duel panel names the opponent from the invite when the people list does not know the name yet', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  // the rule sits in the duel-start handler, before showDuel, and only replaces the people list's "Player" fallback
  const i = src.indexOf("api.snow?.on?.('duel'"), j = src.indexOf('showDuel(handle,', i);
  assert.ok(i > 0 && j > i);
  const body = src.slice(i, j);
  assert.match(body, /const fromInvite = incoming && 'player:' \+ incoming\.from\.id === key \? incoming\.from\.name : \(outgoing\?\.person\.key === key \? outgoing\.person\.name : null\);/);
  assert.match(body, /if \(known && known\.name === 'Player' && fromInvite && fromInvite !== 'Player'\) known = \{ \.\.\.known, name: fromInvite \};/);
  // and "Player" is what the people list says for a player without a name (so the rule has something to replace)
  const rows = playerRows({ players: new Map([[7, { id: 7, hasPos: true, x: 1, y: 0, z: 1 }]]) });
  assert.equal(rows[0].name, 'Player');
});

// ---- going live, last round (the review of 13dbbc14) ----
test('going live: accepting a crossed invite keeps the cancel record of the first invite, with or without its id yet', async () => {
  const { createCancelRace } = await import('./invites.js');
  const B = 'player:7';
  // A invites B (i1) and cancels; B's own invite to A (i2) crosses it and A accepts i2. B had accepted i1 before the
  // cancel arrived: the server may start either. Whatever start comes is judged by the invite it names.
  const race = createCancelRace();
  race.note(B, 1, 'i1');
  const wanted = true; // A accepted B's invite
  assert.equal(race.shouldLeave(B, wanted, 'i1'), true, 'the cancelled invite stays cancelled after the accept');
  assert.equal(race.shouldLeave(B, wanted, 'i2'), false, 'the accepted invite is entered');
  assert.equal(race.has(B), true);
  // the same when the first invite had no id yet at the accept: its mmo_sent binds the record afterwards
  const r2 = createCancelRace();
  r2.note(B, 5, null);
  assert.equal(r2.shouldLeave(B, wanted, 'i2'), false);
  r2.bind(5, 'i5');
  assert.equal(r2.shouldLeave(B, wanted, 'i5'), true);
  // a server that names no invite: the accept makes the duel wanted, as before
  assert.equal(r2.shouldLeave(B, wanted, null), false);
  // nothing in the shell erases a record by person any more
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /forgetPerson/);
  assert.equal(typeof race.forgetPerson, 'undefined');
});

test('going live: seventeen invites cancelled before the server acknowledged any lose none of their cancels', async () => {
  const { createInviteTracker, createCancelRace } = await import('./invites.js');
  const t = createInviteTracker();
  const P = (i) => ({ key: 'player:' + i, id: i, name: 'P' + i });
  const reqs = [];
  for (let i = 1; i <= 16; i++) { const r = t.start(P(i)); assert.ok(Number.isInteger(r)); reqs.push(r); assert.equal(t.cancel().send, null); }
  // the seventeenth cannot begin while sixteen cancels are still owed: the first is not thrown away for it
  assert.equal(t.full, true);
  assert.equal(t.start(P(17)), null);
  assert.equal(t.open, null);
  // the first invite's late acknowledgement still cancels it on the server
  assert.deepEqual(t.sent({ t: 'mmo_sent', inv: 'a1', to: 1, req: reqs[0] }), { type: 'cancel', send: { t: 'mmo_cancel', inv: 'a1' } });
  assert.equal(t.full, false);
  const r17 = t.start(P(17));
  assert.ok(Number.isInteger(r17), 'room again once one of them resolved');
  // an early refusal (no id) of a cancelled request releases its place too
  assert.equal(t.cancel().send, null);
  assert.equal(t.full, true);
  assert.equal(t.result({ t: 'mmo_result', inv: null, to: 2, state: 'limited', req: reqs[1] }).type, 'ignore');
  assert.equal(t.full, false);
  // every remaining one is still cancelled when its acknowledgement comes
  for (let i = 2; i < 16; i++) assert.equal(t.sent({ t: 'mmo_sent', inv: 'a' + (i + 1), to: i + 1, req: reqs[i] }).type, 'cancel', 'request ' + reqs[i]);
  assert.equal(t.sent({ t: 'mmo_sent', inv: 'a17', to: 17, req: r17 }).type, 'cancel');
  // a request the socket never took is not remembered at all
  const t2 = createInviteTracker();
  t2.start(P(1)); t2.discard();
  assert.equal(t2.open, null); assert.equal(t2.full, false);
  assert.ok(Number.isInteger(t2.start(P(2))));
  // the per-invite cancel records are not evicted either: the shell stops inviting while they are full
  const race = createCancelRace({ max: 3 });
  for (let i = 1; i <= 3; i++) race.note('player:' + i, i, 'i' + i);
  assert.equal(race.full, true);
  assert.equal(race.shouldLeave('player:1', true, 'i1'), true, 'the oldest record is still there');
  race.resolved({ t: 'mmo_result', inv: 'i1', state: 'cancelled' });
  assert.equal(race.full, false);
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /const req = cancelRace\.full \? null : inviteTracker\.start\(p\);/);
  assert.match(src, /if \(!sendServer\(\{ t: 'mmo_invite', kind: 'duel', to: p\.id, req \}\)\) \{ inviteTracker\.discard\(\);/);
});

test('going live: the duel-start event names the accepted invite again (what main gave its callers)', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /function showDuel\(handle, person, inviteId = null\)/);
  assert.match(src, /fire\('duel-start', \{ person, firstTo: handle\.firstTo, seconds: handle\.seconds, inviteId \}\);/);
  // a server duel passes the start frame's invite id, a campus character duel says 'sim' (as on main)
  assert.match(src, /dd\.inviteId \?\? \(dd\.server \? null : 'sim'\)\);/);
  assert.doesNotMatch(src, /inviteId: null/);
  const doc = readFileSync(new URL('../../docs/mmo/MMO-API.md', import.meta.url), 'utf8');
  assert.doesNotMatch(doc, /`inviteId` is `null`/);
});

// ---- going live: the review of 032aaf47 ----
test('going live: a duel that is not the open invite\'s own cancels that invite (it would stay open with no Cancel button)', async () => {
  const { duelIsOfOpenInvite, createInviteTracker, createCancelRace } = await import('./invites.js');
  const toC = { personKey: 'player:8', simulated: false, openInv: 'toC' };
  // A has an invite out to C and enters a duel with B: not the invite's duel
  assert.equal(duelIsOfOpenInvite(toC, 'player:7', 'fromB'), false);
  // C accepts A's invite: its own duel, whatever came before
  assert.equal(duelIsOfOpenInvite(toC, 'player:8', 'toC'), true);
  // the same person, but the duel comes from THEIR crossed invite: A's own invite to them is still open and goes
  assert.equal(duelIsOfOpenInvite(toC, 'player:8', 'fromC'), false);
  // ...also when A's invite has no id yet (its start cannot come before its mmo_sent)
  assert.equal(duelIsOfOpenInvite({ personKey: 'player:8', simulated: false, openInv: null }, 'player:8', 'fromC'), false);
  // a server that names no invite: the same person's duel counts as the invite's (the rule before ids)
  assert.equal(duelIsOfOpenInvite(toC, 'player:8', null), true);
  // a campus character's pending answer: her own duel is hers; a duel with a player meanwhile is not
  const sim = { personKey: 'npc:Clara', simulated: true, openInv: null };
  assert.equal(duelIsOfOpenInvite(sim, 'npc:Clara', 'sim'), true);
  assert.equal(duelIsOfOpenInvite(sim, 'player:7', 'fromB'), false);
  // what the shell then does is a cancel like any other: the server is told, and the record makes a late start of
  // that invite be left
  const t = createInviteTracker(), race = createCancelRace();
  const req = t.start({ key: 'player:8' }); t.sent({ t: 'mmo_sent', inv: 'toC', req });
  const c = t.cancel();
  assert.deepEqual(c.send, { t: 'mmo_cancel', inv: 'toC' });
  race.note('player:8', c.req, c.inv);
  assert.equal(race.shouldLeave('player:8', false, 'toC'), true);
  // the wiring: after the leave check, before the panel; the invite is cancelled on the server and its timer stopped
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  const i = src.indexOf("api.snow?.on?.('duel'"), j = src.indexOf('showDuel(handle,', i);
  const body = src.slice(i, j);
  assert.ok(body.indexOf('cancelRace.shouldLeave(') < body.indexOf('dropOutgoingForDuel(key, dd.inviteId ?? null);'));
  assert.ok(body.includes('dropOutgoingForDuel(key, dd.inviteId ?? null);'));
  const fn = src.slice(src.indexOf('function dropOutgoingForDuel('), src.indexOf('function invite(p)'));
  assert.match(fn, /if \(!o\.person\.simulated\) \{ const c = abandonServerInvite\(\); if \(c\.had\) cancelRace\.note\(o\.person\.key, c\.req, c\.inv\); \}/);
  assert.match(fn, /endOutgoing\(null\);/);
});

test('going live: an invite given up as "did not answer" is a cancel too: its late start is left, not entered', async () => {
  const { createInviteTracker, createCancelRace } = await import('./invites.js');
  // the server's own expiry never came (a slow connection); this side gives the invite up 5 s past its time
  const t = createInviteTracker(), race = createCancelRace();
  const req = t.start({ key: 'player:7' });
  assert.equal(t.sent({ t: 'mmo_sent', inv: 'i1', to: 7, ttl: 30, req }).type, 'sent');
  const c = t.cancel();
  assert.deepEqual(c.send, { t: 'mmo_cancel', inv: 'i1' });
  race.note('player:7', c.req, c.inv);
  // the other side had accepted just before: the start of that very invite arrives after "did not answer"
  assert.equal(race.shouldLeave('player:7', false, 'i1'), true, 'the fight the player was told did not happen is not entered');
  assert.equal(race.resolved({ t: 'mmo_result', inv: 'i1', to: 7, state: 'accepted' }), true);
  assert.equal(race.size, 0);
  // the wiring: the fallback timer remembers its cancel, like Cancel and like the 5 s "did not reach the server" timer
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /const who = outgoing\.person\.key;\n\s*outTimer = setTimeout\(\(\) => \{ const c = abandonServerInvite\(\); if \(c\.had\) cancelRace\.note\(who, c\.req, c\.inv\); endOutgoing\(' did not answer\.'\); \}, \(ttl \+ 5\) \* 1000\);/);
  // no path gives an invite up without remembering it
  const giveUps = src.match(/abandonServerInvite\(\)/g).length;
  const noted = src.match(/abandonServerInvite\(\); if \(c\??\.had\) cancelRace\.note\(/g).length;
  assert.equal(giveUps - 1, noted, 'every call (but the definition) is followed by its note');
});
