// node --test src/year/october/chapter.test.mjs  (no browser; real three.js + world.json + paintn rules/game)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  nFact, previewText, fillPreview, octoberData, octoberTargets, resolveOctober,
  octoberChecklist, createOctoberChapter, TRAILHEAD, HILLSIDE_N,
} from './chapter.js';
import { halls, colleges, createChapter, resolveChapter } from '../chapter/index.js';
import { bbox, edgeDistance, pointInRing, segmentDistance } from '../chapter/geometry.js';
import { createHill } from '../../paintn/hill.js';
import { Grid, makeHeightAt } from '../../world/data.js';
import { PATCHES, GOAL, GRID_W, GRID_H, emptyPatches } from '../../../server/paintn/rules.js';

const root = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const world = JSON.parse(readFileSync(root('public/data/world.json'), 'utf8'));
const B = world.meta.bounds;
const CAPSULE = 0.34;
const CLAMP = { minX: B.minX + 3, maxX: B.maxX - 3, minZ: B.minZ + 3, maxZ: B.maxZ - 3 };
const allStates = halls.flatMap((h) => colleges.map((c) => ({ hall: h.id, college: c.id, ticks: 0, doneDate: null })));

const loadBuf = (f) => {
  const b = readFileSync(root(`public/data/${f}`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const heightAt = makeHeightAt(
  new Grid(world.meta.terrain, loadBuf(world.meta.terrain.file)),
  new Grid(world.meta.far, loadBuf(world.meta.far.file)),
);

// ---- text: TEXT-NEW.md and FACTS.md agree with code ----

function tableText(file) {
  const out = {};
  for (const line of readFileSync(root(file), 'utf8').split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 2 || !/^`?ch3\.[a-z0-9.]+`?$/.test(cells[0])) continue;
    out[cells[0].replace(/`/g, '')] = cells[1];
  }
  return out;
}

test('previewText is TEXT-NEW.md word for word, marked preview only, and contains every required screen key', () => {
  const rawDoc = readFileSync(root('docs/year/october/TEXT-NEW.md'), 'utf8');
  assert.match(rawDoc, /preview only, not approved/i, 'TEXT-NEW.md explicitly marked preview only, not approved');
  const doc = tableText('docs/year/october/TEXT-NEW.md');
  assert.deepEqual(Object.keys(previewText).sort(), Object.keys(doc).sort());
  for (const [id, s] of Object.entries(doc)) assert.equal(previewText[id], s, id);
  for (const req of ['ch3.kicker', 'ch3.title', 'ch3.body', 'ch3.t1', 'ch3.t2', 'ch3.t3', 'ch3.say.cfa', 'ch3.say.trail', 'ch3.say.n', 'ch3.done']) {
    assert.ok(typeof previewText[req] === 'string' && previewText[req].length > 0, `required key ${req}`);
  }
  assert.equal(previewText['ch3.say.n'], nFact);
  assert.equal(fillPreview('ch3.title'), 'The N');
  assert.throws(() => fillPreview('nope'));
  for (const [id, line] of Object.entries(previewText)) {
    assert.ok(!line.includes('!'), `${id}: no exclamation marks`);
    assert.ok(!/epic|legendary|iconic|amazing/i.test(line), `${id}: plain style`);
    assert.ok(!/night|dark|midnight/i.test(line), `${id}: never suggests hiking Peavine at night`);
  }
});

test('nFact and every fact-bearing preview line are cited in FACTS.md with concise primary quotes', () => {
  const facts = readFileSync(root('docs/year/october/FACTS.md'), 'utf8');
  for (const id of ['ch3.body', 'ch3.say.cfa', 'ch3.say.trail', 'ch3.say.n']) {
    assert.ok(facts.includes(previewText[id]), `FACTS.md records ${id}`);
  }
  // Primary UNR URLs verified on the day
  for (const url of [
    'https://library.unr.edu/library150/exhibits/paint-the-n',
    'https://www.unr.edu/celebrate150/traditions',
    'https://www.unr.edu/nevada-today/news/2013/university-anniversaries',
    'https://www.unr.edu/building-directory/church-fine-arts',
    'https://www.unr.edu/nevada-today/news/2026/homecoming',
    'https://www.unr.edu/homecoming',
  ]) {
    assert.ok(facts.includes(url), `FACTS.md cites ${url}`);
  }
  // No season conflict, no March 13 calendar error, no living people named
  assert.ok(!/each fall|each summer/i.test(nFact), 'nFact states no single repaint season');
  assert.ok(!/March 13|Sunday/i.test(Object.values(previewText).join(' ')), 'no unverified March 13 date');
  assert.ok(!/Troy Barrera|Nicole Allen|Graham Kaufmann|Juliana Smith|Neutra/i.test(Object.values(previewText).join(' ')));
  // Every quoted passage row in FACTS.md tables keeps concise primary excerpts (<= 25 quoted words per source)
  for (const line of facts.split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 5 || !/^[NCHT]\d/.test(cells[0]) || cells[0] === 'T1' || cells[0] === 'C2') continue;
    const quotes = [...cells[3].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const words = quotes.join(' ').replace(/\.\.\./g, ' ').trim().split(/\s+/).filter(Boolean);
    assert.ok(words.length <= 25, `row ${cells[0]} quoted ${words.length} words (max 25)`);
  }
});

// ---- every hall x college choice ----

test('every hall x college resolves: August door, three stops in order, checklist filled', () => {
  for (const s of allStates) {
    const p = resolveOctober(world, s);
    const a = resolveChapter(world, s);
    assert.deepEqual(p.door, a.door, `${s.hall}: October starts at August door`);
    assert.deepEqual(p.targets.map((t) => t.id), ['cfa', 'trailhead', 'n']);
    assert.deepEqual(p.targets.map((t) => t.kind), ['arrival', 'arrival', 'paint']);
    assert.equal(p.targets[0].ref, 'r5295041');
    assert.equal(p.targets[1].x, TRAILHEAD.x);
    assert.equal(p.targets[1].z, TRAILHEAD.z);
    assert.equal(p.targets[2].x, TRAILHEAD.x);
    assert.equal(p.targets[2].z, TRAILHEAD.z);
    assert.deepEqual(p.targets[2].hillside, HILLSIDE_N);
    // Authentic N lies outside the walkable world box; launch zone stays inside the player clamp
    assert.ok(p.targets[2].hillside.x < B.minX, 'authentic hillside N lies outside world box');
    assert.ok(p.targets[1].x >= CLAMP.minX && p.targets[1].z >= CLAMP.minZ, 'trailhead inside player clamp');
  }
  const lines = octoberChecklist();
  assert.equal(lines.length, 3);
  for (const l of lines) assert.ok(!/[{}]/.test(l), l);
  assert.throws(() => resolveOctober(world, { hall: 'canada', college: 'science' }));
});

test('Church Fine Arts box, trailhead circle, and N launch circle rules; no hall door inside stops', () => {
  const [cfa, trail, nStop] = octoberTargets(world);
  const b = world.buildings.find((x) => x.id === 'r5295041');
  const box = bbox(b.fp);
  assert.equal(cfa.measure(cfa.x, cfa.z).inside, true);
  assert.equal(cfa.measure(box.maxx + 7.9, cfa.z).inside, true);
  assert.equal(cfa.measure(box.maxx + 8.1, cfa.z).inside, false);
  assert.ok(Math.abs(cfa.measure(box.maxx + 20, cfa.z).distance - 12) < 1e-9);

  assert.equal(trail.measure(TRAILHEAD.x + 9.9, TRAILHEAD.z).inside, true);
  assert.equal(trail.measure(TRAILHEAD.x + 10.1, TRAILHEAD.z).inside, false);
  assert.equal(trail.measure(TRAILHEAD.x + 22.5, TRAILHEAD.z).outside, true);

  // Arriving at tick 1 immediately qualifies inside tick 2's launch circle
  assert.equal(nStop.measure(TRAILHEAD.x + 10, TRAILHEAD.z).inside, true);
  assert.equal(nStop.measure(TRAILHEAD.x + 17.9, TRAILHEAD.z).inside, true);
  assert.equal(nStop.measure(TRAILHEAD.x + 18.1, TRAILHEAD.z).inside, false);
  assert.equal(nStop.measure(TRAILHEAD.x + 30.5, TRAILHEAD.z).outside, true);

  for (const h of halls) {
    const { door } = resolveOctober(world, { hall: h.id, college: 'unsure' });
    assert.equal(cfa.measure(door.x, door.z).inside, false, `${h.id} door outside CFA`);
    assert.ok(trail.measure(door.x, door.z).distance > 1500, `${h.id} door far from trailhead`);
  }
});

// ---- conservative 1 m capsule-clearance walkability proof ----

function walkGrid(region) {
  const C = 1, nx = Math.ceil((region.maxX - region.minX) / C), nz = Math.ceil((region.maxZ - region.minZ) / C);
  const blocked = new Uint8Array(nx * nz);
  const reach = CAPSULE + C * Math.SQRT1_2 + 0.01;
  const cellOf = (x, z) => [Math.floor((x - region.minX) / C), Math.floor((z - region.minZ) / C)];
  const cx = (i) => region.minX + (i + 0.5) * C, cz = (j) => region.minZ + (j + 0.5) * C;
  const segment = (ax, az, bx, bz, pad) => {
    const [i0, j0] = cellOf(Math.min(ax, bx) - pad, Math.min(az, bz) - pad);
    const [i1, j1] = cellOf(Math.max(ax, bx) + pad, Math.max(az, bz) + pad);
    for (let j = Math.max(0, j0); j <= Math.min(nz - 1, j1); j++) {
      for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) {
        const k = j * nx + i;
        if (!blocked[k] && segmentDistance(ax, az, bx, bz, cx(i), cz(j)) < pad) blocked[k] = 1;
      }
    }
  };
  const shape = (rings) => {
    const rows = new Map();
    for (const ring of rings) {
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [x0, z0] = ring[b], [x1, z1] = ring[a];
        segment(x0, z0, x1, z1, reach);
        if (z0 === z1) continue;
        const lo = Math.min(z0, z1), hi = Math.max(z0, z1);
        for (let j = Math.max(0, Math.ceil((lo - region.minZ) / C - 0.5)); j < nz && cz(j) < hi; j++) {
          if (cz(j) < lo) continue;
          const x = x0 + ((cz(j) - z0) * (x1 - x0)) / (z1 - z0);
          if (!rows.has(j)) rows.set(j, []);
          rows.get(j).push(x);
        }
      }
    }
    for (const [j, xs] of rows) {
      xs.sort((p, q) => p - q);
      for (let t = 0; t + 1 < xs.length; t += 2) {
        for (let i = Math.max(0, Math.ceil((xs[t] - region.minX) / C - 0.5)); i < nx && cx(i) <= xs[t + 1]; i++) blocked[j * nx + i] = 1;
      }
    }
  };
  const overlaps = (box) => box.maxx > region.minX - 5 && box.minx < region.maxX + 5 && box.maxz > region.minZ - 5 && box.minz < region.maxZ + 5;
  for (const b of world.buildings) if (overlaps(bbox(b.fp))) shape([b.fp]);
  for (const a of world.areas.filter((q) => q.kind === 'water')) if (overlaps(bbox(a.ring))) shape([a.ring, ...(a.holes || [])]);
  for (const r of world.roads.filter((q) => q.kind === 'motorway' || q.kind === 'rail')) {
    for (let s = 1; s < r.pts.length; s++) segment(...r.pts[s - 1], ...r.pts[s], (r.w || 4) / 2 + reach);
  }
  return { region, C, nx, nz, blocked, cellOf, centre: (i, j) => [region.minX + (i + 0.5) * C, region.minZ + (j + 0.5) * C] };
}

function flood(g, [si, sj]) {
  const seen = new Uint8Array(g.nx * g.nz), q = new Int32Array(g.nx * g.nz);
  let head = 0, tail = 0;
  const start = sj * g.nx + si;
  assert.equal(g.blocked[start], 0, 'trailhead start cell is free');
  seen[start] = 1; q[tail++] = start;
  while (head < tail) {
    const k = q[head++], i = k % g.nx, j = (k - i) / g.nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= g.nx || b >= g.nz) continue;
      const n = b * g.nx + a;
      if (!seen[n] && !g.blocked[n]) { seen[n] = 1; q[tail++] = n; }
    }
  }
  return seen;
}

const nearBuildings = (x, z, r) => world.buildings.filter((b) => {
  const q = b._box || (b._box = bbox(b.fp));
  return q.maxx > x - r && q.minx < x + r && q.maxz > z - r && q.minz < z + r;
});
const clearance = (x, z, r = 15) => {
  let d = r;
  for (const b of nearBuildings(x, z, r)) { if (pointInRing(b.fp, x, z)) return 0; d = Math.min(d, edgeDistance(b.fp, x, z)); }
  return d;
};

function doorJoins(g, seen, door) {
  const S = 0.2, N = 60, need = CAPSULE + S / 2 + 1e-6;
  const free = (a, b) => clearance(door.x + a * S, door.z + b * S) > need;
  if (!free(0, 0)) return false;
  const key = (a, b) => (a + N) * (2 * N + 1) + (b + N);
  const seenL = new Set([key(0, 0)]), q = [[0, 0]];
  while (q.length) {
    const [a, b] = q.shift();
    const [i, j] = g.cellOf(door.x + a * S, door.z + b * S);
    if (i >= 0 && j >= 0 && i < g.nx && j < g.nz && seen[j * g.nx + i]) return true;
    for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const na = a + da, nb = b + db;
      if (Math.abs(na) > N || Math.abs(nb) > N || seenL.has(key(na, nb)) || !free(na, nb)) continue;
      seenL.add(key(na, nb)); q.push([na, nb]);
    }
  }
  return false;
}

function fakeEngine({ aspect = 1440 / 900, px = 0, pz = 0 } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(aspect < 1 ? 72 : 60, aspect, 0.3, 30000);
  camera.position.set(px, heightAt(px, pz) + 4, pz);
  camera.lookAt(px - 10, heightAt(px, pz) + 2, pz - 4);
  camera.updateMatrixWorld();
  const player = { x: px, z: pz, heading: 0, mode: 'walk' };
  const follow = { yaw: 0, pitch: 0.32, fixed: null, inited: true };
  const netListeners = { message: [], state: [] };
  const net = {
    state: 'offline',
    url: null,
    on(ev, fn) { (netListeners[ev] ||= []).push(fn); },
    _listeners: netListeners,
  };
  return {
    scene,
    camera,
    player,
    follow,
    net,
    playing: true,
    input: { keys: new Set(['KeyW']) },
    ctx: { THREE, world, heightAt, waterAt: () => false, palette: {} },
    collision: {
      solidAt: (x, y, z) => clearance(x, z, 1) === 0,
      resolve: (x, z, r) => ({ x, z, hit: clearance(x, z, r + 1) <= r }),
    },
  };
}

test('on foot: every residence hall door reaches Church Fine Arts and the N trailhead', { timeout: 120000 }, () => {
  const doors = halls.map((h) => ({ id: h.id, ...createOctoberChapter(fakeEngine(), { hall: h.id, college: 'unsure', ticks: 0, doneDate: null }).door }));
  for (const d of doors) assert.ok(clearance(d.x, d.z) > CAPSULE, `${d.id} door clear of walls`);
  const [cfa] = octoberTargets(world);
  const xs = [...doors.map((d) => d.x), cfa.x, TRAILHEAD.x];
  const zs = [...doors.map((d) => d.z), cfa.z, TRAILHEAD.z];
  const region = {
    minX: Math.max(CLAMP.minX, Math.min(...xs) - 80),
    maxX: Math.min(CLAMP.maxX, Math.max(...xs) + 80),
    minZ: Math.max(CLAMP.minZ, Math.min(...zs) - 80),
    maxZ: Math.min(CLAMP.maxZ, Math.max(...zs) + 80),
  };
  const g = walkGrid(region);
  const seen = flood(g, g.cellOf(TRAILHEAD.x, TRAILHEAD.z));
  for (const d of doors) assert.ok(doorJoins(g, seen, d), `${d.id} door reaches trailhead on foot`);
  // Some reached cell lies inside CFA's grown box
  const [i0, j0] = g.cellOf(cfa.x - 100, cfa.z - 100);
  const [i1, j1] = g.cellOf(cfa.x + 100, cfa.z + 100);
  let cfaHit = false;
  for (let j = Math.max(0, j0); j <= Math.min(g.nz - 1, j1) && !cfaHit; j++) {
    for (let i = Math.max(0, i0); i <= Math.min(g.nx - 1, i1) && !cfaHit; i++) {
      if (seen[j * g.nx + i]) { const [x, z] = g.centre(i, j); cfaHit = cfa.measure(x, z).inside; }
    }
  }
  assert.ok(cfaHit, 'Church Fine Arts reached on foot from trailhead');
});

// ---- adapter, lifetime, framing & manual orbit preservation ----

test('createOctoberChapter: August-compatible shape, zero net listener leak across resumes, framing preserves manual orbit', () => {
  const engine = fakeEngine({ aspect: 1440 / 900, px: TRAILHEAD.x, pz: TRAILHEAD.z });
  const state = { hall: 'nye', college: 'engineering', ticks: 0, doneDate: null };

  // Repeated create + dispose cycles must NOT accumulate engine.net listeners
  for (let i = 0; i < 4; i++) {
    const ch = createOctoberChapter(engine, state);
    const aug = createChapter(engine, state);
    assert.deepEqual(ch.door, aug.door);
    assert.deepEqual(ch.hall, aug.hall);
    assert.deepEqual(ch.college, aug.college);
    for (const k of ['door', 'target', 'measure', 'draw', 'faceN', 'paint', 'dispose', 'lines', 'hall', 'college', 'stats']) {
      assert.ok(k in ch, k);
    }
    assert.deepEqual(ch.lines, octoberChecklist());
    assert.equal(ch.target(3), null);
    assert.equal(ch.target(-1), null);
    ch.dispose();
    aug.dispose();
  }
  assert.equal(engine.net._listeners.message.length, 0, 'device-local fallback never subscribes to engine.net message');
  assert.equal(engine.net._listeners.state.length, 0, 'device-local fallback never subscribes to engine.net state');

  // Camera framing only occurs after faceN() and preserves manual orbit thereafter
  const ch = createOctoberChapter(engine, state);
  const before = engine.scene.children.length;
  engine.follow.yaw = 0.5;
  engine.follow.pitch = 0.32;
  ch.draw(0, 0.016);
  ch.draw(1, 0.016);
  ch.draw(2, 0.016);
  assert.equal(engine.follow.yaw, 0.5, 'draw(0..2) does not rotate camera');
  assert.equal(engine.follow.pitch, 0.32);
  assert.ok(engine.scene.getObjectByName('october:payoff'), 'payoff mounted');
  // Standing at trailhead at tick 2 hides the vertical marker beam while payoff remains mounted
  assert.equal(ch.stats().visible, false, 'marker hidden when standing inside trailhead at tick 2');
  // Away from trailhead at tick 2 shows the marker so reload at hall guides back to trailhead
  engine.player.x = 0; engine.player.z = 0;
  ch.draw(2, 0.016);
  assert.equal(ch.stats().visible, true, 'marker guides back to trailhead from hall');
  engine.player.x = TRAILHEAD.x; engine.player.z = TRAILHEAD.z;

  // Completion: runtime calls faceN() after tick 3 (idle at trailhead -> close Peavine overlook activates)
  engine.input.keys.clear();
  ch.faceN();
  const desktopYaw = engine.follow.yaw;
  assert.ok(Math.cos(desktopYaw) < -0.9, 'desktop faceN aims WNW toward Peavine Peak');
  assert.equal(engine.follow.pitch, 0.02);
  assert.equal(engine.player.heading, desktopYaw);
  assert.ok(engine.follow.fixed, 'faceN activates close Peavine overlook for completion card');
  const desktopOverlookPos = engine.follow.fixed.pos.clone();
  ch.draw(3, 0.016);
  assert.equal(ch.stats().visible, false, 'marker hidden at tick 3');
  assert.ok(engine.follow.fixed, 'overlook stays active while idle and card open');

  // Orientation flip (desktop -> portrait) while completion overlook is untouched reframes cleanly once
  engine.camera.aspect = 390 / 844;
  ch.draw(3, 0.016);
  assert.equal(engine.follow.pitch, 0.025);
  assert.ok(engine.follow.fixed, 'overlook adapts to portrait orientation while untouched');
  assert.ok(engine.follow.fixed.pos.distanceTo(desktopOverlookPos) > 10, 'overlook pose updated for portrait');

  // Manual orbit immediately releases the overlook and stays untouched across subsequent frames & flips
  engine.follow.yaw += 0.42;
  const manualYaw = engine.follow.yaw;
  ch.draw(3, 0.016);
  assert.equal(engine.follow.fixed, null, 'manual orbit releases overlook fixed camera');
  assert.equal(engine.follow.yaw, manualYaw, 'manual orbit preserved');
  engine.camera.aspect = 1440 / 900;
  ch.draw(3, 0.016);
  assert.equal(engine.follow.fixed, null, 'orientation flip after release never re-locks fixed camera');
  assert.equal(engine.follow.yaw, manualYaw, 'orientation flip after release never hijacks manual yaw');

  ch.dispose();
  assert.equal(engine.scene.children.length, before, 'scene restored on dispose');
});

test('completion overlook releases cleanly on card dismiss, walking, orbit/zoom, modal, reset, teleport, and dispose', async () => {
  const dom = fakeDom();
  try {
    const doneWrap = dom.body.appendChild({
      tag: 'div', id: '', className: 'yr-done-wrap', hidden: false, children: [], listeners: {},
      addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
      removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((f) => f !== fn); },
    });
    let modalOpen = false;
    globalThis.document.querySelector = (sel) => {
      if (sel === '.yr-done-wrap') return doneWrap;
      if (sel.includes('has-modal') && modalOpen) return { tag: 'div' };
      return null;
    };

    const makeCase = () => {
      doneWrap.hidden = false;
      modalOpen = false;
      const engine = fakeEngine({ aspect: 390 / 844, px: TRAILHEAD.x, pz: TRAILHEAD.z });
      engine.events = new EventTarget();
      engine.input = { keys: new Set(), joy: { x: 0, y: 0 }, lastLookTime: 100, zoom: 0 };
      const ch = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 3, doneDate: '2026-10-18' });
      ch.draw(3, 0.016);
      ch.faceN();
      assert.ok(engine.follow.fixed, 'overlook active');
      return { engine, ch };
    };

    // 1) Dismiss completion card ("Keep walking" / "Your year" sets doneWrap.hidden = true)
    {
      const { engine, ch } = makeCase();
      ch.draw(3, 0.016);
      assert.ok(engine.follow.fixed);
      doneWrap.hidden = true;
      ch.draw(3, 0.016);
      assert.equal(engine.follow.fixed, null, 'dismissing completion card releases overlook');
      assert.equal(dom.winListeners.length, 0, 'window listeners cleaned up on dismiss');
      assert.equal(dom.uiEl.style.visibility, '', 'HUD never hidden by overlook');
      ch.dispose();
    }

    // 2) Keyboard walking (KeyW) & Escape release immediately without swallowing keys; Tab keeps card accessible
    {
      const { engine, ch } = makeCase();
      const keyListener = dom.winListeners.find((l) => l.t === 'keydown');
      assert.ok(keyListener, 'overlook listens for movement/action keys');
      keyListener.fn({ code: 'Tab', key: 'Tab', target: null });
      assert.ok(engine.follow.fixed, 'Tab keeps completion overlook open for keyboard card navigation');
      keyListener.fn({ code: 'KeyW', key: 'w', target: null });
      assert.equal(engine.follow.fixed, null, 'KeyW immediately releases overlook');
      assert.equal(dom.winListeners.length, 0, 'all listeners removed after KeyW release');
      ch.dispose();
    }

    // 3) Touch drag-look (lastLookTime), touch joystick, wheel zoom, player movement, modal, teleport, reset, dispose
    for (const [label, trigger] of [
      ['touch/mouse drag look', (e) => { e.input.lastLookTime = 250; }],
      ['touch joystick move', (e) => { e.input.joy.y = 0.6; }],
      ['wheel zoom', (e) => { e.input.zoom = 1; }],
      ['held KeyW key', (e) => { e.input.keys.add('KeyW'); }],
      ['player walk displacement', (e) => { e.player.x += 1.0; }],
      ['modal / menu open', () => { modalOpen = true; }],
      ['teleport event', (e) => { e.events.dispatchEvent(new Event('teleport')); }],
      ['modechange event', (e) => { e.events.dispatchEvent(new Event('modechange')); }],
      ['reset / tick < 3', (_e, ch) => { ch.draw(0, 0.016); }],
      ['dispose()', (_e, ch) => { ch.dispose(); }],
    ]) {
      const { engine, ch } = makeCase();
      await flush();
      trigger(engine, ch);
      if (label !== 'reset / tick < 3' && label !== 'dispose()') ch.draw(3, 0.016);
      assert.equal(engine.follow.fixed, null, `${label}: releases fixed camera`);
      assert.equal(dom.winListeners.length, 0, `${label}: zero leaked window listeners`);
      assert.equal(dom.uiEl.style.visibility, '', `${label}: HUD intact`);
      ch.dispose();
    }

    // 4) Foreign fixed camera (e.g. ?cam=) is never overwritten or cleared
    {
      const engine = fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z });
      const foreign = { pos: new THREE.Vector3(1, 2, 3), look: new THREE.Vector3(4, 5, 6) };
      engine.follow.fixed = foreign;
      const ch = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 3, doneDate: '2026-10-18' });
      ch.faceN();
      assert.equal(engine.follow.fixed, foreign, 'foreign fixed camera preserved by faceN');
      ch.dispose();
      assert.equal(engine.follow.fixed, foreign, 'foreign fixed camera preserved by dispose');
    }
  } finally {
    dom.restore();
  }
});

// ---- async paint() contract: real openGame + stand-in DOM ----

function fakeDom() {
  const ctx2d = () => new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const elementsById = new Map();
  const make = (tag) => {
    const e = {
      tag, id: '', className: '', textContent: '', type: '', hidden: false, children: [], parent: null, style: {},
      listeners: {}, width: 0, height: 0, clientWidth: 390, clientHeight: 844, offsetHeight: tag === 'div' ? 64 : 0,
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
      append(...k) { for (const c of k) { c.parent = e; e.children.push(c); if (c.id) elementsById.set(c.id, c); } },
      appendChild(c) { c.parent = e; e.children.push(c); if (c.id) elementsById.set(c.id, c); return c; },
      replaceChildren(...k) { e.children = []; e.append(...k); },
      remove() { if (e.parent) e.parent.children = e.parent.children.filter((c) => c !== e); e.parent = null; },
      addEventListener(t, fn) { (e.listeners[t] ||= []).push(fn); },
      fire(t, ev = {}) { for (const fn of e.listeners[t] || []) fn({ type: t, preventDefault() {}, stopPropagation() {}, target: e, ...ev }); },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }),
      getContext: () => ctx2d(),
      setPointerCapture() {},
      focus() {},
      setAttribute() {},
      find(pred) { for (const c of e.children) { if (pred(c)) return c; const d = c.find(pred); if (d) return d; } return null; },
    };
    return e;
  };
  const body = make('body');
  const head = make('head');
  const uiEl = make('div'); uiEl.id = 'ui'; uiEl.style.visibility = '';
  elementsById.set('ui', uiEl);
  const frames = [];
  const winListeners = [];
  const g = globalThis;
  const saved = {};
  const set = (k, v) => { saved[k] = Object.getOwnPropertyDescriptor(g, k); Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  set('document', { createElement: make, body, head, getElementById: (id) => elementsById.get(id) || null });
  set('window', { devicePixelRatio: 2 });
  set('requestAnimationFrame', (fn) => { frames.push(fn); return frames.length; });
  set('cancelAnimationFrame', () => {});
  set('addEventListener', (t, fn, cap) => { winListeners.push({ t, fn, cap }); });
  set('removeEventListener', (t, fn, cap) => {
    const idx = winListeners.findIndex((l) => l.t === t && l.fn === fn && l.cap === cap);
    if (idx >= 0) winListeners.splice(idx, 1);
  });
  return {
    body, head, uiEl, frames, winListeners,
    button: (text) => body.find((c) => c.tag === 'button' && c.textContent === text),
    canvas: () => body.find((c) => c.tag === 'canvas'),
    restore() { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; } },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 15));

function makePaintStateStub({ patches = emptyPatches(), mode = 'local', counts = true } = {}) {
  let cur = patches.slice();
  const listeners = new Set();
  const st = {
    get mode() { return mode; },
    get patches() { return cur; },
    get painters() { return mode === 'shared' ? 2 : 0; },
    get fresh() { return cur.every((v) => v >= GOAL); },
    get percent() { return Math.round((cur.reduce((a, b) => a + b, 0) / (PATCHES * GOAL)) * 100); },
    on(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    async start() { return { mode, counts, patches: cur.slice() }; },
    async finish(round, gains) {
      let added = 0;
      for (let i = 0; i < PATCHES; i++) {
        const d = Math.min(gains[i], GOAL - cur[i]);
        cur[i] += d;
        added += d;
      }
      for (const cb of listeners) cb(st, 'state');
      return { counted: counts, added: added / (PATCHES * GOAL) };
    },
    _listenerCount: () => listeners.size,
  };
  return st;
}

test('paint(): cancel (Not now) and zero-contribution finish both resolve false and restore HUD/camera', async () => {
  const dom = fakeDom();
  try {
    const engine = fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z });
    const paintState = makePaintStateStub();
    const ch = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null }, { paintState, skipClimb: true });

    // Case 1: Cancel on intro card ("Not now")
    const pCancel = ch.paint();
    await flush();
    assert.equal(dom.uiEl.style.visibility, 'hidden', 'HUD hidden during paint');
    assert.ok(engine.follow.fixed, 'camera fixed at N overlook during paint');
    assert.equal(await ch.paint(), false, 're-entrant paint() resolves false immediately');
    dom.button('Not now').fire('click');
    assert.equal(await pCancel, false, 'Not now resolves false');
    assert.equal(dom.uiEl.style.visibility, '', 'HUD restored after cancel');
    assert.equal(engine.follow.fixed, null, 'camera restored after cancel');
    assert.equal(dom.body.children.length, 0, 'paint overlay removed');

    // Case 2: Start painting then immediately click Done (zero paint contribution)
    const pEmpty = ch.paint();
    await flush();
    dom.button('Start painting').fire('click');
    dom.button('Done').fire('click');
    await flush();
    dom.button('Back to campus').fire('click');
    assert.equal(await pEmpty, false, 'zero-stroke Done resolves false');
    assert.equal(dom.uiEl.style.visibility, '', 'HUD restored after zero-stroke close');
    assert.equal(engine.follow.fixed, null, 'camera restored after zero-stroke close');

    ch.dispose();
    assert.equal(paintState._listenerCount(), 0, 'paintState listener unsubscribed on dispose');
  } finally {
    dom.restore();
  }
});

test('paint(): genuine brush stroke resolves true after restore, updates 3D hillside N, and works on already-fresh N & shared window.__paintn', async () => {
  const dom = fakeDom();
  try {
    const engine = fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z });
    const sharedState = makePaintStateStub({ mode: 'shared', patches: emptyPatches() });
    let hillSynced = null;
    globalThis.window.__paintn = {
      busy: false,
      state: sharedState,
      hill: { setPatches: (p) => { hillSynced = p.slice(); } },
    };

    const ch = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null }, { skipClimb: true });
    assert.equal(engine.net._listeners.message.length, 0, 'reuses window.__paintn.state with zero extra net listeners');

    const pDone = ch.paint();
    await flush();
    dom.button('Start painting').fire('click');
    const canvas = dom.canvas();
    const top = 64 + 14;
    const s = Math.min((390 - 44) / GRID_W, (844 - top - 26) / GRID_H);
    const x0 = (390 - GRID_W * s) / 2;
    const y0 = top + (844 - top - 26 - GRID_H * s) / 2;
    const at = (cx, cy) => ({ clientX: x0 + cx * s, clientY: y0 + cy * s });

    // Steady stroke down the left leg of the N
    canvas.fire('pointerdown', { pointerId: 1, ...at(6, 4), timeStamp: 1000 });
    let t = 1000;
    for (let y = 6; y <= 54; y += 3) {
      t += 260;
      canvas.fire('pointermove', { pointerId: 1, ...at(6, y), timeStamp: t });
    }
    canvas.fire('pointerup', { pointerId: 1 });
    dom.button('Done').fire('click');
    await flush();
    dom.button('Back to campus').fire('click');

    assert.equal(await pDone, true, 'genuine brush contribution resolves true');
    assert.equal(dom.uiEl.style.visibility, '', 'HUD restored before resolving true');
    assert.equal(engine.follow.fixed, null, 'camera restored before resolving true');
    assert.ok(sharedState.patches.some((v) => v > 0), 'shared multiplayer paint state updated');
    assert.ok(hillSynced && hillSynced.some((v) => v > 0), 'existing paintn hill synced');
    const nMesh = engine.scene.getObjectByName('october:hillside-n');
    assert.ok(nMesh.material.uniforms.uPatches.value.some((v) => v > 0), '3D payoff hillside N updated');
    assert.ok(nMesh.material.uniforms.uRecent.value.some((v) => v > 0), '3D payoff recent coat highlight set');
    assert.equal(nMesh.material.uniforms.uHasStrokeTex.value, 1, '3D payoff exact brush stroke map populated');
    const strokeData = nMesh.material.uniforms.uStrokeTex.value.image.data;
    assert.ok(strokeData[(20 * GRID_W + 6) * 4] > 0, 'brushed left-leg cell recorded in stroke texture');
    assert.equal(strokeData[(20 * GRID_W + 42) * 4], 0, 'unbrushed right-leg cell stays 0 (preserves shared truth)');

    ch.dispose();

    // Already 100%-fresh N: touch-up strokes still succeed without soft-locking
    const freshState = makePaintStateStub({ mode: 'shared', patches: new Array(PATCHES).fill(GOAL) });
    globalThis.window.__paintn.state = freshState;
    const ch2 = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null }, { skipClimb: true });
    const pTouch = ch2.paint();
    await flush();
    dom.button('Start painting').fire('click');
    const c2 = dom.canvas();
    c2.fire('pointerdown', { pointerId: 1, ...at(6, 6), timeStamp: 2000 });
    for (let y = 9; y <= 45; y += 3) {
      c2.fire('pointermove', { pointerId: 1, ...at(6, y), timeStamp: 2000 + y * 80 });
    }
    c2.fire('pointerup', { pointerId: 1 });
    dom.button('Done').fire('click');
    await flush();
    dom.button('Back to campus').fire('click');
    assert.equal(await pTouch, true, 'touch-up on already-fresh N resolves true');
    ch2.dispose();
  } finally {
    dom.restore();
  }
});

test('paint(): dispose() mid-session cancels cleanly, restores HUD/camera/keys, and resolves false', async () => {
  const dom = fakeDom();
  try {
    const engine = fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z });
    const paintState = makePaintStateStub();
    const ch = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null }, { paintState, skipClimb: false });

    // Start climb (runs while RAF frames queue)
    const pClimb = ch.paint();
    await flush();
    assert.equal(dom.uiEl.style.visibility, 'hidden', 'HUD hidden during climb');
    assert.ok(engine.follow.fixed, 'camera fixed during climb');
    let captured = false;
    ch.onPaintKey({ key: 'm', stopImmediatePropagation() { captured = true; } });
    assert.ok(captured, 'map shortcut intercepted while painting');

    // Dispose mid-climb
    ch.dispose();
    assert.equal(await pClimb, false, 'dispose mid-climb resolves false');
    assert.equal(dom.uiEl.style.visibility, '', 'HUD restored on dispose');
    assert.equal(engine.follow.fixed, null, 'camera restored on dispose');
    captured = false;
    ch.onPaintKey({ key: 'm', stopImmediatePropagation() { captured = true; } });
    assert.equal(captured, false, 'key gate releases the HUD on dispose');
    assert.equal(dom.body.children.length, 0, 'climb UI removed on dispose');
  } finally {
    dom.restore();
  }
});

test('keyboard painting waits for the coat receipt, including rejection and disposal', async () => {
  const dom = fakeDom();
  const key = (chapter, name) => chapter.onPaintKey({ key: name, preventDefault() {}, stopImmediatePropagation() {} });
  try {
    for (const outcome of ['accepted', 'practice', 'declined', 'disposed']) {
      const state = makePaintStateStub({ mode: 'shared' });
      if (outcome === 'practice') state.start = async () => ({ mode: 'shared', counts: false, why: 'cap', patches: emptyPatches() });
      let settle, gains;
      state.finish = (_, brushGains) => new Promise(resolve => { gains = brushGains; settle = resolve; });
      const chapter = createOctoberChapter(fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z }),
        { hall: 'nye', college: 'engineering', ticks: 2 }, { paintState: state, skipClimb: true });
      const round = chapter.paint();
      await flush();
      dom.button('Start painting').fire('click');
      for (let i = 0; i < 18; i++) key(chapter, 'ArrowDown');
      dom.button('Done').fire('click');
      assert.ok(gains.some(gain => gain > 0), 'keyboard strokes paint real patch cells');
      key(chapter, 'Escape');
      assert.equal(dom.uiEl.style.visibility, 'hidden', 'waiting for the accepted coat');
      if (outcome === 'disposed') {
        chapter.dispose();
        assert.equal(await round, false);
      }
      settle({ counted: outcome === 'accepted', added: outcome === 'accepted' ? 4 : 0, why: outcome === 'practice' ? 'cap' : undefined });
      await flush();
      if (outcome !== 'disposed') dom.button('Back to campus').fire('click');
      assert.equal(await round, outcome === 'accepted' || outcome === 'practice');
      assert.equal(dom.uiEl.style.visibility, '');
      chapter.dispose();
    }
  } finally { dom.restore(); }
});

test('a late Paint the N module owns the first October round and restores its letter on exit', async () => {
  const dom = fakeDom();
  try {
    const engine = fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z });
    const backdrop = new THREE.Group();
    backdrop.name = 'the-n';
    engine.scene.add(backdrop);
    let loaded;
    engine.paintNReady = new Promise(resolve => { loaded = resolve; });
    const chapter = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 2 }, { skipClimb: true });
    chapter.draw(2);
    const waiting = chapter.paint();
    chapter.onPaintKey({ key: 'Escape', stopImmediatePropagation() {} });
    assert.equal(await waiting, false, 'a slow module load can be cancelled before the climb');
    assert.equal(chapter.stats().painting, false);
    assert.equal(dom.uiEl.style.visibility, '');
    const round = chapter.paint();
    await flush();
    assert.equal(dom.button('Start painting'), null);
    const shared = makePaintStateStub({ mode: 'shared' });
    const hill = createHill({ ...engine.ctx, scene: engine.scene });
    globalThis.window.__paintn = { state: shared, hill };
    loaded(globalThis.window.__paintn);
    await flush();
    assert.equal(chapter.stats().mode, 'shared');
    hill.update(0.1, engine.camera);
    assert.equal(hill.marker.visible, true, 'standalone proximity check shows the holder');
    assert.equal(hill.group.visible, false, 'its letter, sign and ring stay hidden together');
    assert.equal(backdrop.visible, false);
    dom.button('Start painting').fire('click');
    for (let i = 0; i < 18; i++) chapter.onPaintKey({key:'ArrowDown', preventDefault() {}, stopImmediatePropagation() {}});
    dom.button('Done').fire('click');
    await flush();
    dom.button('Back to campus').fire('click');
    assert.equal(await round, true);
    assert.ok(shared.patches.some(v => v > 0));
    chapter.dispose();
    assert.equal(hill.group.visible, true, 'restore the standalone hill on chapter exit');
    assert.equal(backdrop.visible, false, 'the standalone hill still replaces the plain backdrop');
    hill.dispose();
    assert.equal(backdrop.visible, true);
    assert.equal(shared._listenerCount(), 0);
  } finally { dom.restore(); }
});

test('a delayed brush respects a new map, busy activity or camera owner', async () => {
  const dom = fakeDom();
  try {
    for (const takeover of ['map', 'busy', 'camera', 'during round']) {
      const engine = fakeEngine({ px: TRAILHEAD.x, pz: TRAILHEAD.z });
      let loaded;
      engine.paintNReady = new Promise(resolve => { loaded = resolve; });
      const chapter = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 2 }, { skipClimb: true });
      const round = chapter.paint();
      const foreign = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
      if (takeover === 'map') document.querySelector = () => ({});
      if (takeover === 'busy') window.__paintn = { busy: true };
      if (takeover === 'camera') engine.follow.fixed = foreign;
      loaded();
      await flush();
      if (takeover === 'during round') {
        engine.follow.fixed = foreign;
        chapter.dispose();
      }
      assert.equal(await round, false, takeover);
      assert.equal(dom.uiEl.style.visibility, '');
      chapter.dispose();
      if (takeover === 'camera' || takeover === 'during round') assert.equal(engine.follow.fixed, foreign);
      delete document.querySelector;
      delete window.__paintn;
    }
  } finally { dom.restore(); }
});
