// The next quest step on the maps: a magenta star that nothing else on the minimap or the full map looks like, an arrow
// with the distance on the minimap's rim when the step is off it, and the same colour on the beacon in the world.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { QUEST_MARK, distText, minimapTargetAt, edgePlateAt, minimapRotBox, drawMinimapQuest, drawFullMapQuest } from '../ui/mapdraw.js';
import { createWorldMarker, BEACON_COLORS } from './guide/marker.js';

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

function recorder() {
  const calls = [], props = [];
  const g = new Proxy({}, {
    get(_, prop) {
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 6 });
      return (...args) => { calls.push([prop, args]); };
    },
    set(_, k, v) { props.push([k, v]); return true; },
  });
  return { g, calls, props };
}
const quest = { kind: 'point', id: 'q', label: 'Morrill Hall', x: 100, z: 100 };
const pin = { ...quest, isPin: true };
const area = { kind: 'area', id: 'a', label: 'North campus', x: 100, z: 100, radius: 120 };

test('the quest colour is used by nothing else that the minimap or the full map draws', () => {
  const fill = QUEST_MARK.fill.toLowerCase();
  // every colour written in the files that draw on the two maps, without the quest mark's own definition
  const files = ['../ui/mapdraw.js', '../ui/minimap.js', '../ui/fullmap.js', '../ui/places.js', '../year/chapter/marker.js'];
  for (const f of files) {
    const text = src(f).replace(/export const QUEST_MARK = \{[^}]*\};/, '');
    const hexes = (text.match(/#[0-9a-fA-F]{6}\b/g) || []).map((h) => h.toLowerCase());
    assert.ok(!hexes.includes(fill), `${f} uses the quest colour for something else`);
    // nothing close to it either: no other colour with red and blue both far above green (a pink or a magenta)
    for (const h of hexes) {
      const [r, gg, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      assert.ok(!(r > 200 && b > 110 && gg < 110), `${f}: ${h} is too close to the quest magenta`);
    }
  }
  assert.equal(QUEST_MARK.shape, 'star');
});

test('minimap, inside: the quest is a star (ten corners) in the quest colour; a player\'s own pin stays the cyan diamond', () => {
  const view = { S: 148, p: { x: 60, z: 100 }, radius: 220, theta: 0 };
  const a = recorder();
  const at = drawMinimapQuest(a.g, quest, view);
  assert.equal(at.edge, false);
  assert.ok(Math.abs(at.x - (74 + 40 * 148 / 440)) < 1e-6 && Math.abs(at.y - 74) < 1e-6, 'drawn at its own place');
  assert.ok(a.calls.filter(([k]) => k === 'lineTo').length >= 9, 'a star outline');
  assert.ok(a.props.some(([k, v]) => k === 'fillStyle' && v === QUEST_MARK.fill));
  assert.equal(a.calls.some(([k]) => k === 'fillText'), false, 'no distance while it is on the minimap');
  const b = recorder();
  drawMinimapQuest(b.g, pin, view);
  assert.ok(b.props.some(([k, v]) => k === 'fillStyle' && v === '#38c6ff'));
  assert.equal(b.props.some(([k, v]) => k === 'fillStyle' && v === QUEST_MARK.fill), false);
  assert.ok(b.calls.filter(([k]) => k === 'lineTo').length < 9, 'the pin is the four-corner diamond');
});

test('minimap, outside: an arrow on the rim toward the step, with the distance in a plate next to it', () => {
  for (const S of [148, 112]) {
    for (const theta of [0, 0.9, -2.2]) {
      for (const [px, pz] of [[-500, 100], [100, 900], [800, -300], [100, -700]]) {
        const view = { S, p: { x: px, z: pz }, radius: 220, theta };
        const { g, calls, props } = recorder();
        const at = drawMinimapQuest(g, quest, view);
        const metres = Math.hypot(quest.x - px, quest.z - pz);
        assert.equal(at.edge, true);
        assert.ok(Math.abs(at.dist - metres) < 1e-6);
        // on the rim, inside the round minimap
        const r = Math.hypot(at.x - S / 2, at.y - S / 2);
        assert.ok(r <= S / 2 - 11 + 1e-6 && r >= S / 2 - 41, `arrow radius ${r} at S ${S}`);
        assert.ok(calls.some(([k]) => k === 'rotate'), 'the arrow turns toward the step');
        const text = calls.find(([k]) => k === 'fillText');
        assert.ok(text, 'distance drawn');
        assert.equal(text[1][0], distText(metres));
        assert.ok(props.some(([k, v]) => k === 'fillStyle' && v === QUEST_MARK.fill));
      }
    }
  }
});

test('the distance plate: every direction, every map rotation, both minimap sizes, shortest and longest text', () => {
  const meet = (p, q) => p[0] < q[2] && p[2] > q[0] && p[1] < q[3] && p[3] > q[1];
  let placed = 0, total = 0;
  for (const S of [108, 112, 120, 148, 180]) {
    const size = S < 130 ? 7.5 : 8.8, h = S < 130 ? 14 : 15;
    for (const w of [24, 38, 50]) { // "8 m" ... "12.4 km" at the plate's font, with its padding
      for (let ti = 0; ti < 36; ti++) {
        const theta = ti * Math.PI / 18;
        for (let ai = 0; ai < 180; ai++) {
          const bearing = ai * Math.PI / 90;
          // a point target 900 m away in that direction
          const p = { x: 0, z: 0 };
          const guide = { kind: 'point', x: Math.cos(bearing) * 900, z: Math.sin(bearing) * 900 };
          const at = minimapTargetAt(guide, { S, p, radius: 220, theta });
          const place = edgePlateAt(at, { S, w, h, size, theta });
          total++;
          if (!place) continue;
          placed++;
          const { box, arrow, north, zone, rot } = place;
          const where = `S ${S} w ${w} theta ${theta.toFixed(2)} bearing ${bearing.toFixed(2)}`;
          assert.deepEqual(rot, minimapRotBox(S));
          assert.equal(meet(box, rot), false, `plate on the compass button: ${where}`);
          // the arrow itself: its middle is never under the compass button, and it stays off the player's arrow
          assert.equal(at.x > rot[0] && at.x < rot[2] && at.y > rot[1] - size * 0.6 && at.y < rot[3], false, `arrow under the compass button: ${where}`);
          assert.ok(Math.hypot(at.x - S / 2, at.y - S / 2) - size >= 9 * S / 180 + 1, `arrow on the player's arrow: ${where}`);
          assert.equal(meet(box, arrow), false, `plate on the arrow: ${where}`);
          assert.equal(meet(box, zone), false, `plate on the player's arrow: ${where}`);
          assert.equal(meet(box, north), false, `plate under the N chip: ${where}`);
          for (const [x, y] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) {
            assert.ok(Math.hypot(x - S / 2, y - S / 2) <= S / 2 - 4 + 1e-6, `plate outside the round minimap: ${where}`);
          }
        }
      }
    }
  }
  assert.equal(placed, total, `a place was found in ${placed} of ${total} cases`);
});

test('minimap: a search area is a dashed circle in the quest colour; off the minimap it gets the arrow and the distance to its edge', () => {
  const inside = recorder();
  const a = drawMinimapQuest(inside.g, area, { S: 148, p: { x: 60, z: 100 }, radius: 220, theta: 0 });
  assert.equal(a.dist, 0, 'inside the area');
  assert.ok(inside.calls.some(([k, v]) => k === 'setLineDash' && v[0]?.length > 0));
  assert.equal(inside.calls.filter(([k]) => k === 'lineTo').length >= 9, false, 'an area is never a single spot');
  const far = recorder();
  const b = drawMinimapQuest(far.g, area, { S: 148, p: { x: -700, z: 100 }, radius: 220, theta: 0 });
  assert.equal(b.edge, true);
  assert.equal(b.dist, 800 - 120);
  assert.equal(far.calls.find(([k]) => k === 'fillText')[1][0], '680 m');
});

test('distance text: metres, then kilometres with one decimal; nothing for a bad number', () => {
  assert.equal(distText(0), '0 m');
  assert.equal(distText(239.6), '240 m');
  assert.equal(distText(994), '994 m');
  assert.equal(distText(996), '1.0 km');
  assert.equal(distText(1260), '1.3 km');
  assert.equal(distText(-5), '0 m');
  assert.equal(distText(NaN), '');
  assert.equal(minimapTargetAt({ x: NaN, z: 0 }, { S: 148, p: { x: 0, z: 0 }, radius: 220, theta: 0 }), null);
  assert.equal(minimapTargetAt(quest, { S: 0, p: { x: 0, z: 0 }, radius: 220, theta: 0 }), null);
});

test('full map: the same star for a quest point, the teardrop only for a player\'s own pin', () => {
  const opts = { toScreen: (x, z) => [x, z], W: 1440, H: 900, s: 1, player: { x: 0, z: 0 }, small: false };
  const q = recorder();
  drawFullMapQuest(q.g, quest, opts);
  assert.ok(q.calls.filter(([k]) => k === 'lineTo').length >= 9);
  assert.equal(q.calls.some(([k]) => k === 'bezierCurveTo'), false);
  assert.ok(q.props.some(([k, v]) => k === 'fillStyle' && v === QUEST_MARK.fill));
  assert.ok(q.calls.some(([k, a]) => k === 'fillText' && a[0] === '141 m'));
  const p = recorder();
  drawFullMapQuest(p.g, pin, opts);
  assert.ok(p.calls.some(([k]) => k === 'bezierCurveTo'));
  assert.equal(p.props.some(([k, v]) => k === 'fillStyle' && v === QUEST_MARK.fill), false);
});

test('the pulse is an element the style sheet animates: both maps place it, and it honours reduced motion', () => {
  const mm = src('../ui/minimap.js'), fm = src('../ui/fullmap.js'), css = src('../ui/ui.css');
  assert.match(mm, /h\('i', 'minimap-pulse'\)/);
  assert.match(mm, /const at = guide \? drawMinimapQuest\(/);
  assert.match(fm, /h\('i', 'fm-pulse'\)/);
  assert.match(css, /@keyframes unr-quest-pulse/);
  assert.match(css, /\.minimap-pulse-ring \{[^}]*border: 2\.5px solid #f0258c/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.unr-ui \.minimap-pulse-ring \{ animation: none/);
  assert.ok(css.includes(QUEST_MARK.fill));
});

test('the world beacon matches: quest magenta with a star gem by day and night, cyan diamond for a pin, 4 draw calls', () => {
  assert.equal(BEACON_COLORS.quest.day[0], parseInt(QUEST_MARK.fill.slice(1), 16));
  assert.equal(BEACON_COLORS.quest.night[0], parseInt(QUEST_MARK.night.slice(1), 16));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.3, 30000);
  let night = 0;
  const engine = { scene, camera, playing: true, player: { x: 0, z: 0, heading: 0, mode: 'walk' }, ctx: { THREE, heightAt: () => 0, nightFactor: () => night } };
  const marker = createWorldMarker(engine, null, { unifiedYear: true });
  marker.update(0.016, quest);
  const [outer, , , gem] = scene.getObjectByName('mmo:quest-marker').children;
  assert.equal(marker.stats().drawCalls, 4);
  assert.equal(outer.material.color.getHex(), BEACON_COLORS.quest.day[0]);
  assert.equal(gem.geometry.getAttribute('position').count, 60, 'the star gem: ten points, front and back');
  night = 1;
  marker.update(0.016, quest);
  assert.equal(outer.material.color.getHex(), BEACON_COLORS.quest.night[0]);
  marker.update(0.016, pin);
  assert.equal(outer.material.color.getHex(), BEACON_COLORS.pin.night[0]);
  assert.notEqual(gem.geometry.getAttribute('position').count, 60, 'a pin keeps the diamond');
  marker.update(0.016, quest);
  assert.equal(gem.geometry.getAttribute('position').count, 60);
  marker.dispose();
});
