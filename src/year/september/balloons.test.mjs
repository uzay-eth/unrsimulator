// node --test src/year/september/balloons.test.mjs  (no browser; real three.js + world.json + terrain.bin)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createBalloons, BALLOON_SPECS, EAST_BALLOON_SPECS } from './balloons.js';
import { septemberData, createSeptemberChapter } from './chapter.js';
import { pointInRing, edgeDistance, segmentDistance } from '../chapter/geometry.js';
import { Grid, makeHeightAt } from '../../world/data.js';

const root = (p) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const world = JSON.parse(readFileSync(root('public/data/world.json'), 'utf8'));
const loadBuf = (f) => {
  const b = readFileSync(root(`public/data/${f}`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const heightAt = makeHeightAt(
  new Grid(world.meta.terrain, loadBuf(world.meta.terrain.file)),
  new Grid(world.meta.far, loadBuf(world.meta.far.file)),
);
const PARK = { x: septemberData.ticks[2].x, z: septemberData.ticks[2].z };
const parkArea = world.areas.find((a) => a.id === septemberData.ticks[2].ref);
const lawnArea = world.areas.find((a) => a.id === septemberData.ticks[2].lawn);

function makeEngine({ quality = 'high', h = heightAt } = {}) {
  const scene = new THREE.Scene();
  return {
    scene,
    quality,
    ctx: {
      THREE,
      scene,
      quality,
      heightAt: h,
      getAtmosphere: () => ({ sunDir: new THREE.Vector3(0.96, 0.02, 0.28).normalize(), sunElevationDeg: 1.0 }),
    },
  };
}

function getWorldMatrixOfInstance(mesh, index) {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(index, m);
  return new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, m);
}

// ---- API contract, lifecycle, and disposal ----

test('createBalloons validates inputs, mounts immediately at frame 0, and disposes cleanly & idempotently', () => {
  assert.throws(() => createBalloons(null, PARK));
  assert.throws(() => createBalloons({ scene: new THREE.Scene(), ctx: {} }, PARK));
  assert.throws(() => createBalloons(makeEngine(), { x: NaN, z: -522 }));

  const engine = makeEngine();
  const handle = createBalloons(engine, PARK);
  assert.deepEqual(Object.keys(handle).sort(), ['dispose', 'update']);
  assert.equal(typeof handle.update, 'function');
  assert.equal(typeof handle.dispose, 'function');

  const group = engine.scene.getObjectByName('september:balloons');
  assert.ok(group, 'balloon group mounted in scene');
  assert.equal(group.position.x, PARK.x);
  assert.equal(group.position.z, PARK.z);

  // Track InstancedMesh, geometry, and material disposal calls
  const meshDisposed = new Set();
  const geoDisposed = new Set();
  const matDisposed = new Set();
  group.traverse((obj) => {
    if (obj.isInstancedMesh) {
      const orig = obj.dispose.bind(obj);
      obj.dispose = () => { meshDisposed.add(obj); orig(); };
    }
    if (obj.geometry) {
      const orig = obj.geometry.dispose.bind(obj.geometry);
      obj.geometry.dispose = () => { geoDisposed.add(obj.geometry); orig(); };
    }
    if (obj.material) {
      const orig = obj.material.dispose.bind(obj.material);
      obj.material.dispose = () => { matDisposed.add(obj.material); orig(); };
    }
  });

  handle.dispose();
  assert.equal(engine.scene.getObjectByName('september:balloons'), undefined);
  assert.equal(meshDisposed.size, 6, 'all 6 InstancedMeshes disposed');
  assert.equal(geoDisposed.size, 6, 'all 6 geometries disposed');
  assert.equal(matDisposed.size, 6, 'all 6 materials disposed');

  // Idempotent second dispose and safe post-dispose update
  assert.doesNotThrow(() => handle.dispose());
  assert.doesNotThrow(() => handle.update(0.016));
});

// ---- Draw call budget, low tier, no lights/textures, zero per-frame buffer reallocation ----

test('draw call budget is <= 6 instanced draws, 0 lights, 0 textures, and allocates once', () => {
  for (const quality of ['high', 'low']) {
    const engine = makeEngine({ quality });
    const handle = createBalloons(engine, PARK);
    const group = engine.scene.getObjectByName('september:balloons');

    const meshes = [];
    const lights = [];
    group.traverse((obj) => {
      if (obj.isMesh) meshes.push(obj);
      if (obj.isLight) lights.push(obj);
    });

    assert.equal(lights.length, 0, `${quality}: no dynamic lights`);
    assert.ok(meshes.length > 0 && meshes.length <= 6, `${quality}: ${meshes.length} draw calls (expected <= 6)`);
    for (const m of meshes) {
      assert.equal(m.isInstancedMesh, true, `${m.name} is instanced`);
      assert.equal(m.frustumCulled, false, `${m.name} avoids false origin culling`);
      assert.equal(m.castShadow, false, `${m.name} casts no expensive shadows`);
      assert.equal(m.receiveShadow, false, `${m.name} receives no shadows`);
      assert.equal(m.material.map ?? null, null, `${m.name} uses no downloaded texture`);
    }

    // Verify allocate-once buffers across 120 frames
    const env = group.getObjectByName('balloons:envelopes');
    const envMatBuf = env.instanceMatrix.array;
    const glowBuf = env.geometry.attributes.aGlow.array;
    for (let f = 0; f < 120; f++) handle.update(1 / 60);
    assert.equal(env.instanceMatrix.array, envMatBuf, 'instanceMatrix buffer reused');
    assert.equal(env.geometry.attributes.aGlow.array, glowBuf, 'aGlow buffer reused');

    handle.dispose();
  }

  // Low tier uses lighter envelope geometry than high tier
  const hiEng = makeEngine({ quality: 'high' });
  const loEng = makeEngine({ quality: 'low' });
  const hi = createBalloons(hiEng, PARK);
  const lo = createBalloons(loEng, PARK);
  const hiTris = hiEng.scene.getObjectByName('balloons:envelopes').geometry.index.count / 3;
  const loTris = loEng.scene.getObjectByName('balloons:envelopes').geometry.index.count / 3;
  assert.ok(loTris < hiTris, `low tier tris (${loTris}) < high tier tris (${hiTris})`);
  hi.dispose();
  lo.dispose();
});

// ---- Geometry integrity, outward normals, scalloped gores, and natural AX-7/8 world scale ----

test('procedural geometry has outward normals, scalloped gores, zero NaNs, and natural world scale', () => {
  const engine = makeEngine({ quality: 'high' });
  const handle = createBalloons(engine, PARK);
  const group = engine.scene.getObjectByName('september:balloons');

  const env = group.getObjectByName('balloons:envelopes');
  const pos = env.geometry.attributes.position;
  const nrm = env.geometry.attributes.normal;
  let radialDotSum = 0;
  let maxR = 0;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    assert.ok([x, y, z, nx, ny, nz].every(Number.isFinite), `finite vertex ${i}`);
    radialDotSum += x * nx + z * nz;
    maxR = Math.max(maxR, Math.hypot(x, z));
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  assert.ok(radialDotSum > 1000, `envelope normals face outward (${radialDotSum.toFixed(1)})`);
  // Natural AX-7/8 envelope diameter ~15-17 m, envelope height ~17-18 m
  assert.ok(maxR * 2 >= 14.5 && maxR * 2 <= 17.5, `natural envelope diameter ${(maxR * 2).toFixed(2)} m`);
  assert.ok(maxY - minY >= 16.5 && maxY - minY <= 19.0, `natural envelope height ${(maxY - minY).toFixed(2)} m`);

  // Verify scalloped gores: mid-gore vertices bulge outside seam vertices along the equator
  const eqRadii = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (Math.abs(y - (minY + (maxY - minY) * 0.5)) < 0.8) eqRadii.push(Math.hypot(pos.getX(i), pos.getZ(i)));
  }
  const minEq = Math.min(...eqRadii);
  const maxEq = Math.max(...eqRadii);
  assert.ok(maxEq - minEq > 0.12, `scalloped gore relief present (${(maxEq - minEq).toFixed(3)} m)`);

  // Gondola natural human scale (~1.6–2.0 m wide, frame rising ~2.5 m)
  const gondola = group.getObjectByName('balloons:gondolas');
  gondola.geometry.computeBoundingBox();
  const gb = gondola.geometry.boundingBox;
  const gWidth = gb.max.x - gb.min.x;
  const gHeight = gb.max.y - gb.min.y;
  assert.ok(gWidth >= 1.5 && gWidth <= 2.1, `gondola width ${gWidth.toFixed(2)} m`);
  assert.ok(gHeight >= 2.2 && gHeight <= 2.9, `gondola + burner frame height ${gHeight.toFixed(2)} m`);

  // Total balloon height (basket bottom to crown) = ~21 m
  const totalHeight = 2.5 + maxY;
  assert.ok(totalHeight >= 19.5 && totalHeight <= 23.0, `total balloon height ${totalHeight.toFixed(2)} m`);

  // Ropes, flames, halos, ground pools all finite
  for (const name of ['balloons:gondolas', 'balloons:ropes', 'balloons:flames', 'balloons:halos', 'balloons:ground-pools']) {
    const mesh = group.getObjectByName(name);
    assert.ok(mesh, `mesh ${name} exists`);
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)), `${name} vertex ${i} finite`);
    }
  }

  handle.dispose();
});

// ---- Individual liveries, dynamic burner flicker, grounded inflation, and smooth ascent ----

test('balloons have unique colorways, active frame-0 burner glow, dynamic flicker, and smooth rising motion', () => {
  const colorKeys = new Set(BALLOON_SPECS.map((s) => s.colors.join(',')));
  assert.equal(colorKeys.size, BALLOON_SPECS.length, 'every balloon has its own individual color scheme');
  const patterns = new Set(BALLOON_SPECS.map((s) => s.pattern));
  assert.ok(patterns.size >= 5, 'multiple distinct gore patterns');

  const engine = makeEngine();
  const handle = createBalloons(engine, PARK);
  const group = engine.scene.getObjectByName('september:balloons');
  const env = group.getObjectByName('balloons:envelopes');
  const gondola = group.getObjectByName('balloons:gondolas');
  const glowArr = env.geometry.attributes.aGlow.array;

  // Frame 0: dramatic contrast between actively firing burners and moody resting silhouettes
  let brightAtStart = 0;
  let moodyAtStart = 0;
  for (let i = 0; i < BALLOON_SPECS.length; i++) {
    assert.ok(glowArr[i] >= 0.14, `${BALLOON_SPECS[i].id} retains pilot ember at frame 0 (${glowArr[i]})`);
    if (glowArr[i] >= 0.85) brightAtStart++;
    if (glowArr[i] <= 0.45) moodyAtStart++;
  }
  assert.ok(brightAtStart >= 6, `${brightAtStart} balloons actively burner-lit at frame 0`);
  assert.ok(moodyAtStart >= 2, `${moodyAtStart} balloons in moody contrast at frame 0`);

  // Verify at least one ground envelope is clearly sideways / partly inflated and stays above grass
  const sidewaysGround = BALLOON_SPECS.filter((s) => s.kind === 'ground' && s.tilt >= 1.0 && s.inflate <= 0.7);
  assert.ok(sidewaysGround.length >= 1, 'at least one ground envelope is sideways & partly inflated');
  const envPos = env.geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < BALLOON_SPECS.length; i++) {
    if (BALLOON_SPECS[i].kind !== 'ground') continue;
    const wm = getWorldMatrixOfInstance(env, i);
    for (let k = 0; k < envPos.count; k++) {
      v.fromBufferAttribute(envPos, k).applyMatrix4(wm);
      assert.ok(v.y >= heightAt(v.x, v.z) - 0.1, `${BALLOON_SPECS[i].id} envelope stays above terrain`);
    }
  }

  // Capture initial heights & track min/max glow over 16 seconds
  const startY = BALLOON_SPECS.map((_, i) => new THREE.Vector3().setFromMatrixPosition(getWorldMatrixOfInstance(gondola, i)).y);
  const minGlow = Float32Array.from(glowArr);
  const maxGlow = Float32Array.from(glowArr);

  // Also test bad dt inputs are safely ignored/clamped
  handle.update(NaN);
  handle.update(-1);
  handle.update(50); // clamped to 0.1 s

  for (let step = 0; step < 320; step++) {
    handle.update(0.05); // 16 s total
    for (let i = 0; i < BALLOON_SPECS.length; i++) {
      minGlow[i] = Math.min(minGlow[i], glowArr[i]);
      maxGlow[i] = Math.max(maxGlow[i], glowArr[i]);
    }
  }

  for (let i = 0; i < BALLOON_SPECS.length; i++) {
    const s = BALLOON_SPECS[i];
    const endY = new THREE.Vector3().setFromMatrixPosition(getWorldMatrixOfInstance(gondola, i)).y;
    const terrainY = heightAt(PARK.x + s.dx, PARK.z + s.dz);
    assert.ok(maxGlow[i] - minGlow[i] > 0.45, `${s.id} burner pulses dynamically (${minGlow[i].toFixed(2)}..${maxGlow[i].toFixed(2)})`);
    if (s.kind === 'ground') {
      assert.ok(endY >= terrainY - 0.05 && endY <= terrainY + 0.4, `${s.id} basket stays grounded on terrain`);
    } else {
      assert.ok(endY > startY[i] + 1.0, `${s.id} rises gracefully (${startY[i].toFixed(1)} -> ${endY.toFixed(1)})`);
      assert.ok(endY > terrainY + s.alt * 0.8, `${s.id} stays cleanly aloft above terrain`);
    }
  }

  handle.dispose();
});

// ---- Progressive ground inflation after the 2 s opening hold ----

test('partly inflated ground envelopes hold the opening tableau for 2 s, then fill fuller and straighten while baskets stay planted', () => {
  const engine = makeEngine();
  const handle = createBalloons(engine, PARK);
  const group = engine.scene.getObjectByName('september:balloons');
  const env = group.getObjectByName('balloons:envelopes');
  const gondola = group.getObjectByName('balloons:gondolas');
  const inflateAttr = env.geometry.attributes.aInflate;
  const inflateBuf = inflateAttr.array;

  const g2Index = BALLOON_SPECS.findIndex((s) => s.id === 'G2');
  assert.ok(g2Index >= 0, 'G2 sideways ground balloon exists');
  const g2 = BALLOON_SPECS[g2Index];

  function sampleEnvelope(index) {
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    env.getMatrixAt(index, m);
    m.decompose(pos, quat, scale);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const basketPos = new THREE.Vector3().setFromMatrixPosition(getWorldMatrixOfInstance(gondola, index));
    return { inflate: inflateAttr.array[index], upY: up.y, scaleY: scale.y, scaleZ: scale.z, basketPos };
  }

  const at0 = sampleEnvelope(g2Index);
  assert.equal(at0.inflate, Math.fround(g2.inflate), 'frame 0 matches opening inflation');

  // Advance to exactly 2.0 s (first burner pulse): opening inflation state is preserved
  for (let i = 0; i < 32; i++) handle.update(0.0625);
  const at2 = sampleEnvelope(g2Index);
  assert.equal(at2.inflate, Math.fround(g2.inflate), 'aInflate held steady through the 2 s opening pulse');
  assert.ok(at2.upY < 0.55, `G2 remains clearly sideways during opening hold (upY=${at2.upY.toFixed(2)})`);

  // Advance to 92 s (~1.5 min): envelope fills out, relaxes folds, straightens upright, basket stays planted
  for (let i = 0; i < 1440; i++) handle.update(0.0625);
  const at92 = sampleEnvelope(g2Index);

  assert.equal(inflateAttr.array, inflateBuf, 'aInflate buffer reused with zero reallocation');
  assert.ok(at92.inflate > at2.inflate + 0.25, `G2 aInflate relaxes folds (${at2.inflate.toFixed(2)} -> ${at92.inflate.toFixed(2)})`);
  assert.ok(at92.upY > at2.upY + 0.35, `G2 straightens significantly more upright (upY ${at2.upY.toFixed(2)} -> ${at92.upY.toFixed(2)})`);
  assert.ok(at92.scaleZ > at2.scaleZ + 0.18, `G2 fills out fuller across its flattened axis (${at2.scaleZ.toFixed(2)} -> ${at92.scaleZ.toFixed(2)})`);
  assert.ok(at92.scaleY > at2.scaleY + 0.06, `G2 extends fuller along its length (${at2.scaleY.toFixed(2)} -> ${at92.scaleY.toFixed(2)})`);

  // All three ground baskets remain planted on the lawn with envelopes cleanly above terrain
  const envPos = env.geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < BALLOON_SPECS.length; i++) {
    const s = BALLOON_SPECS[i];
    if (s.kind !== 'ground') continue;
    const sample = sampleEnvelope(i);
    const terrainY = heightAt(PARK.x + s.dx, PARK.z + s.dz);
    assert.ok(sample.inflate > s.inflate, `${s.id} progressively fills (${s.inflate} -> ${sample.inflate.toFixed(3)})`);
    assert.ok(Math.abs(sample.basketPos.x - (PARK.x + s.dx)) < 1e-3, `${s.id} basket X stays planted`);
    assert.ok(Math.abs(sample.basketPos.z - (PARK.z + s.dz)) < 1e-3, `${s.id} basket Z stays planted`);
    assert.ok(sample.basketPos.y >= terrainY - 0.02 && sample.basketPos.y <= terrainY + 0.25, `${s.id} basket stays planted on terrain`);
    const wm = getWorldMatrixOfInstance(env, i);
    for (let k = 0; k < envPos.count; k++) {
      v.fromBufferAttribute(envPos, k).applyMatrix4(wm);
      assert.ok(v.y >= heightAt(v.x, v.z) - 0.1, `${s.id} inflated envelope stays above terrain`);
    }
  }

  handle.dispose();
});

// ---- Real Rancho San Rafael terrain clearance & park/lawn bounds ----

test('all balloons lie inside Rancho San Rafael Regional Park, ground envelopes sit on high-res lawn, clear of hazards and player circle', () => {
  const hard = [
    ...world.buildings.map((b) => b.fp),
    ...world.areas.filter((a) => ['water', 'parking', 'pitch', 'playground', 'construction'].includes(a.kind)).map((a) => a.ring),
    world.areas.find((a) => a.id === 'w483144756').ring,
  ];
  const roads = world.roads.filter((r) => !['footway', 'path', 'steps', 'track', 'cycleway', 'pedestrian'].includes(r.kind));

  const ground = BALLOON_SPECS.filter((s) => s.kind === 'ground');
  const rising = BALLOON_SPECS.filter((s) => s.kind === 'rising');
  assert.ok(ground.length >= 3, 'at least 3 ground-inflating envelopes');
  assert.ok(rising.length >= 6, 'handful of rising balloons');

  const headings = [];
  for (const s of BALLOON_SPECS) {
    const x = PARK.x + s.dx;
    const z = PARK.z + s.dz;
    const dist = Math.hypot(s.dx, s.dz);
    const hdg = (Math.atan2(-s.dz, s.dx) * 180 / Math.PI + 360) % 360;
    headings.push(hdg);

    assert.ok(pointInRing(parkArea.ring, x, z), `${s.id} inside Rancho San Rafael Regional Park`);
    assert.ok(dist >= 45, `${s.id} outside 30 m player circle (d=${dist.toFixed(1)} m)`);

    let minHaz = Infinity;
    for (const ring of hard) {
      assert.ok(!pointInRing(ring, x, z), `${s.id} not inside hazard polygon`);
      minHaz = Math.min(minHaz, edgeDistance(ring, x, z));
    }
    for (const r of roads) {
      for (let i = 1; i < r.pts.length; i++) {
        minHaz = Math.min(minHaz, segmentDistance(...r.pts[i - 1], ...r.pts[i], x, z) - (r.w || 0) / 2);
      }
    }
    assert.ok(minHaz >= 30, `${s.id} clear of hazards (${minHaz.toFixed(1)} m)`);

    if (s.kind === 'ground') {
      assert.ok(pointInRing(lawnArea.ring, x, z), `${s.id} grounded on manicured lawn`);
      assert.ok(x >= world.meta.bounds.minX + 4, `${s.id} on high-res terrain grid (x=${x})`);
    }
  }

  // No overlapping envelopes (min separation > 2x envelope diameter)
  for (let i = 0; i < BALLOON_SPECS.length; i++) {
    for (let j = i + 1; j < BALLOON_SPECS.length; j++) {
      const a = BALLOON_SPECS[i], b = BALLOON_SPECS[j];
      const sep = Math.hypot(a.dx - b.dx, a.dz - b.dz, a.alt - b.alt);
      assert.ok(sep >= 28, `${a.id}-${b.id} separation ${sep.toFixed(1)} m`);
    }
  }

  // Broad counterclockwise heading range covering NNE -> NW -> WNW -> W -> SW
  const span = Math.max(...headings) - Math.min(...headings);
  assert.ok(span >= 135, `counterclockwise heading arc spans ${span.toFixed(1)}°`);
});

// ---- Camera composition checks for Desktop (1440x900) and Portrait Phone (390x844) ----

test('composition frames layered balloons across Knowledge Center approach headings on desktop and portrait phone', () => {
  function visibleFrom(px, pz, yawDeg, pitch, width, height) {
    const fov = width < height ? 72 : 60;
    const cam = new THREE.PerspectiveCamera(fov, width / height, 0.3, 30000);
    const py = heightAt(px, pz);
    const yaw = (yawDeg * Math.PI) / 180;
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dist = 6.5;
    const tx = px, ty = py + 1.45, tz = pz;
    cam.position.set(tx - fx * cp * dist, ty + sp * dist, tz - fz * cp * dist);
    cam.lookAt(tx, ty + 0.15, tz);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();

    const hits = [];
    for (const s of BALLOON_SPECS) {
      const x = PARK.x + s.dx, z = PARK.z + s.dz, gy = heightAt(x, z);
      const midY = gy + s.alt + (s.kind === 'ground' ? 9.0 : 13.0) * s.scale;
      const topY = gy + s.alt + (s.kind === 'ground' ? 16.8 : 21.0) * s.scale;
      const botY = gy + s.alt;
      const inCam = new THREE.Vector3(x, midY, z).applyMatrix4(cam.matrixWorldInverse);
      if (inCam.z >= -1) continue;
      const pm = new THREE.Vector3(x, midY, z).project(cam);
      const pt = new THREE.Vector3(x, topY, z).project(cam);
      const pb = new THREE.Vector3(x, botY, z).project(cam);
      const sx = ((pm.x + 1) / 2) * 100;
      const syTop = ((1 - pt.y) / 2) * 100;
      const syBot = ((1 - pb.y) / 2) * 100;
      if (sx >= 2 && sx <= 98 && syBot >= 2 && syTop <= 96) {
        hits.push({ id: s.id, kind: s.kind, sx, syTop, syBot, depth: -inCam.z });
      }
    }
    return hits;
  }

  // Approaching player from Knowledge Center (ESE rim of 30 m circle) and at park center
  const ax = PARK.x + 26, az = PARK.z + 12;
  const aimX = PARK.x - 100, aimZ = PARK.z - 45;
  const aimYaw = (px, pz) => (Math.atan2(-(aimZ - pz), aimX - px) * 180) / Math.PI;

  // Completion camera: aimed toward park-relative (-100, -45) at eye-level pitch 0.07
  const deskComplete = visibleFrom(ax, az, aimYaw(ax, az), 0.07, 1440, 900);
  assert.ok(deskComplete.length >= 9, `desktop completion view frames ${deskComplete.length} balloons`);
  assert.ok(deskComplete.filter((h) => h.sx < 34).length >= 2, 'left open flank framed clear of center card');
  assert.ok(deskComplete.filter((h) => h.sx > 66).length >= 2, 'right open flank framed clear of center card');
  assert.ok(deskComplete.some((h) => h.kind === 'ground') && deskComplete.some((h) => h.kind === 'rising'), 'both ground & rising visible');
  const sySpread = Math.max(...deskComplete.map((h) => h.syTop)) - Math.min(...deskComplete.map((h) => h.syTop));
  assert.ok(sySpread >= 18, `multi-story vertical composition spread (${sySpread.toFixed(1)}% of viewport)`);

  // Default follow pitch (0.32) across counterclockwise approach headings (NW 135° through W 180° to WSW 205°)
  for (const yaw of [135, 153, 165, 180, 205]) {
    assert.ok(visibleFrom(ax, az, yaw, 0.32, 1440, 900).length >= 3, `desktop heading ${yaw}° shows silhouettes before tilt`);
    assert.ok(visibleFrom(ax, az, yaw, 0.07, 1440, 900).length >= 4, `desktop eye-level heading ${yaw}° shows layered silhouettes`);
  }

  // Portrait phone (390x844) on completion camera (-100, -45, pitch 0.07) from ESE rim & park center
  for (const [px, pz, label] of [[ax, az, 'ESE rim'], [PARK.x, PARK.z, 'park center']]) {
    const phoneComplete = visibleFrom(px, pz, aimYaw(px, pz), 0.07, 390, 844);
    assert.ok(phoneComplete.length >= 4, `phone ${label} frames ${phoneComplete.length} balloons`);
    assert.ok(phoneComplete.some((h) => h.kind === 'ground'), `phone ${label} retains ground-inflating balloon`);
    const risingInPhone = phoneComplete.filter((h) => h.kind === 'rising');
    assert.ok(risingInPhone.length >= 3, `phone ${label} frames ${risingInPhone.length} rising balloons`);
    const phoneUpperSky = risingInPhone.filter((h) => h.sx >= 10 && h.sx <= 68 && h.syTop <= 20);
    assert.ok(phoneUpperSky.length >= 2, `phone ${label} upper sky above card shows ${phoneUpperSky.length} rising balloons`);
  }
  for (const yaw of [135, 145, 165, 180]) {
    assert.ok(visibleFrom(ax, az, yaw, 0.07, 390, 844).length >= 3, `phone eye-level heading ${yaw}° frames >= 3 balloons`);
  }
});

// ---- Shader sanity check (no built-in attribute clashes, tone mapping & sRGB output included) ----

test('all custom shaders include instancing, tonemapping, colorspace output, and avoid built-in attribute clashes', () => {
  const engine = makeEngine();
  const handle = createBalloons(engine, PARK);
  const group = engine.scene.getObjectByName('september:balloons');

  for (const mesh of group.children) {
    const mat = mesh.material;
    assert.equal(mat.type, 'ShaderMaterial', `${mesh.name} uses ShaderMaterial`);
    assert.ok(mat.vertexShader.includes('USE_INSTANCING'), `${mesh.name} VS supports instancing`);
    assert.ok(!/attribute\s+vec3\s+color\b/.test(mat.vertexShader), `${mesh.name} VS avoids built-in color clash`);
    assert.ok(mat.fragmentShader.includes('#include <tonemapping_fragment>'), `${mesh.name} FS applies tone mapping`);
    assert.ok(mat.fragmentShader.includes('#include <colorspace_fragment>'), `${mesh.name} FS applies sRGB encoding`);
  }

  handle.dispose();
});

// ---- Desktop eastern staging + warm low eastern horizon band (stage-only, phone preserved) ----

test('desktop east staging lies genuinely east inside Rancho San Rafael, clear of hazards, trees, and terrain', () => {
  const hard = [
    ...world.buildings.map((b) => b.fp),
    ...world.areas.filter((a) => ['water', 'parking', 'pitch', 'playground', 'construction'].includes(a.kind)).map((a) => a.ring),
    world.areas.find((a) => a.id === 'w483144756').ring,
  ];
  const roads = world.roads.filter((r) => !['footway', 'path', 'steps', 'track', 'cycleway', 'pedestrian'].includes(r.kind));

  const ground = EAST_BALLOON_SPECS.filter((s) => s.kind === 'ground');
  const rising = EAST_BALLOON_SPECS.filter((s) => s.kind === 'rising');
  assert.ok(ground.length >= 3, 'at least 3 east ground-inflating envelopes');
  assert.ok(rising.length >= 6, 'handful of east rising balloons');
  assert.equal(new Set(EAST_BALLOON_SPECS.map((s) => s.colors.join(','))).size, EAST_BALLOON_SPECS.length, 'unique east colorways');
  assert.ok(new Set(EAST_BALLOON_SPECS.map((s) => s.pattern)).size >= 5, 'distinct east gore patterns');

  const tb = readFileSync(root(`public/data/${world.meta.trees.file}`));
  const tdv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);
  const eastTrees = [];
  for (let i = 0; i < world.meta.trees.count; i++) {
    const o = i * 8;
    const tx = tdv.getInt16(o, true) / 10;
    const tz = tdv.getInt16(o + 2, true) / 10;
    const tr = Math.max(0.8, tdv.getUint8(o + 5) * 0.1);
    if (tx > PARK.x - 40 && tx < PARK.x + 240 && tz > PARK.z - 160 && tz < PARK.z + 160) {
      eastTrees.push({ dx: tx - PARK.x, dz: tz - PARK.z, r: tr });
    }
  }

  for (const s of EAST_BALLOON_SPECS) {
    assert.ok(s.dx > 0, `${s.id} genuinely east (+X, dx=${s.dx})`);
    const x = PARK.x + s.dx;
    const z = PARK.z + s.dz;
    const dist = Math.hypot(s.dx, s.dz);
    assert.ok(pointInRing(parkArea.ring, x, z), `${s.id} inside Rancho San Rafael Regional Park`);
    assert.ok(dist >= 45, `${s.id} outside 30 m player circle (d=${dist.toFixed(1)} m)`);

    let minHaz = Infinity;
    for (const ring of hard) {
      assert.ok(!pointInRing(ring, x, z), `${s.id} not inside hazard polygon`);
      minHaz = Math.min(minHaz, edgeDistance(ring, x, z));
    }
    for (const r of roads) {
      for (let i = 1; i < r.pts.length; i++) {
        minHaz = Math.min(minHaz, segmentDistance(...r.pts[i - 1], ...r.pts[i], x, z) - (r.w || 0) / 2);
      }
    }
    assert.ok(minHaz >= 30, `${s.id} clear of hazards (${minHaz.toFixed(1)} m)`);

    if (s.kind === 'ground') {
      assert.ok(pointInRing(lawnArea.ring, x, z), `${s.id} grounded on eastern manicured lawn`);
      assert.ok(x >= world.meta.bounds.minX + 4, `${s.id} on high-res terrain grid (x=${x})`);
      let minTree = Infinity;
      for (const t of eastTrees) minTree = Math.min(minTree, Math.hypot(t.dx - s.dx, t.dz - s.dz) - t.r);
      assert.ok(minTree >= 12, `${s.id} clear of eastern lawn trees (${minTree.toFixed(1)} m)`);
    }
  }

  for (let i = 0; i < EAST_BALLOON_SPECS.length; i++) {
    for (let j = i + 1; j < EAST_BALLOON_SPECS.length; j++) {
      const a = EAST_BALLOON_SPECS[i], b = EAST_BALLOON_SPECS[j];
      const sep = Math.hypot(a.dx - b.dx, a.dz - b.dz, a.alt - b.alt);
      assert.ok(sep >= 28, `east ${a.id}-${b.id} separation ${sep.toFixed(1)} m`);
    }
  }

  // Verify ground envelopes stay above eastern terrain at frame 0 and after 92 s of progressive inflation
  const engine = makeEngine({ quality: 'high' });
  const handle = createBalloons(engine, PARK, { east: true });
  const group = engine.scene.getObjectByName('september:balloons');
  const env = group.getObjectByName('balloons:envelopes');
  const envPos = env.geometry.attributes.position;
  const v = new THREE.Vector3();
  for (const label of ['t=0', 't=92s']) {
    if (label === 't=92s') for (let step = 0; step < 1472; step++) handle.update(0.0625);
    for (let i = 0; i < EAST_BALLOON_SPECS.length; i++) {
      if (EAST_BALLOON_SPECS[i].kind !== 'ground') continue;
      const wm = getWorldMatrixOfInstance(env, i);
      for (let k = 0; k < envPos.count; k++) {
        v.fromBufferAttribute(envPos, k).applyMatrix4(wm);
        assert.ok(v.y >= heightAt(v.x, v.z) - 0.1, `east ${EAST_BALLOON_SPECS[i].id} stays above terrain at ${label}`);
      }
    }
  }
  handle.dispose();
});

test('desktop east horizon sky band is cheap, eastern-only, low below crowns, properly depth-ordered, and stage-only', () => {
  const engine = makeEngine({ quality: 'high' });
  engine.renderer = { toneMappingExposure: 3.4 };
  engine.ctx.getAtmosphere = () => ({ sunDir: new THREE.Vector3(0.9868, -0.061, -0.1503).normalize(), sunElevationDeg: -3.5 });
  const handle = createBalloons(engine, PARK, { east: true });
  const group = engine.scene.getObjectByName('september:balloons');

  const meshes = [];
  const lights = [];
  group.traverse((obj) => {
    if (obj.isMesh) meshes.push(obj);
    if (obj.isLight) lights.push(obj);
  });
  assert.equal(lights.length, 0, 'east stage adds zero dynamic lights');
  assert.equal(meshes.length, 7, '6 instanced balloon draws + 1 eastern horizon sky band');

  const horizon = group.getObjectByName('balloons:east-horizon');
  assert.ok(horizon, 'east horizon band mounted in desktop east mode');
  assert.equal(horizon.renderOrder, -500, 'horizon band renders before transparent balloon effects');
  assert.equal(horizon.frustumCulled, false);
  assert.equal(horizon.castShadow, false);
  assert.equal(horizon.receiveShadow, false);

  const tris = horizon.geometry.index.count / 3;
  assert.ok(tris > 0 && tris <= 400, `cheap horizon strip geometry (${tris} tris)`);
  const pos = horizon.geometry.attributes.position;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    assert.ok(Number.isFinite(x + y + z), `horizon vertex ${i} finite`);
    maxY = Math.max(maxY, y);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
  }
  assert.ok(maxX > 0.95 && minX > -0.15, `horizon strip lives in eastern hemisphere (x in [${minX.toFixed(2)}, ${maxX.toFixed(2)}])`);
  assert.ok(maxY < 0.45, `horizon strip stays confined to low sky (maxY=${maxY.toFixed(2)})`);

  const mat = horizon.material;
  assert.equal(mat.type, 'ShaderMaterial');
  assert.equal(mat.transparent, true);
  assert.equal(mat.depthTest, true, 'horizon band depth-tests behind terrain, trees, and balloons');
  assert.equal(mat.depthWrite, false, 'horizon band does not write depth');
  assert.equal(mat.depthFunc, THREE.LessEqualDepth, 'horizon band passes on far-plane sky pixels');
  assert.equal(mat.blending, THREE.AdditiveBlending);
  assert.equal(mat.toneMapped, true);
  assert.equal(mat.fog, false);
  assert.equal(mat.map ?? null, null, 'horizon band uses zero textures');
  assert.ok(mat.vertexShader.includes('clip.xyww'), 'horizon band projects to far plane behind scene geometry');
  assert.ok(mat.fragmentShader.includes('#include <tonemapping_fragment>'));
  assert.ok(mat.fragmentShader.includes('#include <colorspace_fragment>'));
  assert.equal(mat.uniforms.uExposure.value, 3.4, 'normalizes against renderer exposure');
  assert.equal(mat.uniforms.uDawnStrength.value, 1, 'full warmth at -3.5 deg predawn');

  // Verify clean full disposal of all 7 geometries and 7 materials (stage-only)
  const geoDisposed = new Set();
  const matDisposed = new Set();
  group.traverse((obj) => {
    if (obj.geometry) {
      const orig = obj.geometry.dispose.bind(obj.geometry);
      obj.geometry.dispose = () => { geoDisposed.add(obj.geometry); orig(); };
    }
    if (obj.material) {
      const orig = obj.material.dispose.bind(obj.material);
      obj.material.dispose = () => { matDisposed.add(obj.material); orig(); };
    }
  });
  handle.dispose();
  assert.equal(engine.scene.getObjectByName('september:balloons'), undefined, 'east stage removed on dispose');
  assert.equal(geoDisposed.size, 7, 'all 7 geometries disposed');
  assert.equal(matDisposed.size, 7, 'all 7 materials disposed');

  // Portrait phone mode omits the eastern horizon band and preserves 6 draws
  const phoneEng = makeEngine({ quality: 'low' });
  phoneEng.camera = new THREE.PerspectiveCamera(72, 390 / 844, 0.3, 30000);
  const phoneHandle = createBalloons(phoneEng, PARK);
  const phoneGroup = phoneEng.scene.getObjectByName('september:balloons');
  assert.equal(phoneGroup.getObjectByName('balloons:east-horizon'), undefined, 'portrait phone omits east horizon band');
  assert.equal(phoneGroup.children.length, 6, 'portrait phone retains exact 6 balloon draws');
  phoneHandle.dispose();
});

test('desktop facePatrol genuinely faces east with low horizon below rising crowns; phone view is preserved', () => {
  function makeChapterEngine(width, height, px, pz) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(width < height ? 72 : 60, width / height, 0.3, 30000);
    const player = { x: px, z: pz, heading: 0, mode: 'walk' };
    const follow = { yaw: 0, pitch: 0.32, fixed: null };
    return {
      scene, camera, player, follow, playing: true, quality: width < height ? 'low' : 'high',
      ctx: {
        THREE, world, heightAt, waterAt: () => false,
        getAtmosphere: () => ({ sunDir: new THREE.Vector3(0.9868, -0.061, -0.1503).normalize(), sunElevationDeg: -3.5 }),
      },
      collision: { solidAt: () => false },
    };
  }

  // Desktop 1440x900 from ESE QA rim and park center
  for (const [label, px, pz] of [['ESE rim', PARK.x + 24, PARK.z + 10], ['park center', PARK.x, PARK.z]]) {
    const eng = makeChapterEngine(1440, 900, px, pz);
    eng.player.heading = Math.PI; // arrived facing west from Knowledge Center
    const ch = createSeptemberChapter(eng, { hall: 'nye', college: 'engineering', ticks: 2, doneDate: null });
    ch.facePatrol();
    assert.ok(Math.cos(eng.follow.yaw) > 0.95, `desktop ${label} faces genuinely east (+X, cos=${Math.cos(eng.follow.yaw).toFixed(3)})`);
    assert.equal(eng.follow.pitch, 0.05);
    assert.equal(eng.player.heading, eng.follow.yaw, `desktop ${label} turns avatar once to face the eastern field`);

    // Project east balloons from desktop camera and confirm rising crowns stay well above the ~8.5 deg horizon band
    const py = heightAt(px, pz);
    const fx = Math.cos(eng.follow.yaw), fz = -Math.sin(eng.follow.yaw);
    const cp = Math.cos(eng.follow.pitch), sp = Math.sin(eng.follow.pitch);
    const tx = px, ty = py + 1.45, tz = pz;
    eng.camera.position.set(tx - fx * cp * 6.5, ty + sp * 6.5, tz - fz * cp * 6.5);
    eng.camera.lookAt(tx, ty + 0.15, tz);
    eng.camera.updateMatrixWorld();
    eng.camera.updateProjectionMatrix();

    const vis = [];
    for (const s of EAST_BALLOON_SPECS) {
      const x = PARK.x + s.dx, z = PARK.z + s.dz, gy = heightAt(x, z);
      const midY = gy + s.alt + (s.kind === 'ground' ? 9.0 : 13.0) * s.scale;
      const topY = gy + s.alt + (s.kind === 'ground' ? 16.8 : 21.0) * s.scale;
      const botY = gy + s.alt;
      const inCam = new THREE.Vector3(x, midY, z).applyMatrix4(eng.camera.matrixWorldInverse);
      if (inCam.z >= -1) continue;
      const pm = new THREE.Vector3(x, midY, z).project(eng.camera);
      const pt = new THREE.Vector3(x, topY, z).project(eng.camera);
      const pb = new THREE.Vector3(x, botY, z).project(eng.camera);
      const sx = ((pm.x + 1) / 2) * 100;
      const syTop = ((1 - pt.y) / 2) * 100;
      const syBot = ((1 - pb.y) / 2) * 100;
      const hd = Math.hypot(x - eng.camera.position.x, z - eng.camera.position.z);
      const elTop = (Math.atan2(topY - eng.camera.position.y, hd) * 180) / Math.PI;
      if (sx >= 2 && sx <= 98 && syBot >= 2 && syTop <= 96) vis.push({ id: s.id, kind: s.kind, sx, syTop, elTop });
    }
    assert.ok(vis.length >= 9, `desktop ${label} east view frames ${vis.length} balloons`);
    assert.ok(vis.filter((h) => h.sx < 36).length >= 2, `desktop ${label} frames left flank`);
    assert.ok(vis.filter((h) => h.sx > 64).length >= 2, `desktop ${label} frames right flank`);
    assert.ok(vis.some((h) => h.kind === 'ground') && vis.some((h) => h.kind === 'rising'));
    const risingVis = vis.filter((h) => h.kind === 'rising');
    assert.ok(risingVis.every((h) => h.elTop >= 12), `desktop ${label} rising crowns stay well above low eastern horizon band`);

    // draw() mounts east stage during dawn, switches cleanly on viewport change, and disposes outside dawn
    ch.draw(3, true, 0.016);
    assert.ok(eng.scene.getObjectByName('september:balloons')?.getObjectByName('balloons:east-horizon'), 'desktop draw mounts east horizon');
    eng.camera.aspect = 390 / 844;
    ch.draw(3, true, 0.016);
    assert.equal(eng.scene.getObjectByName('september:balloons')?.getObjectByName('balloons:east-horizon'), undefined, 'switching to portrait swaps cleanly to phone stage');
    assert.ok(Math.cos(eng.follow.yaw) < 0, 'rotating to portrait frames its western balloons');
    eng.follow.yaw += 0.3;
    const manualYaw = eng.follow.yaw;
    ch.draw(3, true, 0.016);
    assert.equal(eng.follow.yaw, manualYaw, 'manual orbit remains free between orientation changes');
    eng.camera.aspect = 1440 / 900;
    ch.draw(3, true, 0.016);
    assert.ok(Math.cos(eng.follow.yaw) > 0, 'rotating to desktop reframes its eastern balloons');
    ch.draw(3, false, 0.016);
    assert.equal(eng.scene.getObjectByName('september:balloons'), undefined, 'leaving dawn disposes stage');
    ch.dispose();
  }

  // Portrait phone 390x844 preserves exact previous WNW aim, pitch, and heading
  const phoneEng = makeChapterEngine(390, 844, PARK.x + 26, PARK.z + 12);
  phoneEng.player.heading = 2.6;
  const phoneCh = createSeptemberChapter(phoneEng, { hall: 'nye', college: 'unsure', ticks: 2, doneDate: null });
  phoneCh.facePatrol();
  const expectedPhoneYaw = Math.atan2(phoneEng.player.z - (PARK.z - 62), (PARK.x - 76) - phoneEng.player.x);
  assert.equal(phoneEng.follow.yaw, expectedPhoneYaw, 'portrait phone yaw preserved exactly');
  assert.equal(phoneEng.follow.pitch, 0.08, 'portrait phone pitch preserved exactly');
  assert.equal(phoneEng.player.heading, 2.6, 'portrait phone leaves avatar heading untouched');
  phoneCh.draw(3, true, 0.016);
  assert.equal(phoneEng.scene.getObjectByName('september:balloons')?.children.length, 6, 'portrait phone mounts exact 6 west balloon draws');
  phoneCh.dispose();
});
