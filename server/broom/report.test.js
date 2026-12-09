// The burn report (server/broom/report.js): read from the economy's ledger as the Master's real presses wrote it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, weekStart } from './report.js';
import { rid, world } from './testkit.js';

const DAY = 86_400_000;
const press = (c, wood, lv, fails, kind) => { const req = rid(); c.act({ t: 'broom_up', req, wood, lv, fails, kind }); return c.result(req); };

test('a week starts on Monday 00:00 UTC', () => {
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 9, 13))).toISOString(), '2026-12-07T00:00:00.000Z'); // a Wednesday
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 7))).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 6, 23, 59))).toISOString(), '2026-11-30T00:00:00.000Z');
});

test('burned Wolf Bucks per week and per player, presses by result, purchases, the brooms as they stand; nothing minted, no ids', () => {
  // two players in one week, one of them again the week after
  const w = world({ rolls: [0, 9999, 9999, 9999, 0, 9999, 0, 9999] });
  try {
    const t0 = weekStart(w.t) + 7 * DAY + 3600_000; // an hour into a Monday
    w.at(t0);
    for (const pid of ['p-ada', 'p-bo']) { w.account(pid); }
    w.master();
    const a = w.tab('p-ada'), b = w.tab('p-bo');
    for (const pid of ['p-ada', 'p-bo']) { w.pay(pid, 2000); for (const k of ['cone', 'leaf']) w.finds(pid, k, 99); }
    a.frame({ t: 'broom_hello' }); b.frame({ t: 'broom_hello' });

    assert.equal(press(a, 'pine', 0, 0, 'cone').outcome, 'up');    // 15
    assert.equal(press(a, 'pine', 1, 0, 'cone').outcome, 'stay');  // 20
    const req = rid(); b.act({ t: 'broom_buy', req, wood: 'aspen' }); assert.equal(b.result(req).ok, true); // 150
    assert.equal(press(b, 'aspen', 0, 0, 'leaf').outcome, 'up');   // 15
    w.at(t0 + 7 * DAY);
    assert.equal(press(a, 'pine', 1, 1, 'cone').outcome, 'up');    // 20

    const r = buildReport(w.db, { now: w.t, weeks: 2 });
    assert.equal(r.minted, 0);
    assert.equal(r.weeks.length, 2);
    assert.deepEqual(r.weeks[0], { week: new Date(weekStart(t0)).toISOString().slice(0, 10), burned: 200, presses: 3, up: 2, stay: 1, drop: 0, buys: 1, players: 2, perPlayerMean: 100, perPlayerMedian: 100, perPlayerMost: 165 });
    assert.deepEqual(r.weeks[1], { week: new Date(weekStart(t0 + 7 * DAY)).toISOString().slice(0, 10), burned: 20, presses: 1, up: 1, stay: 0, drop: 0, buys: 0, players: 1, perPlayerMean: 20, perPlayerMedian: 20, perPlayerMost: 20 });
    assert.deepEqual(r.brooms, { aspen: { '+1': 1 }, pine: { '+2': 1 } });
    // an older week is outside a one-week report; and nothing in the output names a player
    assert.equal(buildReport(w.db, { now: w.t, weeks: 1 }).weeks[0].burned, 20);
    assert.doesNotMatch(JSON.stringify(r), /p-ada|p-bo|holder/);
  } finally { w.end(); }
});

test('a database without the ledger or the broom tables gives an empty report', () => {
  const w = world({ econ: false });
  try {
    const r = buildReport(w.db, { now: w.t, weeks: 3 });
    assert.deepEqual({ weeks: r.weeks, minted: r.minted, brooms: r.brooms }, { weeks: [], minted: 0, brooms: {} });
  } finally { w.end(); }
});
