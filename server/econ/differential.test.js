// ECON: the seeded, generated-history differential test (spec 6.1, 6.6, 10). The harness, its path variants
// and its oracle are in differential.harness.js.
//
// By default (npm test, CI) this runs the fixed histories and a bounded sample of generated ones
// (DIFF_SAMPLE, default 100), so the CI job stays inside its time limit. ECON_DIFF_FULL=1 runs the full set (2000
// generated histories) with every coverage check, the run the evidence names:
//   ECON_DIFF_FULL=1 node --test server/econ/differential.test.js
// DIFF_HISTORIES sets the number of generated histories outright (either mode), DIFF_SEED (default 1) the first seed,
// DIFF_WORKERS the worker threads (default: up to 6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { FIXED, VARIANTS, checkHistory } from './differential.harness.js';

const FULL = process.env.ECON_DIFF_FULL === '1';
const SAMPLE = Number(process.env.DIFF_SAMPLE) > 0 ? Math.floor(Number(process.env.DIFF_SAMPLE)) : 100;
const HISTORIES = Number(process.env.DIFF_HISTORIES) > 0 ? Math.floor(Number(process.env.DIFF_HISTORIES)) : FULL ? 2000 : SAMPLE;
const SEED0 = Number.isSafeInteger(Number(process.env.DIFF_SEED)) ? Number(process.env.DIFF_SEED) : 1;
const WORKERS = Number(process.env.DIFF_WORKERS) > 0 ? Math.floor(Number(process.env.DIFF_WORKERS)) : Math.max(1, Math.min(6, availableParallelism() - 2));

test('differential: the fixed histories (seed 31488, the market, faults at every attach step and every join entry and read, the guest TTL at held attaches, Reno midnight at the counter, sockets, tabs, listings and MAX_SILVER) agree down every path variant and match the exact oracle', async (t) => {
  const t0 = Date.now();
  const fails = [];
  const stats = {};
  for (const [name, steps] of Object.entries(FIXED)) fails.push(...await checkHistory(steps, name, stats));
  t.diagnostic(JSON.stringify({ fixed: Object.keys(FIXED).length, variants: VARIANTS.length, ms: Date.now() - t0 }));
  assert.deepEqual(fails, []);
  // The fixed histories reach every new kind of event in every run, sample or full.
  const r24 = ['live read fault on econ_meta', 'live read fault on sqlite_master', 'live fault on econ_meta', 'live held attach wrote nothing',
    'live held window not written (unreadable)', 'live held before launch (no window)', 'live join fault (bind, read)', 'live join fault (bind, write)',
    'live join fault (hello, read)', 'live join fault (switch, read)', 'live join fault (switch by tick, read)', 'live join fault (switch by tick, write)',
    'live join fault: first hello', 'live list two books', 'live partial buy', 'live buy to the last book', 'live cancel the rest',
    'live listing expired at an attach', 'live listing expired by the sweep', 'live buy refused: expired listing'];
  // YEAR's prune after the final commit (L1), join faults at every read with other tabs open (L3), Reno
  // midnight at Joe's (L5).
  const r25 = ['live held attach kept a stale guest', 'live stale guest pruned after a held attach', 'live prune after an attach',
    'live stale guest kept: seen again or clock set back', 'live join fault (hello, nth)', 'live join fault with other tabs open',
    'live join fault: a read after the commit, joined', 'live join fault: a read inside the transaction, not joined',
    'live join fault: a read before the transaction, not joined', 'live join fault: no read left to fail, joined',
    "live midnight at Joe's", "live midnight at Joe's: pushed", "live midnight at Joe's: a new week",
    'live claim too soon after a setback'];
  // Books that pass courses: the launch pass, a read that completes a course, a merge whose summed books complete one.
  const books = ['live books launch pass', 'live read completed a course', 'live merge completed a course on summed books',
    'live read', 'offline read completed a course', 'live pass converted to books', 'live pass refunded as books',
    'live lesson enrolled its course', 'live lesson did not enrol: load_full'];
  for (const k of [...r24, ...r25, ...books]) assert.ok(stats[k] > 0, `no fixed history reached: ${k}`);
});

test(`differential: ${HISTORIES} generated histories (seeds ${SEED0}..${SEED0 + HISTORIES - 1}${FULL ? ', ECON_DIFF_FULL=1' : ', the default sample'}) agree down every path variant and match the exact oracle`, async (t) => {
  const t0 = Date.now();
  const n = Math.min(WORKERS, HISTORIES), per = Math.ceil(HISTORIES / n);
  const slices = [];
  for (let i = 0; i < n; i++) {
    const from = SEED0 + i * per, to = Math.min(SEED0 + HISTORIES - 1, from + per - 1);
    if (from <= to) slices.push({ from, to });
  }
  const results = await Promise.all(slices.map((diffSlice) => new Promise((resolve, reject) => {
    const w = new Worker(new URL('./differential.harness.js', import.meta.url), { workerData: { diffSlice } });
    let got = null;
    w.once('message', (m) => { got = m; });
    w.once('error', reject);
    w.once('exit', (code) => (got ? resolve(got) : reject(new Error(`worker ${diffSlice.from}..${diffSlice.to} exited ${code} with no result`))));
  })));
  const fails = results.flatMap((r) => r.fails);
  const steps = results.reduce((s, r) => s + r.steps, 0);
  const stats = {};
  for (const r of results) for (const [k, n] of Object.entries(r.stats || {})) stats[k] = (stats[k] || 0) + n;
  t.diagnostic(JSON.stringify({ histories: HISTORIES, full: FULL, variants: VARIANTS.length, runs: HISTORIES * VARIANTS.length, steps, workers: slices.length, ms: Date.now() - t0 }));
  t.diagnostic(JSON.stringify(Object.fromEntries(Object.entries(stats).sort())));
  assert.deepEqual(fails, []);
  // The histories really reach every kind of event (a generator change that stops one must fail here): the common ones
  // from 200 histories, the rarer ones from 1000 (the full run checks both).
  const common = ['cap 0 histories', 'shadow YEAR compared', 'live held boot', 'live retry attached', 'live retry held', 'live session while held',
    'live quest completion', 'live quest completing two courses', 'live claim paid with bonus', 'live claim paid', 'live enrol ok',
    'live unenrol ok', 'live canStart refused: not_enrolled', 'live canStart refused: needs_pass', 'live open', 'live read', 'live sell',
    'live wear', 'live unwear', 'live destroy', 'live list', 'live cancel', 'live page', 'live page refused: page_max',
    'live adjust silver -', 'live adjust item -', 'live resend', 'live prune', 'live live merge', 'live tab sign-in merge', 'live tab hello',
    'live merge with ECON off', 'offline offline merge', 'live session after a setback',
    // held attaches, socket frames, MAX_SILVER
    'live held window opened', 'live held windows reported', 'live held before launch (no window)', 'live launch after a held attach',
    'live fault on econ_merged', 'live fault on econ_grandfather', 'live fault on econ_launch_starter', 'live fault on econ_course_baseline',
    'live second tab', 'live dup enrol', 'live dup page', 'live dup hello', 'live dup claim', 'live sign-out to a held guest',
    'live sign-out to a fresh guest', 'live sign-out: frame in the middle', 'live sign-in: frame in the middle', 'live account switch',
    'live page-load sign-in merge', 'live mini-game class session', 'live timed class session', 'live socket declare',
    'live session used a pass', 'live adjust fill to the ceiling', 'live grant clamped at MAX_SILVER', 'live adjust refused: silver_cap',
    'live merge Wolf Bucks clamped at MAX_SILVER',
    // read faults, join faults, listings
    'live read fault on econ_meta', 'live read fault on sqlite_master', 'live fault on econ_meta', 'live held attach wrote nothing',
    'live held attach with replays', 'live held window not written (unreadable)', 'live join fault (bind, read)', 'live join fault (bind, write)',
    'live join fault (hello, read)', 'live join fault: first hello', 'live join fault not hit (nothing to write)', 'live list two books',
    'live partial buy', 'live cancel the rest', 'live listing expired at an attach', 'live buy refused: expired listing',
    // the guest prune, join reads, Reno midnight
    'live held attach kept a stale guest', 'live stale guest pruned after a held attach', 'live stale guest kept: seen again or clock set back',
    'live prune after an attach', 'live join fault (hello, nth)', 'live join fault (bind, nth)', 'live join fault with other tabs open',
    'live join fault: a read after the commit, joined', 'live join fault: a read inside the transaction, not joined',
    'live join fault: a broken attempt, a later one joined', "live midnight at Joe's", 'live list refused: level_required',
    'live read refused: not_enrolled', 'live buy refused: not_enough_silver'];
  // 'claim too soon after a setback' is reached by a fixed history, not counted on here.
  const rare = ['live locked-seller buy', 'live forget', 'live buy', 'live switch: frame in the middle',
    'live page refund clamped at MAX_SILVER',
    // join faults, listings
    'live join fault (switch, read)', 'live join fault (switch by tick, read)', 'live join fault (switch, write)',
    'live join fault (switch by tick, write)', 'live listing expired by the sweep', 'live buy to the last book',
    // join reads, Reno midnight
    'live join fault: a read before the transaction, not joined', "live midnight at Joe's: pushed", "live midnight at Joe's: a new week",
    'live midnight: not joined', 'live list refused: account_too_new', 'live list refused: tasks_required', 'live buy refused: level_required',
    'live read refused: grandfathered', 'live sell refused: silver_cap'];
  for (const k of common) if (HISTORIES >= 200) assert.ok(stats[k] > 0, `no history reached: ${k}`);
  for (const k of rare) if (HISTORIES >= 1000) assert.ok(stats[k] > 0, `no history reached: ${k}`);
});
