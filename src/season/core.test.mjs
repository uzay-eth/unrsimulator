// src/season/core.js: the server's clock, the state it sends, the catch and open requests and their texts, what is
// dropped when the connection or the sign-in changes, and the small geometry helpers of the install file.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATCH_GAP_MS, CLIENT_CATCH_DY, CLIENT_CATCH_R, HELLO_RETRY_MS, REQUEST_WAIT_MS, TEXT, buildHeights, createSeasonCore,
  heightAtU, rayMiss,
} from './core.js';
import { DROP_POINTS, GIFT_CATCH_R, GIFT_FALL_MS, SANTA_ALT_M, SANTA_PATH, SEASON_END_MS, SEASON_REQ_RE, validSeasonFrame } from '../../shared/season.js';

const SERVER = Date.UTC(2026, 11, 20, 20, 0, 0);
function setup({ online = true, lag = -4321 } = {}) {
  const w = { t: SERVER + lag, sent: [], toasts: [], online };
  w.core = createSeasonCore({ send: (o) => { if (!w.online) return false; w.sent.push(o); return true; }, now: () => w.t, toast: (x) => w.toasts.push(x) });
  w.cfg = (phase = 'fly') => w.core.onMessage({ t: 'season_cfg', phase, now: w.t - lag, ends: SEASON_END_MS });
  w.state = (o = {}) => w.core.onMessage({ t: 'season_state', who: 'account', day: '2026-12-20', box: null, held: 0, bells: 0, last: null, ...o });
  w.result = (o) => w.core.onMessage({ t: 'season_result', ...o });
  w.lastReq = (t) => w.sent.filter((m) => m.t === t).pop()?.req;
  return w;
}

test('nothing is known until the server says so; the clock is the server\'s', () => {
  const w = setup();
  assert.equal(w.core.flying, false);
  assert.ok(Number.isNaN(w.core.serverNow()));
  w.state({ held: 3, box: { point: 1, at: SERVER } });
  assert.equal(w.core.held, 0, 'a state before any phase is not read');
  assert.equal(w.core.hello(), true);
  assert.deepEqual(w.sent, [{ t: 'season_hello' }]);
  w.cfg();
  assert.equal(w.core.flying, true);
  assert.equal(w.core.serverNow(), SERVER);
  w.t += 5000;
  assert.equal(w.core.serverNow(), SERVER + 5000);
  assert.equal(w.core.onMessage({ t: 'econ_state' }), false, 'not a season frame');
  assert.equal(w.core.onMessage({ t: 'season_cfg', phase: 'party', now: 1 }), true);
  assert.equal(w.core.phase, 'fly', 'a phase it does not know changes nothing');
  w.core.onMessage({ t: 'season_cfg', phase: 'fly', now: 'soon' });
  assert.equal(w.core.serverNow(), SERVER + 5000);
});

test('a hello with no answer is asked again after 5 s, and not once an answer came', () => {
  const w = setup();
  w.core.hello();
  w.t += HELLO_RETRY_MS - 1;
  assert.equal(w.core.helloIfSilent(), false);
  w.t += 2;
  assert.equal(w.core.helloIfSilent(), true);
  assert.equal(w.sent.length, 2);
  w.cfg();
  w.t += HELLO_RETRY_MS * 3;
  assert.equal(w.core.helloIfSilent(), false);
});

test('a box: announced once, as a drop when fresh and as waiting when old; bad boxes are no box', () => {
  const w = setup();
  w.cfg();
  w.state({ box: { point: 0, at: SERVER - 2000 } });
  assert.deepEqual(w.toasts, [TEXT.dropped(DROP_POINTS[0].place)]);
  assert.equal(w.toasts[0], 'Santa dropped a gift near the Quad!');
  w.state({ box: { point: 0, at: SERVER - 2000 } });
  assert.equal(w.toasts.length, 1, 'the same box again says nothing');
  w.state({ box: { point: 3, at: SERVER - GIFT_FALL_MS - 60_000 } });
  assert.equal(w.toasts[1], TEXT.waiting(DROP_POINTS[3].place));
  for (const bad of [{ point: 8, at: SERVER }, { point: -1, at: SERVER }, { point: 1.5, at: SERVER }, { point: 1 }, { point: 1, at: NaN }, 'box', 7]) {
    w.state({ box: bad });
    assert.equal(w.core.box, null, JSON.stringify(bad));
  }
  assert.equal(w.toasts.length, 2);
});

test('the catch: only close and level, one request at a time, one a second; the answer picks the text', () => {
  const w = setup();
  w.cfg();
  assert.equal(w.core.tryCatch(0, 0), false, 'no box');
  w.state({ box: { point: 2, at: SERVER - 30_000 } });
  w.toasts.length = 0;
  assert.ok(CLIENT_CATCH_R < GIFT_CATCH_R);
  assert.equal(w.core.tryCatch(CLIENT_CATCH_R + 0.1, 0), false);
  assert.equal(w.core.tryCatch(1, CLIENT_CATCH_DY + 0.1), false);
  assert.equal(w.core.tryCatch(1, -CLIENT_CATCH_DY - 0.1), false);
  assert.equal(w.core.tryCatch(NaN, 0), false);
  assert.equal(w.core.tryCatch(1, 2), true);
  const req = w.lastReq('season_catch');
  assert.ok(SEASON_REQ_RE.test(req));
  assert.deepEqual(validSeasonFrame(w.sent.at(-1)), { t: 'season_catch', req });
  assert.equal(w.core.tryCatch(1, 2), false, 'one is waiting');
  w.result({ req: 'someone-else-1', ok: true });
  assert.equal(w.core.catching, true, 'an answer to another request is not this one\'s');
  w.result({ req, ok: false, code: 'too_far' });
  assert.equal(w.core.catching, false);
  assert.deepEqual(w.toasts, [], 'too far says nothing');
  assert.equal(w.core.tryCatch(1, 2), false, 'not twice within a second');
  w.t += CATCH_GAP_MS;
  assert.equal(w.core.tryCatch(1, 2), true);
  w.result({ req: w.lastReq('season_catch'), ok: true });
  assert.deepEqual(w.toasts, [TEXT.caught]);
  assert.ok(TEXT.caught.includes('Stand still'), 'the catch says how the gift is opened; the date and the list are in the offer (offer.test.mjs)');
  // an answer that never comes is given up after 6 s
  w.t += CATCH_GAP_MS;
  assert.equal(w.core.tryCatch(1, 2), true);
  w.t += REQUEST_WAIT_MS + 1;
  assert.equal(w.core.tryCatch(1, 2), true, 'asked again');
  // offline: nothing goes out and nothing is left waiting
  w.result({ req: w.lastReq('season_catch'), ok: false, code: 'no_box' });
  w.online = false; w.t += CATCH_GAP_MS;
  assert.equal(w.core.tryCatch(1, 2), false);
  assert.equal(w.core.catching, false);
});

test('a visitor at the box is told to sign up', () => {
  const w = setup();
  w.cfg();
  w.state({ who: 'visitor', box: { point: 2, at: SERVER - 30_000 }, held: 5, bells: 9 });
  assert.equal(w.core.held, 0, 'a visitor holds nothing whatever the frame says');
  assert.equal(w.core.bells, 0);
  w.toasts.length = 0;
  w.core.tryCatch(0, 0);
  w.result({ req: w.lastReq('season_catch'), ok: false, code: 'visitor' });
  assert.deepEqual(w.toasts, ["Santa's gifts are for signed-in players. Sign up to keep it!"]);
});

test('open: one request at a time; each answer has its text', () => {
  const w = setup();
  w.cfg();
  assert.equal(w.core.open(), false, 'nothing held');
  w.state({ held: 2 });
  assert.equal(w.core.open(), true);
  assert.equal(w.core.opening, true);
  assert.equal(w.core.open(), false);
  assert.deepEqual(validSeasonFrame(w.sent.at(-1)), { t: 'season_open', req: w.lastReq('season_open') });
  w.result({ req: w.lastReq('season_open'), ok: true, got: 'bell', bells: 1 });
  assert.equal(w.core.opening, false);
  assert.equal(w.core.openRefusedAt, null);
  w.state({ held: 1, bells: 1 });
  w.core.open(); w.result({ req: w.lastReq('season_open'), ok: true, got: 'bell', bells: 3 });
  w.state({ held: 1, bells: 3 });
  w.core.open(); w.result({ req: w.lastReq('season_open'), ok: true, got: 'wb15', bells: 3 });
  w.core.open(); w.result({ req: w.lastReq('season_open'), ok: false, code: 'try_later' });
  assert.equal(w.core.openRefusedAt, w.t, 'a refusal is remembered with its time');
  w.core.open(); w.result({ req: w.lastReq('season_open'), ok: false, code: 'over' });
  w.core.open(); w.result({ req: w.lastReq('season_open'), ok: true, got: 'jackpot' });
  w.core.open(); w.result({ req: w.lastReq('season_open'), ok: false, code: 'rate' });
  assert.deepEqual(w.toasts, [
    'Christmas Gift: a Sleigh Bell! You have 1 Sleigh Bell.', 'Christmas Gift: a Sleigh Bell! You have 3 Sleigh Bells.',
    'Christmas Gift: 15 Wolf Bucks!', TEXT.tryLater, TEXT.over,
  ]);
  w.core.open();
  w.t += REQUEST_WAIT_MS + 1;
  w.core.expire();
  assert.equal(w.core.opening, false, 'an answer that never comes is given up');
});

test('the phases: no box and no catch once flying ends; nothing at all once the season is over', () => {
  const w = setup();
  w.cfg();
  w.state({ held: 1, bells: 2, box: { point: 1, at: SERVER } });
  w.core.tryCatch(0, 0);
  w.cfg('open');
  assert.equal(w.core.flying, false);
  assert.equal(w.core.box, null);
  assert.equal(w.core.catching, false);
  assert.equal(w.core.held, 1, 'held gifts still open');
  w.state({ held: 1, bells: 2, box: { point: 1, at: SERVER } });
  assert.equal(w.core.box, null, 'no box outside the flying phase, whatever the frame says');
  assert.equal(w.core.open(), true);
  w.cfg('over');
  assert.equal(w.core.held, 0);
  assert.equal(w.core.opening, false);
  w.state({ held: 4 });
  assert.equal(w.core.held, 0);
  assert.equal(w.core.open(), false);
});

test('a new connection or a sign-in change drops everything, requests in flight included', () => {
  const w = setup();
  w.cfg();
  w.state({ held: 2, bells: 1, box: { point: 1, at: SERVER } });
  w.core.tryCatch(0, 0);
  const oldCatch = w.lastReq('season_catch');
  w.core.open();
  const oldOpen = w.lastReq('season_open');
  w.core.reset();
  assert.deepEqual([w.core.flying, w.core.phase, w.core.who, w.core.box, w.core.held, w.core.bells, w.core.opening, w.core.catching], [false, null, null, null, 0, 0, false, false]);
  assert.ok(Number.isNaN(w.core.serverNow()));
  w.toasts.length = 0;
  w.result({ req: oldCatch, ok: true });
  w.result({ req: oldOpen, ok: true, got: 'wb25' });
  assert.deepEqual(w.toasts, [], "the previous identity's answers say nothing to the next");
  // the same holds when only the state's `who` changes under a request in flight
  w.cfg();
  w.state({ held: 1 });
  w.core.open();
  const r = w.lastReq('season_open');
  w.state({ who: 'visitor' });
  w.result({ req: r, ok: true, got: 'wb25' });
  assert.deepEqual(w.toasts, []);
  assert.equal(w.core.held, 0);
});

test('the sleigh\'s height: the smoothed ground plus 75 m, the same round the seam', () => {
  const flat = buildHeights(() => 12);
  assert.equal(flat.length, SANTA_PATH.samples);
  for (const h of flat) assert.ok(Math.abs(h - (12 + SANTA_ALT_M)) < 1e-3);
  // a 60 m cliff across the loop is spread over 41 points: no step larger than 60 / 41 m between neighbours
  const cliff = buildHeights((x, z) => (z > 100 ? 60 : 0));
  for (let i = 0; i < cliff.length; i++) assert.ok(Math.abs(cliff[i] - cliff[(i + 1) % cliff.length]) <= 60 / 41 + 1e-3);
  assert.ok(Math.abs(heightAtU(cliff, 0) - heightAtU(cliff, 1)) < 1e-6);
  assert.ok(Math.abs(heightAtU(cliff, -0.25) - heightAtU(cliff, 0.75)) < 1e-6);
  const mid = heightAtU(cliff, 0.5 / cliff.length);
  assert.ok(Math.abs(mid - (cliff[0] + cliff[1]) / 2) < 1e-4);
  const holes = buildHeights(() => NaN);
  for (const h of holes) assert.equal(h, SANTA_ALT_M, 'a height that is not a number counts as 0');
});

test('how far a click\'s ray passes from the sleigh', () => {
  const o = { x: 0, y: 0, z: 0 }, d = { x: 0, y: 0, z: 1 };
  assert.equal(rayMiss(o, d, { x: 0, y: 0, z: 50 }), 0);
  assert.equal(rayMiss(o, d, { x: 3, y: 4, z: 50 }), 5);
  assert.equal(rayMiss(o, d, { x: 3, y: 4, z: -10 }), Math.hypot(3, 4, 10), 'behind the camera: the distance to the camera');
});
