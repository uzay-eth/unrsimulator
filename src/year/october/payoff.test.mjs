// node --test src/year/october/payoff.test.mjs  (no browser; real three.js + world.json + terrain.bin + trees.bin)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  createOctoberPayoff, HILLSIDE_N_FALLBACK, LETTER_DIMS, TRAILHEAD_PROPS, TRAILHEAD_NATURE, HILLSIDE_SLOPE_NATURE, trailheadBasis,
} from './payoff.js';
import { createOctoberChapter, TRAILHEAD } from './chapter.js';
import { edgeDistance, pointInRing, segmentDistance } from '../chapter/geometry.js';
import { Grid, makeHeightAt } from '../../world/data.js';
import { PATCHES, GOAL, GRID_W, GRID_H } from '../../../server/paintn/rules.js';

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

function makeEngine({ quality = 'high', night = 0 } = {}) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xaec4dc, 0.00028);
  const oldN = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  oldN.name = 'the-n';
  scene.add(oldN);
  return {
    scene,
    quality,
    atmosphere: {
      sunLight: { color: new THREE.Color(0xfff1dc), intensity: 1.5 },
      hemiLight: { color: new THREE.Color(0x95b8e8), groundColor: new THREE.Color(0x6e5c48), intensity: 0.9 },
      getState: () => ({ sunDir: { x: 0.45, y: 0.72, z: 0.52 }, sunElevationDeg: night ? -10 : 38 }),
    },
    ctx: {
      THREE,
      scene,
      world,
      quality,
      heightAt,
      nightFactor: () => night,
      waterAt: () => false,
    },
    collision: { solidAt: () => false },
  };
}

// ---- Lifecycle, disposal, and legacy N handoff ----

test('createOctoberPayoff validates inputs, replaces legacy the-n, updates live patches, and disposes cleanly & idempotently', () => {
  assert.throws(() => createOctoberPayoff(null));
  assert.throws(() => createOctoberPayoff({ scene: new THREE.Scene(), ctx: {} }));

  const engine = makeEngine();
  const oldN = engine.scene.getObjectByName('the-n');
  assert.equal(oldN.visible, true);

  const handle = createOctoberPayoff(engine);
  assert.equal(oldN.visible, false, 'legacy plain N hidden while October payoff is mounted');
  const group = engine.scene.getObjectByName('october:payoff');
  assert.ok(group, 'october:payoff group mounted');

  // Track geometry, material, texture, and InstancedMesh disposals
  const geoDisposed = new Set();
  const matDisposed = new Set();
  const texDisposed = new Set();
  const instDisposed = new Set();
  group.traverse((obj) => {
    if (obj.isInstancedMesh) {
      const orig = obj.dispose.bind(obj);
      obj.dispose = () => { instDisposed.add(obj); orig(); };
    }
    if (obj.geometry) {
      const orig = obj.geometry.dispose.bind(obj.geometry);
      obj.geometry.dispose = () => { geoDisposed.add(obj.geometry); orig(); };
    }
    if (obj.material) {
      const orig = obj.material.dispose.bind(obj.material);
      obj.material.dispose = () => { matDisposed.add(obj.material); orig(); };
      const st = obj.material.uniforms?.uStrokeTex?.value;
      if (st && typeof st.dispose === 'function' && !texDisposed.has(st)) {
        const origTex = st.dispose.bind(st);
        st.dispose = () => { texDisposed.add(st); origTex(); };
      }
    }
  });

  // Live 12-patch + exact brush stroke update & completion ring hiding
  const patches = [100, 100, 60, 40, 20, 0, 80, 100, 20, 40, 60, 80];
  const recent = [20, 20, 0, 0, 0, 0, 0, 20, 0, 0, 0, 0];
  const coat = new Float32Array(GRID_W * GRID_H);
  const spill = new Float32Array(GRID_W * GRID_H);
  coat[10 * GRID_W + 6] = 0.9;
  spill[10 * GRID_W + 1] = 0.4;
  handle.setPatches(patches, recent, { coat, spill });
  const nMesh = group.getObjectByName('october:hillside-n');
  assert.equal(nMesh.material.uniforms.uPatches.value[0], 1);
  assert.equal(nMesh.material.uniforms.uPatches.value[5], 0);
  assert.equal(nMesh.material.uniforms.uRecent.value[0], 1);
  assert.equal(nMesh.material.uniforms.uRecent.value[2], 0);
  assert.equal(nMesh.material.uniforms.uHasStrokeTex.value, 1, 'real brush stroke map activated');
  const strokeBytes = nMesh.material.uniforms.uStrokeTex.value.image.data;
  assert.ok(strokeBytes[(10 * GRID_W + 6) * 4] > 200, 'brushed cell recorded in R channel');
  assert.equal(strokeBytes[(10 * GRID_W + 40) * 4], 0, 'unbrushed cell stays 0 (no fake paint)');
  assert.ok(strokeBytes[(10 * GRID_W + 1) * 4 + 1] > 80, 'overspray recorded in G channel');
  // Clearing strokeData resets uHasStrokeTex cleanly
  handle.setPatches(patches, null, null);
  assert.equal(nMesh.material.uniforms.uHasStrokeTex.value, 0, 'stroke map cleared when no brush stroke');

  assert.equal(handle.stats().drawCalls, 8, '8 active draws before completion (within <= 8 budget)');
  handle.setCompleted(true);
  assert.equal(handle.stats().drawCalls, 7, 'chalk ring hidden once completed -> 7 draws');
  assert.equal(group.getObjectByName('october:trail-ring').visible, false);

  handle.dispose();
  assert.equal(engine.scene.getObjectByName('october:payoff'), undefined);
  assert.equal(oldN.visible, true, 'legacy plain N restored on dispose');
  assert.equal(geoDisposed.size, 8, 'all 8 geometries disposed');
  assert.equal(matDisposed.size, 8, 'all 8 materials disposed');
  assert.equal(texDisposed.size, 1, 'procedural brush DataTexture disposed');
  assert.equal(instDisposed.size, 2, 'both InstancedMeshes disposed');

  assert.doesNotThrow(() => handle.dispose());
  assert.doesNotThrow(() => handle.update(0.016));
});

// ---- Draw call budget, zero lights/textures, shader correctness, quality tiers, allocate-once ----

test('draw call budget <= 8, zero dynamic lights, zero downloaded textures, shader sanity, and low-tier reduction', () => {
  for (const quality of ['high', 'low']) {
    const engine = makeEngine({ quality });
    const handle = createOctoberPayoff(engine);
    const group = engine.scene.getObjectByName('october:payoff');

    const meshes = [];
    const lights = [];
    group.traverse((obj) => {
      if (obj.isMesh) meshes.push(obj);
      if (obj.isLight) lights.push(obj);
    });
    assert.equal(lights.length, 0, `${quality}: zero dynamic lights`);
    assert.ok(meshes.length > 0 && meshes.length <= 8, `${quality}: ${meshes.length} draws <= 8`);
    for (const m of meshes) {
      assert.equal(m.material.map ?? null, null, `${m.name}: zero downloaded textures`);
    }

    const nMesh = group.getObjectByName('october:hillside-n');
    const mat = nMesh.material;
    assert.equal(mat.type, 'ShaderMaterial');
    assert.equal(mat.transparent, true, 'hillside N blends anti-aliased edge cleanly');
    assert.equal(mat.depthWrite, false, 'hillside N preserves foreground rock/painter depth');
    for (const [, lo, hi] of mat.fragmentShader.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) {
      assert.ok(Number(lo) < Number(hi), 'constant smoothstep bounds must be in ascending order');
    }
    assert.ok(mat.fragmentShader.includes('fwidth('), 'screen-space anti-aliased silhouette');
    assert.ok(mat.fragmentShader.includes('letterInteriorDistM('), 'analytical N boundary distance');
    assert.ok(mat.fragmentShader.includes('#include <tonemapping_fragment>'), 'tone mapping included');
    assert.ok(mat.fragmentShader.includes('#include <colorspace_fragment>'), 'sRGB output included');
    assert.ok(!/attribute\s+vec3\s+color\b/.test(mat.vertexShader), 'no built-in color attribute clash');

    // Allocate-once buffers across 120 updates + bad dt safety
    const uPatchesArr = mat.uniforms.uPatches.value;
    handle.update(NaN);
    handle.update(-1);
    for (let f = 0; f < 120; f++) handle.update(1 / 60);
    assert.equal(mat.uniforms.uPatches.value, uPatchesArr, 'uPatches buffer reused');

    handle.dispose();
  }

  const hiEng = makeEngine({ quality: 'high' });
  const loEng = makeEngine({ quality: 'low' });
  const hi = createOctoberPayoff(hiEng);
  const lo = createOctoberPayoff(loEng);
  const hiVerts = hiEng.scene.getObjectByName('october:hillside-n').geometry.attributes.position.count;
  const loVerts = loEng.scene.getObjectByName('october:hillside-n').geometry.attributes.position.count;
  assert.ok(loVerts < hiVerts, `low tier (${loVerts} verts) < high tier (${hiVerts} verts)`);
  const hiSlopeVerts = hiEng.scene.getObjectByName('october:hillside-slope').geometry.attributes.position.count;
  const loSlopeVerts = loEng.scene.getObjectByName('october:hillside-slope').geometry.attributes.position.count;
  assert.ok(loSlopeVerts < hiSlopeVerts, `low tier slope (${loSlopeVerts} verts) < high tier slope (${hiSlopeVerts} verts)`);
  hi.dispose();
  lo.dispose();
});

// ---- Geometry integrity & all 12 patches mapped ----

test('procedural meshes have finite vertices/normals, cover all 12 N patches, and clear terrain under the N', () => {
  const engine = makeEngine();
  const handle = createOctoberPayoff(engine);
  const group = engine.scene.getObjectByName('october:payoff');

  const nMesh = group.getObjectByName('october:hillside-n');
  const pos = nMesh.geometry.attributes.position;
  const patchAttr = nMesh.geometry.attributes.aPatch;
  const edgeAttr = nMesh.geometry.attributes.aEdge;
  const seenPatches = new Set();

  const farMeta = world.meta.far;
  const farTriAt = (x, z, stride = 2) => {
    const fcell = farMeta.cell * stride;
    const gx = (x - farMeta.x0) / fcell;
    const gz = (z - farMeta.z0) / fcell;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const x0 = farMeta.x0 + ix * fcell;
    const z0 = farMeta.z0 + iz * fcell;
    const ha = heightAt(x0, z0);
    const hb = heightAt(x0 + fcell, z0);
    const hc = heightAt(x0, z0 + fcell);
    const hd = heightAt(x0 + fcell, z0 + fcell);
    return fx + fz <= 1
      ? ha + fx * (hb - ha) + fz * (hc - ha)
      : hd + (1 - fx) * (hc - hd) + (1 - fz) * (hb - hd);
  };

  const camY = heightAt(TRAILHEAD.x, TRAILHEAD.z) + 3.0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    assert.ok(Number.isFinite(x + y + z), `hillside-n vertex ${i} finite`);
    assert.ok(Number.isFinite(edgeAttr.getX(i)), `hillside-n edge ${i} finite`);
    seenPatches.add(Math.round(patchAttr.getX(i)));
    // Terrain-draped N conforms strictly to Peavine Peak's rendered far-terrain surface (+3.2 m lift)
    const fy = farTriAt(x, z, 2);
    assert.ok(Math.abs((y - fy) - LETTER_DIMS.lift) < 0.05, `hillside-n vertex ${i} hugs Peavine far-mesh (${(y - fy).toFixed(2)} m)`);
    // Every vertex stays strictly below Peavine Peak's ridge silhouette as viewed from the trailhead (no sky overhang)
    const dx = x - TRAILHEAD.x, dz = z - TRAILHEAD.z;
    const dist = Math.hypot(dx, dz);
    const vAng = Math.atan2(y - camY, dist);
    let maxRidgeAng = -Infinity;
    for (let d = dist + 20; d <= dist + 2500; d += 25) {
      const rx = TRAILHEAD.x + (dx / dist) * d;
      const rz = TRAILHEAD.z + (dz / dist) * d;
      maxRidgeAng = Math.max(maxRidgeAng, Math.atan2(farTriAt(rx, rz, 2) - camY, d));
    }
    assert.ok(maxRidgeAng > vAng + 0.0035, `hillside-n vertex ${i} stays strictly below Peavine ridge skyline (${((maxRidgeAng - vAng) * 180 / Math.PI).toFixed(3)} deg)`);
  }
  assert.equal(seenPatches.size, PATCHES, 'all 12 Paint the N patches represented');

  for (const child of group.children) {
    if (!child.geometry) continue;
    const p = child.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)), `${child.name} vertex ${i} finite`);
    }
  }

  // Night mode dims the hillside N and warms the trailhead solar lantern
  const nightEng = makeEngine({ night: 1 });
  const nightHandle = createOctoberPayoff(nightEng);
  nightHandle.update(0.016);
  const dayLantern = group.getObjectByName('october:trailhead-lantern').material.emissiveIntensity;
  const nightLantern = nightEng.scene.getObjectByName('october:trailhead-lantern').material.emissiveIntensity;
  assert.ok(nightLantern > dayLantern + 1.5, 'trailhead solar lantern brightens at night');

  handle.dispose();
  nightHandle.dispose();
});

// ---- Real trailhead clearance audit against world.json roads, buildings, and trees ----

test('every trailhead prop, painter, boulder, and October shrub sits off Moraine Way asphalt and clear of buildings & trees', () => {
  const basis = trailheadBasis(TRAILHEAD, HILLSIDE_N_FALLBACK);
  const cars = world.roads.filter((r) => !['footway', 'path', 'steps', 'track', 'cycleway', 'pedestrian'].includes(r.kind));
  const nearBldgs = world.buildings.filter((b) => edgeDistance(b.fp, TRAILHEAD.x, TRAILHEAD.z) < 120);
  const tb = readFileSync(root(`public/data/${world.meta.trees.file}`));
  const tdv = new DataView(tb.buffer, tb.byteOffset, tb.byteLength);
  const trees = [];
  for (let i = 0; i < world.meta.trees.count; i++) {
    const o = i * 8;
    const tx = tdv.getInt16(o, true) / 10;
    const tz = tdv.getInt16(o + 2, true) / 10;
    const tr = Math.max(0.8, tdv.getUint8(o + 5) * 0.1);
    if (Math.hypot(tx - TRAILHEAD.x, tz - TRAILHEAD.z) < 90) trees.push({ x: tx, z: tz, r: tr });
  }

  const allItems = [
    ...TRAILHEAD_PROPS.map((p) => ({ label: p.id, fwd: p.fwd, right: p.right })),
    ...TRAILHEAD_NATURE.map((n, i) => ({ label: `${n.kind}-${i}`, fwd: n.fwd, right: n.right })),
  ];

  for (const item of allItems) {
    assert.ok(item.fwd >= 10, `${item.label} sits forward of player trailhead spot (fwd=${item.fwd})`);
    const { x, z } = basis.toWorld(item.fwd, item.right);
    let minRoad = Infinity;
    for (const rd of cars) {
      for (let i = 1; i < rd.pts.length; i++) {
        minRoad = Math.min(minRoad, segmentDistance(...rd.pts[i - 1], ...rd.pts[i], x, z) - (rd.w || 6.8) / 2);
      }
    }
    assert.ok(minRoad >= 0.8, `${item.label} clear of asphalt roads (${minRoad.toFixed(2)} m)`);

    let minBldg = Infinity;
    for (const b of nearBldgs) {
      assert.ok(!pointInRing(b.fp, x, z), `${item.label} outside building ${b.id}`);
      minBldg = Math.min(minBldg, edgeDistance(b.fp, x, z));
    }
    assert.ok(minBldg >= 8, `${item.label} clear of buildings (${minBldg.toFixed(1)} m)`);

    let minTree = Infinity;
    for (const t of trees) minTree = Math.min(minTree, Math.hypot(t.x - x, t.z - z) - t.r);
    assert.ok(minTree >= 0.5, `${item.label} clear of lidar trees (${minTree.toFixed(1)} m)`);
  }
});

// ---- Desktop (1440x900) and Portrait Phone (390x844) completion overlook & trailhead fallback composition ----

test('faceN() frames a bold, non-reversed hillside N from uphill looking over real UNR campus & Reno valley on desktop and phone', () => {
  const basis = trailheadBasis(TRAILHEAD, HILLSIDE_N_FALLBACK);
  const apt = world.buildings.find((b) => b.id === 'w493157934');
  const cx = HILLSIDE_N_FALLBACK.x, cz = HILLSIDE_N_FALLBACK.z;
  const toCampus = new THREE.Vector2(TRAILHEAD.x - cx + 200, TRAILHEAD.z - cz + 120).normalize();
  const nRight = new THREE.Vector3(toCampus.y, 0, -toCampus.x);
  const nAway = new THREE.Vector3(-toCampus.x, 0, -toCampus.y);
  const atNCorner = (u, v) => {
    const up = (v - 0.5) * LETTER_DIMS.L + LETTER_DIMS.vOffset;
    const x = cx + nRight.x * (u - 0.5) * LETTER_DIMS.W + nAway.x * up;
    const z = cz + nRight.z * (u - 0.5) * LETTER_DIMS.W + nAway.z * up;
    return new THREE.Vector3(x, heightAt(x, z) + LETTER_DIMS.lift, z);
  };
  const campusLandmarks = ['Mackay Stadium', 'Lawlor Events Center', 'Church Fine Arts', 'The Quad']
    .map((name) => {
      const p = world.places.find((q) => q.name === name);
      assert.ok(p, `world.places contains ${name}`);
      return { name, pos: new THREE.Vector3(p.x, heightAt(p.x, p.z) + 15, p.z) };
    });

  function makeChapterCam(width, height, px, pz) {
    const engine = makeEngine({ quality: width < height ? 'low' : 'high' });
    const fov = width < height ? 72 : 60;
    engine.camera = new THREE.PerspectiveCamera(fov, width / height, 0.3, 30000);
    engine.player = { x: px, z: pz, heading: 0, mode: 'walk' };
    engine.follow = { yaw: 0, pitch: 0.32, fixed: null, inited: true };
    const ch = createOctoberChapter(engine, { hall: 'nye', college: 'engineering', ticks: 3, doneDate: '2026-10-18' });
    ch.draw(3, 0.016);
    ch.faceN();

    const projFrom = (cam) => (v) => {
      const inCam = v.clone().applyMatrix4(cam.matrixWorldInverse);
      const p = v.clone().project(cam);
      return { sx: ((p.x + 1) / 2) * 100, sy: ((1 - p.y) / 2) * 100, depth: -inCam.z };
    };

    // Uphill Peavine overlook camera during the completion-card moment
    assert.ok(engine.follow.fixed, 'faceN() activates uphill Peavine overlook for completion card');
    const overlookCam = engine.camera.clone();
    overlookCam.position.copy(engine.follow.fixed.pos);
    overlookCam.lookAt(engine.follow.fixed.look);
    overlookCam.updateMatrixWorld();
    overlookCam.updateProjectionMatrix();

    // Post-release normal follow camera at trailhead
    const py = heightAt(px, pz);
    const fx = Math.cos(engine.follow.yaw), fz = -Math.sin(engine.follow.yaw);
    const cp = Math.cos(engine.follow.pitch), sp = Math.sin(engine.follow.pitch);
    const dist = 6.5;
    const tx = px, ty = py + 1.45, tz = pz;
    const pos = new THREE.Vector3(tx - fx * cp * dist, ty + sp * dist, tz - fz * cp * dist);
    pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + 0.4);
    const followCam = engine.camera.clone();
    followCam.position.copy(pos);
    followCam.lookAt(tx, ty + 0.15, tz);
    followCam.updateMatrixWorld();
    followCam.updateProjectionMatrix();

    return { engine, ch, overlookCam, projOverlook: projFrom(overlookCam), projFollow: projFrom(followCam) };
  }

  for (const [label, px, pz] of [['trailhead center', TRAILHEAD.x, TRAILHEAD.z], ['ESE 9m arrival rim', TRAILHEAD.x + 8.5, TRAILHEAD.z + 2.5]]) {
    for (const [vw, vh, name] of [[1440, 900, 'desktop'], [390, 844, 'phone']]) {
      const { engine, ch, overlookCam, projOverlook, projFollow } = makeChapterCam(vw, vh, px, pz);
      const nMesh = engine.scene.getObjectByName('october:hillside-n');
      const pos = nMesh.geometry.attributes.position;
      const nCenter = atNCorner(0.5, 0.5);

      // 0) Camera sits uphill above the N looking downhill toward UNR campus & Reno valley
      const camOffset = overlookCam.position.clone().sub(nCenter);
      const uphillDist = camOffset.x * nAway.x + camOffset.z * nAway.z;
      assert.ok(uphillDist > 150, `${name} ${label}: overlook stands uphill of N (${uphillDist.toFixed(0)} m)`);
      assert.ok(overlookCam.position.y > nCenter.y + 120, `${name} ${label}: overlook sits well above N (${(overlookCam.position.y - nCenter.y).toFixed(0)} m)`);

      // 1) Overlook framing: bold, unmistakably legible non-reversed N cleanly above the bottom completion card
      let minSx = 100, maxSx = 0, minSy = 100, maxSy = 0;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const p = projOverlook(v);
        assert.ok(p.depth > 50, `${name} ${label} overlook: N in front of camera`);
        minSx = Math.min(minSx, p.sx);
        maxSx = Math.max(maxSx, p.sx);
        minSy = Math.min(minSy, p.sy);
        maxSy = Math.max(maxSy, p.sy);
      }
      const nWidthPx = ((maxSx - minSx) / 100) * vw;
      const nHeightPx = ((maxSy - minSy) / 100) * vh;
      assert.ok(minSx >= 4 && maxSx <= 96, `${name} ${label} overlook: N horizontally framed [${minSx.toFixed(1)}%, ${maxSx.toFixed(1)}%]`);
      assert.ok(minSy >= 34 && maxSy <= (vw < vh ? 68 : 73), `${name} ${label} overlook: N cleanly above bottom card [${minSy.toFixed(1)}%, ${maxSy.toFixed(1)}%]`);
      assert.ok(nWidthPx >= (vw < vh ? 220 : 380), `${name} ${label} overlook: N bold width ${nWidthPx.toFixed(0)} px`);
      assert.ok(nHeightPx >= (vw < vh ? 95 : 140), `${name} ${label} overlook: N bold height ${nHeightPx.toFixed(0)} px`);

      // Verify genuine 180-deg-symmetric non-reversed capital N (diagonal runs top-left -> bottom-right!)
      const tl = projOverlook(atNCorner(1, 0));
      const tr = projOverlook(atNCorner(0, 0));
      const bl = projOverlook(atNCorner(1, 1));
      const br = projOverlook(atNCorner(0, 1));
      assert.ok(tl.sx < tr.sx && bl.sx < br.sx, `${name} ${label}: left stem sits strictly left of right stem`);
      assert.ok(tl.sy < bl.sy && tr.sy < br.sy, `${name} ${label}: top of N sits strictly above bottom of N`);
      assert.ok(br.sx > tl.sx + 10 && br.sy > tl.sy + 3, `${name} ${label}: diagonal runs top-left to bottom-right (legible non-reversed N)`);

      // 2) Real UNR Campus & Reno Valley framed behind/above the N with unobstructed sightline
      for (const lm of campusLandmarks) {
        const p = projOverlook(lm.pos);
        assert.ok(p.depth > 1500, `${name} ${label}: ${lm.name} in front of uphill camera`);
        assert.ok(p.sx >= 10 && p.sx <= 95, `${name} ${label}: ${lm.name} horizontally framed (${p.sx.toFixed(1)}%)`);
        assert.ok(p.sy >= 12 && p.sy < minSy - 10, `${name} ${label}: ${lm.name} sits in valley vista above N (${p.sy.toFixed(1)}% < ${minSy.toFixed(1)}%)`);
      }
      const campusCenter = new THREE.Vector3(0, heightAt(0, 0) + 15, 0);
      for (let t = 0.04; t <= 0.96; t += 0.04) {
        const rayPt = overlookCam.position.clone().lerp(campusCenter, t);
        assert.ok(rayPt.y > heightAt(rayPt.x, rayPt.z) + 5, `${name} ${label}: clear terrain sightline to campus at t=${t.toFixed(2)}`);
      }
      if (vw > vh) {
        const reno = projOverlook(new THREE.Vector3(0, heightAt(0, 2200) + 15, 2200));
        assert.ok(reno.depth > 2500 && reno.sx >= 50 && reno.sx <= 95 && reno.sy >= 12 && reno.sy < minSy - 10,
          `${name} ${label}: Reno valley basin framed (${reno.sx.toFixed(1)}%, ${reno.sy.toFixed(1)}%)`);
      }

      // Rocky slope boulders & shrubs framed around the N above the completion card
      let framedSlopeItems = 0;
      for (const item of HILLSIDE_SLOPE_NATURE) {
        const up = (item.v - 0.5) * LETTER_DIMS.L + LETTER_DIMS.vOffset;
        const wx = cx + nRight.x * (item.u - 0.5) * LETTER_DIMS.W + nAway.x * up;
        const wz = cz + nRight.z * (item.u - 0.5) * LETTER_DIMS.W + nAway.z * up;
        const p = projOverlook(new THREE.Vector3(wx, heightAt(wx, wz) + 2, wz));
        if (p.depth > 30 && p.sx >= 4 && p.sx <= 96 && p.sy >= 36 && p.sy <= 74) framedSlopeItems++;
      }
      assert.ok(framedSlopeItems >= (vw < vh ? 14 : 26), `${name} ${label} overlook: ${framedSlopeItems} rocky slope boulders/shrubs framed`);

      // 3) Trailhead follow camera (after overlook release) STILL cleanly aims at Peavine N with trailhead staging
      let framedProps = 0;
      for (const id of ['signpost', 'station', 'painter-a', 'painter-b', 'painter-c']) {
        const sp = TRAILHEAD_PROPS.find((q) => q.id === id);
        const wp = basis.toWorld(sp.fwd, sp.right);
        const p = projFollow(new THREE.Vector3(wp.x, heightAt(wp.x, wp.z) + 1.2, wp.z));
        if (p.depth > 2 && p.sx >= 4 && p.sx <= 96 && p.sy >= 42 && p.sy <= 74) framedProps++;
      }
      assert.ok(framedProps >= 4, `${name} ${label} trailhead follow: ${framedProps}/5 foreground trailhead props framed`);

      for (const [bx, bz] of apt.fp) {
        const p = projFollow(new THREE.Vector3(bx, apt.top, bz));
        if (p.depth > 1) assert.ok(p.sx > 88 || p.sx < 0, `${name} ${label}: neighbor apt clear of hero vista (${p.sx.toFixed(1)}%)`);
      }

      ch.dispose();
    }
  }
});
