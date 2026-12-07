// Paint the N, the 3D side: the block N on the backdrop hillside (one colour per patch, fresher or more faded) and
// the trailhead marker at the walkable edge nearest to it. World data is not touched: the position is the OSM node
// "The N" that the pipeline already wrote to world.meta.backdrop, the size and tilt are stylised so the letter reads
// from campus (the far terrain is a 120 m grid, far too smooth for the real slope).
import * as THREE from 'three';
import { PATCHES, GOAL, LEG, DIAG, TRAILHEAD } from '../../server/paintn/rules.js';

export const LETTER = { W: 170, L: 290, tilt: 0.42 }; // metres across, metres up the tilted plane, plane tilt (radians)
const N_FALLBACK = { x: -2262.64, z: -1813.78 };

// ---- the 12 patches as convex polygons in letter space (u right, v up)
function clipU(poly, u0, keepRight) {
  const out = [];
  const inside = (p) => (keepRight ? p[0] >= u0 : p[0] <= u0);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) { const t = (u0 - a[0]) / (b[0] - a[0]); out.push([u0, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
export function patchPolys() {
  const polys = new Array(PATCHES);
  const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  const d = (v) => (1 - v) * (1 - DIAG);
  for (let r = 0; r < 4; r++) {
    const v0 = r / 4, v1 = (r + 1) / 4;
    polys[r] = rect(0, v0, LEG, v1);
    polys[8 + r] = rect(1 - LEG, v0, 1, v1);
    polys[4 + (3 - r)] = clipU(clipU([[d(v0), v0], [d(v0) + DIAG, v0], [d(v1) + DIAG, v1], [d(v1), v1]], LEG, true), 1 - LEG, false);
  }
  return polys;
}

const hex = (h) => new THREE.Color(h);

export function createHill(ctx) {
  const P = ctx.palette || {};
  const group = new THREE.Group();
  group.name = 'paintn';
  ctx.scene.add(group);

  // ---------- the letter ----------
  const node = (ctx.world.meta.backdrop || []).find((b) => b.kind === 'hillside-letter') || N_FALLBACK;
  const old = ctx.scene.getObjectByName('the-n'); // the plain white letter of src/world/backdrop.js: ours replaces it
  if (old) old.visible = false;
  const cx = node.x, cz = node.z;
  const toCampus = new THREE.Vector2(-cx, -cz).normalize();
  const right = new THREE.Vector3(toCampus.y, 0, -toCampus.x);          // the viewer's right, seen from campus
  const away = new THREE.Vector3(-toCampus.x, 0, -toCampus.y);
  const up = away.clone().multiplyScalar(Math.cos(LETTER.tilt)).add(new THREE.Vector3(0, Math.sin(LETTER.tilt), 0));
  const run = LETTER.L * Math.cos(LETTER.tilt);
  const foot = new THREE.Vector3(cx, 0, cz).addScaledVector(away, -run / 2); // middle of the bottom edge
  const at = (u, v, out = new THREE.Vector3()) => out.copy(foot).addScaledVector(right, (u - 0.5) * LETTER.W).addScaledVector(up, v * LETTER.L);
  // sit on the hill: the tilted plane clears the ground everywhere under the letter
  let need = -1e9;
  const tmp = new THREE.Vector3();
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 8; j++) { at(i / 6, j / 8, tmp); need = Math.max(need, ctx.heightAt(tmp.x, tmp.z) - tmp.y); }
  foot.y = need + 7; // the far terrain mesh is coarser than heightAt
  const polys = patchPolys();
  const pos = [], patchOf = [];
  for (let p = 0; p < PATCHES; p++) {
    const q = polys[p];
    for (let i = 1; i + 1 < q.length; i++) for (const k of [0, i, i + 1]) { at(q[k][0], q[k][1], tmp); pos.push(tmp.x, tmp.y, tmp.z); patchOf.push(p); }
  }
  const nGeo = new THREE.BufferGeometry();
  nGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nCol = new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3);
  nGeo.setAttribute('color', nCol);
  nGeo.computeBoundingSphere();
  const nMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false }); // whitewash stays white
  const letter = new THREE.Mesh(nGeo, nMat);
  letter.name = 'paintn-letter';
  group.add(letter);
  const centre = at(0.5, 0.5);

  let levels = new Array(PATCHES).fill(0);
  const cFresh = new THREE.Color(), cFaded = new THREE.Color(), c = new THREE.Color();
  function recolour() {
    // read the palette every time: another look (Realm) may have changed it
    cFresh.set(P.paintNFresh ?? 0xf8f6f0);
    cFaded.copy(hex(P.dirt ?? 0xb68d65)).lerp(hex(P.grassDry ?? 0xc9b478), 0.5).lerp(cFresh, 0.26);
    for (let i = 0; i < patchOf.length; i++) {
      const t = Math.min(1, Math.max(0, levels[patchOf[i]] / GOAL));
      c.copy(cFaded).lerp(cFresh, Math.pow(t, 0.8));
      nCol.setXYZ(i, c.r, c.g, c.b);
    }
    nCol.needsUpdate = true;
  }
  recolour();

  // ---------- the trailhead marker ----------
  const mx = TRAILHEAD.x + 2.6, mz = TRAILHEAD.z - 2.2;
  const my = ctx.heightAt(mx, mz);
  const toN = Math.atan2(-(cz - mz), cx - mx); // frame angle from the marker to the letter
  const parts = [];
  const add = (geo, color, m) => { const g = geo.index ? geo.toNonIndexed() : geo; g.applyMatrix4(m); parts.push({ g, color: hex(color) }); };
  const M = (x, y, z, ry = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz)), new THREE.Vector3(s, s, s));
  const wood = P.trunk ?? 0x5f4735, white = 0xf4f1e8, board = P.labelBg ?? 0x0c1d33, stone = P.concrete ?? 0xc2bcb2;
  add(new THREE.BoxGeometry(0.16, 1.9, 0.16), wood, M(0, 0.95, 0));
  add(new THREE.BoxGeometry(1.3, 1.0, 0.1), board, M(0, 2.38, 0)); // the board sits on top of the post, clear on both faces
  // a plain block N on the board, both faces: two legs and a diagonal
  for (const z of [0.06, -0.06]) {
    add(new THREE.BoxGeometry(0.16, 0.7, 0.02), white, M(-0.27, 2.38, z));
    add(new THREE.BoxGeometry(0.16, 0.7, 0.02), white, M(0.27, 2.38, z));
    add(new THREE.BoxGeometry(0.17, 0.82, 0.02), white, M(0, 2.38, z, 0, z > 0 ? 0.66 : -0.66));
  }
  add(new THREE.BoxGeometry(1.0, 0.2, 0.06), white, M(0.05, 1.6, 0.1));           // the arrow plank
  add(new THREE.ConeGeometry(0.2, 0.3, 3), white, M(0.68, 1.6, 0.1, 0, -Math.PI / 2));
  add(new THREE.CylinderGeometry(0.2, 0.16, 0.34, 10), 0x8a9098, M(0.75, 0.17, 0.5)); // the bucket
  add(new THREE.CylinderGeometry(0.185, 0.185, 0.02, 10), white, M(0.75, 0.335, 0.5));
  add(new THREE.BoxGeometry(0.05, 0.05, 0.7), wood, M(0.75, 0.42, 0.62, 0.4));     // the brush across it
  add(new THREE.BoxGeometry(0.2, 0.07, 0.16), white, M(0.9, 0.42, 0.94, 0.4));
  add(new THREE.DodecahedronGeometry(0.42, 0), stone, M(-0.8, 0.22, 0.35, 0.5));     // whitewashed rocks
  add(new THREE.DodecahedronGeometry(0.3, 0), white, M(-0.45, 0.16, 0.75, 1.2));
  add(new THREE.DodecahedronGeometry(0.24, 0), stone, M(-1.15, 0.12, 0.8, 2.1));
  add(new THREE.DodecahedronGeometry(0.2, 0), white, M(-0.82, 0.55, 0.38, 0.3));
  let n = 0; for (const p of parts) n += p.g.attributes.position.count;
  const mp = new Float32Array(n * 3), mn = new Float32Array(n * 3), mc = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    p.g.computeVertexNormals();
    mp.set(p.g.attributes.position.array, o * 3); mn.set(p.g.attributes.normal.array, o * 3);
    for (let i = 0; i < p.g.attributes.position.count; i++) mc.set([p.color.r, p.color.g, p.color.b], (o + i) * 3);
    o += p.g.attributes.position.count; p.g.dispose();
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  mGeo.setAttribute('normal', new THREE.BufferAttribute(mn, 3));
  mGeo.setAttribute('color', new THREE.BufferAttribute(mc, 3));
  const mMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  const marker = new THREE.Group();
  marker.name = 'paintn-trailhead';
  const sign = new THREE.Mesh(mGeo, mMat);
  sign.castShadow = true; sign.receiveShadow = true;
  marker.add(sign);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffc46b, emissiveIntensity: 0.3, roughness: 0.6 });
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.2), lampMat);
  lamp.position.set(0, 3.02, 0);
  marker.add(lamp);
  // the ring on the ground where the climb starts
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.8, 40), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(TRAILHEAD.x - mx, ctx.heightAt(TRAILHEAD.x, TRAILHEAD.z) - my + 0.12, TRAILHEAD.z - mz);
  ring.renderOrder = 2;
  const holder = new THREE.Group(); // the ring keeps world axes; the sign turns to point at the N
  holder.position.set(mx, my, mz);
  marker.rotation.y = toN; // the arrow plank (local +x) points at the letter
  holder.add(marker);
  ring.position.add(new THREE.Vector3(0, 0, 0));
  holder.add(ring);
  group.add(holder);

  let t = 0;
  return {
    group, letter, marker: holder,
    letterCentre: centre,
    // a point d metres in front of the letter's foot, on the campus side (y is the ground there)
    front(d) { const v = new THREE.Vector3(foot.x, 0, foot.z).addScaledVector(away, -d); v.y = ctx.heightAt(v.x, v.z); return v; },
    markerTop: new THREE.Vector3(mx, my + 3.5, mz),
    trailhead: { x: TRAILHEAD.x, z: TRAILHEAD.z },
    setPatches(p) { levels = p.slice(); recolour(); },
    update(dt, camera) {
      t += dt;
      const nf = ctx.nightFactor ? ctx.nightFactor() : 0;
      // by day the whitewash is as bright as it is fresh; at night it stays a pale shape on the dark hill
      nMat.color.setRGB(0.95 - 0.6 * nf, 0.95 - 0.56 * nf, 0.95 - 0.44 * nf);
      lampMat.emissiveIntensity = 0.25 + 2.2 * nf;
      const d = Math.hypot(camera.position.x - mx, camera.position.z - mz);
      holder.visible = d < 600;
      if (holder.visible) {
        const s = 1 + 0.06 * Math.sin(t * 2.4);
        ring.scale.set(s, s, 1);
        ringMat.opacity = 0.4 + 0.2 * Math.sin(t * 2.4) + 0.25 * nf;
      }
      if (Math.floor(t / 3) !== Math.floor((t - dt) / 3)) recolour();
    },
    dispose() {
      if (old) old.visible = true;
      ctx.scene.remove(group);
      nGeo.dispose(); nMat.dispose(); mGeo.dispose(); mMat.dispose(); lamp.geometry.dispose(); lampMat.dispose(); ring.geometry.dispose(); ringMat.dispose();
    },
  };
}
