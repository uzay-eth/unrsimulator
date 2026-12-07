// node --test src/year/chapter/locator.test.mjs  (no browser; three.js only for the camera)
// The next-place locator and edge arrow (issue #120), with boxes measured in the public build (release 20, a9fc98c5) at
// 390x844 and 375x667 with touch, and at 1440x900 with a mouse. These boxes are from Chromium on a Linux CI machine. The runs
// kept in docs/wave2/ui/locator/measured/ are from Chromium on a Mac, whose fonts make the pills with words narrower
// (the clock 161.7 px to its right edge, not 178.1; the chapter chip 344.3, not 380; its list hint 139.1, not 150.1; the
// chat pill 131.4, not 135.1): two real layouts of the same build. The phone list also has the "Drag to look around"
// caption of the first seconds, which the kept runs were too late for, and leaves out the XP pop-up they caught.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createMarker } from './marker.js';
import {
  CLEAR_LAYERS, KEEP_CLEAR, paints, coveredBy, boxHits, screenDirection, edgePoint, placeArrow, arrowTransform,
  EDGE_MARGIN, EDGE_MAX, EDGE_HITS, ARROW_R, clampSpot, unseen,
} from './locator.js';

// ---- measured boxes: [left, top, right, bottom] in CSS px; `pe: false` is pointer-events: none (a hit test misses it)
const box = (cls, r, pe = true) => ({ cls, left: r[0], top: r[1], right: r[2], bottom: r[3], pe });
const PHONE = { W: 390, H: 844, boxes: [
  box('joy-base', [26, 686, 154, 814]),
  box('touch-btn t-run', [302, 666, 362, 726]),
  box('touch-btn t-emote', [224, 694, 280, 750]),
  box('touch-btn t-jump', [292, 738, 372, 818]),
  box('touch-btn t-broom', [224, 762, 280, 818]),
  box('chat-bar', [10, 564, 135.1, 608]),
  box('yr-chip', [10, 464, 380, 508]),
  box('yr-chip-hint', [10, 423.6, 150.1, 456], false),
  box('snow-throw-btn', [306, 520, 372, 586]),
  box('snow-carry-row', [257.7, 488.6, 372, 514], false),
  box('hud-caption show', [97.5, 529.9, 292.5, 585.9], false),
  box('mmo-scroll', [12, 116.7, 56, 160.7]),
  box('mmo-track', [62, 118, 246, 165.3]),
  box('mmo-bottom', [12, 62, 219, 116]),
  box('calm-clock', [12, 12, 178.1, 56]),
  box('calm-menu-btn', [212, 12, 256, 56]),
  box('minimap', [266, 12, 378, 124]),
  box('calm-place', [266, 132, 378, 145.5], false),
  box('real-loading-status', [207.9, 173, 378, 195.8], false),
], layers: [
  // the clear touch layers (src/ui/touch.js): drag-to-look over everything, the stick's zone, the buttons' box
  box('touch', [0, 0, 390, 844], false), box('touch-look', [0, 0, 390, 844]), box('joy-zone', [0, 614, 230, 844]),
  box('touch-btns', [200, 584, 390, 844], false),
] };
const SMALL = { W: 375, H: 667, boxes: [
  box('joy-base', [26, 509, 154, 637]),
  box('touch-btn t-run', [287, 489, 347, 549]),
  box('touch-btn t-emote', [209, 517, 265, 573]),
  box('touch-btn t-jump', [277, 561, 357, 641]),
  box('touch-btn t-broom', [209, 585, 265, 641]),
  box('chat-bar', [10, 387, 162.1, 431]),
  box('yr-chip', [10, 287, 365, 331]),
  box('yr-chip-hint', [10, 246.6, 150.1, 279], false),
  box('snow-throw-btn', [291, 343, 357, 409]),
  box('snow-carry-row', [242.7, 311.6, 357, 337], false),
  box('mmo-scroll', [12, 116.5, 56, 160.5]),
  box('mmo-track', [62, 118, 241, 165.3]),
  box('mmo-bottom', [12, 62, 219, 116]),
  box('calm-clock', [12, 12, 178.1, 56]),
  box('calm-menu-btn', [197, 12, 241, 56]),
  box('minimap', [251, 12, 363, 124]),
  box('calm-place', [251, 132, 363, 145.5], false),
  box('real-loading-status', [192.9, 173, 363, 195.8], false),
], layers: [
  // not measured (they draw nothing): the sizes of src/ui/ui.css at this width
  box('touch', [0, 0, 375, 667], false), box('touch-look', [0, 0, 375, 667]), box('joy-zone', [0, 437, 230, 667]),
  box('touch-btns', [185, 407, 375, 667], false),
] };
const DESKTOP = { W: 1440, H: 900, boxes: [
  box('yr-month', [16, 16, 102.8, 44.4], false),
  box('yr-chip', [16, 52.4, 349.2, 96.4]),
  box('yr-chip-hint', [16, 104.4, 156.1, 136.8], false),
  box('mmo-scroll', [14, 146.9, 60, 192.9]),
  box('mmo-track', [68, 148, 300, 197.3]),
  box('calm-clock', [608.4, 16, 831.6, 56]),
  box('calm-menu-btn', [1222, 16, 1266, 60]),
  box('minimap', [1276, 16, 1424, 164]),
  box('calm-place', [1276, 172, 1424, 186.8], false),
  box('chat-bar', [14, 842, 139.1, 886]),
  box('mmo-bottom', [391, 806, 1049, 888]),
  box('snow-carry-row', [1286.7, 774.6, 1420, 802], false),
  box('snow-throw-btn', [1354, 810, 1420, 876]),
  box('real-loading-status', [1257.9, 869.2, 1428, 892], false),
], layers: [] };
const SIZES = { '390x844': PHONE, '375x667': SMALL, '1440x900': DESKTOP };

const overlapPx = (b, x, y, r = ARROW_R) => {
  const w = Math.min(x + r, b.right) - Math.max(x - r, b.left), h = Math.min(y + r, b.bottom) - Math.max(y - r, b.top);
  return w > 0 && h > 0 ? [w, h] : null;
};
// the hit test of a browser over these boxes: top first, pointer-events: none skipped, the canvas last
const hitList = (size) => (x, y) => [...size.boxes, ...size.layers].filter((b) => b.pe && boxHits(b, x, y))
  .map((b) => (CLEAR_LAYERS.split(', ').some((s) => b.cls.split(' ').includes(s.slice(1))) ? 'clear' : 'ui')).concat('stop');
const hitOf = (size) => { const list = hitList(size); return (x, y) => coveredBy(list(x, y), null, x, y); };

// ---- what counts as an obstruction
test('the clear touch layers and anything that draws nothing are looked through; controls and pills are not', () => {
  // at the phone's on-screen locator (195, 394): the hit list is drag-to-look, then the canvas
  const at = hitList(PHONE)(195, 394);
  assert.deepEqual(at, ['clear', 'stop']);
  assert.equal(coveredBy(at, [], 195, 394), false, 'the drag-to-look layer does not hide the locator');
  assert.equal(coveredBy(['clear', 'clear', 'ui', 'stop'], [], 0, 0), true, 'the stick base under the stick zone does');
  assert.equal(coveredBy(['stop', 'ui'], [], 0, 0), false, 'the canvas or a building label first: the world');
  // the drag-to-look layer's style, a button's, the hint pill's (text), an icon
  assert.equal(paints({ background: 'rgba(0, 0, 0, 0)', border: 0 }), false);
  assert.equal(paints({ background: 'rgba(9, 20, 36, 0.62)' }), true);
  assert.equal(paints({ background: 'rgba(0, 0, 0, 0)', border: 1, borderColor: 'rgba(255, 255, 255, 0.2)' }), true);
  assert.equal(paints({ background: 'rgba(0, 0, 0, 0)', border: 1, borderColor: 'rgba(0, 0, 0, 0)' }), false);
  assert.equal(paints({ text: true }), true);
  assert.equal(paints({ tag: 'svg' }), true);
  assert.equal(paints({ shadow: 'rgba(0, 0, 0, 0.4) 0px 1px 4px 0px' }), true);
});

test('a display-only pill (pointer-events: none) over the locator counts, through its box', () => {
  const hint = PHONE.boxes.find((b) => b.cls === 'yr-chip-hint');
  const x = 80, y = 440; // inside the list hint under the chapter chip
  const at = hitList(PHONE)(x, y);
  assert.deepEqual(at, ['clear', 'stop'], 'a hit test does not see the pill');
  assert.equal(coveredBy(at, [], x, y), false);
  assert.equal(coveredBy(at, [hint], x, y), true);
});

test('every control and pill measured in the game is in KEEP_CLEAR; the clear layers are not', () => {
  const sels = KEEP_CLEAR.split(',').map((s) => s.trim());
  const listed = (cls) => sels.some((s) => s.split('.').filter(Boolean).every((c) => cls.split(' ').includes(c)));
  for (const size of Object.values(SIZES)) {
    for (const b of size.boxes) assert.ok(listed(b.cls), `${b.cls} is kept clear`);
    for (const b of size.layers) assert.ok(!listed(b.cls), `${b.cls} is not`);
  }
});

// ---- where the arrow goes
const P = new THREE.PerspectiveCamera(60, 390 / 844, 0.3, 30000).projectionMatrix.elements;

test('a place exactly sideways (camera-space z = 0) and straight behind give a finite arrow pointing that way', () => {
  for (const [x, edge, angle] of [[40, 390 - EDGE_MARGIN, 0], [-40, EDGE_MARGIN, Math.PI]]) {
    const d = screenDirection(x, 0, 0, P);
    assert.equal(d.behind, true);
    const e = edgePoint(d.sx, d.sy, d.behind, 390, 844);
    for (const n of [e.x, e.y, e.ux, e.uy, e.angle]) assert.ok(Number.isFinite(n));
    assert.ok(Math.abs(e.x - edge) < 1e-9 && Math.abs(e.y - 422) < 1e-9, `${e.x}, ${e.y}`);
    assert.ok(Math.abs(Math.abs(e.angle) - angle) < 1e-9);
    assert.match(arrowTransform(e.x, e.y, e.angle), /^translate\(\d+(\.\d)?px, \d+(\.\d)?px\) rotate\(-?\d+\.\d{3}rad\)$/);
  }
  // a hair in front of sideways is projected and still points to the side; a tall roof straight behind points down
  const near = screenDirection(40, 0, -1e-4, P);
  assert.equal(near.behind, false);
  assert.ok(Math.abs(edgePoint(near.sx, near.sy, false, 390, 844).angle) < 1e-6);
  const roof = screenDirection(0, 30, 40, P);
  const e = edgePoint(roof.sx, roof.sy, roof.behind, 390, 844);
  assert.ok(Math.abs(e.angle - Math.PI / 2) < 1e-9 && Math.abs(e.y - (844 - EDGE_MARGIN)) < 1e-9);
  // nothing can make the transform invalid
  for (const [sx, sy, behind] of [[NaN, 0, true], [0, NaN, false], [Infinity, 1, false], [0, 0, true], [0, 0, false]]) {
    const q = edgePoint(sx, sy, behind, 390, 844);
    const t = arrowTransform(q.x, q.y, q.angle);
    assert.ok(!/NaN|Infinity/.test(t), t);
  }
  assert.equal(arrowTransform(NaN, Infinity, NaN), 'translate(0.0px, 0.0px) rotate(0.000rad)');
});

// the edge point for a bearing on screen in degrees (0 = right, 90 = down), from a direction behind the camera
const edgeAt = (deg, W, H) => { const a = (deg * Math.PI) / 180; return edgePoint(Math.cos(a) / W, Math.sin(a) / H, true, W, H); };

test('the arrow never sits on a control or a pill at any bearing, and stays near the edge (390x844, 375x667, 1440x900)', () => {
  for (const [name, size] of Object.entries(SIZES)) {
    const { W, H, boxes } = size;
    const hit = hitOf(size);
    let worst = 0;
    for (let deg = 0; deg < 360; deg += 1) {
      const e = edgeAt(deg, W, H);
      const p = placeArrow(e.x, e.y, e.ux, e.uy, hit, boxes, { W, H });
      for (const b of boxes) assert.equal(overlapPx(b, p.x, p.y), null, `${name} ${deg}°: arrow at ${p.x.toFixed(1)}, ${p.y.toFixed(1)} on ${b.cls}`);
      assert.ok(p.x >= EDGE_MARGIN - 0.5 && p.x <= W - EDGE_MARGIN + 0.5 && p.y >= EDGE_MARGIN - 0.5 && p.y <= H - EDGE_MARGIN + 0.5);
      assert.ok(p.inset <= EDGE_MAX);
      worst = Math.max(worst, p.inset);
    }
    assert.ok(worst <= EDGE_MAX, `${name}: at most ${EDGE_MAX} px inward (${worst})`);
  }
});

test('phone, the three bearings where release 20 put the arrow on a control: now clear and at the edge', () => {
  const { W, H, boxes } = PHONE;
  const hit = hitOf(PHONE);
  // [bearing on screen in degrees (0 = right, 90 = down), the control the arrow sat on in release 20]
  for (const [deg, on] of [[180, 'yr-chip-hint'], [135, 'chat-bar'], [45, 'snow-throw-btn']]) {
    const e = edgeAt(deg, W, H);
    const p = placeArrow(e.x, e.y, e.ux, e.uy, hit, boxes, { W, H });
    assert.equal(boxes.filter((b) => overlapPx(b, p.x, p.y)).length, 0, `${deg}°`);
    assert.ok(Math.abs(Math.atan2(e.uy, e.ux) * 180 / Math.PI - (deg > 180 ? deg - 360 : deg)) < 1e-6);
    assert.ok(p.inset <= 36 && Math.abs(p.shift) <= 72, `${deg}°: ${p.inset} px inward, ${p.shift} px along (on ${on} before)`);
  }
});

// ---- the marker itself, in a small DOM built from the measured boxes (top first, like elementsFromPoint)
class El {
  constructor(tag, cls = '', r = null, pe = true) {
    this.tagName = tag.toUpperCase(); this.className = cls; this.r = r; this.pe = pe;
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
  matches(sel) {
    const cls = this.className.split(' ');
    return sel.split(',').some((s) => { s = s.trim(); return s.startsWith('.') && s.split('.').filter(Boolean).every((c) => cls.includes(c)); });
  }
  closest(sel) { for (let e = this; e; e = e.parent) if (sel === '[hidden]' ? e.hidden : e.matches(sel)) return e; return null; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter((e) => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { const [l, t, r, b] = this.r || [0, 0, 0, 0]; return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }; }
  get isConnected() { return true; }
}

function gameDom(size, extra = []) {
  const { W, H } = size;
  const body = new El('body'), head = new El('head'), canvas = new El('canvas', '', [0, 0, W, H]);
  const ui = new El('div', 'unr-ui', [0, 0, W, H], false); ui.id = 'ui';
  const els = [...size.layers, ...size.boxes, ...extra].map((b) => new El('div', b.cls, [b.left, b.top, b.right, b.bottom], b.pe));
  ui.append(...els);
  body.append(canvas, ui);
  // paint order, top first: the HUD over the touch layers (the arrow is pointer-events: none and never hit)
  const order = () => [...els].reverse().concat(ui, canvas);
  const document = {
    head, body,
    getElementById: (id) => (id === 'ui' ? ui : null),
    createElement: (tag) => new El(tag),
    querySelector: (sel) => (sel === '.unr-ui' ? ui : null),
    elementsFromPoint: (x, y) => order().filter((e) => e.pe && !e.hidden && e.r && boxHits({ left: e.r[0], top: e.r[1], right: e.r[2], bottom: e.r[3] }, x, y)),
  };
  document.elementFromPoint = (x, y) => document.elementsFromPoint(x, y)[0] || null;
  return { document, W, H, ui };
}

function withDom(dom, fn) {
  const saved = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  Object.assign(globalThis, { document: dom.document, innerWidth: dom.W, innerHeight: dom.H });
  try { return fn(dom); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }
}

// the camera of the game at that size, at the eye height of the follow camera, looking along -z (the place is at 0, -40)
function engineAt(size, yawDeg = 0) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, size.W / size.H, 0.3, 30000);
  camera.position.set(0, 1.6, 0); camera.rotation.y = (yawDeg * Math.PI) / 180; camera.updateMatrixWorld();
  return { scene, camera, player: { x: 0, z: 0, heading: 0, mode: 'walk' }, playing: true, ctx: { THREE, heightAt: () => 0 } };
}
const SPOT = { x: 0, z: -40, top: null };
function arrowBox(dom) {
  const a = dom.ui.children.find((c) => c.className === 'yr-edge');
  if (!a || a.hidden) return null;
  const m = /^translate\(([^p]+)px, ([^p]+)px\) rotate\(([^r]+)rad\)$/.exec(a.style.transform || '');
  assert.ok(m, `arrow transform "${a.style.transform}"`);
  const [x, y, r] = m.slice(1).map(Number);
  for (const n of [x, y, r]) assert.ok(Number.isFinite(n), a.style.transform);
  return { x, y, r };
}
const locatorOf = (engine) => engine.scene.getObjectByName('year:locator');
const screenOf = (engine, size) => {
  const p = locatorOf(engine).position.clone().project(engine.camera);
  return { x: ((p.x + 1) / 2) * size.W, y: ((1 - p.y) / 2) * size.H };
};

test('marker, phone: the locator is drawn through the touch layers, and the arrow stays hidden', () => withDom(gameDom(PHONE), (dom) => {
  const engine = engineAt(PHONE);
  const marker = createMarker(engine);
  marker.draw(SPOT);
  const s = screenOf(engine, PHONE);
  assert.ok(Math.abs(s.x - 195) < 1 && s.y > 300 && s.y < 422, `locator at ${s.x}, ${s.y}`);
  assert.equal(marker.stats().locator, true);
  assert.equal(arrowBox(dom), null);
  marker.dispose();
}));

test('marker, phone and desktop: a locator under a display-only pill gives way to the edge arrow', () => {
  for (const size of [PHONE, SMALL, DESKTOP]) {
    // where the locator is drawn with nothing over it
    const at = withDom(gameDom(size), () => {
      const engine = engineAt(size);
      const marker = createMarker(engine);
      marker.draw(SPOT);
      assert.equal(marker.stats().locator, true);
      const on = screenOf(engine, size);
      marker.dispose();
      return on;
    });
    // the list hint (pointer-events: none, 140x32 as measured) moved over that spot: a hit test cannot see it, its box can
    const pill = box('yr-chip-hint', [at.x - 70, at.y - 16, at.x + 70, at.y + 16], false);
    withDom(gameDom(size, [pill]), (dom) => {
      const marker = createMarker(engineAt(size));
      marker.draw(SPOT);
      assert.equal(marker.stats().locator, false, `${size.W}x${size.H}: not drawn under the pill`);
      const a = arrowBox(dom);
      assert.ok(a, 'the edge arrow takes over');
      assert.equal(overlapPx(pill, a.x, a.y), null);
      marker.dispose();
    });
  }
});

test('marker, phone and desktop: off-screen bearings put the arrow clear of every measured control and pill', () => {
  for (const size of [PHONE, SMALL, DESKTOP]) {
    for (const yaw of [90, -90, 180, 135, -135, 45, -45, 100, -100]) {
      withDom(gameDom(size), (dom) => {
        const marker = createMarker(engineAt(size, yaw));
        marker.draw(SPOT);
        const a = arrowBox(dom);
        assert.ok(a, `yaw ${yaw}: arrow shown`);
        const on = size.boxes.filter((b) => overlapPx(b, a.x, a.y)).map((b) => `${b.cls} ${overlapPx(b, a.x, a.y).map((n) => n.toFixed(1)).join('x')}`);
        assert.deepEqual(on, [], `${size.W}x${size.H} yaw ${yaw}: arrow at ${a.x}, ${a.y}`);
        marker.dispose();
      });
    }
  }
});

test('marker, phone: a place exactly sideways of the camera gives a valid arrow transform at the side edge', () => {
  for (const [x, side] of [[40, PHONE.W - EDGE_MARGIN], [-40, EDGE_MARGIN]]) {
    withDom(gameDom(PHONE), (dom) => {
      const marker = createMarker(engineAt(PHONE));
      marker.draw({ x, z: 0, top: null }); // camera-space z is exactly 0: no projection
      const a = arrowBox(dom); // asserts a finite translate and rotate
      assert.ok(a, 'arrow shown');
      assert.ok(Math.abs(a.x - side) < 1, `x=${a.x}`);
      assert.ok(x > 0 ? Math.abs(a.r) < 0.01 : Math.abs(Math.abs(a.r) - Math.PI) < 0.01, `rotation ${a.r}`);
      marker.dispose();
    });
  }
});

// ---- after the review of 23f47817: what a placement may cost, and what is read when

test('a placement makes at most four hit tests; a large panel listed in KEEP_CLEAR costs none', () => {
  const e = edgeAt(180, 390, 844); // the left edge
  assert.ok(Math.abs(e.x - 30) < 1e-9 && Math.abs(e.y - 422) < 1e-9);
  // a panel in no list covers every spot: four tries, then the arrow stays at the edge point
  let calls = 0;
  const p = placeArrow(e.x, e.y, e.ux, e.uy, () => { calls++; return true; }, [], { W: 390, H: 844 });
  assert.equal(EDGE_HITS, 4);
  assert.equal(calls, EDGE_HITS);
  assert.deepEqual([p.x, p.y, p.inset, p.shift, p.hits], [e.x, e.y, 0, 0, EDGE_HITS]);
  // the same panel as a box (the chapter's list over the whole screen): no hit test at all
  calls = 0;
  const q = placeArrow(e.x, e.y, e.ux, e.uy, () => { calls++; return true; }, [{ left: 0, top: 0, right: 390, bottom: 844 }], { W: 390, H: 844 });
  assert.equal(calls, 0);
  assert.deepEqual([q.x, q.y, q.hits], [e.x, e.y, 0]);
  // a clear spot within the tries is still found
  calls = 0;
  const r = placeArrow(e.x, e.y, e.ux, e.uy, () => ++calls < 3, [], { W: 390, H: 844 });
  assert.equal(r.hits, 3);
  assert.ok(r.inset + Math.abs(r.shift) > 0);
  // the panels that can cover much of the screen during play are listed, and so is the keys hint however it is shown
  const sels = KEEP_CLEAR.split(',').map((s) => s.trim());
  for (const c of ['.yr-list', '.yr-title-card', '.chat-panel', '.hud-tools', '.hud-hint']) assert.ok(sels.includes(c), c);
});

test('an unlisted pill at the edge is cleared one 36 px step inward in two hit tests; never more than four', () => {
  const e = edgeAt(0, 390, 844); // the right edge
  assert.ok(Math.abs(e.x - 360) < 1e-9 && Math.abs(e.y - 422) < 1e-9);
  // a pill in no list (boxes = []) over the right edge, as in chapter.test.mjs: the arrow's centre at (360, 422), (360,
  // 404), (360, 440) and (342, 422) would all be on it; one step inward, (324, 422), is clear of it
  const pill = { left: 330, top: 380, right: 390, bottom: 470 };
  const tried = [];
  const p = placeArrow(e.x, e.y, e.ux, e.uy, (x, y) => { tried.push([x, y]); return boxHits(pill, x, y); }, [], { W: 390, H: 844 });
  assert.deepEqual(tried, [[360, 422], [324, 422]]);
  assert.deepEqual([p.x, p.y, p.inset, p.shift, p.hits], [324, 422, 36, 0, 2]);
  // the steps inward are taken from the first spot clear of the boxes: a listed box over the edge point moves that spot
  // sideways at no cost, and an unlisted element there sends the next tries inward from it
  tried.length = 0;
  const listed = { left: 330, top: 380, right: 390, bottom: 422 };
  const q = placeArrow(e.x, e.y, e.ux, e.uy, (x, y) => { tried.push([x, y]); return tried.length < 2; }, [listed], { W: 390, H: 844 });
  assert.equal(tried.length, 2);
  assert.deepEqual([q.inset, q.shift], [36, tried[0][1] - 422]);
  assert.ok(q.shift > 0 && tried[1][1] === tried[0][1] && tried[1][0] === tried[0][0] - 36);
  // everything blocked at every bearing and size: never more than EDGE_HITS hit tests, and the arrow stays at the edge point
  for (const [W, H] of [[390, 844], [375, 667], [1440, 900], [80, 80]]) {
    for (let deg = 0; deg < 360; deg += 7) {
      const a = edgeAt(deg, W, H);
      let calls = 0;
      const b = placeArrow(a.x, a.y, a.ux, a.uy, () => { calls++; return true; }, [], { W, H });
      assert.ok(calls <= EDGE_HITS && b.hits === calls, `${W}x${H} ${deg}°: ${calls} hit tests`);
      assert.deepEqual([b.x, b.y, b.inset, b.shift], [a.x, a.y, 0, 0]);
    }
  }
});

test('a reused offset never carries the arrow past the margin', () => {
  // the reviewer's case: placed at (30, 30) from the edge point (30, 48), then the edge point moves up 11.9 px
  assert.deepEqual(clampSpot(30, 36.1 - 18, 390, 844), { x: 30, y: 30 });
  assert.deepEqual(clampSpot(400, 900, 390, 844), { x: 360, y: 814 });
  assert.deepEqual(clampSpot(120.5, 300.25, 390, 844), { x: 120.5, y: 300.25 });
  assert.deepEqual(clampSpot(5, 5, 40, 50), { x: 20, y: 25 }, 'a screen smaller than two margins: its middle');
});

test('what is not seen is left out of the boxes: display, visibility, or a fully transparent ancestor', () => {
  const shown = { display: 'block', visibility: 'visible', opacity: '1' };
  assert.equal(unseen([shown, shown]), false);
  assert.equal(unseen([{ ...shown, opacity: '0' }]), true, 'a faded caption');
  assert.equal(unseen([shown, { ...shown, opacity: '0' }]), true, 'inside a faded parent');
  assert.equal(unseen([{ ...shown, visibility: 'hidden' }]), true);
  assert.equal(unseen([shown, { ...shown, display: 'none' }]), true);
  assert.equal(unseen([{ ...shown, opacity: '0.4' }]), false);
  assert.equal(unseen([]), false);
});

// a clock the test moves: marker.js reads performance.now() once per frame
function withClock(fn) {
  let now = 1000;
  const own = Object.getOwnPropertyDescriptor(performance, 'now');
  Object.defineProperty(performance, 'now', { value: () => now, configurable: true, writable: true });
  try { return fn((ms) => { now += ms; }); } finally { if (own) Object.defineProperty(performance, 'now', own); else delete performance.now; }
}

test('marker: the boxes are read twice a second, not on every frame, also while the minimap has no size (photo mode); a rotated phone is read at once', () => withDom(gameDom(PHONE), (dom) => withClock((tick) => {
  let reads = 0;
  const q = dom.ui.querySelectorAll.bind(dom.ui);
  dom.ui.querySelectorAll = (sel) => { if (sel === KEEP_CLEAR) reads++; return q(sel); };
  const marker = createMarker(engineAt(PHONE, 90)); // this DOM's minimap has no clientWidth, as with the HUD hidden
  marker.draw(SPOT);
  assert.equal(reads, 1);
  for (let i = 0; i < 180; i++) { tick(16); marker.draw(SPOT); } // 2.9 s of frames
  // two short re-reads after the first size, then one each half second (23f47817 read on all 181 frames)
  assert.ok(reads >= 6 && reads <= 9, `${reads} reads in 2.9 s`);
  const before = reads;
  globalThis.innerWidth = 844; globalThis.innerHeight = 390;
  tick(16); marker.draw(SPOT);
  assert.equal(reads, before + 1, 'the new size is read on its first frame');
  marker.dispose();
})));

test('marker: a faded caption does not hide the locator in a browser without checkVisibility; a shown one does', () => {
  const at = withDom(gameDom(PHONE), () => {
    const engine = engineAt(PHONE); const marker = createMarker(engine);
    marker.draw(SPOT);
    const on = screenOf(engine, PHONE); marker.dispose(); return on;
  });
  const cap = box('hud-caption show', [at.x - 97, at.y - 28, at.x + 97, at.y + 28], false);
  const size = { ...PHONE, boxes: PHONE.boxes.filter((b) => b.cls !== 'hud-caption show') };
  const saved = globalThis.getComputedStyle;
  try {
    for (const [opacity, locator] of [['0', true], ['1', false]]) {
      globalThis.getComputedStyle = (el) => ({ display: 'block', visibility: 'visible', opacity: el.className === 'hud-caption show' ? opacity : '1',
        backgroundColor: 'rgba(9, 20, 36, 0.62)', backgroundImage: 'none', borderTopWidth: '0px', borderTopColor: 'rgba(0, 0, 0, 0)', boxShadow: 'none' });
      withDom(gameDom(size, [cap]), (dom) => {
        const marker = createMarker(engineAt(size));
        marker.draw(SPOT);
        assert.equal(marker.stats().locator, locator, `caption opacity ${opacity}`);
        assert.equal(!!arrowBox(dom), !locator);
        marker.dispose();
      });
    }
  } finally { if (saved === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = saved; }
});
