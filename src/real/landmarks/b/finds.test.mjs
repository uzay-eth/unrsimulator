// T3b: no hunt find ends up inside or under a T3b landmark part, and the classic colliders are kept 1:1.
// node --test src/real/landmarks/b/finds.test.mjs
// Each find spot (server/hunt/spots.js, default seed and seven others) is tested against every triangle of every T3b landmark:
// a triangle whose XZ footprint comes within 0.35 m of the spot between the spot's feet and 2 m above it fails.
// Footprint walls are allowed only if the spot is outside the wall line (the server keeps finds out of buildings).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSpots } from '../../../../server/hunt/spots.js';
import { LANDMARKS } from '../../../landmarks/index.js';
import { createT3bLandmarks } from './landmarks.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const world = JSON.parse(fs.readFileSync(path.join(root, 'public/data/world.json'), 'utf8'));
const T = world.meta.terrain;
const tb = new Uint16Array(fs.readFileSync(path.join(root, 'public/data/terrain.bin')).buffer.slice(0));
const heightAt = (x, z) => {
  const fx = (x - T.x0) / T.cell, fz = (z - T.z0) / T.cell;
  const ix = Math.max(0, Math.min(T.nx - 2, Math.floor(fx))), iz = Math.max(0, Math.min(T.nz - 2, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz));
  const s = (i, j) => { const v = tb[j * T.nx + i]; return v === 65535 ? 0 : T.base + v * T.scale; };
  return (s(ix, iz) * (1 - tx) + s(ix + 1, iz) * tx) * (1 - tz) + (s(ix, iz + 1) * (1 - tx) + s(ix + 1, iz + 1) * tx) * tz;
};
const byId = new Map(world.buildings.map((b) => [b.id, b]));
const mkCtx = (rec) => ({ world, heightAt, building: (i) => byId.get(i) || null, addCollider: (c) => rec.push(c), palette: {}, materials: {}, findPlace: () => null });

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
function triDistXZ(px, pz, a, b, c) {
  const s = (p, q, r) => (p[0] - r[0]) * (q[2] - r[2]) - (q[0] - r[0]) * (p[2] - r[2]);
  const P = [px, 0, pz];
  const d1 = s(P, a, b), d2 = s(P, b, c), d3 = s(P, c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  if (!(neg && pos)) return 0;
  return Math.min(segDist(px, pz, a[0], a[2], b[0], b[2]), segDist(px, pz, b[0], b[2], c[0], c[2]), segDist(px, pz, c[0], c[2], a[0], a[2]));
}

const T3B = createT3bLandmarks(null);
// the default seed plus a handful of others, since a server may run with HUNT_SEED set
const spots = [];
for (const seed of [undefined, 'a', 'b', 'c', 'd', 'e', 'f', 'g']) {
  const t = buildSpots(seed === undefined ? {} : { seed });
  for (const s of Array.isArray(t.spots) ? t.spots : [...t.spots.values()]) spots.push({ ...s, id: `${seed ?? 'default'}:${s.id}` });
}

test('classic colliders are kept unchanged', () => {
  for (const L of T3B) {
    const classic = LANDMARKS.find((c) => c.id === L.id);
    if (!classic) continue;
    const a = [], b = [];
    classic.build(mkCtx(a));
    L.build(mkCtx(b));
    assert.deepEqual(b, a, `${L.id}: collider list differs from classic`);
  }
});

test('no hunt find inside or under T3b geometry', () => {
  const bad = [];
  let checked = 0;
  for (const L of T3B) {
    const g = L.build(mkCtx([]));
    assert.ok(g, `${L.id} built`);
    const tris = [];
    g.updateMatrixWorld(true);
    g.traverse((o) => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position.clone().applyMatrix4(o.matrixWorld).array; // world space (LOD parts are local)
      for (let i = 0; i < p.length; i += 9) { const t = [[p[i], p[i + 1], p[i + 2]], [p[i + 3], p[i + 4], p[i + 5]], [p[i + 6], p[i + 7], p[i + 8]]]; t.mat = o.userData.materialId; tris.push(t); }
    });
    const box = g.userData.bbox || (() => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const t of tris) for (const v of t) { x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]); z0 = Math.min(z0, v[2]); z1 = Math.max(z1, v[2]); } return { x0, x1, z0, z1 }; })();
    for (const s of spots) {
      if (s.x < box.x0 - 1 || s.x > box.x1 + 1 || s.z < box.z0 - 1 || s.z > box.z1 + 1) continue;
      checked++;
      for (const t of tris) {
        const [a, b, c] = t;
        const lo = Math.min(a[1], b[1], c[1]), hi = Math.max(a[1], b[1], c[1]);
        if (hi < s.y + 0.05 || lo > s.y + 2.0) continue; // only parts between the find's feet and head height
        if (triDistXZ(s.x, s.z, a, b, c) < 0.35) { bad.push(`${L.id}: ${s.id} at ${s.x},${s.y},${s.z} (${t.mat} y ${lo.toFixed(2)}..${hi.toFixed(2)})`); break; }
      }
    }
  }
  console.log(`checked ${checked} find spots near T3b landmarks (of ${spots.length})`);
  assert.deepEqual(bad, []);
});
