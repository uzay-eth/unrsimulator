// Unit tests for the Quad market static scenery builder (src/quadhub/build.js) against the real map file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  HUB_NORTH_EDGE, HUB_PEOPLE, HUB_PROPS, HUB_STALLS, HUB_STRINGS, HUB_TREE,
  quadFrame, quadOutline,
} from '../../shared/quad-hub.js';
import { Collision } from '../engine/collision.js';
import { buildHub } from './build.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const ring = quadOutline(world);
const frame = quadFrame(ring);
const flat = () => 0;
const DEG = Math.PI / 180;

function pointInPoly(poly, x, z) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance outside a polygon in metres (0 when inside or on the boundary). */
function distOutsidePoly(poly, x, z) {
  if (pointInPoly(poly, x, z)) return 0;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    const ex = bx - ax;
    const ez = bz - az;
    const len2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2));
    const d = Math.hypot(x - (ax + ex * t), z - (az + ez * t));
    if (d < best) best = d;
  }
  return best;
}

function archPostPoints(p) {
  const a = (p.faceDeg || 0) * DEG;
  return [-1, 1].map((s) => [p.lx + s * p.posts * Math.cos(a), p.lz + s * p.posts * Math.sin(a)]);
}

function minDistToGeometry(root, lx, lz, { skipPools = true } = {}) {
  const [wx, wz] = frame.toWorld(lx, lz);
  let best = Infinity;
  for (const child of root.children) {
    if (skipPools && child.name === 'hub_pools') continue;
    const pos = child.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i) - wx, pos.getZ(i) - wz);
      if (d < best) best = d;
    }
  }
  return best;
}

function readSignQuads(root) {
  const signs = root.children.find((m) => m.name === 'hub_signs');
  const pos = signs.geometry.getAttribute('position');
  const nrm = signs.geometry.getAttribute('normal');
  const uv = signs.geometry.getAttribute('uv');
  const [ox, oz] = frame.toWorld(0, 0);
  const quads = [];
  for (let i = 0; i < pos.count; i += 6) {
    const cx = (pos.getX(i) + pos.getX(i + 2)) / 2;
    const cy = (pos.getY(i) + pos.getY(i + 2)) / 2;
    const cz = (pos.getZ(i) + pos.getZ(i + 2)) / 2;
    const [lx, lz] = frame.toLocal(cx, cz);
    const [nx, nz] = frame.toLocal(ox + nrm.getX(i), oz + nrm.getZ(i));
    const u0 = uv.getX(i);
    const u1 = uv.getX(i + 1);
    const v0 = uv.getY(i);
    const v1 = uv.getY(i + 2);
    quads.push({ lx, lz, cy, nx, nz, u0, u1, v0, v1 });
  }
  return quads;
}

test('root holds exactly four meshes and no light, and degrades cleanly without document', () => {
  for (const winter of [true, false]) {
    for (const quality of ['high', 'medium', 'low']) {
      const hub = buildHub(frame, flat, { quality, winter });
      assert.equal(hub.root.children.length, 4, `expected 4 meshes (${quality}, winter=${winter})`);
      let meshes = 0;
      let lights = 0;
      hub.root.traverse((obj) => {
        if (obj.isMesh) meshes += 1;
        if (obj.isLight || obj instanceof THREE.Light) lights += 1;
      });
      assert.equal(meshes, 4);
      assert.equal(lights, 0);
      assert.equal(hub.stats.draws, 4);
      assert.equal(hub.stats.pointLights, 0);
      const signMesh = hub.root.children.find((m) => m.name === 'hub_signs');
      assert.ok(signMesh && signMesh.geometry.getAttribute('uv').count > 0);
      hub.dispose();
    }
  }
});

test('triangle totals per tier stay within hard budgets and low is smaller than high', () => {
  const highW = buildHub(frame, flat, { quality: 'high', winter: true });
  const medW = buildHub(frame, flat, { quality: 'medium', winter: true });
  const lowW = buildHub(frame, flat, { quality: 'low', winter: true });
  const highP = buildHub(frame, flat, { quality: 'high', winter: false });
  const medP = buildHub(frame, flat, { quality: 'medium', winter: false });
  const lowP = buildHub(frame, flat, { quality: 'low', winter: false });

  console.log(
    `[quadhub triangles] winter=true: high=${highW.stats.triangles}, medium=${medW.stats.triangles}, low=${lowW.stats.triangles}`
    + ` | winter=false: high=${highP.stats.triangles}, medium=${medP.stats.triangles}, low=${lowP.stats.triangles}`,
  );

  assert.ok(highW.stats.triangles <= 20000, `high winter triangles ${highW.stats.triangles} > 20000`);
  assert.ok(medW.stats.triangles <= 20000, `medium winter triangles ${medW.stats.triangles} > 20000`);
  assert.ok(lowW.stats.triangles <= 14000, `low winter triangles ${lowW.stats.triangles} > 14000`);
  assert.ok(lowW.stats.triangles < highW.stats.triangles, `low (${lowW.stats.triangles}) must be < high (${highW.stats.triangles})`);

  assert.ok(highP.stats.triangles <= 20000, `high permanent triangles ${highP.stats.triangles} > 20000`);
  assert.ok(medP.stats.triangles <= 20000, `medium permanent triangles ${medP.stats.triangles} > 20000`);
  assert.ok(lowP.stats.triangles <= 14000, `low permanent triangles ${lowP.stats.triangles} > 14000`);
  assert.ok(lowP.stats.triangles < highP.stats.triangles, `permanent low (${lowP.stats.triangles}) must be < high (${highP.stats.triangles})`);

  for (const h of [highW, medW, lowW, highP, medP, lowP]) h.dispose();
});

test('winter: false drops triangles and omits every winter prop and string of bulbs', () => {
  const withWinter = buildHub(frame, flat, { quality: 'high', winter: true });
  const noWinter = buildHub(frame, flat, { quality: 'high', winter: false });

  assert.ok(
    noWinter.stats.triangles < withWinter.stats.triangles,
    `expected winter=false (${noWinter.stats.triangles}) < winter=true (${withWinter.stats.triangles})`,
  );
  assert.ok(noWinter.stats.glow < withWinter.stats.glow, 'winter=false should remove festive bulbs and garlands');

  const winterProps = HUB_PROPS.filter((p) => p.winter);
  assert.ok(winterProps.length > 0);
  for (const p of winterProps) {
    const dWith = minDistToGeometry(withWinter.root, p.lx, p.lz);
    const dWithout = minDistToGeometry(noWinter.root, p.lx, p.lz);
    assert.ok(dWith < 0.35, `expected winter ${p.kind} geometry near (${p.lx}, ${p.lz}), got ${dWith.toFixed(3)} m`);
    assert.ok(dWithout > 1.0, `unexpected geometry near winter ${p.kind} (${p.lx}, ${p.lz}) when winter=false: ${dWithout.toFixed(3)} m`);
  }

  // Verify no high string-of-bulbs vertices near the tree top when winter is false.
  const [tx, tz] = frame.toWorld(HUB_TREE.lx, HUB_TREE.lz);
  let nearTreeWith = 0;
  let nearTreeWithout = 0;
  for (const m of withWinter.root.children) {
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > 4.5 && Math.hypot(pos.getX(i) - tx, pos.getZ(i) - tz) < 1.5) nearTreeWith += 1;
    }
  }
  for (const m of noWinter.root.children) {
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > 4.5 && Math.hypot(pos.getX(i) - tx, pos.getZ(i) - tz) < 1.5) nearTreeWithout += 1;
    }
  }
  assert.ok(HUB_STRINGS.length > 0 && nearTreeWith > 0, 'expected bulb strings near tree top when winter=true');
  assert.equal(nearTreeWithout, 0, 'expected no bulb strings near tree top when winter=false');

  withWinter.dispose();
  noWinter.dispose();
});

test('colliders exist at plan positions for stalls, board, arch posts, solid props, lanterns, and pines', () => {
  const hub = buildHub(frame, flat, { quality: 'high', winter: true });
  const colSystem = new Collision();
  for (const c of hub.colliders) colSystem.add(c);
  assert.equal(colSystem.list.length, hub.colliders.length, 'every collider must be accepted by engine.collision.add');

  const hasColliderAt = (lx, lz, tol = 0.15) => {
    const [wx, wz] = frame.toWorld(lx, lz);
    return hub.colliders.some((c) => Math.hypot(c.x - wx, c.z - wz) <= tol);
  };

  for (const s of HUB_STALLS) {
    assert.ok(hasColliderAt(s.lx, s.lz), `missing collider for stall ${s.id} at (${s.lx}, ${s.lz})`);
    const [wx, wz] = frame.toWorld(s.lx, s.lz);
    assert.ok(colSystem.solidAt(wx, 1.0, wz), `collision system does not treat stall ${s.id} centre as solid`);
  }

  for (const p of HUB_PROPS) {
    if (p.kind === 'arch') {
      for (const [plx, plz] of archPostPoints(p)) {
        assert.ok(hasColliderAt(plx, plz), `missing collider for arch post at (${plx.toFixed(2)}, ${plz.toFixed(2)})`);
      }
    } else if (p.kind === 'board' || p.kind === 'crate' || p.kind === 'barrel' || p.kind === 'bench'
      || p.kind === 'lantern' || p.kind === 'pine' || p.kind === 'snowman') {
      assert.ok(hasColliderAt(p.lx, p.lz), `missing collider for prop ${p.kind} at (${p.lx}, ${p.lz})`);
    }
  }

  // Without winter, snowmen and pines have no colliders, while permanent items keep theirs.
  const perm = buildHub(frame, flat, { quality: 'high', winter: false });
  const winterSolidCount = HUB_PROPS.filter((p) => p.winter && (p.kind === 'pine' || p.kind === 'snowman')).length;
  assert.equal(perm.colliders.length, hub.colliders.length - winterSolidCount);

  hub.dispose();
  perm.dispose();
});

test('no vertex lies north of HUB_NORTH_EDGE (lz 24.5) or further than 0.6 m outside the lawn outline', () => {
  for (const winter of [true, false]) {
    for (const quality of ['high', 'low']) {
      const hub = buildHub(frame, flat, { quality, winter });
      let minLz = Infinity;
      let maxOutside = 0;
      for (const mesh of hub.root.children) {
        const pos = mesh.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const wx = pos.getX(i);
          const wz = pos.getZ(i);
          const [, lz] = frame.toLocal(wx, wz);
          if (lz < minLz) minLz = lz;
          assert.ok(
            lz >= HUB_NORTH_EDGE,
            `${mesh.name} (${quality}, winter=${winter}) has vertex at lz=${lz.toFixed(4)} < ${HUB_NORTH_EDGE}`,
          );
          const outside = distOutsidePoly(ring, wx, wz);
          if (outside > maxOutside) maxOutside = outside;
          assert.ok(
            outside <= 0.6,
            `${mesh.name} (${quality}, winter=${winter}) has vertex ${outside.toFixed(3)} m outside lawn outline`,
          );
        }
      }
      assert.ok(minLz >= HUB_NORTH_EDGE);
      assert.ok(maxOutside <= 0.6);
      hub.dispose();
    }
  }
});

test('back-sign quads exist for backSign stalls and arch lettering exists on the north arch', () => {
  const hub = buildHub(frame, flat, { quality: 'high', winter: true });
  const quads = readSignQuads(hub.root);

  // 8 front stall signs + 2 backSign stalls + 1 north arch sign + 1 board sign = 12 quads.
  const backStalls = HUB_STALLS.filter((s) => s.backSign);
  assert.equal(backStalls.length, 2, 'plan should have two backSign stalls');
  assert.equal(quads.length, HUB_STALLS.length + backStalls.length + 2);

  for (const s of HUB_STALLS) {
    const a = s.faceDeg * DEG;
    const fx = -Math.sin(a);
    const fz = Math.cos(a);
    // Front sign lies on the +front side of the stall and faces along +front.
    const front = quads.find((q) => {
      const dx = q.lx - s.lx;
      const dz = q.lz - s.lz;
      const along = dx * fx + dz * fz;
      const across = Math.abs(dx * Math.cos(a) + dz * Math.sin(a));
      const facing = q.nx * fx + q.nz * fz;
      return across < 0.4 && along > 0.5 && along < s.d / 2 + 1.2 && facing > 0.9;
    });
    assert.ok(front, `missing front sign quad for stall ${s.id}`);

    // Back sign lies on the -front side of the stall and faces along -front.
    const back = quads.find((q) => {
      const dx = q.lx - s.lx;
      const dz = q.lz - s.lz;
      const along = dx * fx + dz * fz;
      const across = Math.abs(dx * Math.cos(a) + dz * Math.sin(a));
      const facing = q.nx * fx + q.nz * fz;
      return across < 0.4 && along < -0.5 && along > -(s.d / 2 + 1.0) && facing < -0.9;
    });
    if (s.backSign) assert.ok(back, `missing back-sign quad for backSign stall ${s.id}`);
    else assert.equal(back, undefined, `unexpected back-sign quad for stall ${s.id}`);
  }

  // Arch lettering on the arch that carries `sign` (north arch facing north, faceDeg 180 -> nz = -1).
  const signedArch = HUB_PROPS.find((p) => p.kind === 'arch' && p.sign);
  assert.ok(signedArch, 'plan should have a signed arch');
  const a = (signedArch.faceDeg || 0) * DEG;
  const afx = -Math.sin(a);
  const afz = Math.cos(a);
  const archSign = quads.find((q) => {
    const d = Math.hypot(q.lx - signedArch.lx, q.lz - signedArch.lz);
    const facing = q.nx * afx + q.nz * afz;
    return d < 0.5 && facing > 0.9;
  });
  assert.ok(archSign, 'missing arch lettering quad facing the arch direction');
  assert.ok(archSign.u1 > archSign.u0 && archSign.v1 > archSign.v0, 'arch sign UVs should be valid');

  hub.dispose();
});

test('one soft dark standing disc exists in the matte mesh per person of HUB_PEOPLE', () => {
  const hub = buildHub(frame, flat, { quality: 'high', winter: true });
  const matte = hub.root.children.find((m) => m.name === 'hub_matte');
  const pos = matte.geometry.getAttribute('position');
  const nrm = matte.geometry.getAttribute('normal');
  const col = matte.geometry.getAttribute('color');

  for (const [id, p] of Object.entries(HUB_PEOPLE)) {
    const [wx, wz] = frame.toWorld(p.lx, p.lz);
    let centerHits = 0;
    let rimHits = 0;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < 0.01 || y > 0.14) continue;
      if (nrm.getY(i) < 0.99) continue;
      // Dark vertex colour distinguishes the standing shadow disc from light wood/floor planks.
      const lum = col.getX(i) + col.getY(i) + col.getZ(i);
      if (lum > 0.35) continue;
      const d = Math.hypot(pos.getX(i) - wx, pos.getZ(i) - wz);
      if (d < 0.02) centerHits += 1;
      else if (Math.abs(d - 0.45) < 0.02) rimHits += 1;
    }
    assert.ok(centerHits >= 8, `missing standing disc centre for ${id} (hits=${centerHits})`);
    assert.ok(rimHits >= 16, `missing standing disc rim (r~0.45 m) for ${id} (hits=${rimHits})`);
  }

  hub.dispose();
});

test('dispose frees all four geometries and materials', () => {
  const hub = buildHub(frame, flat, { quality: 'high', winter: true });
  const disposedGeos = new Set();
  const disposedMats = new Set();
  for (const mesh of hub.root.children) {
    mesh.geometry.addEventListener('dispose', () => disposedGeos.add(mesh.name));
    mesh.material.addEventListener('dispose', () => disposedMats.add(mesh.name));
  }
  const parent = new THREE.Group();
  parent.add(hub.root);
  hub.dispose();

  assert.equal(disposedGeos.size, 4, 'all 4 geometries should be disposed');
  assert.equal(disposedMats.size, 4, 'all 4 materials should be disposed');
  assert.equal(hub.root.parent, null, 'root should be detached from parent on dispose');
});

test('applyQuality updates matte shadow casting and ground light pool strength', () => {
  const hub = buildHub(frame, flat, { quality: 'high', winter: true });
  const matte = hub.root.children.find((m) => m.name === 'hub_matte');
  const pools = hub.root.children.find((m) => m.name === 'hub_pools');

  // Daytime keeps pools hidden.
  hub.update(1.5, 0);
  assert.equal(pools.visible, false);
  assert.equal(pools.material.opacity, 0);

  // Full night reflects the quality tier's pool gain: 1.0 (high), 0.6 (medium), 0.36 (low).
  hub.update(2.0, 1);
  assert.equal(matte.castShadow, true);
  assert.equal(pools.visible, true);
  assert.ok(Math.abs(pools.material.opacity - 1.0) < 1e-6);

  hub.applyQuality('medium');
  assert.equal(matte.castShadow, true);
  assert.ok(Math.abs(pools.material.opacity - 0.6) < 1e-6);

  hub.applyQuality('low');
  assert.equal(matte.castShadow, false);
  assert.ok(Math.abs(pools.material.opacity - 0.36) < 1e-6);

  hub.applyQuality('high');
  assert.equal(matte.castShadow, true);
  assert.ok(Math.abs(pools.material.opacity - 1.0) < 1e-6);

  hub.dispose();
});

test('every rectangular stall has a full-height finished back wall', () => {
  const hub = buildHub(frame, flat, { quality: 'high', winter: false });
  const matte = hub.root.children.find((m) => m.name === 'hub_matte');
  const pos = matte.geometry.getAttribute('position');

  for (const s of HUB_STALLS) {
    if (s.kind === 'tent') continue;
    const a = s.faceDeg * DEG;
    const ax = Math.cos(a);
    const az = Math.sin(a);
    const fx = -Math.sin(a);
    const fz = Math.cos(a);
    let minY = Infinity;
    let maxY = -Infinity;
    let count = 0;
    for (let i = 0; i < pos.count; i++) {
      const [lx, lz] = frame.toLocal(pos.getX(i), pos.getZ(i));
      const dx = lx - s.lx;
      const dz = lz - s.lz;
      const u = dx * ax + dz * az;
      const v = dx * fx + dz * fz;
      const y = pos.getY(i);
      // Sample vertices on the back wall plane near v = -d/2, inside the stall width.
      if (Math.abs(u) <= s.w / 2 + 0.05 && Math.abs(v + s.d / 2) <= 0.09 && y >= 0.05 && y <= 2.4) {
        count += 1;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    assert.ok(count >= 24, `expected finished back-wall geometry on stall ${s.id} (found ${count} vertices)`);
    assert.ok(minY <= 0.12 && maxY >= 2.3, `back wall on ${s.id} should span floor to eave (got y=${minY.toFixed(2)}..${maxY.toFixed(2)})`);
  }

  hub.dispose();
});
