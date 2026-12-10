// Campus Guide client (src/campusguide, docs/designs/campus-guide.md): the switch latch and its install, the places
// an answer points at, the "Classes" entry check, Sage's conversation, the pointer, the chat reply, the greeter's
// add/remove and the cue bubble's size. Pure parts only: no browser, no three.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { TalkableManager } from './talkables.js';
import { tagOrderDist } from '../net/overlay.js';
import { isSnowTalkable } from '../snow/system.js';
import { isWorldClick } from '../engine/mouse.js';
import { CG_MSG, CG_CHOICES, CG_GREETER, CG_GREETER_TOPICS, CG_GREETING, CG_SENDER, greeterSpot } from '../../shared/campus-guide.js';
import { CFG_T, CG_REGRACE_MS, createCgLatch, installCampusGuide, attachCampusGuideSwitch, campusGuideSwitch, _resetCampusGuideSwitch } from '../campusguide/switch.js';
import { createPlaceResolver, findPlace, marketInstalled, CG_MARKET_NAME, CG_GREETER_NAME } from '../campusguide/places.js';
import { classesEntryPresent, answerCtx, setGuidePointer, HERE_M } from '../campusguide/ctx.js';
import { guideConversation, wrapShowDialogue, CG_NO_ANSWER, CG_BACK, CG_THANKS, CG_BYE } from '../campusguide/dialog.js';
import { guideChatLine } from '../campusguide/reply.js';
import { addGreeter, removeGreeter, SAGE_OBJECT } from '../campusguide/greeter.js';
import { bubbleSize, rectHit, MAX_WORLD_W, BUBBLE_PRESS_M, pressInRange, bubbleShiftSteps, EDGE_MARGIN_PX, SHIFT_STEPS, SHIFT_MAX_STEPS } from '../campusguide/size.js';
import { createGuideBubble, BUBBLE_MAX_M } from '../campusguide/bubble.js';
import { GUIDE_BUSY, pageBusy, signedIn, createPillPulse } from '../campusguide/hud.js';
import { registerNpcAction } from '../npcdialog/actions.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));

// ---- a fake clock and net -------------------------------------------------------------------------------------------
function clock() {
  let now = 0, id = 0;
  const timers = new Map();
  return {
    setT: (fn, ms) => { const k = ++id; timers.set(k, { at: now + ms, fn }); return k; },
    clearT: (k) => { timers.delete(k); },
    advance(ms) { now += ms; for (const [k, t] of [...timers]) if (t.at <= now) { timers.delete(k); t.fn(); } },
    get pending() { return timers.size; },
  };
}
function fakeNet() {
  const handlers = new Map();
  return {
    on(ev, f) { (handlers.get(ev) || handlers.set(ev, new Set()).get(ev)).add(f); return () => handlers.get(ev)?.delete(f); },
    emit(ev, d) { for (const f of [...(handlers.get(ev) || [])]) f(d); },
    count(ev) { return handlers.get(ev)?.size || 0; },
  };
}
const cfg = (on) => ({ t: 'cg_cfg', on, v: 1 });
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- the latch ------------------------------------------------------------------------------------------------------
test('latch: the frame type is the shared one', () => {
  assert.equal(CFG_T, CG_MSG.cfg);
});

test('latch: off until a cg_cfg {on:true}; that connection keeps it on', () => {
  const c = clock();
  const l = createCgLatch({ setT: c.setT, clearT: c.clearT });
  const seen = [];
  l.onChange((v) => seen.push(v));
  assert.equal(l.on, false);
  l.welcome();
  assert.equal(l.on, false);
  assert.equal(c.pending, 0, 'nothing to wait for while off');
  l.frame({ t: 'other', on: true });
  assert.equal(l.on, false, 'only cg_cfg counts');
  l.frame(cfg(true));
  assert.equal(l.on, true);
  c.advance(CG_REGRACE_MS * 3);
  assert.equal(l.on, true);
  assert.deepEqual(seen, [true]);
});

test('latch: a reconnect whose welcome is followed by cg_cfg stays on without flicker', () => {
  const c = clock();
  const l = createCgLatch({ setT: c.setT, clearT: c.clearT });
  const seen = [];
  l.onChange((v) => seen.push(v));
  l.welcome(); l.frame(cfg(true));
  l.welcome();
  assert.equal(l.on, true, 'kept while the new connection\'s cg_cfg is on its way');
  l.frame(cfg(true));
  c.advance(CG_REGRACE_MS * 2);
  assert.equal(l.on, true);
  assert.deepEqual(seen, [true]);
});

test('latch: a reconnect without cg_cfg (a server without the switch) turns it off', () => {
  const c = clock();
  const l = createCgLatch({ setT: c.setT, clearT: c.clearT });
  l.welcome(); l.frame(cfg(true));
  l.welcome();
  c.advance(CG_REGRACE_MS - 1);
  assert.equal(l.on, true);
  c.advance(1);
  assert.equal(l.on, false);
  // two quick reconnects: only the newest connection's cg_cfg matters
  l.welcome(); l.frame(cfg(true)); l.welcome(); l.welcome();
  c.advance(CG_REGRACE_MS);
  assert.equal(l.on, false);
});

test('latch: a cg_cfg {on:false} turns it off at once', () => {
  const l = createCgLatch({ setT: () => 1, clearT: () => {} });
  l.welcome(); l.frame(cfg(true));
  assert.equal(l.on, true);
  l.frame(cfg(false));
  assert.equal(l.on, false);
  l.frame({ t: 'cg_cfg' });
  assert.equal(l.on, false);
});

test('switch: attach latches frames that come before the install; the chunk loads only when on', async () => {
  _resetCampusGuideSwitch();
  const net = fakeNet();
  attachCampusGuideSwitch(net);
  net.emit('welcome', {});
  net.emit('message', cfg(true));
  assert.equal(campusGuideSwitch().on, true);
  const mounts = [];
  const load = async () => ({ mountCampusGuide: (o) => { const m = { o, disposed: false, dispose() { this.disposed = true; } }; mounts.push(m); return m; } });
  const h = installCampusGuide({}, {}, {}, null, null, { load });
  assert.equal(installCampusGuide({}, {}, {}, null, null, { load }), h, 'a second install returns the first');
  await tick(); await tick();
  assert.equal(mounts.length, 1, 'cfg before install: mounted');
  net.emit('message', cfg(false));
  assert.equal(mounts[0].disposed, true, 'off: removed');
  assert.equal(h.mounted, null);
  net.emit('message', cfg(true));
  await tick(); await tick();
  assert.equal(mounts.length, 2, 'on again: mounted again');
  h.dispose();
  assert.equal(mounts[1].disposed, true);
  _resetCampusGuideSwitch();
  assert.equal(net.count('message'), 0, 'detached');
});

test('switch: cfg after the install mounts; never on means no chunk is fetched', async () => {
  _resetCampusGuideSwitch();
  const net = fakeNet();
  attachCampusGuideSwitch(net);
  let loads = 0;
  const load = async () => { loads++; return { mountCampusGuide: () => ({ dispose() {} }) }; };
  const h = installCampusGuide({}, {}, {}, null, null, { load });
  net.emit('welcome', {});
  net.emit('message', { t: 'hello' });
  await tick();
  assert.equal(loads, 0, 'switch never on: no chunk');
  net.emit('message', cfg(true));
  await tick(); await tick();
  assert.equal(loads, 1);
  assert.ok(h.mounted);
  _resetCampusGuideSwitch();
});

test('switch: off while the chunk is loading: nothing is mounted', async () => {
  _resetCampusGuideSwitch();
  const net = fakeNet();
  attachCampusGuideSwitch(net);
  let mounted = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const load = () => gate.then(() => ({ mountCampusGuide: () => { mounted++; return { dispose() {} }; } }));
  const h = installCampusGuide({}, {}, {}, null, null, { load });
  net.emit('welcome', {}); net.emit('message', cfg(true));
  net.emit('message', cfg(false));
  release();
  await tick(); await tick(); await tick();
  assert.equal(mounted, 0);
  assert.equal(h.mounted, null);
  _resetCampusGuideSwitch();
});

test('switch: no net (offline page) and no latch: install does nothing', () => {
  _resetCampusGuideSwitch();
  assert.equal(typeof attachCampusGuideSwitch(null), 'function');
  assert.equal(installCampusGuide({}, {}, {}, null, null), null);
});

// ---- places -----------------------------------------------------------------------------------------------------------
test('places: api.places first, then world.places; exact name, then aka', () => {
  const api = { places: [{ name: 'Broom Master', x: 1, z: 2 }, { name: 'Elsewhere', aka: ['Morrill Hall'], x: 9, z: 9 }] };
  const engine = { world: { places: [{ name: 'Morrill Hall', x: 5, z: 6, ref: 'w1' }, { name: 'The Quad', x: 7, z: 8 }] } };
  const r = createPlaceResolver({ engine, api });
  assert.deepEqual(r('broom_master'), { x: 1, z: 2, name: 'Broom Master' });
  assert.deepEqual(r('morrill'), { x: 5, z: 6, name: 'Morrill Hall', ref: 'w1' }, 'an exact name anywhere beats an aka');
  assert.deepEqual(r('quad'), { x: 7, z: 8, name: 'The Quad' });
  assert.equal(r('geology'), null);
  assert.equal(r('nope'), null);
  assert.equal(findPlace('elsewhere', [api.places]).x, 9, 'case-insensitive');
  assert.equal(findPlace('Morrill Hall', [api.places]).name, 'Elsewhere', 'aka when no exact name');
});

test('places: the released map resolves geology, Morrill Hall and the Quad; no Broom Master without the stall', () => {
  const engine = { world, npcs: { talkables: () => [] } };
  const r = createPlaceResolver({ engine, api: { places: [] } });
  assert.equal(r('geology').name, 'Paul Laxalt Mineral Engineering');
  assert.equal(r('morrill').name, 'Morrill Hall');
  assert.equal(r('quad').name, 'The Quad');
  assert.equal(r('broom_master'), null);
  assert.equal(r('market'), null, 'no Quad market installed: no market pointer');
});

test('places: the market only while its keeper stands on the square; greeter = Sage', () => {
  const npcs = { list: [], talkables() { return this.list; } };
  const engine = { world, npcs };
  const spot = greeterSpot(world);
  assert.ok(spot, 'the released map has a Quad');
  const r = createPlaceResolver({ engine, api: { places: [] }, greeter: () => spot });
  assert.equal(marketInstalled(engine), false);
  assert.equal(r('market'), null);
  npcs.list.push({ id: 'hub-market', name: 'Rosa', x: 0, z: 0 });
  assert.equal(marketInstalled(engine), true);
  const m = r('market');
  assert.equal(m.name, CG_MARKET_NAME);
  assert.ok(Number.isFinite(m.x) && Number.isFinite(m.z));
  const fromSage = Math.hypot(m.x - spot.x, m.z - spot.z);
  assert.ok(fromSage > HERE_M + 4, `the market square's middle is ${fromSage.toFixed(1)} m from Sage: a real pin`);
  assert.deepEqual(r('greeter'), { x: spot.x, z: spot.z, name: CG_GREETER_NAME });
  assert.equal(createPlaceResolver({ engine })('greeter'), null);
});

// ---- the "Classes" entry ----------------------------------------------------------------------------------------------
test('classes entry: off without FIRST_CLASS; on with any of its signals', () => {
  assert.equal(classesEntryPresent(), false, 'no api.academics.firstClass, no openClasses action, no plain Esc menu item');
  assert.equal(classesEntryPresent({ api: { academics: { firstClass: null } } }), false, 'FIRST_CLASS off: year_cfg carries no firstClass');
  assert.equal(classesEntryPresent({ api: { academics: { firstClass: { course: 'geol-101' } } } }), true, 'FIRST_CLASS on: src/mmo/index.js shows the Classes tile from this');
  assert.equal(classesEntryPresent({ api: { get academics() { throw new Error('x'); } } }), false);
  const off = registerNpcAction('openClasses', () => true);
  assert.equal(classesEntryPresent(), true, 'a registered openClasses action');
  off();
  assert.equal(classesEntryPresent(), false);
  assert.equal(classesEntryPresent({ menuItems: () => [{ id: 'resume' }, { id: 'classes' }] }), true, 'an Esc menu item with id classes');
  assert.equal(classesEntryPresent({ hasAction: () => { throw new Error('x'); }, menuItems: () => null }), false);
});

test('answer ctx: mobile, visitor and classes come from the page', () => {
  const resolve = () => null;
  const c = answerCtx({ api: { isMobile: true, net: {} }, resolve, visitor: () => true, classes: () => false });
  assert.deepEqual(c, { mobile: true, visitor: true, classes: false, resolve });
  assert.equal(answerCtx({ api: { net: null }, resolve }).visitor, false, 'no student gate: not a visitor');
  assert.equal(answerCtx({ api: { net: null, academics: { firstClass: {} } }, resolve }).classes, true, 'the page\'s FIRST_CLASS state reaches the answer');
  assert.equal(answerCtx({ api: { net: null, academics: {} }, resolve }).classes, false);
});

// ---- the pointer ------------------------------------------------------------------------------------------------------
test('pointer: api.guide.setPin, else the map focused on the spot', () => {
  const pins = [], maps = [];
  const ui = { openMap: (o) => maps.push(o) };
  const p = { key: 'morrill', label: 'Morrill Hall', name: 'Morrill Hall', x: 10, z: 20 };
  assert.equal(setGuidePointer({ guide: { setPin: (x) => { pins.push(x); return { ok: 1 }; } } }, ui, p), 'pin');
  assert.deepEqual(pins[0], { name: 'Morrill Hall', label: 'Morrill Hall', x: 10, z: 20 });
  assert.equal(maps.length, 0);
  assert.equal(setGuidePointer({ guide: { setPin: () => null } }, ui, p), 'map', 'VITE_GUIDE off: setPin returns null');
  assert.deepEqual(maps[0], { focus: { x: 10, z: 20, radius: 60 } });
  assert.equal(setGuidePointer({}, ui, p), 'map', 'no guide at all');
  assert.equal(setGuidePointer({}, {}, p), false);
  assert.equal(setGuidePointer({}, ui, { x: NaN, z: 1 }), false);
});

test('pointer: a place within 16 m of the player gets a toast, not a pin', () => {
  const pins = [], toasts = [];
  const api = { guide: { setPin: (x) => { pins.push(x); return x; } } };
  const toastOpts = [];
  const ui = { showToast: (t, o) => { toasts.push(t); toastOpts.push(o); }, openMap() { throw new Error('no map'); } };
  const p = { key: 'greeter', label: 'Sage, the Campus Guide', x: 100, z: 100 };
  assert.equal(setGuidePointer(api, ui, p, { player: { x: 100 + HERE_M - 0.1, z: 100 } }), 'here');
  assert.deepEqual(toasts, ['Sage, the Campus Guide is right here.']);
  assert.deepEqual(toastOpts, [{ force: true }], 'shown also while the onboarding tutorial drops other toasts');
  assert.equal(pins.length, 0);
  assert.equal(setGuidePointer(api, ui, p, { player: { x: 100 + HERE_M + 0.1, z: 100 } }), 'pin');
  assert.equal(pins.length, 1);
  assert.equal(toasts.length, 1);
});

// ---- the conversation -------------------------------------------------------------------------------------------------
function convFixture({ resolveAll = true, visitor = false, mobile = false } = {}) {
  const points = [];
  const places = { geology: { x: 1, z: 1, name: 'Paul Laxalt Mineral Engineering' }, broom_master: { x: 2, z: 2, name: 'Broom Master' }, quad: { x: 3, z: 3, name: 'The Quad' }, market: { x: 4, z: 4, name: CG_MARKET_NAME }, morrill: { x: 5, z: 5, name: 'Morrill Hall' } };
  const resolve = (k) => (resolveAll ? places[k] || null : null);
  const conv = guideConversation({ ctx: () => ({ mobile, visitor, classes: false, resolve }), point: (p) => points.push(p), at: { x: 9, z: 9 } });
  return { conv, points };
}

test('conversation: greeting, three choices in order, then Goodbye', () => {
  const { conv } = convFixture();
  assert.equal(conv.id, CG_GREETER.id);
  assert.equal(conv.name, 'Sage');
  assert.equal(conv.title, 'Campus Guide');
  assert.deepEqual(conv.at, { x: 9, z: 9 });
  assert.equal(conv.page.text, CG_GREETING);
  assert.deepEqual(conv.page.choices.map((c) => c.label), [...CG_GREETER_TOPICS.map((t) => CG_CHOICES[t]), CG_BYE]);
  assert.equal(conv.page.choices[3].run, undefined, 'Goodbye closes');
});

test('conversation: each answer sets its pointer and offers Something else / Thanks', () => {
  const { conv, points } = convFixture();
  const want = ['Paul Laxalt Mineral Engineering', 'Broom Master', CG_MARKET_NAME];
  for (let i = 0; i < 3; i++) {
    const page = conv.page.choices[i].run();
    assert.equal(points.length, i + 1);
    assert.equal(points[i].label, want[i]);
    assert.ok(page.text.length > 20 && !page.text.includes('\n'), 'two sentences in one paragraph');
    assert.deepEqual(page.choices.map((c) => c.label), [CG_BACK, CG_THANKS]);
    assert.equal(page.choices[1].run, undefined, 'Thanks closes');
    const back = page.choices[0].run();
    assert.equal(back.text, CG_GREETING, 'Something else: the first page again');
  }
  assert.match(conv.page.choices[0].run().text, /GEOL 101/);
});

test('conversation: visitor and phone wording; nothing resolves -> the "ask again" line, no pointer', () => {
  const v = convFixture({ visitor: true, mobile: true });
  assert.match(v.conv.page.choices[0].run().text, /Sign up to take the class/);
  assert.match(v.conv.page.choices[1].run().text, /^Tap BROOM/);
  const none = convFixture({ resolveAll: false });
  const page = none.conv.page.choices[0].run();
  assert.equal(page.text, CG_NO_ANSWER);
  assert.equal(none.points.length, 0);
});

test('showDialogue wrapper: hub-guide opens the box once, other ids pass through, dispose restores', () => {
  const calls = [];
  const ui = { showDialogue(npc) { calls.push(['prev', npc.id]); return 'prev'; } };
  const prev = ui.showDialogue;
  const boxes = [];
  let open = false, opened = 0;
  const w = wrapShowDialogue(ui, { openBox: (c) => { boxes.push(c); open = true; return true; }, isOpenOnGuide: () => open, conversation: () => ({ id: 'hub-guide' }), onOpen: () => opened++ });
  assert.equal(ui.showDialogue({ id: 'hub-market' }), 'prev');
  assert.equal(ui.showDialogue({ id: 'hub-guide', name: 'Sage' }), true); // engine.talk (publicRecord)
  assert.equal(ui.showDialogue({ id: 'hub-guide', name: 'Sage', role: 'Campus Guide', lines: [] }), true); // mmo click (tag entry)
  assert.equal(boxes.length, 1, 'a second start while the box shows Sage does not reopen it');
  assert.equal(opened, 1);
  open = false;
  ui.showDialogue({ id: 'hub-guide' });
  assert.equal(boxes.length, 2);
  assert.deepEqual(calls, [['prev', 'hub-market']]);
  w.dispose();
  assert.equal(ui.showDialogue, prev);
  // somebody wrapped after us: we become a pass-through and leave theirs in place
  const w2 = wrapShowDialogue(ui, { openBox: () => true, conversation: () => ({}) });
  const theirs = function (n) { return 'theirs:' + ui2(n); };
  const ui2 = ui.showDialogue; ui.showDialogue = theirs;
  w2.dispose();
  assert.equal(ui.showDialogue, theirs);
  assert.equal(ui.showDialogue({ id: 'hub-guide' }), 'theirs:prev');
});

// ---- the chat reply ---------------------------------------------------------------------------------------------------
test('chat reply: only a valid frame while on; wording from the table, never from the frame', () => {
  const resolve = (k) => ({ geology: { x: 1, z: 2, name: 'Paul Laxalt Mineral Engineering' }, greeter: { x: 3, z: 4, name: CG_GREETER_NAME } })[k] || null;
  const ctx = () => ({ mobile: false, visitor: false, classes: false, resolve });
  const line = guideChatLine({ t: 'cg_reply', topic: 'first_class', ch: 'near', text: '<b>evil</b>' }, { on: true, ctx });
  assert.equal(line.ch, 'near');
  assert.equal(line.name, CG_SENDER);
  assert.equal(line.lines.length, 2);
  assert.ok(!line.lines.join(' ').includes('evil'));
  assert.equal(line.action.label, 'Show me: Paul Laxalt Mineral Engineering');
  assert.deepEqual([line.pointer.x, line.pointer.z], [1, 2]);
  assert.equal(guideChatLine({ t: 'cg_reply', topic: 'ask', ch: 'campus' }, { on: true, ctx }).action.label, 'Show me: Sage, the Campus Guide');
  assert.equal(guideChatLine({ t: 'cg_reply', topic: 'first_class', ch: 'campus' }, { on: false, ctx }), null, 'switch off');
  assert.equal(guideChatLine({ t: 'cg_reply', topic: 'weather', ch: 'campus' }, { on: true, ctx }), null, 'unknown topic');
  assert.equal(guideChatLine({ t: 'cg_reply', topic: 'first_class', ch: 'pm' }, { on: true, ctx }), null, 'bad channel');
  assert.equal(guideChatLine({ t: 'cg_reply', topic: 'fly', ch: 'campus' }, { on: true, ctx }), null, 'no place resolves: dropped');
  assert.equal(guideChatLine(null, { on: true, ctx }), null);
});

// ---- the greeter (the real talkables manager) -----------------------------------------------------------------------
const LOOK = { skin: 0xd49c6e, hair: 0x2c1e16, hairStyle: 'bun', top: 0x1f5c3a, bottom: 0x3b3028, shoes: 0x3a2c20, hat: 'beanie' };
function manager() {
  const scene = new THREE.Scene();
  const ctx = { scene, heightAt: () => 0, building: () => null, findPlace: () => null, quality: 'low' };
  const tm = new TalkableManager(ctx, { waterAt: () => false, lake: null });
  // the engine.npcs facade of src/npc/index.js, for what greeter.js uses
  const npcs = { addCampusPerson: (s) => tm.addCampusPerson(s), removePerson: (id) => tm.removePerson(id), talkables: () => tm.talkables(), standers: () => tm.standers(), talkableNear: (x, z, r) => tm.talkableNear(x, z, r) };
  return { scene, tm, npcs };
}

test('greeter: Sage is a full body (never a Quad stander/card), removable and re-addable', () => {
  const { scene, tm, npcs } = manager();
  tm.addHubPerson({ id: 'hub-market', name: 'Rosa', role: 'Market keeper', level: 30, look: LOOK, lines: ['Hi'], x: 140, z: 530, heading: 0 });
  const before = tm.items.length;
  const spot = greeterSpot(world);
  const sage = addGreeter(npcs, spot, scene);
  assert.ok(sage);
  const rec = tm.items.find((t) => t.id === 'hub-guide');
  assert.equal(rec.name, 'Sage');
  assert.equal(rec.role, 'Campus Guide');
  assert.notEqual(rec.hub, true, 'not a square person');
  assert.deepEqual(tm.standers().map((s) => s.id), ['hub-market'], 'the stander list (cards) does not contain hub-guide');
  assert.equal(tm.setCarded('hub-guide', true), false, 'cannot be carded');
  assert.equal(sage.entry.id, 'hub-guide', 'a click reaches ui.showDialogue with the id');
  assert.equal(sage.entry.tagPriority, true);
  assert.equal(sage.entry.tagRange, undefined, 'the tag shows as far as any campus character');
  assert.equal(sage.object, scene.getObjectByName(SAGE_OBJECT));
  assert.equal(sage.object.userData.noSnow, true);
  assert.equal(tm.talkableNear(spot.x + 1, spot.z, 3.5).id, 'hub-guide', 'E / Talk finds Sage');
  assert.equal(addGreeter(npcs, spot, scene), null, 'a second Sage is refused');
  assert.equal(addGreeter(npcs, null, scene), null, 'no Quad: no greeter');
  // off: everything goes
  assert.ok(removeGreeter(npcs, sage));
  assert.equal(tm.items.length, before);
  assert.equal(tm.anchors.length, before);
  assert.equal(tm.talkables().some((t) => t.id === 'hub-guide'), false);
  assert.equal(scene.getObjectByName(SAGE_OBJECT), undefined);
  assert.equal(tm.talkableNear(spot.x + 1, spot.z, 3.5), null);
  assert.equal(removeGreeter(npcs, sage), false, 'twice is harmless');
  // on again: no "name taken"
  const again = addGreeter(npcs, spot, scene);
  assert.ok(again);
  assert.equal(tm.items.filter((t) => t.id === 'hub-guide').length, 1);
  assert.equal(tm.removePerson('nobody'), false);
});

test('tag priority: Sage sorts first among the tags; others are unchanged', () => {
  assert.equal(tagOrderDist({ tagPriority: true }, 21), 0.5);
  assert.equal(tagOrderDist({ tagPriority: true }, 0.2), 0.2);
  assert.equal(tagOrderDist({ name: 'Rosa' }, 21), 21);
  assert.equal(tagOrderDist(null, 7), 7);
});

test('snowballs: Sage (userData.noSnow) is not a snow target; other campus characters are', () => {
  const o = (name, userData = {}, visible = true) => ({ name, userData, visible });
  assert.equal(isSnowTalkable(o('npc:talkable:morrill-tour-guide')), true);
  assert.equal(isSnowTalkable(o('npc:talkable:hub-guide', { noSnow: true })), false);
  assert.equal(isSnowTalkable(o('npc:talkable:x', {}, false)), false);
  assert.equal(isSnowTalkable(o('PlayerAvatar')), false);
  assert.equal(isSnowTalkable(null), false);
});

test('bubble tap: the rect test, and a drag is never a click', () => {
  // a 170 x 77 px bubble centred at (700, 300)
  assert.equal(rectHit(700, 300, 700, 300, 170, 77), true);
  assert.equal(rectHit(700 + 85 + 6, 300, 700, 300, 170, 77), true, 'a few px of slack');
  assert.equal(rectHit(700 + 85 + 7, 300, 700, 300, 170, 77), false);
  assert.equal(rectHit(700, 300 - 38.5 - 7, 700, 300, 170, 77), false);
  assert.equal(rectHit(700, 300, 700, 300, 0, 77), false);
  assert.equal(rectHit(NaN, 300, 700, 300, 170, 77), false);
  // the press reaches the bubble only through the engine's click test (src/engine/mouse.js)
  assert.equal(isWorldClick({ button: 0, moved: 2 }, 120), true);
  assert.equal(isWorldClick({ button: 0, moved: 40 }, 120), false, 'a camera drag');
  assert.equal(isWorldClick({ button: 0, moved: 0, ui: 'panel' }, 120), false, 'begun over a window');
});

// ---- the bubble's size ------------------------------------------------------------------------------------------------
test('bubble size: 150-190 px on a 1440x900 desktop and 110-140 px on a 390x844 phone from 12-24 m', () => {
  for (const d of [12, 14, 16, 18, 20, 21, 24]) {
    const desk = bubbleSize({ d, fovDeg: 60, viewW: 1440, viewH: 900 });
    assert.ok(desk.px >= 150 && desk.px <= 190, `desktop ${d} m: ${desk.px}`);
    const phone = bubbleSize({ d, fovDeg: 72, viewW: 390, viewH: 844, phone: true });
    assert.ok(phone.px >= 110 && phone.px <= 140, `phone ${d} m: ${phone.px}`);
    assert.ok(desk.lift > 0 && desk.h > 0 && desk.h < desk.w);
  }
});

test('bubble size: never more than 2.2 m wide when close; the "?" bubble is 40 % and round', () => {
  for (const d of [1, 3, 5, 8]) {
    for (const [fovDeg, viewW, viewH, phone] of [[60, 1440, 900, false], [72, 390, 844, true], [60, 3840, 400, false]]) {
      assert.ok(bubbleSize({ d, fovDeg, viewW, viewH, phone }).w <= MAX_WORLD_W + 1e-9, `${d} m ${viewW}x${viewH}`);
    }
  }
  const full = bubbleSize({ d: 15, fovDeg: 60, viewW: 1440, viewH: 900 });
  const small = bubbleSize({ d: 15, fovDeg: 60, viewW: 1440, viewH: 900, small: true });
  assert.ok(Math.abs(small.w / full.w - 0.4) < 1e-9);
  assert.equal(small.w, small.h);
});

test('switch: a failed chunk load is retried after 2, 5 and 15 s while on, then again on the next cg_cfg {on:true}', async () => {
  _resetCampusGuideSwitch();
  const quiet = console.error; console.error = () => {};
  try {
    const c = clock();
    const l = createCgLatch({ setT: c.setT, clearT: c.clearT });
    let loads = 0, failFor = Infinity;
    const mod = { mountCampusGuide: () => ({ disposed: false, dispose() { this.disposed = true; } }) };
    const load = () => (++loads <= failFor ? Promise.reject(new Error('net blip')) : Promise.resolve(mod));
    const h = installCampusGuide({}, {}, {}, null, null, { load, sw: l, setT: c.setT, clearT: c.clearT });
    l.welcome(); l.frame(cfg(true));
    await tick();
    assert.equal(loads, 1); assert.equal(h.mounted, null); assert.equal(c.pending, 1, 'a retry is waiting');
    c.advance(1999); await tick(); assert.equal(loads, 1);
    c.advance(1); await tick(); assert.equal(loads, 2, '2 s');
    c.advance(4999); await tick(); assert.equal(loads, 2);
    c.advance(1); await tick(); assert.equal(loads, 3, '5 s');
    c.advance(15000); await tick(); assert.equal(loads, 4, '15 s');
    assert.equal(c.pending, 0, 'then it gives up');
    c.advance(120000); await tick(); assert.equal(loads, 4);
    // a later cg_cfg {on:true} while already on (no change for the latch) tries again at once, and the network is back
    failFor = 4;
    l.frame(cfg(true)); await tick();
    assert.equal(loads, 5); assert.ok(h.mounted, 'mounted');
    l.frame(cfg(true)); await tick();
    assert.equal(loads, 5, 'mounted: a cg_cfg loads nothing');
    _resetCampusGuideSwitch();

    // off while a retry waits: the retry is dropped; dispose drops it too
    const l2 = createCgLatch({ setT: c.setT, clearT: c.clearT });
    loads = 0; failFor = Infinity;
    const h2 = installCampusGuide({}, {}, {}, null, null, { load, sw: l2, setT: c.setT, clearT: c.clearT });
    l2.welcome(); l2.frame(cfg(true)); await tick();
    assert.equal(c.pending, 1);
    l2.frame(cfg(false));
    assert.equal(c.pending, 0, 'off: no retry');
    c.advance(30000); await tick(); assert.equal(loads, 1);
    l2.frame(cfg(true)); await tick();
    assert.equal(loads, 2, 'on again: loads at once');
    assert.equal(c.pending, 1);
    h2.dispose();
    assert.equal(c.pending, 0, 'dispose: no retry');
    c.advance(30000); await tick(); assert.equal(loads, 2);
  } finally { console.error = quiet; _resetCampusGuideSwitch(); }
});

test('bubble press: nothing over the world may be open (conversation box, directory, open chat, typing, windows, menus)', () => {
  const sels = GUIDE_BUSY.split(', ');
  for (const want of ['.npcdlg-open', '.ui-hud.chat-typing', '.yr-dir-backdrop', '.chat.is-moba.is-active', '.ui-hud.has-modal',
    '.ui-hud.has-dlg', '.ui-hud.mmo-has-win', '.ui-hud.yr-has-modal', '.mmo-pmenu', '.calm-menu-open']) assert.ok(sels.includes(want), want);
  // the classes are the ones the code sets
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.match(src('../npcdialog/index.js'), /root\.classList\.add\('npcdlg-open'\)/);
  assert.match(src('../ui/hud.js'), /classList\.toggle\('chat-typing', on\)/);
  assert.match(src('../year/academics/declare-ui.js'), /h\('div', 'yr-dir-backdrop'\)/);
  assert.match(src('../mmo/index.js'), /querySelector\('\.chat\.is-moba\.is-active'\)/);
  let asked = null;
  assert.equal(pageBusy({ querySelector: (q) => { asked = q; return null; } }), false);
  assert.equal(asked, GUIDE_BUSY);
  assert.equal(pageBusy({ querySelector: () => ({}) }), true);
  assert.equal(pageBusy({ querySelector: () => { throw new Error('bad'); } }), false);
  assert.equal(pageBusy(null), false);
});

test('bubble press: only within 30 m of the camera; drawn to 45 m', () => {
  assert.equal(BUBBLE_PRESS_M, 30);
  assert.ok(BUBBLE_MAX_M > BUBBLE_PRESS_M);
  for (const d of [0, 5, 29.9, 30]) assert.equal(pressInRange(d), true, String(d));
  for (const d of [30.01, 36, 45, Infinity, NaN, -1, undefined]) assert.equal(pressInRange(d), false, String(d));
  const b = createGuideBubble({ scene: null, doc: null });
  const cam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.1, 1000);
  const at = { x: 0, y: 2.5, z: 0 };
  const centre = () => {
    const v = new THREE.Vector3(b.object.position.x, b.object.position.y + b.object.scale.y / 2, b.object.position.z).project(cam);
    return [(v.x * 0.5 + 0.5) * 1440, (-v.y * 0.5 + 0.5) * 900];
  };
  for (const [d, press, drawn] of [[12, true, true], [29, true, true], [33, false, true], [44, false, true], [50, false, false]]) {
    cam.position.set(0, 2.5, d); cam.lookAt(0, 2.5, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    b.update(0.016, { ...at, camera: cam, viewW: 1440, viewH: 900 });
    assert.equal(b.object.visible, drawn, `drawn at ${d} m`);
    const [x, y] = centre();
    assert.equal(b.hit(x, y, cam, 1440, 900), press, `press at ${d} m`);
  }
  b.dispose();
});

test('bubble edge: slides in sixteenths of its width to stay 8 px inside the screen, at most a quarter; steady on a boundary', () => {
  assert.equal(EDGE_MARGIN_PX, 8);
  const W = 390, px = 125, step = px / SHIFT_STEPS;
  const edges = (cx, n) => [cx - px / 2 + n * step, cx + px / 2 + n * step];
  assert.equal(bubbleShiftSteps(0, { cx: 195, px, viewW: W }), 0, 'centre of the screen');
  // every tail position from which a quarter-width slide is enough: the whole bubble is inside the margins
  for (let cx = EDGE_MARGIN_PX + px / 4; cx <= W - EDGE_MARGIN_PX - px / 4; cx += 0.5) {
    const n = bubbleShiftSteps(0, { cx, px, viewW: W });
    const [l, r] = edges(cx, n);
    assert.ok(Number.isInteger(n) && Math.abs(n) <= SHIFT_MAX_STEPS, `${cx}: ${n}`);
    assert.ok(l >= EDGE_MARGIN_PX - 1e-6 && r <= W - EDGE_MARGIN_PX + 1e-6, `${cx}: ${l}..${r}`);
    if (cx - px / 2 >= EDGE_MARGIN_PX && cx + px / 2 <= W - EDGE_MARGIN_PX) assert.equal(n, 0, `${cx} fits unmoved`);
  }
  // the worst spawn view of a phone: Sage 14.8 degrees off centre of an 18.56 degree half view
  const worst = 195 + 195 * (Math.tan((14.8 * Math.PI) / 180) / Math.tan((18.56 * Math.PI) / 180));
  const nw = bubbleShiftSteps(0, { cx: worst, px, viewW: W });
  assert.ok(nw < 0 && edges(worst, nw)[1] <= W - EDGE_MARGIN_PX, `worst spawn ${worst.toFixed(1)}: ${nw}`);
  assert.ok(bubbleShiftSteps(0, { cx: W - worst, px, viewW: W }) > 0, 'and mirrored at the left edge');
  // beyond a quarter width it stops (Sage herself is leaving the screen)
  assert.equal(bubbleShiftSteps(0, { cx: W - 5, px, viewW: W }), -SHIFT_MAX_STEPS);
  assert.equal(bubbleShiftSteps(0, { cx: 5, px, viewW: W }), SHIFT_MAX_STEPS);
  // steady: one step too many is kept until there is half a step of room, so a boundary does not flip every frame
  const cxAt = (f) => W - EDGE_MARGIN_PX - px / 2 + f * step; // the tail position that is f steps past the right edge
  assert.equal(bubbleShiftSteps(0, { cx: cxAt(0.2), px, viewW: W }), -1);
  assert.equal(bubbleShiftSteps(-1, { cx: cxAt(-0.2), px, viewW: W }), -1, 'kept just inside');
  assert.equal(bubbleShiftSteps(-1, { cx: cxAt(-0.6), px, viewW: W }), 0, 'released with room');
  assert.equal(bubbleShiftSteps(-1, { cx: cxAt(1.2), px, viewW: W }), -2, 'never less than needed');
  assert.equal(bubbleShiftSteps(-3, { cx: cxAt(0.2), px, viewW: W }), -1, 'not kept when far too much');
  assert.equal(bubbleShiftSteps(2, { cx: cxAt(0.2), px, viewW: W }), -1, 'a stale slide to the other side is dropped');
  assert.equal(Object.is(bubbleShiftSteps(-1, { cx: cxAt(-3), px, viewW: W }), 0), true, 'plain 0, not -0');
  // never: the "?" bubble, a bubble wider than the screen, bad numbers
  assert.equal(bubbleShiftSteps(0, { cx: W - 5, px: 50, viewW: W, small: true }), 0);
  assert.equal(bubbleShiftSteps(0, { cx: 100, px: 380, viewW: W }), 0);
  assert.equal(bubbleShiftSteps(0, { cx: NaN, px, viewW: W }), 0);
  assert.equal(bubbleShiftSteps(0, {}), 0);
});

test('bubble edge: the sprite slides, its tail stays on Sage, and a press follows the drawn bubble', () => {
  const b = createGuideBubble({ scene: null, doc: null, mobile: true });
  const cam = new THREE.PerspectiveCamera(72, 390 / 844, 0.1, 1000);
  const at = { x: 0, y: 2.5, z: 0 };
  const aim = (yawDeg) => { // the camera 15 m from Sage, turned so she is yawDeg off centre (positive: to the right)
    const a = (yawDeg * Math.PI) / 180;
    cam.position.set(0, 2.5, 15); cam.lookAt(-Math.sin(a) * 15, 2.5, 15 - Math.cos(a) * 15); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    b.update(0.016, { ...at, camera: cam, viewW: 390, viewH: 844 });
    const v = new THREE.Vector3(at.x, b.object.position.y + b.object.scale.y / 2, at.z).project(cam);
    return [(v.x * 0.5 + 0.5) * 390, (-v.y * 0.5 + 0.5) * 844];
  };
  let [ax, ay] = aim(0);
  assert.equal(b.shift, 0);
  assert.equal(b.object.center.x, 0.5);
  assert.equal(b.hit(ax, ay, cam, 390, 844), true, 'centred: a press over Sage');
  [ax, ay] = aim(14.8);
  assert.ok(ax > 300, `Sage near the right edge (${ax.toFixed(0)})`);
  assert.ok(b.shift < 0 && b.shift >= -SHIFT_MAX_STEPS, `slid left: ${b.shift}`);
  assert.equal(b.object.center.x, 0.5 - b.shift / SHIFT_STEPS, 'the tail tip is the point that stays on Sage');
  const px = 125, mid = ax + (b.shift * px) / SHIFT_STEPS;
  assert.ok(mid + px / 2 <= 390 - EDGE_MARGIN_PX + 0.5, `right edge ${(mid + px / 2).toFixed(1)}`);
  assert.equal(b.hit(mid - px / 2 + 2, ay, cam, 390, 844), true, 'the drawn bubble\'s left end takes the press');
  assert.equal(b.hit(ax + px / 2 + 2, ay, cam, 390, 844), false, 'where the unmoved bubble would have ended does not');
  aim(-14.8);
  assert.ok(b.shift > 0, 'slid right at the left edge');
  b.setSmall(true);
  assert.equal(b.shift, 0);
  assert.equal(b.object.center.x, 0.5);
  aim(14.8);
  assert.equal(b.shift, 0, 'the "?" bubble does not slide');
  b.dispose();
});

test('reply frames count only while the page is signed in', () => {
  assert.equal(signedIn({ auth: { account: { pid: 'p' } } }), true);
  assert.equal(signedIn({ auth: { account: null } }), false);
  assert.equal(signedIn({ account: { pid: 'p' } }), true);
  assert.equal(signedIn(null), false);
});

test('Enter pill: pulses until the input is focused, the pill clicked or the panel opens for any reason', () => {
  const run = (stored) => {
    const shows = [], writes = [];
    let flag = stored;
    const p = createPillPulse({ seen: () => flag, store: () => { flag = true; writes.push(1); }, show: (v) => shows.push(v) });
    return { p, shows, writes };
  };
  // a visitor: no input; the panel opens (Enter, the pill, anything) -> stops and remembers
  let t = run(false);
  t.p.start();
  assert.deepEqual(t.shows, [true]);
  t.p.open(false); t.p.open(false);
  assert.equal(t.p.pulsing, true);
  t.p.open(true);
  assert.equal(t.p.pulsing, false);
  assert.deepEqual(t.shows, [true, false]);
  assert.equal(t.writes.length, 1);
  t.p.open(false); t.p.open(true); t.p.seen();
  assert.equal(t.writes.length, 1, 'once');
  // a click on the pill (or the input's focus)
  t = run(false); t.p.start(); t.p.seen();
  assert.deepEqual(t.shows, [true, false]); assert.equal(t.writes.length, 1);
  // a chat that is open from the start (a desktop chat without the box) is not "opened": no flag stored
  t = run(false); t.p.start(); t.p.open(true); t.p.open(true);
  assert.equal(t.p.pulsing, true); assert.equal(t.writes.length, 0);
  // seen before: no pulse
  t = run(true); t.p.start();
  assert.deepEqual(t.shows, [false]); assert.equal(t.p.pulsing, false);
});
