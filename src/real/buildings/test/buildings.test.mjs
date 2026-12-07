// Lane T4 tests: node --test src/real/buildings/test/
// 1. Hunt finds never end up inside this lane's geometry (stoops, plinths, anything projecting from a wall at ground level).
// 2. Every building builds in both levels; openings stay inside their wall and never overlap.
// 3. Cost: the shell on the phone tier stays under the classic building mesh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWorldNode } from './world.mjs';
import { planAll } from '../index.js';
import { Geo } from '../geo.js';
import { addShell } from '../shell.js';
import { buildNear } from '../near.js';
import { openings, storeyCount } from '../layout.js';
import { inside, segDist } from '../util.js';
import { buildSpots, DEFAULT_SEED } from '../../../../server/hunt/spots.js';
import { LANDMARKS } from '../../../landmarks/index.js';
import { BuildingMeshBuilder } from '../../../world/buildings.js';
import { PALETTE } from '../../../atmosphere/palette.js';

const { world, heightAt } = loadWorldNode();
const hidden = new Set();
for (const L of LANDMARKS) {
  for (const id of L.replaces || []) hidden.add(id);
  if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) hidden.add(b.id);
}
const { recs } = planAll({ world, heightAt }, hidden);
const T = buildSpots({ seed: DEFAULT_SEED });
const spots = (() => { const s = T.spots || T.list || T; return Array.isArray(s) ? s : [...s.values()]; })();

test('hunt finds stay clear of ground-level projections', () => {
  assert.ok(spots.length > 100, 'spot table read');
  const prot = [];
  for (const r of recs) prot.push(...buildNear(new Geo(), r.b, r.idx, r.st, r.plan, r.roof).map((p) => ({ ...p, id: r.b.id })));
  const bad = [];
  for (const s of spots) {
    for (const p of prot) {
      // ground-level props (stoops) and anything whose underside is below 2.2 m over the find
      if (p.y - (s.y ?? heightAt(s.x, s.z)) > 2.2) continue;
      if (inside(p.ring, s.x, s.z)) bad.push({ spot: s.id, building: p.id });
    }
  }
  assert.deepEqual(bad, []);
});

test('hunt finds are not inside a plinth or behind a wall face', () => {
  const bad = [];
  for (const s of spots) {
    for (const r of recs) {
      const b = r.b;
      if (Math.hypot(s.x - r.cx, s.z - r.cz) > r.r + 2) continue;
      if (inside(b.fp, s.x, s.z) && !(b.holes || []).some((h) => inside(h, s.x, s.z))) { bad.push({ spot: s.id, building: b.id, why: 'inside footprint' }); continue; }
      for (let i = 0; i < b.fp.length; i++) {
        const p = b.fp[i], q = b.fp[(i + 1) % b.fp.length];
        if (segDist(s.x, s.z, p[0], p[1], q[0], q[1]) < 0.05) bad.push({ spot: s.id, building: b.id, why: 'within the 3.5 cm base course' });
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('openings sit inside their wall, below the eave, without overlaps', () => {
  let n = 0;
  for (const r of recs) {
    const wallH = r.st.wallTop;
    for (const e of r.plan) {
      const ops = openings(e, r.st);
      n += ops.length;
      for (const o of ops) {
        assert.ok(o.x0 >= -1e-6 && o.x1 <= e.L + 1e-6, `${r.b.id} opening along the edge`);
        assert.ok(o.y1 <= wallH + 1e-6, `${r.b.id} opening below the eave (${o.y1} > ${wallH})`);
      }
      for (let i = 0; i < ops.length; i++) for (let j = i + 1; j < ops.length; j++) {
        const a = ops[i], c = ops[j];
        const ov = Math.min(a.x1, c.x1) - Math.max(a.x0, c.x0) > 1e-3 && Math.min(a.y1, c.y1) - Math.max(a.y0, c.y0) > 1e-3;
        assert.ok(!ov, `${r.b.id} openings overlap`);
      }
    }
    assert.ok(storeyCount(r.st) >= 1);
  }
  assert.ok(n > 50000, `facades have openings (${n})`);
});

test('every building builds in both levels; tier costs', () => {
  const classic = new BuildingMeshBuilder(PALETTE);
  for (const b of world.buildings) if (!hidden.has(b.id)) classic.addBuilding(b);
  const classicTris = classic.pos.length / 9;
  const full = new Geo(), lite = new Geo();
  for (const r of recs) addShell(full, r.b, r.idx, r.st, r.plan, r.roof);
  for (const r of planAll({ world, heightAt }, hidden, { lite: true }).recs) addShell(lite, r.b, r.idx, r.st, r.plan, r.roof, { lite: true });
  console.log(`classic ${classicTris} tris; shell high ${full.tris}; shell low ${lite.tris}`);
  assert.ok(lite.tris <= classicTris, `phone shell ${lite.tris} <= classic ${classicTris}`);
  let near = 0;
  for (const r of recs) { const g = new Geo(); buildNear(g, r.b, r.idx, r.st, r.plan, r.roof); near += g.tris; assert.ok(g.n === g.P.length / 3); }
  assert.ok(near > 0);
});
