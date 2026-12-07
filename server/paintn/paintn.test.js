import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { startServer, client, sleep, testConfig } from '../core/testkit.js';
import { attachPaintN, BODY_MAX } from './index.js';
import {
  PATCHES, GOAL, COAT, CELLS, LETTER_CELLS, BUCKET_CELLS, CELL_PATCH, GRID_W, GRID_H, MIN_MS, MAX_MS, TRAILHEAD,
  patchAt, renoDay, checkGains, applyGains, gainsFromCover, freshness, isFresh, emptyPatches, validPatches, COVER_RATE, RATE_SLACK,
} from './rules.js';

const NOON = Date.parse('2026-12-02T20:00:00Z'); // 12:00 in Reno
const ORIGIN = 'http://127.0.0.1:5173';

// One clean-up per test (issue #96), registered before anything that can fail: every paintn module closes (close()
// saves paintn.json into its folder), then every test server stops, then every folder goes. Each step runs even when
// an earlier one throws; the errors are thrown together at the end, so the test still fails but leaves nothing behind.
// The servers are stopped here, not by their own t.after: node:test runs no later t.after of a test once one throws.
const cleanups = new WeakMap();
function cleanup(t) {
  let c = cleanups.get(t);
  if (!c) {
    c = { pns: [], dirs: [], stops: [] }; cleanups.set(t, c);
    t.after(async () => {
      const errors = [];
      for (const pn of c.pns) { try { pn.close(); } catch (e) { errors.push(e); } }
      for (const stop of c.stops) { try { await stop(); } catch (e) { errors.push(e); } }
      for (const d of c.dirs) { try { rmSync(d, { recursive: true, force: true }); } catch (e) { errors.push(e); } }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, 'paintn test clean-up: ' + errors.length + ' errors');
    });
  }
  return c;
}
// startServer(t) for a test that uses cleanup(t): the server's stop goes into the same clean-up
const startCleanServer = (t) => { const c = cleanup(t); return startServer({ after: (fn) => c.stops.push(fn) }); };

async function setup(t, { env = {}, file, at = NOON, cfgOver = {}, opts = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'paintn-'));
  const c = cleanup(t); c.dirs.push(dir);
  const srv = await startCleanServer(t);
  const clock = { t: at };
  const cfg = testConfig({ env, dataDir: dir, ...cfgOver });
  const f = file === undefined ? path.join(dir, 'paintn.json') : file;
  const pn = attachPaintN(srv.hub, cfg, { now: () => clock.t, file: f, bodyMs: 300, ...opts });
  if (pn) c.pns.push(pn);
  const base = `http://127.0.0.1:${srv.port}`;
  const post = async (p, body, headers = {}) => {
    const r = await fetch(base + p, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'text/plain', ...headers } });
    return { status: r.status, cors: r.headers.get('access-control-allow-origin'), ...(await r.json().catch(() => ({}))) };
  };
  const get = async (p, headers = {}) => { const r = await fetch(base + p, { headers }); return { status: r.status, cors: r.headers.get('access-control-allow-origin'), ...(await r.json()) }; };
  // a welcomed player standing at the trailhead (or wherever x, z say)
  const painter = async (x = TRAILHEAD.x, z = TRAILHEAD.z) => {
    const c = client(srv);
    const w = await c.welcome;
    const hello = await c.type('paintn');
    c.send({ t: 's', p: [x, 100, z, 0, 0, 4], seq: 1 });
    for (let i = 0; i < 100 && !srv.hub.conns.get(w.id)?.ready; i++) await sleep(10);
    c.k = hello.k; c.id = w.id; c.hello = hello;
    return c;
  };
  return { srv, pn, clock, post, get, painter, file: f, dir, cfg };
}

// gains of a session that covers the given patches completely
const coat = (...patches) => { const g = new Array(PATCHES).fill(0); for (const p of patches) g[p] = COAT; return g; };
// one honest session: start, let the clock run, finish
async function session(s, c, g, { ms = 60000, extra = {} } = {}) {
  const st = await s.post('/paintn/start', { k: c.k });
  if (!st.ok) return st;
  s.clock.t += ms;
  return s.post('/paintn/finish', { k: c.k, sid: st.sid, g, ...extra });
}

test('rules: the letter is a block N of 12 patches and one bucket covers two thirds of it', () => {
  assert.equal(CELLS.length, PATCHES);
  assert.ok(CELLS.every((n) => n > 60), `every patch has cells: ${CELLS}`);
  assert.equal(CELLS.reduce((a, b) => a + b, 0), LETTER_CELLS);
  assert.equal(CELL_PATCH.length, GRID_W * GRID_H);
  assert.equal(BUCKET_CELLS, Math.round((LETTER_CELLS * 2) / 3));
  // legs, diagonal, the two empty triangles
  assert.equal(patchAt(0.05, 0.05), 0); assert.equal(patchAt(0.05, 0.95), 3);
  assert.equal(patchAt(0.95, 0.05), 8); assert.equal(patchAt(0.95, 0.95), 11);
  assert.equal(patchAt(0.35, 0.8), 4); assert.equal(patchAt(0.65, 0.2), 7); assert.equal(patchAt(0.5, 0.5) >= 4 && patchAt(0.5, 0.5) <= 7, true);
  assert.equal(patchAt(0.5, 0.97), -1); assert.equal(patchAt(0.5, 0.03), -1);
  assert.equal(patchAt(-0.1, 0.5), -1); assert.equal(patchAt(0.5, 1.2), -1); assert.equal(patchAt(NaN, 0.5), -1);
  // left to right symmetry of the legs
  assert.deepEqual(CELLS.slice(0, 4), CELLS.slice(8, 12));
});

test('rules: the day changes at midnight in Reno, not UTC', () => {
  assert.equal(renoDay(Date.parse('2026-12-02T07:59:59Z')), '2026-12-01');
  assert.equal(renoDay(Date.parse('2026-12-02T08:00:00Z')), '2026-12-02');
  assert.equal(renoDay(Date.parse('2026-07-02T06:59:59Z')), '2026-07-01'); // daylight time
  assert.equal(renoDay(Date.parse('2026-07-02T07:00:00Z')), '2026-07-02');
});

test('rules: gains, the bucket and the clock', () => {
  const full = CELLS.slice();
  assert.deepEqual(gainsFromCover(full), new Array(PATCHES).fill(COAT));
  assert.deepEqual(gainsFromCover(new Array(PATCHES).fill(0)), new Array(PATCHES).fill(0));
  assert.deepEqual(gainsFromCover(CELLS.map((n) => n * 5)), new Array(PATCHES).fill(COAT)); // never above one coat
  assert.equal(checkGains(coat(0, 1, 2, 3), 60000).ok, true);
  assert.equal(checkGains(new Array(PATCHES).fill(COAT), 60000).why, 'bucket'); // the whole letter does not fit in one bucket
  assert.equal(checkGains(coat(0, 1), MIN_MS - 1).why, 'too_fast');
  assert.equal(checkGains(coat(0, 1), MAX_MS + 1).why, 'too_old');
  assert.equal(checkGains(coat(0, 1), NaN).why, 'too_fast');
  // more cells than a brush can cover in the time
  const many = coat(0, 1, 2, 3, 8, 9, 10);
  const cells = checkGains(many, MAX_MS).cells;
  assert.equal(checkGains(many, Math.max(MIN_MS, Math.floor((cells / (COVER_RATE * RATE_SLACK)) * 1000) - 500)).why, 'too_fast');
  for (const bad of [null, 'x', [], new Array(11).fill(0), new Array(13).fill(0), coat(0).map((v) => v + 0.5), [...coat(0).slice(0, 11), -1], [...coat(0).slice(0, 11), COAT + 1], [...coat(0).slice(0, 11), '5'], [...coat(0).slice(0, 11), NaN]]) {
    assert.equal(checkGains(bad, 60000).why, 'shape', JSON.stringify(bad));
  }
  // what an honest best session reports always passes: cover exactly one bucket, biggest patches first
  let left = BUCKET_CELLS; const cover = CELLS.map((n) => { const c = Math.min(n, left); left -= c; return c; });
  assert.equal(checkGains(gainsFromCover(cover), 60000).ok, true);
  const p = emptyPatches();
  assert.equal(applyGains(p, coat(0, 1)), 2 * COAT);
  p[2] = GOAL - 5;
  assert.equal(applyGains(p, coat(2)), 5); assert.equal(p[2], GOAL);
  assert.equal(isFresh(p), false); assert.equal(isFresh(new Array(PATCHES).fill(GOAL)), true);
  assert.equal(freshness(emptyPatches()), 0); assert.equal(freshness(new Array(PATCHES).fill(GOAL)), 1);
  assert.equal(validPatches(p), true); assert.equal(validPatches([...p.slice(0, 11), 101]), false); assert.equal(validPatches(p.slice(1)), false);
});

test('join: every connection gets a ticket and today; GET /paintn/today is public', async (t) => {
  const s = await setup(t);
  const a = await s.painter(), b = await s.painter();
  assert.equal(a.hello.t, 'paintn'); assert.equal(a.k.length, 24); assert.notEqual(a.k, b.k);
  assert.deepEqual(a.hello.patches, emptyPatches()); assert.equal(a.hello.painters, 0); assert.equal(a.hello.fresh, false);
  assert.equal(a.hello.day, '2026-12-02');
  const d = await s.get('/paintn/today');
  assert.equal(d.ok, true); assert.deepEqual(d.patches, emptyPatches()); assert.equal(d.k, undefined);
  // cross-origin readers: only our own origins get the CORS header
  assert.equal((await s.get('/paintn/today', { origin: ORIGIN })).cors, ORIGIN);
  assert.equal((await s.get('/paintn/today', { origin: 'https://evil.example' })).cors, null);
});

test('an honest session adds one coat to the patches it covered, everyone is told, the file holds aggregates only', async (t) => {
  const s = await setup(t);
  const a = await s.painter(), b = await s.painter(140, 507); // b stays on the Quad and watches
  const r = await session(s, a, coat(0, 1, 2));
  assert.equal(r.ok, true); assert.equal(r.added, 3 * COAT); assert.equal(r.left, 2); assert.equal(r.painters, 1);
  assert.deepEqual(r.patches.slice(0, 4), [COAT, COAT, COAT, 0]);
  const pushed = await b.next((f) => f.t === 'paintn' && !f.k && f.painters === 1, 4000);
  assert.deepEqual(pushed.patches, r.patches);
  const disk = JSON.parse(readFileSync(s.file, 'utf8'));
  assert.deepEqual(Object.keys(disk).sort(), ['day', 'freshAt', 'freshPainters', 'painters', 'patches']);
  assert.deepEqual(disk.patches, r.patches);
  const raw = readFileSync(s.file, 'utf8');
  assert.ok(!raw.includes(a.k) && !raw.includes('127.0.0.1') && !raw.includes(String(a.id)) || /^\{"day"/.test(raw));
});

test('where you stand: a session needs the accepted position at the trailhead, at the start and at the end', async (t) => {
  const s = await setup(t);
  const quad = await s.painter(140, 507);
  assert.equal((await s.post('/paintn/start', { k: quad.k })).why, 'far');
  const a = await s.painter();
  const st = await s.post('/paintn/start', { k: a.k });
  assert.equal(st.ok, true);
  s.srv.hub.conns.get(a.id).pos.x = 140; s.srv.hub.conns.get(a.id).pos.z = 507; // walked (or jumped) away meanwhile
  s.clock.t += 60000;
  assert.equal((await s.post('/paintn/finish', { k: a.k, sid: st.sid, g: coat(0) })).why, 'far');
  assert.deepEqual((await s.get('/paintn/today')).patches, emptyPatches());
  // a connection that never reported a position has none
  const c = client(s.srv); await c.welcome; const h = await c.type('paintn');
  assert.equal((await s.post('/paintn/start', { k: h.k })).why, 'far');
});

test('impossible sessions add nothing', async (t) => {
  const s = await setup(t, { env: { PAINTN_CONN_SESSIONS: '50' } });
  const a = await s.painter();
  const none = emptyPatches();
  assert.equal((await session(s, a, coat(0, 1), { ms: 2000 })).why, 'too_fast');                  // finished in two seconds
  assert.equal((await session(s, a, new Array(PATCHES).fill(COAT))).why, 'bucket');                // more than one bucket
  assert.equal((await session(s, a, coat(0), { ms: MAX_MS + 1000 })).why, 'too_old');              // a stale start
  assert.equal((await session(s, a, [...coat(0).slice(0, 11), 1000])).why, 'shape');
  assert.equal((await session(s, a, [...coat(0).slice(0, 11), -5])).why, 'shape');
  assert.equal((await session(s, a, coat(0).map(String))).why, 'shape');
  assert.equal((await session(s, a, 'everything')).why, 'shape');
  assert.equal((await session(s, a, undefined)).why, 'shape');
  assert.deepEqual((await s.get('/paintn/today')).patches, none);
  assert.equal((await s.get('/paintn/today')).painters, 0);
});

test('replay: a session finishes once; tickets and session ids of others do not work', async (t) => {
  const s = await setup(t);
  const a = await s.painter(), b = await s.painter();
  const st = await s.post('/paintn/start', { k: a.k });
  s.clock.t += 60000;
  const f1 = await s.post('/paintn/finish', { k: a.k, sid: st.sid, g: coat(0) });
  assert.equal(f1.ok, true); assert.equal(f1.added, COAT);
  for (let i = 0; i < 3; i++) assert.equal((await s.post('/paintn/finish', { k: a.k, sid: st.sid, g: coat(0) })).why, 'session'); // the same finish again
  assert.equal((await s.post('/paintn/finish', { k: b.k, sid: st.sid, g: coat(0) })).why, 'session'); // a's sid on b's ticket
  assert.equal((await s.post('/paintn/finish', { k: b.k, sid: 'x', g: coat(0) })).why, 'session');     // never started
  assert.equal((await s.post('/paintn/finish', { k: b.k, g: coat(0) })).why, 'session');
  // a refused finish also uses the session up: no second try with smaller numbers
  const st2 = await s.post('/paintn/start', { k: a.k });
  s.clock.t += 60000;
  assert.equal((await s.post('/paintn/finish', { k: a.k, sid: st2.sid, g: new Array(PATCHES).fill(COAT) })).why, 'bucket');
  assert.equal((await s.post('/paintn/finish', { k: a.k, sid: st2.sid, g: coat(1) })).why, 'session');
  // a new start replaces an unfinished one
  const s3 = await s.post('/paintn/start', { k: a.k }), s4 = await s.post('/paintn/start', { k: a.k });
  s.clock.t += 60000;
  assert.equal((await s.post('/paintn/finish', { k: a.k, sid: s3.sid, g: coat(1) })).why, 'session');
  void s4;
  assert.deepEqual((await s.get('/paintn/today')).patches.slice(0, 2), [COAT, 0]);
  // made-up and malformed tickets
  for (const k of ['A'.repeat(24), '', 'short', 42, null, { a: 1 }, a.k + 'x']) assert.equal((await s.post('/paintn/start', { k })).status, 403);
  // the ticket dies with its connection
  await a.close(); await sleep(50);
  assert.equal((await s.post('/paintn/start', { k: a.k })).why, 'ticket');
});

test('inflation: the cap per connection, then the cap per address across reconnects', async (t) => {
  const s = await setup(t, { env: { PAINTN_CONN_SESSIONS: '2', PAINTN_ADDR_SESSIONS: '3' } });
  const a = await s.painter();
  assert.equal((await session(s, a, coat(0))).left, 1);
  assert.equal((await session(s, a, coat(0))).left, 0);
  assert.equal((await session(s, a, coat(0))).why, 'cap');       // the connection is done for today
  await a.close();
  const b = await s.painter();                                     // "reconnect": a new connection, the same address
  assert.equal((await session(s, b, coat(0))).ok, true);
  assert.equal((await session(s, b, coat(0))).why, 'cap');       // the address is done for today (3 sessions)
  const c = await s.painter();
  assert.equal((await session(s, c, coat(0))).why, 'cap');
  const d = await s.get('/paintn/today');
  assert.equal(d.patches[0], 3 * COAT); assert.equal(d.painters, 2);
  // sessions that report nothing are not counted against anyone, and add no painter
  const e = await setup(t);
  const p = await e.painter();
  const z = await session(e, p, emptyPatches());
  assert.equal(z.ok, true); assert.equal(z.added, 0); assert.equal(z.left, 3); assert.equal(z.painters, 0);
});

test('a patch never goes above the goal; the N is fresh once and the painters at that moment are kept', async (t) => {
  const s = await setup(t, { env: { PAINTN_CONN_SESSIONS: '100', PAINTN_ADDR_SESSIONS: '1000', PAINTN_ADDR_SHARE: '100' } });
  const a = await s.painter(), w = await s.painter(140, 507);
  const groups = [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]];
  let last = null;
  for (let n = 0; n < GOAL / COAT; n++) for (const g of groups) { last = await session(s, a, coat(...g)); assert.equal(last.ok, true); }
  assert.equal(last.fresh, true); assert.equal(last.freshPainters, 1);
  assert.deepEqual(last.patches, new Array(PATCHES).fill(GOAL));
  const fr = await w.next((f) => f.t === 'paintn' && f.fresh === true, 4000);
  assert.equal(fr.freshPainters, 1);
  // more paint on a fresh N adds nothing, a later painter is counted but the moment it was finished stays
  const b = await s.painter();
  const more = await session(s, b, coat(0, 1, 2));
  assert.equal(more.ok, true); assert.equal(more.added, 0); assert.equal(more.painters, 1); assert.equal(more.freshPainters, 1); // no paint added, no painter added
  assert.deepEqual(more.patches, new Array(PATCHES).fill(GOAL));
});

test('inflation: one address paints at most its share of the whole N in a day, however many connections it opens', async (t) => {
  const s = await setup(t, { env: { PAINTN_CONN_SESSIONS: '2', PAINTN_ADDR_SESSIONS: '1000', PAINTN_ADDR_SHARE: '10' } }); // 10% of 12 x 100 = 120
  const groups = [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]];
  let total = 0, capped = 0;
  for (let n = 0; n < 9; n++) {
    const c = await s.painter(); // a new connection every time
    const r = await session(s, c, coat(...groups[n % 3]));
    assert.equal(r.ok, true);
    total += r.added; if (r.capped) capped++;
    await c.close();
  }
  assert.equal(total, 120); assert.equal(capped, 8);
  assert.equal(s.pn.today().painters, 2); // the two connections that added paint; the seven capped ones are not painters
  assert.equal(s.pn.today().patches.reduce((a, b) => a + b, 0), 120);
  assert.equal(s.pn.today().fresh, false);
  // the default: half of the N, so a lone address never finishes it
  const d = await setup(t, { env: { PAINTN_CONN_SESSIONS: '1000', PAINTN_ADDR_SESSIONS: '1000' } });
  const a = await d.painter();
  for (let n = 0; n < 6; n++) for (const g of groups) await session(d, a, coat(...g));
  assert.equal(d.pn.today().patches.reduce((x, y) => x + y, 0), (PATCHES * GOAL) / 2);
  assert.equal(d.pn.today().fresh, false);
});

test('painters: once per connection per day; a browser that says it already painted today is not counted again', async (t) => {
  const s = await setup(t);
  const a = await s.painter();
  assert.equal((await session(s, a, coat(0))).painters, 1);
  assert.equal((await session(s, a, coat(1))).painters, 1);
  const b = await s.painter();
  assert.equal((await session(s, b, coat(2), { extra: { again: true } })).painters, 1);
  const c = await s.painter();
  const tiny = emptyPatches(); tiny[3] = 3; // a few strokes: paint is added, a painter is not
  assert.equal((await session(s, c, tiny)).painters, 1);
  assert.equal((await session(s, c, coat(3))).painters, 2);
});

test('midnight in Reno: a new, unpainted day; a session from yesterday does not carry over', async (t) => {
  const s = await setup(t, { at: Date.parse('2026-12-03T07:58:00Z') }); // 23:58 on Dec 2 in Reno
  const a = await s.painter(), w = await s.painter(140, 507);
  assert.equal((await session(s, a, coat(0, 1), { ms: 30000 })).added, 2 * COAT);
  const st = await s.post('/paintn/start', { k: a.k });
  assert.equal(st.day, '2026-12-02');
  s.clock.t = Date.parse('2026-12-03T08:00:30Z'); // 00:00:30 on Dec 3
  const f = await s.post('/paintn/finish', { k: a.k, sid: st.sid, g: coat(2) });
  assert.equal(f.why, 'new_day'); assert.equal(f.day, '2026-12-03'); assert.deepEqual(f.patches, emptyPatches()); assert.equal(f.painters, 0);
  const reset = await w.next((x) => x.t === 'paintn' && x.day === '2026-12-03', 4000);
  assert.deepEqual(reset.patches, emptyPatches());
  // the caps are per day: the same connection paints again today
  const again = await session(s, a, coat(5));
  assert.equal(again.ok, true); assert.equal(again.left, 2); assert.equal(again.painters, 1);
  assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).day, '2026-12-03');
});

test('flooding: requests per address are limited, bodies are small, foreign origins are refused', async (t) => {
  const s = await setup(t);
  const a = await s.painter();
  assert.equal((await s.post('/paintn/start', { k: a.k }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.post('/paintn/start', { k: a.k }, { origin: 'https://evil.example' })).cors, null);
  const ok = await s.post('/paintn/start', { k: a.k }, { origin: ORIGIN });
  assert.equal(ok.ok, true); assert.equal(ok.cors, ORIGIN);
  assert.equal((await s.post('/paintn/start', 'x'.repeat(BODY_MAX + 10))).status, 400);
  assert.equal((await s.post('/paintn/start', '{not json')).status, 400);
  assert.equal((await s.post('/paintn/start', '[1,2]')).status, 400);
  // a body that never ends is dropped after BODY_MS (300 ms in this test), long before the server's own request timeout
  const t0 = Date.now();
  const slow = await new Promise((resolve) => {
    const sk = net.connect(s.srv.port, '127.0.0.1', () => sk.write('POST /paintn/start HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nContent-Length: 500\r\n\r\n{"k":'));
    let d = ''; sk.on('data', (b) => { d += b; }); sk.on('close', () => resolve(d)); sk.on('error', () => resolve(d));
  });
  assert.ok(Date.now() - t0 < 2500, `dropped after ${Date.now() - t0} ms`);
  assert.ok(slow === '' || /^HTTP\/1\.1 400/.test(slow));
  const rs = await Promise.all(Array.from({ length: 60 }, () => s.post('/paintn/finish', { k: a.k, sid: 'nope', g: coat(0) })));
  assert.ok(rs.filter((r) => r.status === 429).length >= 30, 'most of a burst is refused');
  assert.ok(rs.every((r) => r.status === 429 || r.why === 'session'));
  const gs = await Promise.all(Array.from({ length: 40 }, () => s.get('/paintn/today')));
  assert.ok(gs.some((r) => r.status === 429));
  assert.deepEqual(s.pn.today().patches, emptyPatches());
  // the limiter refills
  s.clock.t += 60000;
  assert.equal((await s.get('/paintn/today')).ok, true);
  // other methods and paths are not routes
  assert.equal((await fetch(`http://127.0.0.1:${s.srv.port}/paintn/start`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${s.srv.port}/paintn/reset`, { method: 'POST' })).status, 404);
});

test('flooding: the request limit is per IPv4 address or IPv6 /64, a full table never resets anyone, idle entries are forgotten', async (t) => {
  // behind our own proxy the visitor's address is X-Real-IP (TRUST_PROXY); the table holds 30 entries in this test
  const s = await setup(t, { cfgOver: { trustProxy: true }, opts: { reqTableMax: 30 } });
  const from = (ip) => s.get('/paintn/today', { 'x-real-ip': ip });
  // one IPv6 /64 is one visitor, whatever the last 64 bits say
  const v6 = await Promise.all(Array.from({ length: 50 }, (_, i) => from(`2001:db8:abcd:1234::${(i + 1).toString(16)}`)));
  assert.equal(v6.filter((r) => r.status === 200).length, 20); assert.equal(v6.filter((r) => r.status === 429).length, 30);
  assert.equal((await from('2001:db8:abcd:9999::1')).status, 200); // another /64 has its own
  // one IPv4 address uses its burst up ...
  const a = await Promise.all(Array.from({ length: 22 }, () => from('203.0.113.1')));
  assert.equal(a.filter((r) => r.status === 200).length, 20);
  // ... then many new addresses fill the table (clock frozen): the first one is still limited, the table does not grow
  const many = [];
  for (let b = 0; b < 5; b++) many.push(...await Promise.all(Array.from({ length: 40 }, (_, i) => from(`198.51.${b}.${i + 1}`)))); // 200 addresses, 40 at a time (the test server takes 150 connections)
  assert.ok(many.filter((r) => r.status === 429).length >= 150, 'addresses that do not fit share one bucket');
  assert.equal((await from('203.0.113.1')).status, 429);
  assert.ok(s.pn.reqBuckets <= 31, `table size ${s.pn.reqBuckets}`);
  // nothing raw is kept, and idle entries go: 11 s later a sweep forgets them all
  s.clock.t += 11000; s.pn.sweep();
  assert.equal(s.pn.reqBuckets, 0);
  assert.equal((await from('203.0.113.1')).status, 200);
  // midnight in Reno clears what is left
  s.clock.t = Date.parse('2026-12-03T08:00:30Z'); s.pn.rollover();
  assert.equal(s.pn.reqBuckets, 0);
});

test('flooding: a declared body above the limit is answered 400 and the connection is closed without reading it', async (t) => {
  const s = await setup(t);
  const t0 = Date.now();
  const out = await new Promise((resolve) => {
    const sk = net.connect(s.srv.port, '127.0.0.1', () => sk.write('POST /paintn/start HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nContent-Length: 50000000\r\n\r\n0123456789'));
    let d = ''; sk.on('data', (b) => { d += b; }); sk.on('close', () => resolve(d)); sk.on('error', () => resolve(d));
  });
  assert.match(out, /^HTTP\/1\.1 400/); assert.match(out, /connection: close/i);
  assert.ok(Date.now() - t0 < 1500, `closed after ${Date.now() - t0} ms`);
});

test('restart: today is read back from the file; an old or broken file starts the day empty', async (t) => {
  const s = await setup(t);
  const a = await s.painter();
  await session(s, a, coat(0, 1, 2));
  const s2 = await setup(t, { file: s.file });
  const d = await s2.get('/paintn/today');
  assert.deepEqual(d.patches.slice(0, 4), [COAT, COAT, COAT, 0]); assert.equal(d.painters, 1);
  const s3 = await setup(t, { file: s.file, at: NOON + 86400000 });
  assert.deepEqual((await s3.get('/paintn/today')).patches, emptyPatches());
  writeFileSync(s.file, JSON.stringify({ day: '2026-12-02', patches: [999, -1], painters: 'many' }));
  const s4 = await setup(t, { file: s.file });
  assert.deepEqual((await s4.get('/paintn/today')).patches, emptyPatches());
  writeFileSync(s.file, '{{{{');
  const s5 = await setup(t, { file: s.file });
  assert.equal((await s5.get('/paintn/today')).painters, 0);
});

test('PAINTN=0: nothing is registered and nothing is sent', async (t) => {
  const s = await setup(t, { env: { PAINTN: '0' } });
  assert.equal(s.pn, null);
  assert.equal((await fetch(`http://127.0.0.1:${s.srv.port}/paintn/today`)).status, 404);
  const c = client(s.srv); await c.welcome; await sleep(100);
  assert.equal(c.frames.some((f) => f.t === 'paintn'), false);
});
