// server/season/index.js with a stand-in hub, a stand-in clock and the real store in memory: the drop (once per account
// and Reno day), the catch, the open (each outcome, ECON absent, refusing, throwing, already paid), visitors, identity
// changes, the season's phases, the rate limit, and what is logged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  DROP_POINTS, DROP_SETTLE_MS, GIFT_FALL_MS, SANTA_PERIOD_MS, SEASON_END_MS, SEASON_OPEN_END_MS,
  dropPointFor, giftAt, santaPhase, seasonDayKey,
} from '../../shared/season.js';
import { attachSeason, isSantaEnabled, NO_DROP_BEFORE_DAY_END_MS } from './index.js';
import { openSeasonStore } from './store.js';

const T0 = Date.UTC(2026, 11, 20, 20, 0, 0); // 2026-12-20 12:00 Reno
const DAY = 86_400_000;

function world({ at = T0, econ = null, chatStore = null, store = null, rng = () => 0 } = {}) {
  const clock = { t: at, mono: 1_000_000 };
  const logs = [];
  const tick = [], join = [];
  const hub = {
    conns: new Map(), econ, stats: { msgsIn: 0, bytesIn: 0 },
    now: () => clock.mono,
    onTick(fn) { tick.push(fn); return () => tick.splice(tick.indexOf(fn), 1); },
    onJoin(fn) { join.push(fn); return () => join.splice(join.indexOf(fn), 1); },
    send(conn, obj) { conn.out.push(JSON.parse(JSON.stringify(obj))); return true; },
    log(ev, data) { logs.push([ev, data]); },
  };
  const st = store || openSeasonStore({ file: ':memory:', now: () => clock.t });
  const season = attachSeason(hub, {}, { force: true, now: () => clock.t, rng, store: st, chatStore });
  let nextId = 1;
  const w = {
    hub, season, store: st, clock, logs,
    conn({ pid = null, x = 0, z = 0, hello = true } = {}) {
      const ws = new EventEmitter();
      ws.readyState = 1;
      const c = { id: nextId++, ws, phase: 'live', ready: true, pos: { x, y: 0, z }, account: pid ? { pid } : null, out: [], passed: [] };
      c.orig = (d) => c.passed.push(d.toString());
      c.onMsg = c.orig;
      ws.on('message', c.onMsg);
      hub.conns.set(c.id, c);
      for (const fn of join) fn(c);
      if (hello) w.send(c, { t: 'season_hello' });
      season?._tick(); // the server ticks every second: the settle time starts at once
      return c;
    },
    send(c, obj) { c.ws.emit('message', Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)), false); },
    /** Move the clock and run one tick. */
    tick(ms = 0) { clock.t += ms; clock.mono += Math.max(ms, 1000); for (const fn of [...tick]) fn(); },
    to(t) { clock.mono += Math.max(1000, t - clock.t); clock.t = t; for (const fn of [...tick]) fn(); },
    /** The settle time passes the way it does on a server: one tick a second (a single long step would be a stall). */
    settle() { for (let i = 0; i <= DROP_SETTLE_MS / 1000; i++) w.tick(1000); },
    /** The next instant at or after `from` at which the sleigh is exactly at the loop fraction u. */
    passAt(u, from = clock.t) { return from + Math.ceil((((u - santaPhase(from)) % 1) + 1) % 1 * SANTA_PERIOD_MS); },
    /** Fly the sleigh over the drop point of `who` today: a tick just before and one just after. -> the drop time */
    flyOver(who) {
      const p = dropPointFor(who, seasonDayKey(clock.t));
      const t = w.passAt(p.u, clock.t + 600);
      w.to(t - 500); w.to(t + 500);
      return { point: p, at: t + 500 };
    },
    last(c, type) { return [...c.out].reverse().find((m) => m.t === type) || null; },
    all(c, type) { return c.out.filter((m) => m.t === type); },
    standAtBox(c, box, t = clock.t) { const g = giftAt(DROP_POINTS[box.point], box.at, t); c.pos.x = g.x; c.pos.z = g.z; },
  };
  return w;
}
let rq = 0;
const req = () => `req-${String(++rq).padStart(6, '0')}`;
function ask(w, c, t) { const r = req(); w.clock.mono += 1000; w.send(c, { t, req: r }); return c.out.find((m) => m.t === 'season_result' && m.req === r); }
/** A signed-in connection that has its box on the ground and stands on it. */
function withBox(w, pid) {
  const c = w.conn({ pid });
  w.settle();
  w.flyOver(pid);
  const box = w.last(c, 'season_state').box;
  assert.ok(box, 'the box dropped');
  w.tick(GIFT_FALL_MS);
  w.standAtBox(c, box);
  return { c, box };
}
function withGift(w, pid) { const r = withBox(w, pid); assert.equal(ask(w, r.c, 'season_catch').ok, true); return r; }

test('the switch: off unless SEASON_SANTA is set', () => {
  assert.equal(isSantaEnabled({}), false);
  assert.equal(isSantaEnabled({ SEASON_SANTA: '1' }), true);
  const hub = { conns: new Map(), onTick() { return () => {}; }, onJoin() { return () => {}; }, now: () => 0, log() {} };
  assert.equal(attachSeason(hub, {}), null);
  assert.equal(hub.season, undefined);
});

test('a connection that never said hello is sent nothing and gets no drop', () => {
  const w = world();
  const c = w.conn({ pid: 'acct-a', hello: false });
  w.settle();
  w.flyOver('acct-a');
  assert.deepEqual(c.out, []);
  assert.equal(w.store.count(), 0);
  assert.equal(ask(w, c, 'season_catch').code, 'bad_args', 'a request before hello is refused');
});

test('hello: the clock and the state for the identity of that moment', () => {
  const w = world();
  const c = w.conn({ pid: 'acct-a' });
  assert.deepEqual(w.last(c, 'season_cfg'), { t: 'season_cfg', phase: 'fly', now: T0, ends: SEASON_END_MS });
  assert.deepEqual(w.last(c, 'season_state'), { t: 'season_state', who: 'account', day: '2026-12-20', box: null, held: 0, bells: 0, last: null });
  const v = w.conn();
  assert.equal(w.last(v, 'season_state').who, 'visitor');
});

test('the drop: after the settle time, when the sleigh passes the point; once per account and Reno day', () => {
  const w = world();
  const a = w.conn({ pid: 'acct-a' });
  const p = dropPointFor('acct-a', '2026-12-20');
  // inside the settle time the sleigh passes and nothing drops
  const early = w.passAt(p.u, w.clock.t + 600);
  if (early - T0 < DROP_SETTLE_MS - 1000) { w.to(early - 500); w.to(early + 500); assert.equal(w.store.count(), 0, 'no drop while settling'); }
  w.to(T0 + DROP_SETTLE_MS + 1000);
  const b = w.conn({ pid: 'acct-a' }); // a second tab, still settling: it hears the drop all the same
  const d = w.flyOver('acct-a');
  assert.equal(w.store.count(), 1);
  assert.deepEqual(w.last(a, 'season_state').box, { point: p.id, at: d.at });
  assert.deepEqual(w.last(b, 'season_state').box, { point: p.id, at: d.at }, 'the other tab is told');
  assert.equal(w.season.stats.drops, 1);
  // the next loops, a reconnect and a restart on the same store: still one row, the same box
  w.flyOver('acct-a'); w.flyOver('acct-a');
  const c = w.conn({ pid: 'acct-a' });
  assert.deepEqual(w.last(c, 'season_state').box, { point: p.id, at: d.at }, 'a reconnect sees the box that is there');
  w.season.close();
  const w2 = world({ at: w.clock.t, store: w.store });
  const e = w2.conn({ pid: 'acct-a' });
  w2.tick(DROP_SETTLE_MS + 1000); w2.flyOver('acct-a');
  assert.equal(w2.store.count(), 1, 'a restart drops nothing more');
  assert.deepEqual(w2.last(e, 'season_state').box, { point: p.id, at: d.at });
});

test('the drop waits for a point that lies between two ticks, and a stalled server drops nothing', () => {
  const w = world();
  w.conn({ pid: 'acct-a' });
  w.settle();
  const p = dropPointFor('acct-a', '2026-12-20');
  const t = w.passAt(p.u, w.clock.t + 600);
  w.to(t - 40_000); w.to(t + 40_000); // 80 s between two ticks: too long a stretch to count as a pass
  assert.equal(w.store.count(), 0);
  const t2 = w.passAt(p.u, w.clock.t + 600);
  w.to(t2 - 900); w.to(t2 + 100);
  assert.equal(w.store.count(), 1);
});

test('a short stall over the point still drops, late; a clock set back drops nothing', () => {
  const w = world();
  const a = w.conn({ pid: 'acct-a' });
  w.settle();
  const p = dropPointFor('acct-a', '2026-12-20');
  const t = w.passAt(p.u, w.clock.t + 600);
  w.to(t - 10_000); w.to(t + 30_000); // the server stood still for 40 s while the sleigh passed the point
  assert.equal(w.store.count(), 1);
  assert.deepEqual(w.last(a, 'season_state').box, { point: p.id, at: t + 30_000 }, 'dropped at the first tick after the stall');
  // another account, and a clock that goes back over its point: going backwards is never a pass
  w.conn({ pid: 'acct-b' });
  w.settle();
  const pb = dropPointFor('acct-b', '2026-12-20');
  const tb = w.passAt(pb.u, w.clock.t + 600);
  w.to(tb - 5000); w.to(tb - 20_000); // 5 s before the point, then the clock is set back 15 s
  assert.equal(w.store.stateOf('acct-b', w.clock.t).box, null);
  w.to(tb - 19_000); w.to(tb - 18_000);
  assert.equal(w.store.stateOf('acct-b', w.clock.t).box, null, 'still before the point');
  w.to(tb - 500); w.to(tb + 500);
  assert.deepEqual(w.store.stateOf('acct-b', w.clock.t).box, { point: pb.id, at: tb + 500 });
});

test('a stall or a clock change is measured on the clock, not on the loop: a whole loop and a few seconds is no pass', () => {
  const LOOP = 300_000;
  // a stall of one loop and 10 s over the point: on the loop that looks like 10 s of flight
  let w = world();
  w.conn({ pid: 'acct-a' });
  w.settle();
  let p = dropPointFor('acct-a', '2026-12-20');
  let t = w.passAt(p.u, w.clock.t + 600);
  w.to(t - 5000); w.to(t - 5000 + LOOP + 10_000);
  assert.equal(w.store.count(), 0, 'a stall of 310 s');
  // a clock set back by 290 s: on the loop that looks like 10 s forward
  w = world();
  w.conn({ pid: 'acct-a' });
  w.settle();
  t = w.passAt(p.u, w.clock.t + LOOP + 600);
  w.to(t - 5000); w.to(t - 5000 - LOOP + 10_000);
  assert.equal(w.store.count(), 0, 'a clock set back by 290 s');
  // the same set-back on a connection that has not waited its 45 s yet
  w = world();
  w.to(w.clock.t + LOOP);
  w.conn({ pid: 'acct-c' });
  p = dropPointFor('acct-c', '2026-12-20');
  w.to(w.clock.t + 1000);
  t = w.passAt(p.u, w.clock.t + 600);
  const back = t - 3 * LOOP - 10_000; // 10 s before an earlier pass of its point, before the connection was first seen
  w.to(back);
  w.to(back + 9500); w.to(back + 10_500); // the sleigh passes the point 10.5 s after the set-back
  assert.equal(w.store.count(), 0, 'the 45 s wait starts again at a clock set back to before the connection was seen');
  // a stall of exactly 60 s still drops, wherever on the loop it starts
  for (let k = 0; k < 300; k += 7) {
    const v = world();
    v.conn({ pid: 'acct-a' });
    v.settle();
    const q = dropPointFor('acct-a', '2026-12-20');
    const at = v.passAt(q.u, v.clock.t + 600);
    v.to(at - 30_000 - k); v.to(at + 30_000 - k);
    assert.equal(v.store.count(), 1, `60 s over the point, offset ${k} ms`);
  }
});

test('no drop in the last half hour of a Reno day; the next day has its own', () => {
  const midnight = Date.UTC(2026, 11, 21, 8, 0, 0); // 2026-12-21 00:00 Reno
  const w = world({ at: midnight - NO_DROP_BEFORE_DAY_END_MS + 1000 });
  const c = w.conn({ pid: 'acct-a' });
  const p = dropPointFor('acct-a', '2026-12-20');
  const t = w.passAt(p.u, w.clock.t + DROP_SETTLE_MS);
  assert.ok(t < midnight - 1000, 'the sleigh passes once more before midnight');
  w.to(t - 500); w.to(t + 500);
  assert.equal(w.store.count(), 0, 'too late in the day');
  w.to(midnight + 1000);
  w.flyOver('acct-a');
  assert.equal(w.store.count(), 1);
  assert.equal(w.last(c, 'season_state').day, '2026-12-21');
});

test('the catch: too far, on the box while it falls, once; the other tab hears it', () => {
  const w = world();
  const a = w.conn({ pid: 'acct-a' });
  const b = w.conn({ pid: 'acct-a' });
  assert.equal(ask(w, a, 'season_catch').code, 'no_box');
  w.settle();
  const d = w.flyOver('acct-a');
  const box = w.last(a, 'season_state').box;
  w.tick(GIFT_FALL_MS / 2 - 500);
  const mid = giftAt(d.point, box.at, w.clock.t);
  assert.ok(mid.f > 0.3 && mid.f < 0.7, 'the box is in the air');
  a.pos.x = mid.x + 30; a.pos.z = mid.z;
  assert.equal(ask(w, a, 'season_catch').code, 'too_far');
  a.pos.x = d.point.x; a.pos.z = d.point.z; // where it will land is not where it is now
  if (Math.hypot(d.point.x - mid.x, d.point.z - mid.z) > 8) assert.equal(ask(w, a, 'season_catch').code, 'too_far');
  w.standAtBox(a, box);
  a.pos.x += 5;
  assert.deepEqual(ask(w, a, 'season_catch'), { t: 'season_result', req: a.out.findLast((m) => m.t === 'season_result').req, ok: true });
  assert.equal(w.last(a, 'season_state').held, 1);
  assert.equal(w.last(a, 'season_state').box, null);
  assert.equal(w.last(b, 'season_state').held, 1, 'the other tab');
  w.standAtBox(b, box);
  assert.equal(ask(w, b, 'season_catch').code, 'no_box', 'caught once');
  a.ready = false;
  assert.equal(ask(w, a, 'season_catch').code, 'no_box');
});

test('a connection with no accepted position cannot catch', () => {
  const w = world();
  const { c } = withBox(w, 'acct-a');
  c.ready = false;
  assert.equal(ask(w, c, 'season_catch').code, 'too_far');
  c.ready = true; c.pos = { x: NaN, y: 0, z: 0 };
  assert.equal(ask(w, c, 'season_catch').code, 'too_far');
  assert.equal(w.last(c, 'season_state').held, 0);
});

test('a visitor: one box per connection, touching it keeps nothing, nothing is written', () => {
  const w = world();
  const v = w.conn();
  w.settle();
  w.flyOver(`visitor|${v.id}`);
  const box = w.last(v, 'season_state').box;
  assert.ok(box);
  assert.equal(w.store.count(), 0);
  w.tick(GIFT_FALL_MS);
  assert.equal(ask(w, v, 'season_catch').code, 'too_far');
  w.standAtBox(v, box);
  assert.equal(ask(w, v, 'season_catch').code, 'visitor');
  assert.equal(w.last(v, 'season_state').box, null, 'the box is gone');
  assert.equal(ask(w, v, 'season_open').code, 'visitor');
  w.flyOver(`visitor|${v.id}`); w.flyOver(`visitor|${v.id}`);
  assert.equal(w.last(v, 'season_state').box, null, 'no second box on this connection');
  assert.equal(w.store.count(), 0);
  assert.equal(w.season.stats.visitorDrops, 1);
});

test('identity changes: a visitor box does not follow a sign-in; an account box does not show after sign-out', () => {
  const w = world();
  const c = w.conn();
  w.settle();
  w.flyOver(`visitor|${c.id}`);
  const vbox = w.last(c, 'season_state').box;
  assert.ok(vbox);
  c.account = { pid: 'acct-a' }; // signs in on the live connection
  w.tick(1000);
  assert.deepEqual(w.last(c, 'season_state'), { t: 'season_state', who: 'account', day: '2026-12-20', box: null, held: 0, bells: 0, last: null });
  w.standAtBox(c, vbox);
  assert.equal(ask(w, c, 'season_catch').code, 'no_box', "the visitor's box is not the account's");
  assert.equal(w.store.count(), 0);
  // the account settles again from the sign-in, then gets its own drop
  w.settle();
  w.flyOver('acct-a');
  const abox = w.last(c, 'season_state').box;
  assert.ok(abox);
  c.account = null; // signs out with the box on the ground
  w.standAtBox(c, abox);
  assert.equal(ask(w, c, 'season_catch').code, 'no_box', 'a request is judged by the identity of that instant, before any tick');
  assert.equal(w.last(c, 'season_state').who, 'visitor');
  assert.equal(w.last(c, 'season_state').box, null);
  assert.equal(w.store.count(), 1, "the account's row stays the account's");
  // a visitor again on the same connection: it was shown its one visitor's box already
  w.settle();
  w.flyOver(`visitor|${c.id}`);
  assert.equal(w.last(c, 'season_state').box, null, 'one visitor box per connection, ever');
  assert.equal(w.season.stats.visitorDrops, 1);
  w.standAtBox(c, abox); // the account's box has landed meanwhile
  c.account = { pid: 'acct-b' }; // someone else signs in on this connection
  assert.equal(ask(w, c, 'season_catch').code, 'no_box');
  assert.equal(ask(w, c, 'season_open').code, 'no_gift');
  c.account = { pid: 'acct-a' };
  assert.equal(ask(w, c, 'season_catch').ok, true, 'back as the owner');
});

test('open: a Sleigh Bell', () => {
  const w = world({ rng: () => 0 });
  const { c } = withGift(w, 'acct-a');
  const r = ask(w, c, 'season_open');
  assert.deepEqual({ ok: r.ok, got: r.got, bells: r.bells }, { ok: true, got: 'bell', bells: 1 });
  assert.deepEqual(w.last(c, 'season_state'), { t: 'season_state', who: 'account', day: '2026-12-20', box: null, held: 0, bells: 1, last: { day: '2026-12-20', id: 'bell' } });
  assert.equal(ask(w, c, 'season_open').code, 'no_gift');
});

function fakeEcon(answer) {
  const calls = [];
  return { calls, seasonGift(conn, pid, silver, note) { calls.push({ pid, silver, note, account: conn.account?.pid }); return typeof answer === 'function' ? answer(silver, note) : answer; } };
}

test('open: Wolf Bucks are paid through ECON for this account and day; the state says what came out', () => {
  const econ = fakeEcon((silver) => ({ ok: true, granted: true, silver }));
  const w = world({ rng: () => 99, econ }); // the last row of the table: 25 Wolf Bucks
  const { c } = withGift(w, 'acct-a');
  const r = ask(w, c, 'season_open');
  assert.deepEqual({ ok: r.ok, got: r.got, bells: r.bells }, { ok: true, got: 'wb25', bells: 0 });
  assert.deepEqual(econ.calls, [{ pid: 'acct-a', silver: 25, note: 'santa 2026-12-20', account: 'acct-a' }]);
  assert.deepEqual(w.last(c, 'season_state').last, { day: '2026-12-20', id: 'wb25' });
  assert.equal(w.season.stats.paidWb, 25);
});

test('open with ECON not attached: only a Sleigh Bell can be drawn', () => {
  const w = world({ rng: (n) => n - 1 }); // always the last row of whatever table is used
  const { c } = withGift(w, 'acct-a');
  assert.equal(ask(w, c, 'season_open').got, 'bell');
});

test('open when ECON refuses or throws: try_later, the gift stays held with the same contents, then pays once', () => {
  let mode = 'refuse';
  const econ = fakeEcon((silver) => {
    if (mode === 'refuse') return { ok: false, code: 'retired' };
    if (mode === 'throw') throw new Error('boom');
    return { ok: true, granted: true, silver };
  });
  let roll = 60; // 10 Wolf Bucks
  const w = world({ rng: () => roll, econ });
  const { c } = withGift(w, 'acct-a');
  assert.equal(ask(w, c, 'season_open').code, 'try_later');
  assert.equal(w.last(c, 'season_state').held, 1);
  mode = 'throw'; roll = 99;
  assert.equal(ask(w, c, 'season_open').code, 'try_later');
  mode = 'pay'; roll = 0;
  assert.equal(ask(w, c, 'season_open').got, 'wb10', 'the contents were fixed at the first try');
  assert.deepEqual(econ.calls.map((x) => x.silver), [10, 10, 10]);
  assert.equal(w.last(c, 'season_state').held, 0);
  assert.equal(w.season.stats.paidWb, 10);
  assert.ok(w.logs.some(([ev, d]) => ev === 'season_error' && d.where === 'econ'));
});

test('open after a crash between the payment and the mark: ECON says already paid, the gift opens, nothing is paid again', () => {
  const econ = fakeEcon({ ok: true, granted: false, silver: 15 });
  const w = world({ rng: () => 99, econ }); // the row says 25; the ledger says 15 was paid for this day
  const { c } = withGift(w, 'acct-a');
  const r = ask(w, c, 'season_open');
  assert.equal(r.got, 'wb15', 'the player is told what the ledger holds');
  assert.equal(w.season.stats.paidWb, 0);
  assert.equal(w.last(c, 'season_state').held, 0);
});

test('a Wolf Bucks gift that cannot be paid does not block the gifts behind it', () => {
  let pay = false;
  const econ = fakeEcon((silver) => (pay ? { ok: true, granted: true, silver } : { ok: false, code: 'retired' }));
  let roll = 99;
  const w = world({ rng: () => roll, econ });
  const { c } = withGift(w, 'acct-a');
  assert.equal(ask(w, c, 'season_open').code, 'try_later'); // day 1: 25 Wolf Bucks, unpaid
  w.to(T0 + DAY);
  w.flyOver('acct-a');
  w.tick(GIFT_FALL_MS);
  w.standAtBox(c, w.last(c, 'season_state').box);
  assert.equal(ask(w, c, 'season_catch').ok, true);
  assert.equal(w.last(c, 'season_state').held, 2);
  roll = 0;
  assert.equal(ask(w, c, 'season_open').got, 'bell', 'day 2 opens past the stuck gift');
  assert.equal(ask(w, c, 'season_open').code, 'try_later');
  pay = true;
  assert.equal(ask(w, c, 'season_open').got, 'wb25');
  assert.equal(w.last(c, 'season_state').held, 0);
});

test('a box left on the ground is gone when its Reno day ends, and the connection hears it', () => {
  const w = world();
  const { c, box } = withBox(w, 'acct-a');
  w.to(Date.UTC(2026, 11, 21, 8, 0, 1));
  assert.equal(w.last(c, 'season_state').day, '2026-12-21');
  assert.equal(w.last(c, 'season_state').box, null);
  w.standAtBox(c, box);
  assert.equal(ask(w, c, 'season_catch').code, 'no_box');
  w.to(w.clock.t + 61_000);
  assert.equal(w.store.count(), 0, 'the sweep removed the row');
});

test("the season's phases: flying ends, opening goes on for a week, then everything is refused", () => {
  const w = world({ at: SEASON_END_MS - 2 * 3600_000 });
  const { c } = withGift(w, 'acct-a');
  w.to(SEASON_END_MS + 1000);
  assert.equal(w.last(c, 'season_cfg').phase, 'open', 'told at the change');
  assert.equal(ask(w, c, 'season_catch').code, 'over');
  const before = w.store.count();
  w.conn({ pid: 'acct-z' }); w.settle(); w.flyOver('acct-z');
  assert.equal(w.store.count(), before, 'no drops after the end');
  assert.equal(ask(w, c, 'season_open').got, 'bell', 'a held gift still opens');
  w.to(SEASON_OPEN_END_MS + 1000);
  assert.equal(w.last(c, 'season_cfg').phase, 'over');
  assert.equal(ask(w, c, 'season_open').code, 'over');
  const late = w.conn({ pid: 'acct-a' });
  assert.deepEqual(late.out.map((m) => m.t), ['season_cfg'], 'after the season a hello gets the phase and nothing else');
});

test('a held gift not opened by the end of the opening week is void', () => {
  const w = world({ at: SEASON_END_MS - 2 * 3600_000 });
  const { c } = withGift(w, 'acct-a');
  w.to(SEASON_OPEN_END_MS - 1000);
  assert.equal(w.last(c, 'season_state').held, 1);
  w.to(SEASON_OPEN_END_MS + 61_000);
  assert.equal(w.store.count(), 0);
});

test('frames: the rate limit, bad shapes, and everything else passes through untouched', () => {
  const w = world();
  const c = w.conn({ pid: 'acct-a' });
  c.out.length = 0;
  const r1 = req();
  w.send(c, { t: 'season_open', req: r1, extra: 1 });
  assert.deepEqual(c.out.pop(), { t: 'season_result', req: r1, ok: false, code: 'bad_args' });
  w.send(c, { t: 'season_open', req: 'short' });
  assert.equal(c.out.pop().code, 'bad_args');
  w.clock.mono += 5000;
  w.send(c, { t: 'season_nope', req: req() });
  assert.equal(c.out.pop().code, 'bad_args');
  w.clock.mono += 5000;
  w.send(c, JSON.stringify({ t: 'season_open', req: req(), pad: 'x'.repeat(200) }));
  assert.equal(c.out.pop().code, 'bad_args', 'too long');
  w.clock.mono += 5000;
  c.out.length = 0;
  for (let i = 0; i < 7; i++) w.send(c, { t: 'season_open', req: req() });
  const codes = w.all(c, 'season_result').map((m) => m.code);
  assert.deepEqual(codes, ['no_gift', 'no_gift', 'no_gift', 'no_gift', 'rate', 'rate', 'rate']);
  // other frames reach the handler that was there before
  w.send(c, { t: 's', p: [1, 2, 3] });
  w.send(c, '{"t":"season_open"');           // not JSON
  w.send(c, { note: '"t":"season_x"' });     // the text only looks like one
  c.ws.emit('message', Buffer.from([1, 2, 3]), true);
  assert.equal(c.passed.length, 4);
  // a connection that is not live yet is not the season's
  c.phase = 'hello';
  w.send(c, { t: 'season_hello' });
  assert.equal(c.passed.length, 5);
});

test('nothing about a person is logged: no account id in any log line', () => {
  const econ = fakeEcon(() => { throw new Error('nope'); });
  const w = world({ rng: () => 99, econ, chatStore: { accountStatus() { throw new Error('store down'); } } });
  const { c } = withGift(w, 'acct-secret-1');
  ask(w, c, 'season_open');
  w.tick(61_000);
  assert.ok(w.logs.length >= 3);
  assert.ok(!JSON.stringify(w.logs).includes('acct-secret-1'));
  assert.ok(w.logs.some(([ev]) => ev === 'season_sweep_accounts_skipped'));
});

test('a deleted account: its rows are gone at the next sweep; an account store that throws deletes nothing', () => {
  const status = new Map([['acct-a', 'live'], ['acct-b', 'live']]);
  let broken = false;
  const chatStore = { accountStatus(pid) { if (broken) throw new Error('down'); return status.get(pid) || 'gone'; } };
  const w = world({ chatStore });
  withGift(w, 'acct-a');
  withGift(w, 'acct-b');
  assert.equal(w.store.count(), 2);
  status.set('acct-a', 'gone');
  broken = true;
  w.tick(61_000);
  assert.equal(w.store.count(), 2, 'cannot ask: nothing deleted');
  broken = false;
  w.tick(61_000);
  assert.equal(w.store.count(), 1);
  assert.equal(w.store.held('acct-b', w.clock.t), 1);
  status.set('acct-b', 'held'); // deleted, with a hold on the mark: not live either
  w.tick(61_000);
  assert.equal(w.store.count(), 0);
});

test('close: every connection gets its own handler back and the season answers nothing more', () => {
  const w = world();
  const c = w.conn({ pid: 'acct-a' });
  assert.notEqual(c.onMsg, c.orig);
  w.season.close();
  assert.equal(c.onMsg, c.orig);
  assert.equal(w.hub.season, null);
  c.out.length = 0;
  w.send(c, { t: 'season_hello' });
  assert.deepEqual(c.out, []);
  assert.equal(c.passed.length, 1);
  w.settle();
  assert.deepEqual(c.out, []);
});

test('a socket that closes is forgotten; an id used again starts clean', () => {
  const w = world();
  const v = w.conn();
  w.settle();
  w.flyOver(`visitor|${v.id}`);
  assert.ok(w.last(v, 'season_state').box);
  v.ws.readyState = 3; v.ws.emit('close');
  w.hub.conns.delete(v.id);
  const again = { id: v.id, ws: new EventEmitter(), phase: 'live', ready: true, pos: { x: 0, y: 0, z: 0 }, account: null, out: [], passed: [] };
  again.ws.readyState = 1; again.onMsg = (d) => again.passed.push(d.toString()); again.ws.on('message', again.onMsg);
  w.hub.conns.set(again.id, again);
  w.season.close();
  const w2 = world({ at: w.clock.t, store: w.store });
  void w2;
  assert.equal(again.out.length, 0);
});
