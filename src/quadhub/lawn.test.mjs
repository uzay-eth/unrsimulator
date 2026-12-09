// Nothing else that lies on the lawn may lie in the market's ring: the decorative ground drifts of the snow feature
// are read here as text (the file needs a page to load) and checked against the plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { quadFrame, quadOutline, HUB_TREE, HUB_RING_R, HUB_STALLS, HUB_PEOPLE, distToStall } from '../../shared/quad-hub.js';

const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const frame = quadFrame(quadOutline(world));
const text = fs.readFileSync(new URL('../snow/piles.js', import.meta.url), 'utf8');
const drifts = [...text.matchAll(/\{ x: (-?[\d.]+),\s*z: (-?[\d.]+),\s*rx: ([\d.]+), rz: ([\d.]+)/g)].map((m) => ({ x: +m[1], z: +m[2], r: Math.max(+m[3], +m[4]) }));

test('the drift list is read: both lists, a few dozen entries', () => {
  assert.ok(frame, 'the map has the lawn outline');
  assert.ok(drifts.length >= 30, `found ${drifts.length}`);
});

test('no ground drift reaches into the ring, a stall or a standing place', () => {
  for (const d of drifts) {
    const [lx, lz] = frame.toLocal(d.x, d.z);
    const fromTree = Math.hypot(lx - HUB_TREE.lx, lz - HUB_TREE.lz);
    assert.ok(fromTree - d.r > HUB_RING_R + 2.5, `drift at ${d.x}, ${d.z} is ${fromTree.toFixed(1)} m from the tree`);
    for (const s of HUB_STALLS) assert.ok(distToStall(s, lx, lz) > d.r, `drift at ${d.x}, ${d.z} touches the ${s.id} stall`);
    for (const [id, p] of Object.entries(HUB_PEOPLE)) assert.ok(Math.hypot(p.lx - lx, p.lz - lz) > d.r + 0.5, `drift at ${d.x}, ${d.z} lies under ${id}`);
  }
});
