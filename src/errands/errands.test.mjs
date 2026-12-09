// Tests for the professor errands client (docs/designs/professor-errands.md): the page switch, the network client's
// state machine and marker priorities, the conversation builder, the Bag's quest items, and the Quad Hub switch data.
// Pure node --test: no DOM, no browser; THREE is only used headless for the markers' geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PROF_ERRANDS_BUILD_ON, errandsOn } from './switch.js';
import { createErrandClient, errandErrorText, normalizeErrandState } from './client.js';
import { conversationFor } from './dialog.js';
import { createErrandMarkers } from './markers.js';
import { itemInfo } from '../econ/model.js';
import { errorText } from '../econ/errors.js';
import { TalkableManager } from '../npc/talkables.js';
import { installHubTalk } from '../quadhub/talk.js';
import { itemById } from '../../shared/econ.js';
import { departmentById, COURSES } from '../../shared/academics.js';
import {
  PROF_CAMPUS_SPOTS, PROF_IDS, ERRAND_FIND_NAMES, dailyErrandsFor, errandById, isProfessorId, profSpotById,
} from '../../shared/prof-errands.js';
import { isErrandItem, errandItemById } from '../../shared/econ-errands.js';
import {
  HUB_STALLS, HUB_PEOPLE, HUB_STRINGS, HUB_FREE_SPOTS, quadStalls, quadPeople, quadStrings, hubSpots, isHubLocalId,
} from '../../shared/quad-hub.js';

const q = (s) => new URLSearchParams(s);
const DAY = '2026-01-15';
const QUAD_RING = [[104.8, 440.07], [134.56, 582.8], [174.95, 574.45], [145.2, 431.72]];

// ---- fakes -------------------------------------------------------------------------------------------------------
function fakeNet() {
  const handlers = new Map();
  const sent = [];
  return {
    state: 'online',
    sent,
    auth: {},
    on(ev, fn) { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(fn); return () => handlers.get(ev)?.delete(fn); },
    emit(ev, arg) { if (ev === 'state') this.state = arg; for (const fn of [...(handlers.get(ev) || [])]) fn(arg); },
    sendExt(obj) { sent.push(obj); return true; },
  };
}

function fakeClient(state, overrides = {}) {
  return {
    state,
    markerStateFor: overrides.markerStateFor || (() => 'done'),
    readyHandinsFor: overrides.readyHandinsFor || (() => []),
    activeFrom: overrides.activeFrom || (() => null),
    availableOffersFor: overrides.availableOffersFor || (() => []),
    accept: overrides.accept || (async () => ({ ok: true })),
    handin: overrides.handin || (async () => ({ ok: true, xp: 50, silver: 5 })),
    abandon: overrides.abandon || (async () => ({ ok: true })),
  };
}

function dialogEnv(client, extra = {}) {
  const pins = [];
  return {
    pins,
    env: {
      api: { questGuide: { setPin: (p) => { pins.push(p); return p; } } },
      client,
      guideDept: () => true,
      declaredDept: () => null,
      ...extra,
    },
  };
}

const labels = (page) => (page?.choices || []).map((c) => c.label);
async function runChoice(page, labelPrefix) {
  const c = (page?.choices || []).find((x) => typeof x.label === 'string' && x.label.startsWith(labelPrefix));
  assert.ok(c, `choice starting with ${labelPrefix} in [${labels(page).join(' | ')}]`);
  return c.run ? await c.run() : null;
}

function stateFrame(over = {}) {
  return {
    t: 'errand_state', who: 'student', day: DAY, paidToday: 0, paidCap: 3,
    offers: { 'hub-prof-eng': dailyErrandsFor('hub-prof-eng', DAY), 'hub-prof-life': dailyErrandsFor('hub-prof-life', DAY) },
    active: [], doneToday: [], ...over,
  };
}

// ---- 1. the page switch -------------------------------------------------------------------------------------------
test('errandsOn: build off, build on, ?errands=0, ?hub=0', () => {
  assert.equal(PROF_ERRANDS_BUILD_ON, false, 'node has no build environment: the build switch reads as off');
  assert.equal(errandsOn(q('')), false);
  assert.equal(errandsOn(q('errands=1')), false);
  for (const s of ['', 'play', 'errands=1', 'errands=on', 'errands=2']) assert.equal(errandsOn(q(s), true), true, s);
  for (const s of ['errands=0', 'errands=off', 'errands=false', 'errands=OFF']) assert.equal(errandsOn(q(s), true), false, s);
  for (const s of ['hub=0', 'hub=off', 'hub=false']) assert.equal(errandsOn(q(s), true), false, s);
  assert.equal(errandsOn(null, true), true);
  assert.equal(errandsOn({}, true), true);
  assert.equal(errandsOn(undefined, false), false);
});

// ---- 2. the network client ----------------------------------------------------------------------------------------
test('client: hello on connect, state frame applied, result resolves the accept promise and toasts', async () => {
  const net = fakeNet();
  const toasts = [];
  const client = createErrandClient({ net, toast: (t) => toasts.push(String(t)) });
  assert.deepEqual(net.sent.map((m) => m.t), ['errand_hello'], 'one hello as the socket is already online');

  net.emit('message', stateFrame());
  assert.equal(client.state.who, 'student');
  assert.equal(client.state.day, DAY);
  assert.equal(client.state.online, true);
  assert.equal(client.state.offers['hub-prof-eng'].length, 3);
  assert.ok(client.state.offers['hub-prof-eng'].every((o) => Number.isInteger(o.slot)));

  const offer = client.state.offers['hub-prof-eng'][0];
  const p = client.accept('hub-prof-eng', offer);
  const acceptFrame = net.sent.find((m) => m.t === 'errand_accept');
  assert.ok(acceptFrame, 'errand_accept went out');
  assert.equal(acceptFrame.profId, 'hub-prof-eng');
  assert.equal(acceptFrame.slot, offer.slot);
  assert.equal(acceptFrame.day, DAY);
  assert.equal(acceptFrame.errandId, offer.id);
  assert.match(acceptFrame.req, /^[A-Za-z0-9_-]{8,28}$/);

  // a rewarded result is a hand-in (the server stamps act on every errand_result); only handins toast "Errand complete!"
  net.emit('message', { t: 'errand_result', req: acceptFrame.req, ok: true, act: 'handin', xp: 40, silver: 5, bookKind: `book.${COURSES[0].id}` });
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.xp, 40);
  assert.ok(toasts.some((t) => t.includes('+40 XP') && t.includes('+5 WB') && t.includes('Skill Book')), toasts.join(' | '));

  net.emit('message', { t: 'errand_event', kind: 'arrived', giverId: 'hub-prof-eng', errandId: offer.id, place: 'Mackay Mines' });
  assert.ok(toasts.some((t) => t.includes('Reached Mackay Mines') && t.includes('Prof. Ada')), toasts.join(' | '));

  // an error result toasts the friendly code text
  const p2 = client.abandon('hub-prof-eng');
  const abFrame = net.sent.find((m) => m.t === 'errand_abandon');
  net.emit('message', { t: 'errand_result', req: abFrame.req, ok: false, code: 'max_active' });
  const res2 = await p2;
  assert.equal(res2.ok, false);
  assert.ok(toasts.some((t) => t.includes('3 active errands')), toasts.join(' | '));
  client.dispose();
});

test('client: errand_cfg on:false and err disabled stop every errand_* frame (zero retries)', () => {
  const net = fakeNet();
  const client = createErrandClient({ net, toast: () => {} });
  // the real link.js turns { t: 'err', ... } into an 'err' EVENT (never a 'message' frame)
  net.emit('err', { code: 'disabled', m: 'errand_hello' });
  assert.equal(client.disabled, true);
  assert.equal(client.state.online, false);
  assert.equal(client.state.disabled, true);
  const before = net.sent.filter((m) => String(m.t).startsWith('errand_')).length;
  assert.equal(client.hello(), false);
  const p = client.accept('hub-prof-eng', { id: 'eng-dp-noor', slot: 0 });
  assert.equal(net.sent.filter((m) => String(m.t).startsWith('errand_')).length, before, 'no frame after disabled');
  return p.then((res) => {
    assert.equal(res.ok, false);
    client.dispose();
  });
});

test('client: errand_cfg { on: false } also disables, and a timeout settles the promise', async () => {
  const net = fakeNet();
  let tick = null;
  const client = createErrandClient({ net, toast: () => {}, setTimer: (fn) => { tick = fn; return 1; }, clearTimer: () => {} });
  net.emit('message', { t: 'errand_cfg', on: false, v: 1, now: Date.now(), day: DAY });
  assert.equal(client.disabled, true);

  const net2 = fakeNet();
  const toasts = [];
  let tick2 = null;
  const c2 = createErrandClient({ net: net2, toast: (t) => toasts.push(String(t)), setTimer: (fn) => { tick2 = fn; return 2; }, clearTimer: () => {} });
  net2.emit('message', stateFrame());
  const offer = c2.state.offers['hub-prof-eng'][0];
  const p = c2.accept('hub-prof-eng', offer);
  assert.ok(net2.sent.some((m) => m.t === 'errand_accept'));
  assert.ok(tick2, 'a timeout guard is armed');
  tick2(); // the guard fires
  const res = await p;
  assert.deepEqual([res.ok, res.code], [false, 'timeout']);
  c2.dispose();
  client.dispose();
});

test('client: reconnect and auth change say hello again; socket close settles pending as offline', async () => {
  const net = fakeNet();
  const client = createErrandClient({ net, toast: () => {} });
  net.emit('state', 'offline');
  net.emit('state', 'online');
  assert.equal(net.sent.filter((m) => m.t === 'errand_hello').length, 2, 'hello again on the new socket');
  net.emit('message', stateFrame());
  const offer = client.state.offers['hub-prof-eng'][0];
  const p = client.accept('hub-prof-eng', offer);
  net.emit('auth', { state: 'signed_in', account: { pid: 'x' } });
  const res = await p;
  assert.deepEqual([res.ok, res.code], [false, 'offline']);
  assert.ok(net.sent.filter((m) => m.t === 'errand_hello').length >= 3, 'hello again after the auth change');
  client.dispose();
});

test('client: normalizeErrandState drops junk and keeps the known shape', () => {
  const s = normalizeErrandState({
    who: 'student', day: DAY, paidToday: 1, paidCap: 3,
    offers: { 'hub-prof-eng': [...dailyErrandsFor('hub-prof-eng', DAY), { id: 'nope', slot: 9 }, { id: 'eng-dp-noor' }], 'not-a-prof': [{ id: 'eng-dp-noor', slot: 0 }] },
    active: [
      { errandId: 'eng-dp-noor', giverId: 'hub-prof-eng', profId: 'hub-prof-life', kind: 'deliver_prof', targetProfId: 'hub-prof-life', ready: true, arrived: true, xp: 50, distanceM: 994, junk: 1 },
      { errandId: 'x', giverId: 'nope' },
    ],
    doneToday: [{ profId: 'hub-prof-eng', slot: 0, errandId: 'eng-dp-noor' }, { profId: 'nope' }],
    extra: 'dropped',
  });
  assert.equal(s.offers['hub-prof-eng'].length, 3, 'the bad offers are dropped');
  assert.equal(s.offers['not-a-prof'], undefined);
  assert.equal(s.active.length, 1);
  assert.equal(s.active[0].ready, true);
  assert.equal(s.active[0].junk, undefined);
  assert.equal(s.doneToday.length, 1);
  assert.equal(s.who, 'student');
  assert.equal(normalizeErrandState({ who: 'weird' }).who, 'closed');
});

test('client: normalizeErrandState accepts the real server offer shape { errandId, slot, ... }', () => {
  // server/errands/index.js offerOut sends { errandId: o.id, slot, kind, title, ... } — not { id }
  const daily = dailyErrandsFor('hub-prof-eng', DAY);
  const serverOffers = daily.map((o) => ({
    errandId: o.id, slot: o.slot, kind: o.kind, title: o.title, destLabel: o.destLabel, xp: o.xp, distanceM: o.distanceM, done: false,
  }));
  const s = normalizeErrandState({ who: 'student', day: DAY, paidToday: 0, paidCap: 3, offers: { 'hub-prof-eng': serverOffers }, active: [], doneToday: [] });
  assert.equal(s.offers['hub-prof-eng'].length, 3, 'server-shaped offers normalize, not just { id } ones');
  assert.ok(s.offers['hub-prof-eng'].every((o) => o.id && Number.isInteger(o.slot) && o.title));
  assert.equal(s.offers['hub-prof-eng'][0].id, daily[0].id);
  assert.equal(s.offers['hub-prof-eng'][0].slot, daily[0].slot);
  // an unknown errandId is still dropped
  const s2 = normalizeErrandState({ who: 'student', day: DAY, offers: { 'hub-prof-eng': [{ errandId: 'nope', slot: 0 }] } });
  assert.equal(s2.offers['hub-prof-eng'], undefined);
});

test('client: accept/abandon results never toast "Errand complete!" — only handin does', async () => {
  const net = fakeNet();
  const toasts = [];
  const client = createErrandClient({ net, toast: (t) => toasts.push(String(t)) });
  net.emit('message', stateFrame());
  const offer = client.state.offers['hub-prof-eng'][0];

  // accept with a parcel -> the accepted toast, never a completion toast
  const pA = client.accept('hub-prof-eng', offer);
  const aFrame = net.sent.find((m) => m.t === 'errand_accept');
  net.emit('message', { t: 'errand_result', req: aFrame.req, ok: true, act: 'accept', errandId: offer.id, giverId: 'hub-prof-eng', itemKind: offer.itemKind || 'quest.errand.midterms-noor' });
  assert.equal((await pA).ok, true);
  assert.ok(toasts.some((t) => t.includes('Errand accepted') && t.includes('Bag')), toasts.join(' | '));
  assert.ok(!toasts.some((t) => t.includes('Errand complete')), toasts.join(' | '));

  // abandon -> silent on success
  const pB = client.abandon('hub-prof-eng');
  const bFrame = net.sent.find((m) => m.t === 'errand_abandon');
  net.emit('message', { t: 'errand_result', req: bFrame.req, ok: true, act: 'abandon' });
  assert.equal((await pB).ok, true);
  assert.ok(!toasts.some((t) => t.includes('Errand complete')), toasts.join(' | '));

  // handin -> exactly one "Errand complete!" toast, with the rewards
  const pH = client.handin('hub-prof-eng', { errandId: offer.id, giverId: 'hub-prof-eng' });
  const hFrame = net.sent.find((m) => m.t === 'errand_handin');
  net.emit('message', { t: 'errand_result', req: hFrame.req, ok: true, act: 'handin', xp: 40, silver: 5 });
  assert.equal((await pH).ok, true);
  const completes = toasts.filter((t) => t.includes('Errand complete'));
  assert.equal(completes.length, 1, `exactly one completion toast (the handin): ${toasts.join(' | ')}`);
  assert.ok(completes[0].includes('+40 XP') && completes[0].includes('+5 WB'), completes[0]);
  client.dispose();
});

test('client: errandErrorText has friendly text for the real server refusal codes', () => {
  const generic = 'Something went wrong — try again in a moment.';
  for (const code of ['must_walk', 'already_done', 'prof_busy', 'wrong_prof', 'missing_item', 'retired', 'rate']) {
    const t = errandErrorText(code);
    assert.ok(typeof t === 'string' && t.length > 0 && t !== generic, `${code} must not fall back to the generic text: got "${t}"`);
  }
  assert.ok(errandErrorText('must_walk').includes('broom'), errandErrorText('must_walk'));
  assert.ok(errandErrorText('missing_item').includes('Bag'), errandErrorText('missing_item'));
  assert.equal(errandErrorText('no-such-code'), generic, 'unknown codes still get the generic text');
});

// ---- 2b. blocking-review regressions ---------------------------------------------------------------------------------
// 1. the link's 'err' event (not a 'message' frame) with m 'errand_*' and code 'disabled' disables the client for good
test('regression: net.emit(err, { code: disabled, m: errand_hello }) disables and stops every future errand_* frame', async () => {
  const net = fakeNet();
  const toasts = [];
  const client = createErrandClient({ net, toast: (t) => toasts.push(String(t)) });
  assert.equal(client.disabled, false);
  assert.equal(net.sent.filter((m) => m.t === 'errand_hello').length, 1, 'the connect hello');
  net.emit('err', { code: 'disabled', m: 'errand_hello' }); // src/net/link.js case 'err' emits 'err', never 'message'
  assert.equal(client.disabled, true);
  assert.equal(client.state.disabled, true);
  assert.equal(client.state.online, false);
  const before = net.sent.filter((m) => String(m.t).startsWith('errand_')).length;
  assert.equal(client.hello(), false, 'no hello once disabled');
  const p = client.accept('hub-prof-eng', { id: 'eng-dp-noor', slot: 0 });
  net.emit('state', 'offline');
  net.emit('state', 'online'); // even a reconnect sends nothing once disabled
  assert.equal(net.sent.filter((m) => String(m.t).startsWith('errand_')).length, before, 'zero errand_* frames after disabled');
  const res = await p;
  assert.equal(res.ok, false);
  client.dispose();

  // a non-disabled errand_* err toasts its code; a non-errand err is ignored entirely
  const net2 = fakeNet();
  const t2 = [];
  const c2 = createErrandClient({ net: net2, toast: (t) => t2.push(String(t)) });
  net2.emit('err', { code: 'max_active', m: 'errand_accept' });
  assert.equal(c2.disabled, false, 'a refusal code does not disable');
  assert.ok(t2.some((t) => t.includes('3 active errands')), t2.join(' | '));
  net2.emit('err', { code: 'disabled', m: 'chat_say' });
  assert.equal(c2.disabled, false, 'only errand_* m matters');
  net2.emit('err', null);
  net2.emit('err', { code: 'disabled' });
  assert.equal(c2.disabled, false);
  c2.dispose();
});

// 2. an active deliver_prof with ready:true is a hand-in at the TARGET professor, but still listed at its giver
test('regression: ready deliver_prof still shows "Active errand" at the giving professor (recipient text, pin, abandon)', async () => {
  const net = fakeNet();
  const client = createErrandClient({ net, toast: () => {} });
  const dp = errandById('eng-dp-noor');
  net.emit('message', stateFrame({
    active: [{
      errandId: 'eng-dp-noor', giverId: 'hub-prof-eng', profId: 'hub-prof-eng', kind: 'deliver_prof',
      targetProfId: 'hub-prof-life', ready: true, arrived: false, title: dp.title, destLabel: dp.destLabel,
      destX: dp.destX, destZ: dp.destZ, distanceM: dp.distanceM, xp: dp.xp, itemKind: dp.itemKind,
    }],
  }));
  assert.deepEqual(client.readyHandinsFor('hub-prof-eng').map((a) => a.errandId), [], 'a ready deliver_prof is a hand-in at the target, not at the giver');
  assert.deepEqual(client.readyHandinsFor('hub-prof-life').map((a) => a.errandId), ['eng-dp-noor']);
  const { env, pins } = dialogEnv(client);
  const page = conversationFor('hub-prof-eng', env).page;
  const label = labels(page).find((l) => l.startsWith('Active errand:'));
  assert.ok(label, `the active errand is listed at the giver: ${labels(page).join(' | ')}`);
  const choice = page.choices.find((c) => c.label === label);
  assert.equal(choice.sub, 'Deliver parcel');
  const ap = await choice.run();
  assert.ok(ap.text.includes(dp.destLabel), `the status names the recipient: ${ap.text}`);
  assert.ok(ap.text.includes('on foot'), ap.text);
  assert.ok(labels(ap).includes('Show me the way'), labels(ap).join(' | '));
  assert.ok(labels(ap).includes('Abandon errand'));
  const pinned = await runChoice(ap, 'Show me the way');
  assert.equal(pinned, null, 'pin closes the box');
  assert.equal(pins.length, 1);
  assert.equal(pins[0].x, dp.destX);
  assert.equal(pins[0].z, dp.destZ);
  client.dispose();
});

// 3. got/bag/hunt with an active bring errand schedule ONE throttled errand_hello; without a bring, none
test('regression: hunt events trigger a throttled errand_hello only while a bring errand is active', () => {
  const net = fakeNet();
  const timers = [];
  const setTimer = (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; };
  const clearTimer = (t) => { if (t) t.cleared = true; };
  const client = createErrandClient({ net, toast: () => {}, setTimer, clearTimer });
  const bring = dailyErrandsFor('hub-prof-eng', DAY).find((o) => o.kind === 'bring');
  assert.ok(bring, 'the daily set has a bring errand');
  net.emit('message', stateFrame({
    active: [{
      errandId: bring.id, giverId: 'hub-prof-eng', profId: 'hub-prof-eng', kind: 'bring', ready: false,
      findKind: bring.findKind, findNeed: bring.findNeed, findHave: 0, xp: bring.xp, title: bring.title,
    }],
  }));
  const hellos = () => net.sent.filter((m) => m.t === 'errand_hello').length;
  const h0 = hellos();
  net.emit('got', { k: 'f1', kind: bring.findKind, x: 1, y: 2, z: 3 });
  net.emit('bag', { finds: 1 });
  net.emit('hunt', { on: true });
  assert.equal(timers.length, 1, 'three hunt events schedule one throttled hello');
  assert.equal(timers[0].ms, 500);
  assert.equal(hellos(), h0, 'nothing goes out before the timer fires');
  timers[0].fn();
  assert.equal(hellos(), h0 + 1, 'one errand_hello asks for the authoritative refreshed state');

  // no bring active: hunt events schedule nothing
  net.emit('message', stateFrame({ active: [] }));
  net.emit('got', { k: 'f2' });
  net.emit('bag', {});
  assert.equal(timers.length, 1, 'no timer without an active bring errand');

  // a pending hello is dropped on socket close (and on dispose)
  net.emit('message', stateFrame({
    active: [{ errandId: bring.id, giverId: 'hub-prof-eng', kind: 'bring', ready: false }],
  }));
  net.emit('got', { k: 'f3' });
  assert.equal(timers.length, 2);
  net.emit('state', 'offline');
  assert.equal(timers[1].cleared, true, 'socket close clears the pending hello');
  net.emit('state', 'online');
  net.emit('got', { k: 'f4' });
  assert.equal(timers.length, 3, 'scheduling works again on the new socket');
  client.dispose();
  assert.equal(timers[2].cleared, true, 'dispose clears the pending hello');
});

// 4. a retired active errand (kind/title null, unknown id) survives normalization and offers an abandon-only page
test('regression: retired active errand kept as kind retired, listed with Abandon and no Show me the way', async () => {
  const retiredRow = { errandId: 'removed-in-a-later-release', giverId: 'hub-prof-eng', profId: 'hub-prof-eng', kind: null, title: null, ready: true, itemKind: 'quest.errand.midterms-noor' };
  const s = normalizeErrandState({ who: 'student', day: DAY, paidToday: 0, paidCap: 3, active: [retiredRow], offers: {}, doneToday: [] });
  assert.equal(s.active.length, 1, 'the retired row is kept, not dropped');
  assert.equal(s.active[0].kind, 'retired');
  assert.equal(s.active[0].ready, false, 'a retired errand is never ready');
  assert.equal(s.active[0].title, 'Retired errand');
  assert.equal(s.active[0].itemKind, 'quest.errand.midterms-noor');

  const net = fakeNet();
  const client = createErrandClient({ net, toast: () => {} });
  net.emit('message', stateFrame({ active: [retiredRow] }));
  assert.equal(client.state.active[0]?.kind, 'retired');
  const { env } = dialogEnv(client);
  const page = conversationFor('hub-prof-eng', env).page;
  const label = labels(page).find((l) => l.startsWith('Active errand:'));
  assert.ok(label, `the retired active errand is listed: ${labels(page).join(' | ')}`);
  const choice = page.choices.find((c) => c.label === label);
  assert.equal(choice.sub, 'Retired — abandon');
  const ap = await choice.run();
  assert.ok(/no longer offered/i.test(ap.text), ap.text);
  assert.ok(ap.text.includes('abandon'), ap.text);
  assert.deepEqual(labels(ap).sort(), ['Abandon errand', 'Back', 'Goodbye'].sort(), labels(ap).join(' | '));
  assert.ok(!labels(ap).includes('Show me the way'), 'no pin for a retired errand');
  const ac = ap.choices.find((c) => c.label === 'Abandon errand');
  const p = ac.run();
  const abFrame = net.sent.find((m) => m.t === 'errand_abandon');
  assert.ok(abFrame, 'the abandon frame goes out');
  net.emit('message', { t: 'errand_result', req: abFrame.req, ok: true, act: 'abandon' });
  const abPage = await p;
  assert.ok(abPage.text.includes('Errand abandoned') && abPage.text.includes('parcel'), `it carried a parcel: ${abPage.text}`);
  client.dispose();
});

// abandon text mentions the parcel only when the errand carries one (check/bring have no quest item)
test('regression: check/bring abandons say "Errand abandoned." without mentioning a parcel', async () => {
  const check = errandById('eng-ck-mines');
  assert.equal(check.kind, 'check');
  assert.equal(check.itemKind, null);
  const active = { errandId: 'eng-ck-mines', giverId: 'hub-prof-eng', kind: 'check', ready: false, title: check.title, destLabel: check.destLabel, destX: check.destX, destZ: check.destZ, distanceM: check.distanceM, xp: check.xp };
  const client = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 0, paidCap: 3, active: [active], offers: {}, doneToday: [] }, {
    activeFrom: () => active,
    abandon: async () => ({ ok: true }),
  });
  const { env } = dialogEnv(client);
  const page = conversationFor('hub-prof-eng', env).page;
  const ap = await runChoice(page, 'Active errand:');
  assert.ok(labels(ap).includes('Show me the way'), 'a check errand still pins its destination');
  const ab = await runChoice(ap, 'Abandon errand');
  assert.ok(ab.text.includes('Errand abandoned.'), ab.text);
  assert.ok(!ab.text.includes('parcel'), `a check errand carries no parcel: ${ab.text}`);
});

// ---- 3. markerStateFor priorities ---------------------------------------------------------------------------------
test('markerStateFor: ready > available > progress > done (capped / visitor / offline)', () => {
  const net = fakeNet();
  const client = createErrandClient({ net, toast: () => {} });
  net.emit('message', stateFrame());
  // nothing active: offers exist, student, online -> available
  assert.equal(client.markerStateFor('hub-prof-eng'), 'available');
  assert.equal(client.markerStateFor('hub-prof-sci'), 'done', 'no offers were sent for sci');

  // active not-ready from eng -> progress
  net.emit('message', stateFrame({
    active: [{ errandId: 'eng-dp-noor', giverId: 'hub-prof-eng', profId: 'hub-prof-eng', kind: 'deliver_prof', targetProfId: 'hub-prof-life', ready: false, distanceM: 994, xp: 50 }],
  }));
  assert.equal(client.markerStateFor('hub-prof-eng'), 'progress');
  assert.equal(client.markerStateFor('hub-prof-life'), 'available', 'life still has its own offers');

  // the same errand ready: the TARGET professor gets ready, the giver reads done (its own is ready, not in progress)
  net.emit('message', stateFrame({
    active: [{ errandId: 'eng-dp-noor', giverId: 'hub-prof-eng', profId: 'hub-prof-life', kind: 'deliver_prof', targetProfId: 'hub-prof-life', ready: true, distanceM: 994, xp: 50 }],
  }));
  assert.equal(client.markerStateFor('hub-prof-life'), 'ready');
  assert.equal(client.markerStateFor('hub-prof-eng'), 'done');
  assert.deepEqual(client.readyHandinsFor('hub-prof-life').map((a) => a.errandId), ['eng-dp-noor']);

  // own deliver_place ready -> ready at the giver
  net.emit('message', stateFrame({
    active: [{ errandId: 'eng-dl-laxalt', giverId: 'hub-prof-eng', kind: 'deliver_place', ready: true, arrived: true, destLabel: 'Paul Laxalt Mineral Engineering' }],
  }));
  assert.equal(client.markerStateFor('hub-prof-eng'), 'ready');
  assert.equal(client.activeFrom('hub-prof-eng').errandId, 'eng-dl-laxalt');

  // 3 active elsewhere -> no available anywhere, done
  net.emit('message', stateFrame({
    active: [
      { errandId: 'eng-dp-noor', giverId: 'hub-prof-sci', kind: 'deliver_prof', targetProfId: 'hub-prof-life', ready: false },
      { errandId: 'sci-dp-whit', giverId: 'hub-prof-biz', kind: 'deliver_prof', targetProfId: 'hub-prof-arts', ready: false },
      { errandId: 'arts-dp-ada', giverId: 'hub-prof-arts', kind: 'deliver_prof', targetProfId: 'hub-prof-eng', ready: false },
    ],
  }));
  assert.equal(client.markerStateFor('hub-prof-eng'), 'done', 'capped at 3 active: no ! even with offers');
  assert.equal(client.markerStateFor('hub-prof-sci'), 'progress');

  // visitor -> done everywhere, but the active errand can still be abandoned
  net.emit('message', stateFrame({
    who: 'visitor',
    active: [{ errandId: 'eng-dp-noor', giverId: 'hub-prof-eng', kind: 'deliver_prof', targetProfId: 'hub-prof-life', ready: false }],
  }));
  assert.equal(client.markerStateFor('hub-prof-eng'), 'progress', 'a visitor still sees their own errand in progress');
  assert.equal(client.markerStateFor('hub-prof-life'), 'done');

  // offline -> done
  net.emit('state', 'offline');
  assert.equal(client.state.online, false);
  assert.equal(client.markerStateFor('hub-prof-eng'), 'done');
  client.dispose();
});

test('availableOffersFor excludes doneToday slots', () => {
  const net = fakeNet();
  const client = createErrandClient({ net, toast: () => {} });
  const offers = dailyErrandsFor('hub-prof-eng', DAY);
  net.emit('message', stateFrame({ offers: { 'hub-prof-eng': offers } }));
  assert.equal(client.availableOffersFor('hub-prof-eng').length, 3);
  net.emit('message', stateFrame({
    offers: { 'hub-prof-eng': offers },
    doneToday: [{ profId: 'hub-prof-eng', slot: offers[0].slot, errandId: offers[0].id }],
  }));
  assert.equal(client.availableOffersFor('hub-prof-eng').length, 2);
  assert.ok(client.availableOffersFor('hub-prof-eng').every((o) => o.id !== offers[0].id));
  client.dispose();
});

// ---- 4. the conversation builder ----------------------------------------------------------------------------------
test('dialog: multi hand-in lists every ready errand first, with reward summary on hand-in', async () => {
  const handins = [
    { errandId: 'eng-dp-noor', giverId: 'hub-prof-sci', kind: 'deliver_prof', targetProfId: 'hub-prof-eng', ready: true, title: 'Water samples for Prof. Noor', xp: 50, distanceM: 700 },
    { errandId: 'biz-dp-ada', giverId: 'hub-prof-biz', kind: 'deliver_prof', targetProfId: 'hub-prof-eng', ready: true, title: 'Grant ledger for Prof. Ada', xp: 40, distanceM: 300 },
    { errandId: 'eng-dl-laxalt', giverId: 'hub-prof-eng', kind: 'deliver_place', ready: true, title: 'Sensor log to Mineral Engineering', xp: 30, distanceM: 120 },
  ];
  const bookKind = `book.${COURSES[0].id}`;
  let handinCalls = 0;
  const client = fakeClient({ online: true, disabled: false, who: 'student', day: DAY, paidToday: 0, paidCap: 3, active: handins, offers: {}, doneToday: [] }, {
    readyHandinsFor: () => handins,
    activeFrom: () => handins[2],
    handin: async () => { handinCalls++; return { ok: true, xp: 50, silver: 5, bookKind, bookPending: false }; },
  });
  const { env } = dialogEnv(client);
  const conv = conversationFor('hub-prof-eng', env);
  assert.ok(conv && conv.id === 'hub-prof-eng' && conv.at);
  assert.equal(conv.name, 'Prof. Ada');
  const page = conv.page;
  const firstThree = labels(page).slice(0, 3);
  assert.ok(firstThree.every((l) => l.startsWith('Hand in:')), firstThree.join(' | '));
  assert.equal(firstThree.length, 3, 'all three ready hand-ins are listed');
  assert.ok(labels(page).some((l) => l.startsWith('Lessons:')), 'Lessons preserved');
  assert.ok(labels(page).some((l) => l === 'Talk') && labels(page).includes('Goodbye'));

  const handinPage = await runChoice(page, 'Hand in: Water samples');
  assert.equal(handinCalls, 1);
  assert.ok(handinPage.text.includes('+50 XP') && handinPage.text.includes('+5 WB') && handinPage.text.includes('Skill Book'), handinPage.text);
  client.state.paidToday = 3; // daily cap claimed
});

test('dialog: active errand page has Show me the way (pins) and Abandon; offers page has Accept, route and reward', async () => {
  const active = { errandId: 'eng-dl-laxalt', giverId: 'hub-prof-eng', kind: 'deliver_place', ready: false, arrived: false, title: 'Sensor log to Mineral Engineering', destLabel: 'Paul Laxalt Mineral Engineering', destX: 181.9, destZ: 457.5, distanceM: 120, xp: 30, itemKind: 'quest.errand.mineral-drive', prompt: 'Bring this sensor log to the entrance.' };
  const offer = dailyErrandsFor('hub-prof-eng', DAY)[0];
  let abandoned = 0, accepted = 0;
  const client = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 1, paidCap: 3, active: [active], offers: { 'hub-prof-eng': [offer] }, doneToday: [] }, {
    activeFrom: () => active,
    availableOffersFor: () => [], // an active from this prof hides the offers (section 3 requires none active)
    abandon: async () => { abandoned++; return { ok: true }; },
    accept: async () => { accepted++; return { ok: true }; },
  });
  const { env, pins } = dialogEnv(client);
  let conv = conversationFor('hub-prof-eng', env);
  let page = conv.page;
  assert.ok(!labels(page).some((l) => l.startsWith('Errand:')), 'no offers while an errand from this prof is active');

  const activePage = await runChoice(page, 'Active errand: Sensor log');
  assert.ok(activePage.text.includes('Paul Laxalt Mineral Engineering'));
  assert.ok(activePage.card.rows.some((r) => r[0] === 'Route' && r[1].includes('120 m')));
  assert.ok(activePage.card.rows.some((r) => r[0] === 'Quest item' && r[1].includes('Sensor Log')));
  const afterPin = await runChoice(activePage, 'Show me the way');
  assert.equal(afterPin, null, 'a successful pin closes the box');
  assert.equal(pins.length, 1);
  assert.equal(pins[0].x, 181.9);
  const afterAbandon = await runChoice(activePage, 'Abandon errand');
  assert.equal(abandoned, 1);
  assert.ok(afterAbandon.text.includes('abandoned'));

  // now no active: the offer appears with route/distance/reward and Accept
  const client2 = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 1, paidCap: 3, active: [], offers: { 'hub-prof-eng': [offer] }, doneToday: [] }, {
    availableOffersFor: () => [offer],
    accept: async () => { accepted++; return { ok: true }; },
  });
  const d2 = dialogEnv(client2);
  conv = conversationFor('hub-prof-eng', d2.env);
  page = conv.page;
  const offerChoice = labels(page).find((l) => l.startsWith('Errand:'));
  assert.ok(offerChoice && offerChoice.includes(`${offer.distanceM} m`), offerChoice);
  const offerPage = await runChoice(page, 'Errand:');
  assert.ok(offerPage.text.includes(offer.prompt));
  assert.ok(offerPage.card.rows.some((r) => r[0] === 'Reward' && r[1].includes(`+${offer.xp} XP`) && r[1].includes('WB') && r[1].includes('25%')), JSON.stringify(offerPage.card.rows));
  const acceptedPage = await runChoice(offerPage, 'Accept errand');
  assert.equal(accepted, 1);
  assert.ok(acceptedPage.text.includes('Accepted'));
  // stipend line in the greeting: 1 paid of 3
  assert.ok(page.text.includes('Daily Wolf Bucks bonus: 2/3 left today'), page.text);
});

test('dialog: a bring errand never shows "(0 m)" — root label tags the finds, pages show Hand in', async () => {
  const bring = dailyErrandsFor('hub-prof-eng', DAY).find((o) => o.kind === 'bring');
  assert.ok(bring && bring.distanceM === 0, 'slot 2 is the bring errand with distanceM 0');
  const client = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 0, paidCap: 3, active: [], offers: { 'hub-prof-eng': [bring] }, doneToday: [] }, {
    availableOffersFor: () => [bring],
  });
  const { env } = dialogEnv(client);
  const page = conversationFor('hub-prof-eng', env).page;
  const label = labels(page).find((l) => l.startsWith('Errand:'));
  assert.ok(label, `the bring offer is listed: ${labels(page).join(' | ')}`);
  assert.ok(!label.includes('(0 m)'), `no "(0 m)" on a bring offer label: ${label}`);
  assert.ok(label.includes(`(${bring.findNeed}× ${ERRAND_FIND_NAMES[bring.findKind]})`), label);

  const offerPage = await runChoice(page, 'Errand:');
  assert.equal(offerPage.card.rows.find((r) => r[0] === 'Route'), undefined, 'no Route row on a bring offer');
  assert.ok(offerPage.card.rows.some((r) => r[0] === 'Hand in' && r[1] === 'Prof. Ada'), JSON.stringify(offerPage.card.rows));
  assert.ok(offerPage.card.rows.some((r) => r[0] === 'Finds needed' && r[1].includes(`${bring.findNeed}×`)), 'Finds needed kept');
  assert.ok(offerPage.card.rows.some((r) => r[0] === 'Reward'), 'Reward kept');

  // the active bring errand page: Hand in instead of "Route: 0 m", Finds progress kept
  const active = { ...bring, giverId: 'hub-prof-eng', profId: 'hub-prof-eng', ready: false, findHave: 1 };
  const client2 = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 0, paidCap: 3, active: [active], offers: {}, doneToday: [] }, {
    activeFrom: () => active,
  });
  const d2 = dialogEnv(client2);
  const page2 = conversationFor('hub-prof-eng', d2.env).page;
  const activePage = await runChoice(page2, 'Active errand:');
  assert.ok(!JSON.stringify(activePage.card.rows).includes('0 m'), `no "0 m" on a bring active page: ${JSON.stringify(activePage.card.rows)}`);
  assert.equal(activePage.card.rows.find((r) => r[0] === 'Route'), undefined);
  assert.ok(activePage.card.rows.some((r) => r[0] === 'Hand in' && r[1] === 'Prof. Ada'), JSON.stringify(activePage.card.rows));
  assert.ok(activePage.card.rows.some((r) => r[0] === 'Finds' && r[1] === `1/${bring.findNeed} ${ERRAND_FIND_NAMES[bring.findKind]}`), JSON.stringify(activePage.card.rows));
  assert.ok(activePage.card.rows.some((r) => r[0] === 'Reward'), 'Reward kept');
});

test('dialog: 3-active cap note, visitor can abandon but not accept, offline fallback, all-done line', async () => {
  const offer = dailyErrandsFor('hub-prof-eng', DAY)[0];
  // cap: 3 active elsewhere
  const capped = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 3, paidCap: 3, active: [{}, {}, {}], offers: { 'hub-prof-eng': [offer] }, doneToday: [] }, {
    availableOffersFor: () => [offer],
  });
  let { env } = dialogEnv(capped);
  let page = conversationFor('hub-prof-eng', env).page;
  assert.ok(page.text.includes('You already have 3 active errands'), page.text);
  assert.ok(page.text.includes('Daily WB bonus claimed'), page.text);
  assert.ok(!labels(page).some((l) => l.startsWith('Errand:')), 'no accept buttons at the cap');

  // visitor with an active errand: abandon yes, accept no
  const active = { errandId: 'eng-dp-noor', giverId: 'hub-prof-eng', kind: 'deliver_prof', targetProfId: 'hub-prof-life', ready: false, title: 'Graded midterms for Prof. Noor', destLabel: 'Prof. Noor', destX: 163.29, destZ: -633.10, distanceM: 994, xp: 50 };
  let abandoned = 0;
  const visitor = fakeClient({ online: true, who: 'visitor', day: DAY, paidToday: 0, paidCap: 3, active: [active], offers: { 'hub-prof-eng': [offer] }, doneToday: [] }, {
    activeFrom: () => active,
    availableOffersFor: () => [],
    abandon: async () => { abandoned++; return { ok: true }; },
  });
  ({ env } = dialogEnv(visitor));
  page = conversationFor('hub-prof-eng', env).page;
  assert.ok(page.text.includes('Sign in as a student'), page.text);
  assert.ok(labels(page).includes('Abandon errand'), 'visitor can still abandon');
  assert.ok(!labels(page).some((l) => l.startsWith('Errand:')), 'visitor cannot accept');
  const ab = await runChoice(page, 'Abandon errand');
  assert.equal(abandoned, 1);
  assert.ok(ab.text.includes('abandoned'));

  // offline
  const offline = fakeClient({ online: false, disabled: true, who: 'closed', active: [], offers: {}, doneToday: [] });
  ({ env } = dialogEnv(offline));
  page = conversationFor('hub-prof-eng', env).page;
  assert.ok(page.text.includes('Campus errands are offline right now'), page.text);
  assert.ok(labels(page).some((l) => l.startsWith('Lessons:')) && labels(page).includes('Talk'));

  // all done today: the allDoneLine greeting
  const done = fakeClient({ online: true, who: 'student', day: DAY, paidToday: 0, paidCap: 3, active: [], offers: { 'hub-prof-eng': [] }, doneToday: [{ profId: 'hub-prof-eng', slot: 0 }, { profId: 'hub-prof-eng', slot: 1 }, { profId: 'hub-prof-eng', slot: 2 }] }, {
    availableOffersFor: () => [],
  });
  ({ env } = dialogEnv(done));
  page = conversationFor('hub-prof-eng', env).page;
  assert.ok(page.text.includes(profSpotById('hub-prof-eng').allDoneLine), page.text);

  // Talk cycles the professor's lines; Lessons page guides to the department
  const talk = await runChoice(page, 'Talk');
  assert.equal(talk.text, profSpotById('hub-prof-eng').lines[0]);
  const cse = departmentById('cse');
  const lesson = await runChoice(page, `Lessons: ${cse.name}`);
  assert.equal(lesson.card.title, cse.name);
  assert.ok(labels(lesson).includes('Show me the way'));
});

test('dialog: unknown id or missing client -> null; hand-in failure shows the error text', async () => {
  assert.equal(conversationFor('hub-nobody', { client: fakeClient({}) }), null);
  assert.equal(conversationFor('hub-prof-eng', {}), null);
  const client = fakeClient({ online: true, who: 'student', active: [], offers: {}, doneToday: [] }, {
    readyHandinsFor: () => [{ errandId: 'eng-dl-laxalt', giverId: 'hub-prof-eng', kind: 'deliver_place', ready: true, title: 'Sensor log', xp: 30 }],
    handin: async () => ({ ok: false, code: 'too_far' }),
  });
  const { env } = dialogEnv(client);
  const page = conversationFor('hub-prof-eng', env).page;
  const hp = await runChoice(page, 'Hand in:');
  assert.ok(hp.text.includes(errandErrorText('too_far')), hp.text);
});

// ---- 5. the 3D markers (headless THREE) ----------------------------------------------------------------------------
test('markers: one instanced draw call of 5, setState, update, dispose', () => {
  const scene = new THREE.Scene();
  const engine = { scene, ctx: { heightAt: () => 1458 } };
  const markers = createErrandMarkers(engine, PROF_CAMPUS_SPOTS);
  assert.equal(markers.count, 5);
  assert.equal(markers.object.isMesh, true);
  assert.equal(markers.object.geometry.instanceCount, 5);
  assert.ok(markers.object.geometry.getAttribute('aCell'), 'per-instance aCell attribute');
  assert.ok(scene.children.includes(markers.object));
  assert.equal(markers.setState('hub-prof-eng', 'ready'), true);
  assert.equal(markers.setState('hub-prof-eng', 'nonsense'), false);
  assert.equal(markers.setState('hub-nobody', 'ready'), false);
  markers.update(0.5, new THREE.PerspectiveCamera());
  markers.update(0.6, { position: new THREE.Vector3(1, 2, 3) });
  markers.dispose();
  assert.equal(scene.children.includes(markers.object), false);
  assert.equal(markers.object.visible, false);
});

// ---- 6. Bag quest items --------------------------------------------------------------------------------------------
test('Bag: itemInfo of a quest.errand.* item is a bound, non-usable, non-tradeable quest item', () => {
  const kind = 'quest.errand.midterms-noor';
  assert.ok(isErrandItem(kind));
  assert.ok(itemById(kind), 'the shared catalogue carries it');
  const info = itemInfo(kind);
  assert.equal(info.category, 'quest');
  assert.equal(info.bound, true, 'bound badge even without the frame flag');
  assert.equal(info.tradeable, false);
  assert.equal(info.usable, false, 'non-consumable: Use is disabled');
  assert.equal(info.quest, true);
  assert.ok(info.does.includes('Prof. Noor'), info.does);
  assert.match(info.color, /^#[0-9a-f]{6}$/);
  assert.equal(itemInfo(kind, { bound: false }).bound, true, 'tradeable:false binds it regardless');
  assert.ok(errandItemById(kind).errandItem);
  assert.equal(itemInfo('quest.errand.nope').category, 'unknown');
});

test('errors: quest_item has a human-readable message', () => {
  const t = errorText('quest_item');
  assert.ok(t.includes('parcel') && t.includes('abandon'), t);
});

// ---- 7. Quad Hub switch data ----------------------------------------------------------------------------------------
test('quadStalls/quadPeople/quadStrings with profErrands drop the faculty stalls, people and strings', () => {
  assert.equal(quadStalls({ profErrands: false }), HUB_STALLS, 'default: the frozen object, unchanged');
  assert.equal(quadStalls(), HUB_STALLS);
  assert.equal(quadPeople({ profErrands: false }), HUB_PEOPLE);
  assert.equal(quadStrings(), HUB_STRINGS);

  const stalls = quadStalls({ profErrands: true });
  assert.equal(stalls.length, HUB_STALLS.length - 2);
  assert.ok(stalls.every((s) => s.kind !== 'faculty'), 'both FACULTY stalls (signs + colliders) are gone');

  const people = quadPeople({ profErrands: true });
  for (const id of PROF_IDS) assert.equal(people[id], undefined, `${id} is off the square`);
  for (const id of ['hub-market', 'jcsu-barista', 'hub-reader', 'hub-brooms', 'hub-outfits', 'psac-academic-advisor', 'lake-groundskeeper']) {
    assert.ok(people[id], `${id} stays on the square`);
  }

  const strings = quadStrings({ profErrands: true });
  assert.equal(strings.length, HUB_STRINGS.length - 5, 'the 5 bulb strings anchored to the faculty stalls are gone');
  // the two vacated stalls' tree strings are gone too: nothing anchors at their ridges anymore
  const facultyRidgeDegs = HUB_FREE_SPOTS.map((s) => s.deg);
  assert.ok(facultyRidgeDegs.length === 2 && HUB_STRINGS.length - strings.length === 5);

  assert.equal(HUB_FREE_SPOTS.length, 2);
  assert.deepEqual(HUB_FREE_SPOTS.map((s) => s.id).sort(), ['faculty-south', 'faculty-west']);
});

test('hubSpots with profErrands omits the professors; the vacated spots stay out of the map', () => {
  const withProfs = hubSpots(QUAD_RING, { profErrands: false });
  const without = hubSpots(QUAD_RING, { profErrands: true });
  assert.ok(withProfs.size > 0, 'the real Quad ring gives a frame');
  for (const id of PROF_IDS) {
    assert.ok(withProfs.has(id), `${id} stands on the square by default`);
    assert.ok(!without.has(id), `${id} is off the square with profErrands`);
  }
  assert.ok(without.has('hub-market') && without.has('jcsu-barista'), 'the others stay');
  assert.equal(without.size, withProfs.size - 5);
  // every professor spot is a real campus coordinate, and isProfessorId agrees with the shared list
  for (const s of PROF_CAMPUS_SPOTS) {
    assert.ok(isProfessorId(s.id));
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z));
    assert.equal(profSpotById(s.id), s);
  }
  assert.equal(PROF_IDS.length, 5);
  assert.ok(errandById('eng-dp-noor').targetProfId === 'hub-prof-life');
});

// ---- 8. campus NPC spawning & the talk routing ----------------------------------------------------------------------
test('addCampusPerson spawns a professor as an ordinary talkable at its campus spot', () => {
  const scene = new THREE.Scene();
  const ctx = { scene, heightAt: (x) => x * 0.01, building: () => null, findPlace: () => null, quality: 'low' };
  const tm = new TalkableManager(ctx, { waterAt: () => false, lake: null });
  const spot = PROF_CAMPUS_SPOTS[0];
  assert.equal(tm.addCampusPerson({
    id: spot.id, name: spot.name, role: spot.role, level: spot.level,
    x: spot.x, z: spot.z, heading: spot.heading, look: spot.look, lines: spot.lines, landmark: spot.buildingName,
  }), true);
  assert.equal(tm.addCampusPerson({ id: spot.id, name: 'Dup', x: 1, z: 1 }), false, 'a known id is refused');
  assert.equal(tm.addCampusPerson({ id: 'hub-prof-x', name: spot.name, x: 1, z: 1 }), false, 'a known name is refused');
  assert.equal(tm.addCampusPerson({ id: 'hub-prof-x', x: 1, z: 1 }), false, 'a nameless spec is refused');
  // the talkable list: findNearest / E prompt / click-to-talk all read it
  const rec = tm.talkableNear(spot.x + 0.5, spot.z, 3.5);
  assert.equal(rec?.id, 'hub-prof-eng');
  assert.equal(rec?.name, 'Prof. Ada');
  assert.deepEqual(rec?.lines, [...spot.lines]);
  assert.equal(rec?.look, spot.look);
  const tag = tm.talkables().find((t) => t.id === 'hub-prof-eng');
  assert.ok(tag && isHubLocalId(tag.id), 'hub-local id on the tag entry, so a click reaches the talk by id');
  assert.ok(!('tagGroup' in tag), 'no Quad tag throttling on a campus professor');
  assert.equal(tm.standers().some((s) => s.id === 'hub-prof-eng'), false, 'not a square stander/card');
  const item = tm.items.find((t) => t.id === 'hub-prof-eng');
  assert.ok(Math.abs(item.y - spot.x * 0.01) < 1e-6, 'stands on the walkable ground at its spot');
  assert.equal(item.landmark, spot.buildingName);
  assert.ok(scene.getObjectByName('npc:talkable:hub-prof-eng'), 'the body is in the scene');
  tm.dispose();
});

test('quadhub talk wrapper: hub-prof-* routes to api.profErrands when present, else the faculty page as before', () => {
  assert.equal(isHubLocalId('hub-prof-eng'), true, 'hub-prof-* is hub-local, so the wrapper handles it');
  const opened = [];
  const passthrough = [];
  const ui = { showDialogue: (npc) => { passthrough.push(npc); return 'orig'; } };
  const peConv = { id: 'hub-prof-eng', name: 'Prof. Ada', title: 'Professor · Engineering', page: { text: 'errands page', choices: [{ label: 'Goodbye' }] } };
  let handled = null;
  const api = {
    profErrands: {
      handles: (id) => { handled = id; return isProfessorId(id); },
      conversationFor: (id) => (id === 'hub-prof-eng' ? peConv : null),
    },
  };
  const openBox = (conv) => { opened.push(conv); return true; };
  const h = installHubTalk({ ui, api, env: { api }, openBox });
  ui.showDialogue({ id: 'hub-prof-eng', name: 'Prof. Ada', role: 'Professor · Engineering', lines: ['x'], x: 340.55, z: 345.33 });
  assert.equal(handled, 'hub-prof-eng', 'the wrapper asked the errands module');
  assert.equal(opened[0], peConv, 'the errands conversation opens');
  assert.equal(passthrough.length, 0);
  h.dispose();

  // without api.profErrands (a VITE_PROF_ERRANDS=0 build): the faculty page, exactly as before
  const h2 = installHubTalk({ ui, api: {}, env: { api: {} }, openBox });
  ui.showDialogue({ id: 'hub-prof-biz', name: 'Prof. Marisol', role: 'Professor · Business', lines: ['x'] });
  assert.equal(opened.length, 2);
  assert.equal(opened[1].id, 'hub-prof-biz');
  assert.ok(labels(opened[1].page).some((l) => l.startsWith('Lessons:')), 'facultyPage fallback keeps Lessons');
  assert.ok(labels(opened[1].page).includes('Talk'));
  h2.dispose();
});
