// node --test src/year/chapter/chapter.test.mjs  (no browser; three.js only for the marker test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { halls, colleges, text, fill, sunsetWindow, resolveChapter, checklist, createChapter, chapterData } from './index.js';
import { areaDistance, bbox, doorPoint, edgeDistance, makeMeasure, pointInRing } from './geometry.js';
import { createMarker } from './marker.js';

const root = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const world = JSON.parse(readFileSync(root('public/data/world.json'), 'utf8'));
const placeOf = (name) => world.places.find((p) => p.name === name);
const building = (id) => world.buildings.find((b) => b.id === id);

// The approved text, read from the design's table rows: | id | text | or | id | when | text |.
function approvedText() {
  const md = readFileSync(root('docs/designs/first-year-TEXT.md'), 'utf8');
  const out = {};
  for (const line of md.split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 2 || !/^[a-z][a-z0-9.]*$/.test(cells[0]) || cells[0] === 'id') continue;
    const header = md.slice(0, md.indexOf(line)).split('\n').reverse().find((l) => l.startsWith('| id |'));
    const col = header.split('|').slice(1, -1).map((c) => c.trim()).indexOf('text');
    let s = cells[col];
    s = s.replace(/\s*\*\([^)]*\)\*\s*$/, '');           // *(an editor's note)*
    s = s.replace(/\s*\(S\d[^)]*\)\s*$/, '');             // (S15), (S3; ...) source notes
    if (s.startsWith('*(') || s === '') continue;          // off.edge: an arrow, no text
    out[cells[0]] = s;
  }
  return out;
}

test('text dictionary is the approved text, word for word, and nothing else', () => {
  const approved = approvedText();
  assert.deepEqual(Object.keys(text).sort(), Object.keys(approved).sort());
  for (const [id, s] of Object.entries(approved)) assert.equal(text[id], s, id);
  assert.equal(text.disclaimer, readFileSync(root('src/config.js'), 'utf8').match(/DISCLAIMER = '([^']+)'/)[1]);
});

test('halls and colleges are the approved chips, in order, with unique ids', () => {
  assert.deepEqual(halls.map((h) => h.label), text['who.hall.chips'].split(' · '));
  assert.deepEqual(colleges.map((c) => c.label), text['who.college.chips'].split(' · '));
  for (const list of [halls, colleges]) {
    assert.equal(new Set(list.map((x) => x.id)).size, list.length);
    for (const x of list) { assert.match(x.id, /^[a-z-]+$/); assert.ok(x.label); }
  }
  assert.ok(!halls.some((h) => /canada/i.test(h.label)), 'Canada Hall is sophomores and up (S1)');
  assert.equal(colleges.at(-1).id, 'unsure');
});

test('every hall, college building and target resolves to a world.json place', () => {
  for (const h of chapterData.halls) assert.equal(placeOf(h.place)?.kind, 'building', h.place);
  for (const c of chapterData.colleges) {
    const p = placeOf(c.place);
    assert.equal(p?.kind, 'building', c.place);
    assert.ok(building(p.ref), c.place);
  }
  assert.equal(placeOf('John Mackay').kind, 'poi');
  assert.equal(placeOf('Argenta Hall').kind, 'building');
  assert.equal(placeOf('Manzanita Lake').kind, 'water');
});

test('the two map-name checks: Liberal Arts and Nursing point at the checked footprints', () => {
  // docs/year/FACTS-RECHECK.md M1, M2: the university's directory coordinates fall inside these two footprints
  const p = resolveChapter(world, { hall: 'argenta', college: 'liberal-arts' });
  assert.equal(p.targets[1].ref, 'w354410021');
  assert.equal(p.targets[1].label, 'Ansari Building');
  const n = resolveChapter(world, { hall: 'argenta', college: 'nursing' });
  assert.equal(n.targets[1].ref, 'w354410239');
  assert.equal(n.targets[1].label, 'William N. Pennington Health Sciences Building');
  assert.ok(!/Heath|Ansari Business/.test(JSON.stringify(colleges)), 'map spellings never reach the player');
});

test('each hall door is outside its own footprint, within 2 m of the edge, and not in a building or water', () => {
  for (const h of chapterData.halls) {
    const { door } = resolveChapter(world, { hall: h.id, college: 'unsure' });
    const b = building(placeOf(h.place).ref);
    assert.ok(!pointInRing(b.fp, door.x, door.z), h.id);
    let edge = Infinity;
    for (let i = 0, j = b.fp.length - 1; i < b.fp.length; j = i++) {
      const [ax, az] = b.fp[j], [bx, bz] = b.fp[i];
      const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((door.x - ax) * dx + (door.z - az) * dz) / (dx * dx + dz * dz || 1)));
      edge = Math.min(edge, Math.hypot(ax + t * dx - door.x, az + t * dz - door.z));
    }
    assert.ok(edge <= 2, `${h.id} door ${edge.toFixed(2)} m from the edge`);
    for (const o of world.buildings) assert.ok(!pointInRing(o.fp, door.x, door.z), `${h.id} door inside ${o.name || o.id}`);
    for (const a of world.areas.filter((x) => x.kind === 'water')) assert.ok(areaDistance(a, door.x, door.z) > 0, `${h.id} door in water`);
    assert.ok(Number.isFinite(door.heading));
  }
});

test('doorPoint skips blocked spots and takes the next nearest', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const free = doorPoint(sq, { x: 5, z: -3 }, () => false);
  assert.deepEqual([free.x, free.z], [5, -1.5]);
  const moved = doorPoint(sq, { x: 5, z: -3 }, (x, z) => z < 0);
  assert.ok(moved.z >= 0 && (moved.x < 0 || moved.x > 10), JSON.stringify(moved));
});

test('statue: inside within 12 m, outside beyond 25 m, distance to the 12 m circle', () => {
  const { targets } = resolveChapter(world, { hall: 'argenta', college: 'science' });
  const s = targets[0], p = placeOf('John Mackay');
  assert.deepEqual([s.x, s.z], [p.x, p.z]);
  const at = (d) => s.measure(p.x + d, p.z);
  assert.deepEqual(at(11.9), { inside: true, outside: false, distance: 0 });
  assert.equal(at(12.1).inside, false);
  assert.equal(at(24.9).outside, false);
  assert.equal(at(25.1).outside, true);
  assert.ok(Math.abs(at(112).distance - 100) < 1e-9);
});

test('buildings: the footprint box grown by 8 m (college and Argenta Hall)', () => {
  const { targets } = resolveChapter(world, { hall: 'nye', college: 'engineering' });
  for (const [t, ref] of [[targets[1], 'w960774288'], [targets[2], 'w354410026']]) {
    const xs = building(ref).fp.map((q) => q[0]);
    const maxx = Math.max(...xs), z = t.z;
    assert.equal(t.measure(maxx + 7.9, z).inside, true);
    assert.equal(t.measure(maxx + 8.1, z).inside, false);
    assert.equal(t.measure(maxx + 8.1, z).outside, true);
    assert.ok(Math.abs(t.measure(maxx + 18, z).distance - 10) < 1e-9);
  }
  assert.equal(targets[2].label, 'Argenta Hall');
  assert.equal(targets[2].building, 'Argenta Hall');
});

test('lake: within 30 m of the water edge or on the water; the island counts', () => {
  const { targets } = resolveChapter(world, { hall: 'juniper', college: 'business' });
  const lake = targets[3];
  const area = world.areas.find((a) => a.id === 'r3750573');
  const onWater = lake.measure(lake.x, lake.z);
  assert.equal(onWater.inside, true);
  assert.equal(onWater.distance, 0);
  // walk east from the place point until 30 m past the water's edge
  let x = lake.x;
  while (areaDistance(area, x, lake.z) < 29.5) x += 0.25;
  assert.equal(lake.measure(x, lake.z).inside, true);
  while (areaDistance(area, x, lake.z) <= 30.5) x += 0.25;
  const off = lake.measure(x, lake.z);
  assert.equal(off.inside, false);
  assert.equal(off.outside, true);
  assert.ok(off.distance > 0 && off.distance < 1);
  const [hx, hz] = area.holes[0][0];
  assert.equal(lake.measure(hx, hz).inside, true);
});

test('measure rules are plain data', () => {
  const m = makeMeasure({ type: 'circle', inside: 1, outside: 2 }, { point: { x: 0, z: 0 } });
  assert.deepEqual(m(1.5, 0), { inside: false, outside: false, distance: 0.5 });
  assert.throws(() => makeMeasure({ type: 'cone' }, {}));
});

test('targets, lines, sunset window and fill', () => {
  assert.deepEqual(sunsetWindow, { min: -2, max: 4 });
  assert.deepEqual(checklist('unsure'), [text['ch1.t1'], text['ch1.t2.unsure'], text['ch1.t3'], text['ch1.t4']]);
  assert.equal(checklist('business')[1], 'Find John Tulloch Business Building');
  assert.equal(fill('ch1.body', { hall: 'Nevada LLC Hall' }).startsWith('Your boxes are in Nevada LLC Hall.'), true);
  assert.equal(fill('chip', { mon: 'Aug', place: 'John Mackay statue', n: 180 }), 'Aug · John Mackay statue · 180 m');
  assert.equal(fill('ch1.t4.wait', {}), 'Sunset is in {m} min.');
  assert.throws(() => fill('nope'));
  assert.throws(() => resolveChapter(world, { hall: 'canada', college: 'science' }));
});

function fakeEngine() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 30000);
  camera.position.set(0, 50, 0); camera.lookAt(0, 0, -10); camera.updateMatrixWorld();
  const player = { x: 0, z: 0, heading: 0, mode: 'walk' };
  return { scene, camera, player, playing: true, ctx: { THREE, world, heightAt: () => 0, waterAt: () => false },
    collision: { solidAt: () => false } };
}

test('createChapter: contract shape, the four targets in order, null when done, marker cleans up', () => {
  const engine = fakeEngine();
  const ch = createChapter(engine, { hall: 'sierra', college: 'liberal-arts', ticks: 0, doneDate: null });
  assert.ok(Number.isFinite(ch.door.x) && Number.isFinite(ch.door.z));
  assert.deepEqual([0, 1, 2, 3].map((t) => ch.target(t).label), ['John Mackay statue', 'Ansari Building', 'Argenta Hall', 'Manzanita Lake']);
  for (let t = 0; t < 4; t++) {
    const g = ch.target(t);
    for (const k of ['x', 'z', 'label', 'building']) assert.ok(k in g, k);
    assert.deepEqual(Object.keys(ch.measure(t, 0, 0)).sort(), ['distance', 'inside', 'outside']);
  }
  assert.equal(ch.target(4), null);
  assert.equal(ch.measure(4, 0, 0).inside, false);
  assert.deepEqual(ch.lines.length, 4);
  const before = engine.scene.children.length;
  ch.draw(0);
  assert.equal(engine.scene.children.length, before + 1);
  assert.equal(ch.stats().visible, true);
  ch.draw(4);
  assert.equal(ch.stats().visible, false);
  engine.playing = false; ch.draw(1); assert.equal(ch.stats().visible, false);
  ch.dispose();
  assert.equal(engine.scene.children.length, before);
});

test('createChapter: a door the collision calls blocked is not used', () => {
  const engine = fakeEngine();
  const free = createChapter(engine, { hall: 'juniper', college: 'science', ticks: 0, doneDate: null }).door;
  engine.collision.solidAt = (x, y, z) => Math.hypot(x - free.x, z - free.z) < 0.5;
  const other = createChapter(engine, { hall: 'juniper', college: 'science', ticks: 0, doneDate: null }).door;
  assert.ok(Math.hypot(other.x - free.x, other.z - free.z) >= 0.5);
});

// ---- the marker on a phone (issue #120): a small DOM stand-in with the touch layout of src/ui/touch.js at 390x844.
// Elements are hit-tested by rectangle, top first, skipping pointer-events: none, like document.elementsFromPoint.
class FakeEl {
  constructor(tag, cls = '', rect = null, pointer = true) {
    this.tagName = tag.toUpperCase(); this.className = cls; this.rect = rect; this.pointer = pointer;
    this.children = []; this.parent = null; this.hidden = false; this.style = {}; this.attrs = {};
    const el = this;
    this.classList = { toggle(c, on) { const s = new Set(el.className.split(' ').filter(Boolean)); (on ?? !s.has(c)) ? s.add(c) : s.delete(c); el.className = [...s].join(' '); } };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  appendChild(c) { c.parent?.children.splice(c.parent.children.indexOf(c), 1); c.parent = this; this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(c); }
  remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } }
  contains(o) { for (let e = o; e; e = e.parent) if (e === this) return true; return false; }
  matches(sel) { const cls = this.className.split(' '); return sel.split(',').some((s) => { s = s.trim(); return s.startsWith('.') && cls.includes(s.slice(1)); }); }
  get isConnected() { return true; }
}

function phoneDom({ controls = [] } = {}) {
  const W = 390, H = 844;
  const body = new FakeEl('body'), head = new FakeEl('head');
  const canvas = new FakeEl('canvas', '', [0, 0, W, H]);
  const ui = new FakeEl('div', 'unr-ui', [0, 0, W, H], false); ui.id = 'ui';
  const touch = new FakeEl('div', 'touch', [0, 0, W, H], false);
  const look = new FakeEl('div', 'touch-look', [0, 0, W, H]);
  const joyZone = new FakeEl('div', 'joy-zone', [0, H - 230, 230, H]);
  const joyBase = new FakeEl('div', 'joy-base', [26, H - 158, 154, H - 30]);
  const btns = new FakeEl('div', 'touch-btns', [200, H - 260, W, H], false);
  const jump = new FakeEl('button', 'touch-btn t-jump', [W - 96, H - 110, W - 18, H - 32]);
  joyZone.appendChild(joyBase); btns.appendChild(jump); touch.append(look, joyZone, btns); ui.appendChild(touch);
  for (const c of controls) ui.appendChild(c);
  body.append(canvas, ui);
  const byId = { ui };
  // paint order, top first: later-added UI over the touch layer (higher z-index in ui.css), the canvas last
  const order = () => [...controls, jump, btns, joyBase, joyZone, look, touch, ui, canvas];
  const document = {
    head, body,
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new FakeEl(tag),
    querySelector: (sel) => (sel === '.unr-ui' ? ui : null),
    elementsFromPoint: (x, y) => order().filter((e) => e.pointer && !e.hidden && e.rect
      && x >= e.rect[0] && x <= e.rect[2] && y >= e.rect[1] && y <= e.rect[3]),
  };
  document.elementFromPoint = (x, y) => document.elementsFromPoint(x, y)[0] || null;
  return { document, W, H, ui };
}

function withPhone(opts, fn) {
  const dom = phoneDom(opts);
  const saved = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  Object.assign(globalThis, { document: dom.document, innerWidth: dom.W, innerHeight: dom.H });
  try { return fn(dom); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }
}

function phoneEngine() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 390 / 844, 0.3, 30000);
  camera.position.set(0, 1.6, 0); camera.updateMatrixWorld(); // looking down -z, no rotation
  return { scene, camera, player: { x: 0, z: 0, heading: 0, mode: 'walk' }, playing: true, ctx: { THREE, heightAt: () => 0 } };
}

const arrowOf = (dom) => dom.ui.children.find((c) => c.className === 'yr-edge');
function arrowAt(dom) {
  const a = arrowOf(dom);
  const m = /^translate\(([^p]+)px, ([^p]+)px\) rotate\(([^r]+)rad\)$/.exec(a.style.transform || '');
  assert.ok(m, `arrow transform "${a.style.transform}"`);
  const [x, y, r] = m.slice(1).map(Number);
  for (const n of [x, y, r]) assert.ok(Number.isFinite(n), `arrow transform "${a.style.transform}"`);
  return { x, y, r };
}

test('marker on a touch screen: the clear drag-to-look layer does not hide the locator', () => withPhone({}, (dom) => {
  const engine = phoneEngine();
  const marker = createMarker(engine);
  marker.draw({ x: 0, z: -40, top: null }); // straight ahead, 40 m: on screen
  const label = new THREE.Vector3(0, 3, -40).project(engine.camera);
  const locator = engine.scene.getObjectByName('year:locator').position.clone().project(engine.camera);
  assert.ok(Math.abs((locator.y - label.y) * dom.H / 2 - 28) < 0.01, 'diamond clears the canvas label');
  assert.equal(marker.stats().locator, true);
  assert.equal(arrowOf(dom).hidden, true);
  marker.dispose();
}));

test('marker on a touch screen: a real control over the place swaps the locator for the edge arrow', () => {
  const chip = new FakeEl('div', 'chip', [150, 350, 240, 380]); // the locator sits above the place label near (195, 369)
  withPhone({ controls: [chip] }, (dom) => {
    const marker = createMarker(phoneEngine());
    marker.draw({ x: 0, z: -40, top: null });
    assert.equal(marker.stats().locator, false);
    assert.equal(arrowOf(dom).hidden, false);
    const { y } = arrowAt(dom);
    assert.ok(Math.abs(y - 30) < 1, `arrow at the top edge, y=${y}`);
    marker.dispose();
  });
});

test('marker on a touch screen: the edge arrow stays at the edge unless a control is there', () => {
  withPhone({}, (dom) => {
    const marker = createMarker(phoneEngine());
    marker.draw({ x: 30, z: 30, top: null }); // behind, to the right
    assert.equal(marker.stats().locator, false);
    const { x } = arrowAt(dom);
    assert.ok(Math.abs(x - (dom.W - 30)) < 1, `arrow at the right edge, x=${x}`);
    marker.dispose();
  });
  // a pill at the right edge: the arrow slides one step (36 px) inward, past it
  withPhone({ controls: [new FakeEl('div', 'chip', [330, 380, 390, 470])] }, (dom) => {
    const marker = createMarker(phoneEngine());
    marker.draw({ x: 40, z: 0, top: null });
    const { x, y } = arrowAt(dom);
    assert.ok(Math.abs(x - (dom.W - 30 - 36)) < 1 && y > 380 && y < 470, `arrow slid past the pill to ${x}, ${y}`);
    marker.dispose();
  });
});

test('steady edge arrow reuses its hit test while a new bearing is checked immediately', () => withPhone({}, (dom) => {
  const marker = createMarker(phoneEngine());
  const hitTest = dom.document.elementsFromPoint;
  let calls = 0;
  dom.document.elementsFromPoint = (...args) => { calls++; return hitTest(...args); };
  const spot = { x: 40, z: 0, top: null };
  marker.draw(spot);
  assert.equal(calls, 1);
  marker.draw(spot);
  assert.equal(calls, 1);
  marker.draw({ ...spot, x: -40 });
  assert.equal(calls, 2);
  marker.dispose();
}));

test('marker: a place exactly sideways gives a finite arrow pointing that way', () => withPhone({}, (dom) => {
  const marker = createMarker(phoneEngine());
  for (const [px, edge] of [[40, dom.W - 30], [-40, 30]]) {
    marker.draw({ x: px, z: 0, top: null }); // camera-space z is exactly 0
    const { x, r } = arrowAt(dom);
    assert.ok(Math.abs(x - edge) < 1, `x=${x}`);
    assert.ok(px > 0 ? Math.abs(r) < 0.2 : Math.abs(Math.abs(r) - Math.PI) < 0.2, `rotation ${r}`);
  }
  marker.draw({ x: 0, z: 40, top: 30 }); // a tall roof straight behind the player
  const { y, r } = arrowAt(dom);
  assert.ok(Math.abs(y - (dom.H - 30)) < 1);
  assert.ok(Math.abs(r - Math.PI / 2) < 0.01);
  marker.dispose();
}));

// ---- the Juniper Hall door against the world's footprints, with the controller's capsule (src/year/chapter/index.js)
function footprintEngine() {
  const shapes = [...world.buildings.map((b) => ({ ring: b.fp, holes: [] })),
    ...world.areas.filter((a) => a.kind === 'water').map((a) => ({ ring: a.ring, holes: a.holes || [] }))].map((s) => ({ ...s, box: bbox(s.ring) }));
  const near = (x, z, r) => shapes.filter(({ box }) => x >= box.minx - r && x <= box.maxx + r && z >= box.minz - r && z <= box.maxz + r);
  const inside = (s, x, z) => pointInRing(s.ring, x, z) && !s.holes.some((h) => pointInRing(h, x, z));
  const engine = fakeEngine();
  engine.collision = {
    solidAt: (x, y, z) => near(x, z, 0).some((s) => inside(s, x, z)),
    resolve: (x, z, r) => ({ hit: near(x, z, r).some((s) => inside(s, x, z) || edgeDistance(s.ring, x, z) < r) }),
  };
  return { engine, hit: (x, z, r) => engine.collision.resolve(x, z, r).hit };
}

test('Juniper Hall door: outside the lake sunset radius, on a walkable edge, with room to start toward the statue', () => {
  const { engine, hit } = footprintEngine();
  const statue = placeOf('John Mackay');
  const lakeArea = world.areas.find((a) => a.id === 'r3750573');
  for (const h of chapterData.halls) {
    const ch = createChapter(engine, { hall: h.id, college: 'science', ticks: 3, doneDate: null });
    const { x, z } = ch.door;
    const fp = building(placeOf(h.place).ref).fp;
    assert.equal(ch.measure(3, x, z).inside, false, `${h.id} door inside the lake radius`);
    assert.ok(areaDistance(lakeArea, x, z) > 30 + chapterData.door.lakeMargin - 0.01, `${h.id} door ${areaDistance(lakeArea, x, z).toFixed(2)} m from the lake`);
    assert.ok(!pointInRing(fp, x, z) && edgeDistance(fp, x, z) <= 2, `${h.id} door ${edgeDistance(fp, x, z).toFixed(2)} m from its edge`);
    assert.ok(!hit(x, z, 0.34), `${h.id} door: the capsule fits`);
    if (h.id !== 'juniper') continue;
    // six one-metre steps toward the statue are clear for the capsule
    const dx = statue.x - x, dz = statue.z - z, l = Math.hypot(dx, dz);
    for (let s = 0; s <= 6; s++) assert.ok(!hit(x + s * dx / l, z + s * dz / l, 0.34), `juniper step ${s} blocked`);
    // the door used to face the lake from 18 m; it is on the building's south-west side now
    assert.ok(x < -70 && z < 526, `juniper door at ${x}, ${z}`);
  }
});

test('Nye door has room for the opening camera and a clear view across the courtyard', () => {
  const { engine, hit } = footprintEngine();
  const { door } = createChapter(engine, { hall: 'nye', college: 'unsure' });
  const statue = placeOf('John Mackay');
  const dx = statue.x - door.x, dz = statue.z - door.z, length = Math.hypot(dx, dz);
  for (let metres = -7; metres <= 25; metres += 0.25) {
    assert.ok(!hit(door.x + metres * dx / length, door.z + metres * dz / length, 0.34), `blocked at ${metres} m`);
  }
});
