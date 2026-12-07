// The client's logic that needs no browser (src/paintn): letter geometry, the paint model of the game, the state
// client against the real server module. Lives here because `npm test` runs server/**/*.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { startServer, client, sleep, testConfig } from '../core/testkit.js';
import { attachPaintN } from './index.js';
import {
  PATCHES, GOAL, COAT, CELLS, CELL_PATCH, GRID_W, GRID_H, BUCKET_CELLS, BRUSH_R, FULL_SPEED, TRAILHEAD, LETTER_CELLS, checkGains, emptyPatches,
} from './rules.js';
import { TRAILHEAD_PLACE, paintNOn, bootPaintN } from '../../src/paintn/place.js';
import { patchPolys, createHill, LETTER } from '../../src/paintn/hill.js';
import { createPaintModel, ROUND_S } from '../../src/paintn/game.js';
import { createPaintState, httpBase } from '../../src/paintn/state.js';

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

const inside = (poly, u, v) => { let c = false; for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) { const [x1, y1] = poly[i], [x2, y2] = poly[k]; if ((y1 > v) !== (y2 > v) && u < x1 + ((v - y1) / (y2 - y1)) * (x2 - x1)) c = !c; } return c; };
const area = (poly) => { let a = 0; for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; };

test('the map entry is the trailhead of the rules; the switch', () => {
  assert.equal(TRAILHEAD_PLACE.x, TRAILHEAD.x); assert.equal(TRAILHEAD_PLACE.z, TRAILHEAD.z);
  assert.equal(TRAILHEAD_PLACE.kind, 'poi'); assert.ok(TRAILHEAD_PLACE.name);
  const q = (s) => new URLSearchParams(s);
  assert.equal(paintNOn(true, q('play')), true);
  assert.equal(paintNOn(true, q('paintn=0')), false);
  assert.equal(paintNOn(false, q('paintn=1')), false); // the build switch wins: off is off
  assert.equal(paintNOn(true, q('paintn=game')), true);
});

test('the 12 drawn patches are the 12 patches of the rules', () => {
  const polys = patchPolys();
  assert.equal(polys.length, PATCHES);
  // every grid cell of the game lies in the polygon of its patch, and in no polygon when it is off the letter
  let wrong = 0;
  for (let j = 0; j < GRID_H; j++) for (let i = 0; i < GRID_W; i++) {
    const u = (i + 0.5) / GRID_W, v = 1 - (j + 0.5) / GRID_H, p = CELL_PATCH[j * GRID_W + i];
    const hit = polys.findIndex((q) => inside(q, u, v));
    if (hit !== p) wrong++;
  }
  assert.equal(wrong, 0);
  for (let p = 0; p < PATCHES; p++) assert.ok(Math.abs(area(polys[p]) * GRID_W * GRID_H - CELLS[p]) < CELLS[p] * 0.06 + 3, `patch ${p}: ${area(polys[p]) * GRID_W * GRID_H} vs ${CELLS[p]}`);
});

function fakeCtx() {
  const scene = new THREE.Scene();
  const old = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()); old.name = 'the-n'; scene.add(old);
  let night = 0;
  return {
    scene, old, setNight: (v) => { night = v; },
    world: { meta: { backdrop: [{ name: 'The N', kind: 'hillside-letter', x: -2262.64, z: -1813.78 }] } },
    heightAt: (x, z) => 100 + (-x - 1100) * 0.08 + (-z - 1500) * 0.1 + 6 * Math.sin(x / 50), // a slope rising to the north-west
    palette: { dirt: 0xb68d65, grassDry: 0xc9b478, trunk: 0x5f4735, labelBg: 0x0c1d33, concrete: 0xc2bcb2 },
    nightFactor: () => night,
  };
}

test('the hillside letter: on the hill, replaces the old plain one, colours follow the patches, night and day', () => {
  const ctx = fakeCtx();
  const hill = createHill(ctx);
  assert.equal(ctx.old.visible, false);
  const pos = hill.letter.geometry.attributes.position, col = hill.letter.geometry.attributes.color;
  assert.ok(pos.count >= PATCHES * 6 && pos.count % 3 === 0);
  for (let i = 0; i < pos.count; i++) assert.ok(pos.getY(i) > ctx.heightAt(pos.getX(i), pos.getZ(i)) + 1, 'the letter never dips into the ground');
  // size as designed
  hill.letter.geometry.computeBoundingBox();
  const bb = hill.letter.geometry.boundingBox;
  assert.ok(Math.hypot(bb.max.x - bb.min.x, bb.max.z - bb.min.z) > LETTER.W * 0.9);
  const lum = () => { let s = 0; for (let i = 0; i < col.count; i++) s += col.getX(i) + col.getY(i) + col.getZ(i); return s / col.count / 3; };
  const faded = lum();
  hill.setPatches(new Array(PATCHES).fill(GOAL));
  const fresh = lum();
  assert.ok(fresh > faded + 0.1, `fresh ${fresh} is brighter than faded ${faded}`);
  assert.ok(faded > 0.35, `a faded N is still a pale letter, not gone (linear ${faded})`);
  const half = emptyPatches(); half[0] = GOAL;
  hill.setPatches(half);
  assert.ok(lum() > faded && lum() < fresh);
  // another palette (Realm look) changes the faded tone on the next recolour
  ctx.palette.dirt = 0x202020; ctx.palette.grassDry = 0x202020;
  hill.setPatches(emptyPatches());
  assert.ok(lum() < faded);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(140, 20, 507);
  hill.update(0.016, cam);
  const day = hill.letter.material.color.r;
  ctx.setNight(1); hill.update(0.016, cam);
  assert.ok(hill.letter.material.color.r < day && hill.letter.material.color.r > 0.25, 'dimmer at night, still visible');
  assert.equal(hill.marker.visible, false); // the marker is only drawn near the trailhead
  cam.position.set(TRAILHEAD.x + 20, 110, TRAILHEAD.z); hill.update(0.016, cam);
  assert.equal(hill.marker.visible, true);
  const f = hill.front(200);
  assert.ok(Number.isFinite(f.x + f.y + f.z));
  assert.ok(Math.hypot(f.x, f.z) < Math.hypot(hill.letterCentre.x, hill.letterCentre.z), 'the viewpoint is on the campus side of the letter');
  hill.dispose();
  assert.equal(ctx.old.visible, true); assert.equal(ctx.scene.getObjectByName('paintn'), undefined);
});

// paint a rectangle of cells with back-and-forth strokes at a given speed (cells per second)
function sweep(m, x0, x1, y0, y1, speed = FULL_SPEED * 0.9, pitch = BRUSH_R * 2) {
  for (let x = x0 + BRUSH_R, k = 0; x <= x1 - BRUSH_R + 0.01 && m.bucket > 0; x += pitch, k++) {
    const [a, b] = k % 2 ? [y1, y0] : [y0, y1];
    m.down(x, a);
    const n = Math.ceil(Math.abs(b - a) * 2);
    for (let i = 1; i <= n && m.bucket > 0; i++) m.move(x, a + ((b - a) * i) / n, Math.abs(b - a) / n / speed);
    m.up();
  }
}

test('painting: steady strokes on the letter coat it, the bucket runs out, the report passes the server rules', () => {
  const m = createPaintModel(emptyPatches());
  assert.equal(m.left, 1);
  sweep(m, 0, GRID_W * 0.26, 0, GRID_H);          // the whole left leg
  const c1 = m.cover();
  for (let p = 0; p < 4; p++) assert.ok(c1[p] > CELLS[p] * 0.9, `left leg patch ${p} is covered: ${c1[p]}/${CELLS[p]}`);
  assert.ok(m.efficiency() > 0.8, `clean strokes waste little: ${m.efficiency()}`);
  sweep(m, GRID_W * 0.74, GRID_W, 0, GRID_H);     // the right leg: the bucket ends on the way
  assert.equal(m.bucket, 0); assert.equal(m.left, 0);
  const g = m.gains();
  assert.equal(g.length, PATCHES); assert.ok(g.every((v) => Number.isInteger(v) && v >= 0 && v <= COAT));
  assert.ok(g.slice(0, 4).every((v) => v >= COAT - 2));
  assert.ok(m.cover().reduce((a, b) => a + b, 0) <= BUCKET_CELLS);
  assert.equal(checkGains(g, 45000).ok, true);
  // an empty bucket paints nothing more
  const before = m.cover().join();
  m.down(20, 30); assert.equal(m.move(22, 30, 0.1), false); m.up();
  assert.equal(m.cover().join(), before);
  assert.ok(ROUND_S >= 60 && ROUND_S <= 120);
});

test('painting: fast strokes go thin, paint off the letter or on a fresh patch is wasted', () => {
  const fast = createPaintModel(emptyPatches()), slow = createPaintModel(emptyPatches());
  for (const [m, v] of [[fast, FULL_SPEED * 3], [slow, FULL_SPEED * 0.8]]) { m.down(6, 58); for (let y = 57.5; y >= 2; y -= 0.5) m.move(6, y, 0.5 / v); }
  assert.equal(fast.thin, true); assert.equal(slow.thin, false);
  fast.up(); slow.up();
  const cf = fast.cover().reduce((a, b) => a + b, 0), cs = slow.cover().reduce((a, b) => a + b, 0);
  assert.ok(cf < cs * 0.6, `the fast stroke covers less: ${cf} vs ${cs}`);
  assert.ok(Math.abs(fast.used - slow.used) < 1, 'and costs the same paint');
  // a second pass finishes a thin coat
  fast.down(6, 58); for (let y = 57.5; y >= 2; y -= 0.5) fast.move(6, y, 0.5 / (FULL_SPEED * 0.8)); fast.up();
  assert.ok(fast.cover().reduce((a, b) => a + b, 0) > cs * 0.95);
  // going over your own wet paint in one stroke adds nothing but empties the bucket
  const again = createPaintModel(emptyPatches());
  again.down(6, 40); for (let i = 0; i < 6; i++) { again.move(6, 20, 2); again.move(6, 40, 2); } again.up();
  const once = createPaintModel(emptyPatches());
  once.down(6, 40); once.move(6, 20, 2); once.up();
  assert.ok(Math.abs(again.cover()[1] + again.cover()[2] - once.cover()[1] - once.cover()[2]) < 1); assert.ok(again.used > once.used * 5);
  // off the letter: the empty triangle under the diagonal
  const off = createPaintModel(emptyPatches());
  off.down(22, 54); off.move(26, 58, 1); off.up();
  assert.equal(off.gains().reduce((a, b) => a + b, 0), 0); assert.ok(off.used > 0); assert.ok(off.spill.some((v) => v > 0)); assert.equal(off.efficiency(), 0);
  // a patch that is fresh already takes no paint
  const lv = emptyPatches(); for (let p = 0; p < 4; p++) lv[p] = GOAL;
  const full = createPaintModel(lv);
  sweep(full, 0, GRID_W * 0.26, 0, GRID_H);
  assert.deepEqual(full.gains(), emptyPatches()); assert.ok(full.used > 100);
  // the very best round: every cell of the letter touched once never reports more than a bucket
  const best = createPaintModel(emptyPatches());
  for (let k = 0; k < best.coat.length; k++) if (CELL_PATCH[k] >= 0) best.coat[k] = 1;
  assert.ok(best.cover().reduce((a, b) => a + b, 0) <= BUCKET_CELLS);
  assert.equal(checkGains(best.gains(), 60000).ok, true);
  assert.ok(LETTER_CELLS > BUCKET_CELLS);
});

test('state client: offline the N is local; online it follows the server and a round is counted once', async (t) => {
  assert.equal(httpBase('wss://unrsimulator.com/ws'), 'https://unrsimulator.com');
  assert.equal(httpBase('ws://127.0.0.1:8621/ws'), 'http://127.0.0.1:8621');
  assert.equal(httpBase('nope'), null);
  // offline: no server, no socket
  const off = createPaintState({ state: 'off', url: null, on() {} });
  assert.equal(off.mode, 'local'); assert.equal(off.percent, 0); assert.equal(off.fresh, false);
  const r0 = await off.start();
  assert.equal(r0.mode, 'local'); assert.equal(r0.counts, true);
  const g = emptyPatches(); g[0] = COAT; g[1] = COAT;
  const f0 = await off.finish(r0, g);
  assert.equal(f0.counted, true); assert.ok(f0.added > 0); assert.ok(off.percent > 0); assert.equal(off.patches[0], COAT);

  // online: the real server module behind a socket and fetch
  const dir = mkdtempSync(path.join(tmpdir(), 'paintn-c-'));
  const cl = cleanup(t); cl.dirs.push(dir);
  const srv = await startCleanServer(t);
  const clock = { t: Date.parse('2026-12-02T20:00:00Z') };
  const pn = attachPaintN(srv.hub, testConfig({ dataDir: dir }), { now: () => clock.t, file: path.join(dir, 'paintn.json') });
  cl.pns.push(pn);
  const c = client(srv);
  const handlers = new Map();
  const net = { state: 'online', url: srv.url, on(ev, cb) { handlers.set(ev, cb); } };
  const events = [];
  const st = createPaintState(net, { now: () => clock.t });
  st.on((s, why) => events.push(why));
  assert.equal(st.mode, 'local'); // nothing heard from the server yet
  const w = await c.welcome;
  handlers.get('message')(await c.type('paintn')); // what src/net does with a frame it does not know
  assert.equal(st.mode, 'shared'); assert.equal(st.percent, 0); assert.equal(st.painters, 0);
  // not at the trailhead: the round is practice
  c.send({ t: 's', p: [140, 20, 507, 0, 0, 4], seq: 1 });
  for (let i = 0; i < 100 && !srv.hub.conns.get(w.id)?.ready; i++) await sleep(10);
  const far = await st.start();
  assert.equal(far.counts, false); assert.equal(far.why, 'far');
  assert.equal((await st.finish(far, g)).counted, false);
  // at the trailhead
  const conn = srv.hub.conns.get(w.id); conn.pos.x = TRAILHEAD.x; conn.pos.z = TRAILHEAD.z;
  const r1 = await st.start();
  assert.equal(r1.mode, 'shared'); assert.equal(r1.counts, true);
  clock.t += 40000;
  const f1 = await st.finish(r1, g);
  assert.equal(f1.counted, true); assert.ok(f1.added > 0);
  assert.equal(st.patches[0], COAT); assert.equal(st.painters, 1); assert.ok(st.percent > 0);
  assert.equal((await st.finish(r1, g)).counted, false); // the same round again: nothing
  assert.equal(pn.today().patches[0], COAT);
  // a push from the server (someone else painted) reaches the listeners; fresh is announced once
  handlers.get('message')({ t: 'paintn', v: 1, day: '2026-12-02', patches: new Array(PATCHES).fill(GOAL), painters: 9, fresh: true, freshPainters: 9 });
  handlers.get('message')({ t: 'paintn', v: 1, day: '2026-12-02', patches: new Array(PATCHES).fill(GOAL), painters: 10, fresh: true, freshPainters: 9 });
  assert.equal(st.fresh, true); assert.equal(st.freshPainters, 9); assert.equal(st.painters, 10);
  assert.equal(events.filter((e) => e === 'fresh').length, 1);
  // junk on the socket is ignored
  handlers.get('message')({ t: 'paintn', patches: 'all of them' }); handlers.get('message')(null); handlers.get('message')({ t: 'other' });
  assert.equal(st.painters, 10);
  // the socket drops: back to the local N, and the game says so
  net.state = 'retrying';
  assert.equal(st.mode, 'local');
});

test('boot: the ticket that arrives before the lazy chunk is not lost, and the key gate is in place before anything else', async () => {
  // what src/main.js does right after engine.run(ui): the socket is already open, the chunk is still loading
  const handlers = new Set(), keyListeners = [];
  const net = { state: 'online', url: 'ws://127.0.0.1:8621/ws', on(ev, cb) { if (ev === 'message') handlers.add(cb); return () => handlers.delete(cb); } };
  const realAdd = globalThis.addEventListener;
  globalThis.addEventListener = (type, fn, capture) => { keyListeners.push({ type, fn, capture }); };
  let arrive;
  const chunk = new Promise((r) => { arrive = r; });
  let got = null;
  let done;
  try {
    done = bootPaintN({ net }, {}, {}, () => chunk.then(() => ({ attachPaintN: (engine, ui, api, boot) => { got = boot; return 'attached'; } })));
  } finally { globalThis.addEventListener = realAdd; }
  assert.equal(keyListeners.length, 1); assert.equal(keyListeners[0].type, 'keydown'); assert.equal(keyListeners[0].capture, true);
  // the server's join frame (with the ticket), then a change, both before the chunk is there
  const join = { t: 'paintn', v: 1, k: 'T'.repeat(24), day: '2026-12-02', patches: emptyPatches(), painters: 0, fresh: false, freshPainters: null };
  const change = { ...join, k: undefined, patches: emptyPatches().map((v, i) => (i === 0 ? COAT : 0)), painters: 1 };
  for (const cb of [...handlers]) { cb(join); cb(change); cb({ t: 'chat' }); }
  arrive();
  assert.equal(await done, 'attached');
  assert.equal(handlers.size, 0, 'the early listener is gone once the chunk took over');
  assert.equal(got.ticket, join); assert.equal(got.last, change);
  // the state client starts from them: shared at once, with the ticket
  const posts = [];
  const st = createPaintState(net, { early: got, fetchImpl: async (url, o) => { posts.push([url, JSON.parse(o.body)]); return { json: async () => ({ ok: false, why: 'far', day: '2026-12-02', patches: change.patches, painters: 1 }) }; } });
  assert.equal(st.mode, 'shared'); assert.equal(st.patches[0], COAT); assert.equal(st.painters, 1);
  await st.start();
  assert.equal(posts[0][0], 'http://127.0.0.1:8621/paintn/start'); assert.equal(posts[0][1].k, 'T'.repeat(24));
  // the key gate: nothing while idle; while busy every key stops here and Escape is passed on
  const key = (k) => { const e = { key: k, stopped: 0, stopImmediatePropagation() { e.stopped++; } }; keyListeners[0].fn(e); return e; };
  assert.equal(key('m').stopped, 0);
  let esc = 0; got.busy = true; got.onEscape = () => { esc++; };
  assert.equal(key('m').stopped, 1); assert.equal(esc, 0);
  assert.equal(key('Escape').stopped, 1); assert.equal(esc, 1);
  got.busy = false;
  assert.equal(key('Escape').stopped, 0); assert.equal(esc, 1);
  // a chunk that fails to load: no throw, nothing attached
  globalThis.addEventListener = () => {};
  try { assert.equal(await bootPaintN({ net }, {}, {}, () => Promise.reject(new Error('offline'))), null); } finally { globalThis.addEventListener = realAdd; }
});

test('state client: a page on another origin than the server, under a policy that allows only the socket, reaches the routes through its own origin', async (t) => {
  // the private preview: page http://preview:8477, presence server ws://preview:8530/ws, connect-src 'self' ws://preview:8530
  const dir = mkdtempSync(path.join(tmpdir(), 'paintn-o-'));
  const cl = cleanup(t); cl.dirs.push(dir);
  const srv = await startCleanServer(t);
  const clock = { t: Date.parse('2026-12-02T20:00:00Z') };
  const pn = attachPaintN(srv.hub, testConfig({ dataDir: dir }), { now: () => clock.t, file: path.join(dir, 'paintn.json') });
  cl.pns.push(pn);
  const serverOrigin = `http://127.0.0.1:${srv.port}`, page = 'http://preview.test:8477';
  const join = async (st, handlers) => {
    const c = client(srv); const w = await c.welcome;
    handlers.get('message')(await c.type('paintn'));
    c.send({ t: 's', p: [TRAILHEAD.x, 100, TRAILHEAD.z, 0, 0, 4], seq: 1 });
    for (let i = 0; i < 100 && !srv.hub.conns.get(w.id)?.ready; i++) await sleep(10);
    return st;
  };
  const mk = (fetchImpl, pageOrigin) => { const handlers = new Map(); const net = { state: 'online', url: srv.url, on(ev, cb) { handlers.set(ev, cb); } }; return join(createPaintState(net, { now: () => clock.t, fetchImpl, pageOrigin }), handlers); };
  const g = emptyPatches(); g[0] = COAT;

  // 1. the preview: the browser refuses the server's origin (as the policy does), the page's own origin forwards
  const calls = [];
  const preview = async (url, o) => {
    calls.push(url);
    if (url.startsWith(serverOrigin)) throw new TypeError('Failed to fetch (refused by the content security policy)');
    assert.ok(url.startsWith(page + '/paintn/'));
    return fetch(serverOrigin + url.slice(page.length), o); // what the page's web server does with /paintn/*
  };
  const a = await mk(preview, page);
  const r1 = await a.start();
  assert.equal(r1.counts, true, 'the round counts in the preview');
  clock.t += 30000;
  assert.equal((await a.finish(r1, g)).counted, true);
  assert.equal(pn.today().patches[0], COAT);
  assert.deepEqual(calls, [page + '/paintn/start', page + '/paintn/finish'], 'the page origin first, and only it once it answered');

  // 2. a dev build: the page's own server knows nothing of /paintn (404 page), the presence server is reachable
  const calls2 = [];
  const dev = async (url, o) => {
    calls2.push(url);
    if (url.startsWith('http://dev.test:5173')) return { json: async () => { throw new SyntaxError('<!doctype html>'); } };
    return fetch(url, o);
  };
  const b = await mk(dev, 'http://dev.test:5173');
  const r2 = await b.start();
  assert.equal(r2.counts, true);
  clock.t += 30000;
  assert.equal((await b.finish(r2, g)).counted, true);
  assert.deepEqual(calls2, ['http://dev.test:5173/paintn/start', serverOrigin + '/paintn/start', serverOrigin + '/paintn/finish']);

  // 3. the hub's own "not found" (a server without the module) is not taken for an answer; nothing reachable = practice
  const none = await mk(async (url) => (url.startsWith(page) ? { json: async () => ({ ok: false, error: 'not_found' }) } : Promise.reject(new TypeError('refused'))), page);
  const r3 = await none.start();
  assert.equal(r3.counts, false); assert.equal(r3.why, 'offline');

  // 4. the public site: one origin, one request
  const calls4 = [];
  const pub = await mk(async (url, o) => { calls4.push(url); return fetch(url, o); }, serverOrigin);
  assert.equal((await pub.start()).counts, true);
  assert.deepEqual(calls4, [serverOrigin + '/paintn/start']);
});
