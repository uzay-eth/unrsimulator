// Lidar trees as instanced meshes with two levels of detail, rebucketed around the player.
import * as THREE from 'three';

// near LOD by quality; runtime 'quality' events change the cap and radius and rebucket at once
const NEAR_R = { high: 260, medium: 260, low: 200 };
const NEAR_CAP = { high: 7000, medium: 7000, low: 2500 };
const NEAR_CAP_MAX = 7000;

function jitterGeo(g, amt, seed = 1) {
  const p = g.attributes.position;
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
  const off = new Map();
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  for (let i = 0; i < p.count; i++) {
    const k = key(p.getX(i), p.getY(i), p.getZ(i));
    if (!off.has(k)) off.set(k, [rnd() * amt, rnd() * amt, rnd() * amt]);
    const o = off.get(k);
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  g.computeVertexNormals();
  return g;
}

function season(month) {
  // Reno: deciduous trees turn Oct-Nov, mostly bare Dec-Mar.
  if (month >= 9 && month <= 11) return 'autumn';
  if (month <= 2) return 'winter';
  return 'summer';
}

export function createTrees(ctx, buf) {
  const { palette: P, heightAt, quality } = ctx;
  const stride = 8;
  const n = Math.floor(buf.byteLength / stride);
  const dv = new DataView(buf);
  const X = new Float32Array(n), Z = new Float32Array(n), Hh = new Float32Array(n), R = new Float32Array(n), Y = new Float32Array(n);
  const T = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    X[i] = dv.getInt16(o, true) / 10; Z[i] = dv.getInt16(o + 2, true) / 10;
    Hh[i] = dv.getUint8(o + 4) * 0.25; R[i] = dv.getUint8(o + 5) * 0.1; T[i] = dv.getUint8(o + 6);
    Y[i] = heightAt(X[i], Z[i]);
  }
  const month = ctx.renoNow().getMonth();
  const sea = season(month);
  // geometries (unit sized)
  const crownNear = jitterGeo(new THREE.IcosahedronGeometry(1, 1), 0.18, 3);
  const crownFar = new THREE.SphereGeometry(1, 5, 2); // 10 triangles: keeps 30k far trees within budget
  const coneNear = jitterGeo(new THREE.ConeGeometry(1, 1, 7, 2), 0.08, 5); coneNear.translate(0, 0.5, 0);
  const coneFar = new THREE.ConeGeometry(1, 1, 4, 1, true); coneFar.translate(0, 0.5, 0);
  const trunk = new THREE.CylinderGeometry(0.5, 0.7, 1, 5, 1, true); trunk.translate(0, 0.5, 0);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, flatShading: true });
  const conMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true });
  const trunkMat = new THREE.MeshStandardMaterial({ color: P.trunk, roughness: 1 });

  const leafA = new THREE.Color(P.treeLeaf), leafDry = new THREE.Color(P.treeLeafDry), con = new THREE.Color(P.conifer);
  const autumn = [new THREE.Color(0xc98a2e), new THREE.Color(0xb5562a), new THREE.Color(0xd8b34a), new THREE.Color(0x8a6a3a), leafDry];
  const bare = new THREE.Color(0x8b7a66);
  const colors = new Array(n);
  let s = 11;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n; i++) {
    const c = new THREE.Color();
    if (T[i] === 1) c.copy(con).offsetHSL(0, 0, (rnd() - 0.5) * 0.06);
    else if (sea === 'summer' || T[i] === 2) c.copy(leafA).lerp(leafDry, T[i] === 2 ? 0.5 : rnd() * 0.3).offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.06);
    else if (sea === 'autumn') c.copy(autumn[Math.floor(rnd() * autumn.length)]).lerp(leafA, rnd() < 0.25 ? 0.6 : 0.05);
    else c.copy(bare).offsetHSL(0, 0, (rnd() - 0.5) * 0.06);
    colors[i] = c;
  }
  let nearCap = NEAR_CAP[quality] || NEAR_CAP.medium, nearR = NEAR_R[quality] || NEAR_R.medium;
  const maxNear = NEAR_CAP_MAX; // buffers sized once for the largest cap
  const mk = (geo, mat, count, shadow, useColor = true) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = shadow; m.receiveShadow = true; m.count = 0; m.frustumCulled = false;
    if (useColor) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 3), 3);
    ctx.scene.add(m);
    return m;
  };
  let nb = 0, nc = 0;
  for (let i = 0; i < n; i++) { if (T[i] === 1) nc++; else nb++; }
  const nearLeaf = mk(crownNear, leafMat, Math.min(nb, maxNear), true);
  const nearCone = mk(coneNear, conMat, Math.min(nc, maxNear), true);
  const nearTrunk = mk(trunk, trunkMat, Math.min(n, maxNear * 2), true, false); // no instance colour: it would multiply the bark by 0
  const farLeaf = mk(crownFar, leafMat, nb, false);
  const farCone = mk(coneFar, conMat, nc, false);
  nearLeaf.name = 'trees-near'; farLeaf.name = 'trees-far';
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const wintry = sea === 'winter';

  function place(mesh, k, i, kind) {
    const h = Hh[i], r = R[i];
    q.setFromAxisAngle(up, (i * 2.399) % 6.283);
    if (kind === 'leaf') {
      const crownH = T[i] === 2 ? h : Math.min(h * 0.62, Math.max(r * 1.6, h * 0.4));
      const cs = wintry && T[i] === 0 ? 0.82 : 1;
      sc.set(r * cs, crownH / 2 * cs, r * cs);
      ps.set(X[i], Y[i] + h - crownH / 2, Z[i]);
    } else if (kind === 'cone') {
      sc.set(r, h * 0.88, r); ps.set(X[i], Y[i] + h * 0.12, Z[i]);
    } else { // trunk
      const th = T[i] === 1 ? h * 0.3 : h * 0.55;
      const tr = Math.max(0.12, Math.min(0.45, h * 0.025));
      sc.set(tr, th, tr); ps.set(X[i], Y[i] - 0.2, Z[i]);
    }
    m4.compose(ps, q, sc);
    mesh.setMatrixAt(k, m4);
    if (kind !== 'trunk') mesh.setColorAt(k, colors[i]);
  }

  // far meshes contain everything once (static)
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) { if (T[i] === 1) place(farCone, b++, i, 'cone'); else place(farLeaf, a++, i, 'leaf'); }
  farLeaf.count = a; farCone.count = b;
  farLeaf.instanceMatrix.needsUpdate = true; farCone.instanceMatrix.needsUpdate = true;
  farLeaf.instanceColor.needsUpdate = true; farCone.instanceColor.needsUpdate = true;
  farLeaf.computeBoundingSphere(); farCone.computeBoundingSphere();

  // far set hides trees inside the near radius by shrinking them: cheaper is to rebuild far without them.
  const farIdx = { leaf: [], cone: [] };
  for (let i = 0; i < n; i++) (T[i] === 1 ? farIdx.cone : farIdx.leaf).push(i);
  let lastX = 1e9, lastZ = 1e9;
  function update(px, pz, force = false) {
    if (!force && Math.hypot(px - lastX, pz - lastZ) < 25) return;
    lastX = px; lastZ = pz;
    let kl = 0, kc = 0, kt = 0, fl = 0, fc = 0;
    const r2 = nearR * nearR;
    const capL = Math.min(nearCap, nearLeaf.instanceMatrix.count), capC = Math.min(nearCap, nearCone.instanceMatrix.count);
    const capT = Math.min(nearCap * 2, nearTrunk.instanceMatrix.count);
    for (let i = 0; i < n; i++) {
      const dx = X[i] - px, dz = Z[i] - pz;
      const near = dx * dx + dz * dz < r2;
      if (T[i] === 1) {
        if (near && kc < capC) { place(nearCone, kc++, i, 'cone'); if (kt < capT) place(nearTrunk, kt++, i, 'trunk'); }
        else place(farCone, fc++, i, 'cone');
      } else {
        if (near && kl < capL) { place(nearLeaf, kl++, i, 'leaf'); if (T[i] !== 2 && kt < capT) place(nearTrunk, kt++, i, 'trunk'); }
        else place(farLeaf, fl++, i, 'leaf');
      }
    }
    for (const [m, c] of [[nearLeaf, kl], [nearCone, kc], [nearTrunk, kt], [farLeaf, fl], [farCone, fc]]) {
      m.count = c; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
  const onQuality = (e) => {
    const qn = e?.detail?.quality ?? ctx.quality;
    const cap = NEAR_CAP[qn] || NEAR_CAP.medium, r = NEAR_R[qn] || NEAR_R.medium;
    if (cap === nearCap && r === nearR) return;
    nearCap = cap; nearR = r;
    if (lastX < 1e8) update(lastX, lastZ, true); // rebucket now around the last position
  };
  ctx.events?.addEventListener?.('quality', onQuality);
  function dispose() { ctx.events?.removeEventListener?.('quality', onQuality); }
  return { update, dispose, count: n, meshes: [nearLeaf, nearCone, nearTrunk, farLeaf, farCone], positions: { X, Z, Hh, R, T }, get nearCap() { return nearCap; }, get nearR() { return nearR; } };
}
