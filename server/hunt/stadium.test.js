// The server's port of the stadium's walkable surfaces (server/hunt/stadium.js) against the real client module
// (src/landmarks/mackay-stadium.js, built here in Node with a collider recorder): the same boxes, the same heights.
// Review N2 (docs/hunt/review-hunt-neon-2.md): the old port was one flat box at top-row height over each whole stand, so
// 12.8 m above the bottom rows counted as standing on the stands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { campus } from '../ambient/sim/index.js';
import { stadiumSurface, stadiumTopAt, stadiumStands } from './stadium.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const C = campus();
const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));

async function clientStadium() {
  const { MACKAY_STADIUM } = await import(path.join(ROOT, 'src/landmarks/mackay-stadium.js'));
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const rec = [];
  const ctx = {
    world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, addCollider: (c) => rec.push(c), palette: {}, materials: {},
    findPlace: (t) => world.places.find((p) => p.name.toLowerCase().includes(String(t).toLowerCase())) || null,
    normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {},
  };
  MACKAY_STADIUM.build(ctx);
  const col = new Collision();
  for (const c of rec) col.add(c);
  return { rec, col };
}

test('stadium surface: the port has the client\'s walkable boxes, and its height matches the client\'s everywhere on them', async () => {
  const { rec, col } = await clientStadium();
  const S = stadiumSurface(world, C.heightAt);
  assert.ok(S && S.boxes.length > 100, `${S?.boxes.length} boxes`);
  // every client collider but the scoreboard (the last one, not reachable on foot) is in the port
  assert.equal(S.boxes.length, rec.length - 1, `client ${rec.length} colliders, port ${S.boxes.length}`);
  // sample a 0.37 m grid over the whole stadium frame: wherever the port has a surface, the client's highest
  // collider top under it is the same (the scoreboard aside)
  const sb = rec.at(-1);
  let n = 0, bad = [];
  for (let lx = S.bb[0] + 0.05; lx < S.bb[2]; lx += 0.37) {
    for (let lz = S.bb[1] + 0.05; lz < S.bb[3]; lz += 0.37) {
      // the frame's toWorld is the inverse of toLocal: rebuild a world point
      const p = worldOf(S, lx, lz);
      const port = stadiumTopAt(S, p[0], p[1]);
      if (!Number.isFinite(port)) continue;
      if (Math.abs(p[0] - sb.x) < 14 && Math.abs(p[1] - sb.z) < 14) continue;
      const cl = col.topUnder(p[0], p[1], 1e9);
      n++;
      if (Math.abs(cl - port) > 0.02) bad.push(`${lx.toFixed(2)},${lz.toFixed(2)}: client ${cl.toFixed(2)} port ${port.toFixed(2)}`);
    }
  }
  assert.ok(n > 20000, `${n} points compared`);
  assert.ok(bad.length <= n * 0.002, `${bad.length} of ${n} differ:\n${bad.slice(0, 20).join('\n')}`);
});

test('stadium surface: stepped, row by row (12.8 m above the bottom rows is not on the stands); feathers on the top row', () => {
  const S = stadiumSurface(world, C.heightAt);
  const stands = stadiumStands(world, C.heightAt);
  for (const st of stands) {
    // walk across the stand at its middle, from the field to the concourse: the surface rises in steps of <= 0.45 m
    const [x0, z0] = st.at(0);
    let prev = null, lo = Infinity, hi = -Infinity;
    const [lx0, lz0] = S.toLocal(x0, z0);
    const side = lx0 < 0 ? -1 : 1;
    for (let u = 0; u <= 30; u += 0.1) {
      const [x, z] = worldOf(S, side * (Math.abs(lx0) - u), lz0);
      const y = stadiumTopAt(S, x, z);
      if (!Number.isFinite(y)) continue;
      if (prev !== null && y > prev) assert.ok(y - prev <= 0.95, `riser ${(y - prev).toFixed(2)} m at u ${u.toFixed(1)}`); // kickwall 0.85 aside, rows <= 0.45
      lo = Math.min(lo, y); hi = Math.max(hi, y); prev = y;
    }
    assert.ok(hi - lo > 10, `${st.side}: ${lo.toFixed(1)} .. ${hi.toFixed(1)}`);
    // the top row: a feather's height
    assert.ok(Math.abs(stadiumTopAt(S, x0, z0) - st.y) < 0.01, `${st.side} top row ${stadiumTopAt(S, x0, z0)} vs ${st.y}`);
  }
});

function worldOf(S, lx, lz) {
  // solve toLocal(x, z) = (lx, lz): toLocal is a rotation + translation, so two probes give its inverse
  const o = S.toLocal(0, 0), ex = S.toLocal(1, 0), ez = S.toLocal(0, 1);
  const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1];
  const det = a * d - b * c, rx = lx - o[0], rz = lz - o[1];
  return [(d * rx - b * rz) / det, (-c * rx + a * rz) / det];
}
