// Terrain: near 2 m mesh that follows the player, 8 m mesh of the whole box, 240 m backdrop.
// Ground layers (lawns, parking, pitches, water...) are painted into one canvas texture over the box.
import * as THREE from 'three';
import { patchWorldMaterial } from './shaderpatch.js';

const NEAR_CELLS = 200; // 400 m at 2 m
const REBUILD_DIST = 48;

function col(c) { return '#' + new THREE.Color(c).getHexString(); }

// rect: {minX,maxX,minZ,maxZ} area to paint, res: metres per pixel
export function buildGroundTexture(world, P, rect, res, renderer) {
  const b = rect;
  const W = Math.round((b.maxX - b.minX) / res), H = Math.round((b.maxZ - b.minZ) / res);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tx = (x) => (x - b.minX) / res, tz = (z) => (z - b.minZ) / res;
  const path = (ring) => { g.moveTo(tx(ring[0][0]), tz(ring[0][1])); for (let i = 1; i < ring.length; i++) g.lineTo(tx(ring[i][0]), tz(ring[i][1])); g.closePath(); };
  const poly = (a) => { g.beginPath(); path(a.ring || a.fp); for (const h of a.holes || []) path(h); g.fill('evenodd'); };

  // base: dry high-desert ground with sage speckle
  g.fillStyle = col(P.grassDry); g.fillRect(0, 0, W, H);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const speck = [P.sage, P.dirt, P.grassDry, P.sage].map(col);
  const nSpeck = Math.min(60000, (W * H) / 90);
  for (let i = 0; i < nSpeck; i++) {
    g.fillStyle = speck[i % 4]; g.globalAlpha = 0.25 + rnd() * 0.35;
    const r = (0.6 + rnd() * 1.6) / res;
    g.beginPath(); g.arc(rnd() * W, rnd() * H, r, 0, 6.283); g.fill();
  }
  g.globalAlpha = 1;
  // campus grounds read as maintained (lighter, warmer) ground
  if (world.meta.campus) { g.fillStyle = col(P.path); g.globalAlpha = 0.35; poly({ ring: world.meta.campus }); g.globalAlpha = 1; }

  const order = ['scrub', 'wood', 'cemetery', 'lawn', 'garden', 'playground', 'sand', 'construction', 'paved', 'parking', 'pitch', 'track', 'water'];
  const colors = {
    scrub: P.sage, wood: P.conifer, cemetery: P.grass, lawn: P.grass, garden: P.grass, playground: P.dirt, sand: P.sandstone,
    construction: P.dirt, paved: P.path, parking: P.parking, pitch: P.pitch, track: P.track, water: P.waterDeep ?? P.water,
  };
  // building aprons (sidewalk around walls)
  g.strokeStyle = col(P.path); g.lineWidth = 3 / res; g.lineJoin = 'round';
  const inR = (r) => r.some(([x, z]) => x > b.minX - 50 && x < b.maxX + 50 && z > b.minZ - 50 && z < b.maxZ + 50);
  const blds = world.buildings.filter((bl) => inR(bl.fp));
  const areas = world.areas.filter((a) => inR(a.ring));
  for (const bl of blds) { g.beginPath(); path(bl.fp); g.stroke(); }
  for (const k of order) {
    g.fillStyle = col(colors[k]);
    for (const a of areas) if (a.kind === k) poly(a);
    if (k === 'parking') { // stall lines hint: lighter outline
      g.strokeStyle = col(P.asphaltLine); g.globalAlpha = 0.35; g.lineWidth = 0.6 / res;
      for (const a of areas) if (a.kind === k) { g.beginPath(); path(a.ring); g.stroke(); }
      g.globalAlpha = 1;
    }
    if (k === 'pitch') { // field lines
      g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 0.5 / res;
      for (const a of areas) if (a.kind === k) { g.beginPath(); path(a.ring); g.stroke(); }
    }
  }
  // building footprints themselves: concrete (visible only through gaps)
  g.fillStyle = col(P.concrete);
  for (const bl of blds) poly(bl);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // canvas row 0 = minZ (north)
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function gridGeometry(nx, nz, x0, z0, cell, heightAt, uvOf, skirt) {
  // nx*nz cells. Triangulation: (a,c,b) (b,c,d), diagonal from (i+1,j) to (i,j+1), matching Grid.sample.
  const vx = nx + 1, vz = nz + 1;
  const nSk = skirt ? 2 * (vx + vz) : 0;
  const pos = new Float32Array((vx * vz + nSk * 2) * 3);
  const uv = new Float32Array((vx * vz + nSk * 2) * 2);
  const hgt = new Float32Array(vx * vz);
  for (let j = 0; j < vz; j++) for (let i = 0; i < vx; i++) {
    const x = x0 + i * cell, z = z0 + j * cell, k = j * vx + i;
    const y = heightAt(x, z);
    hgt[k] = y;
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    const t = uvOf(x, z); uv[k * 2] = t[0]; uv[k * 2 + 1] = t[1];
  }
  const idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  if (skirt) {
    // ring of edge vertices duplicated and dropped by `skirt` metres
    const ring = [];
    for (let i = 0; i < vx; i++) ring.push(i);
    for (let j = 1; j < vz; j++) ring.push(j * vx + nx);
    for (let i = nx - 1; i >= 0; i--) ring.push(nz * vx + i);
    for (let j = nz - 1; j > 0; j--) ring.push(j * vx);
    let base = vx * vz;
    const n = ring.length;
    for (let r = 0; r < n; r++) {
      const k = ring[r], s = base + r;
      pos[s * 3] = pos[k * 3]; pos[s * 3 + 1] = pos[k * 3 + 1] - skirt; pos[s * 3 + 2] = pos[k * 3 + 2];
      uv[s * 2] = uv[k * 2]; uv[s * 2 + 1] = uv[k * 2 + 1];
    }
    for (let r = 0; r < n; r++) {
      const k0 = ring[r], k1 = ring[(r + 1) % n], s0 = base + r, s1 = base + ((r + 1) % n);
      idx.push(k0, s0, k1, k1, s0, s1, k0, k1, s0, k1, s1, s0); // both windings (cheap, avoids caring about side)
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  // normals from the height grid (central differences), skirts get up normals
  const nrm = new Float32Array(pos.length);
  for (let j = 0; j < vz; j++) for (let i = 0; i < vx; i++) {
    const k = j * vx + i;
    const hl = hgt[j * vx + Math.max(0, i - 1)], hr = hgt[j * vx + Math.min(nx, i + 1)];
    const hu = hgt[Math.max(0, j - 1) * vx + i], hd = hgt[Math.min(nz, j + 1) * vx + i];
    const dx = (hr - hl) / ((Math.min(nx, i + 1) - Math.max(0, i - 1)) * cell);
    const dz = (hd - hu) / ((Math.min(nz, j + 1) - Math.max(0, j - 1)) * cell);
    const l = Math.hypot(dx, 1, dz);
    nrm[k * 3] = -dx / l; nrm[k * 3 + 1] = 1 / l; nrm[k * 3 + 2] = -dz / l;
  }
  for (let s = vx * vz; s < pos.length / 3; s++) nrm[s * 3 + 1] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

export function createTerrain(ctx, groundTex, core) {
  const { world, palette: P } = ctx;
  const b = world.meta.bounds;
  const W = b.maxX - b.minX, H = b.maxZ - b.minZ;
  const uvOf = (x, z) => [(x - b.minX) / W, (z - b.minZ) / H];
  const heightAt = ctx.heightAt;

  const nearRect = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
  const coreOpt = core ? { map: { value: core.tex }, rect: { value: new THREE.Vector4(core.rect.minX, core.rect.minZ, core.rect.maxX, core.rect.maxZ) } } : null;
  const groundMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95, metalness: 0 }), { noise: 0.22, core: coreOpt, lamps: true, key: 'g' });
  const midMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95, metalness: 0 }), { noise: 0.22, core: coreOpt, discardInside: nearRect, lamps: true, key: 'gm' });

  // mid: whole box at 10 m (12 m on low): triangle budget, 1.5 M on high
  const mc = ctx.quality === 'low' ? 12 : 10;
  const midGeo = gridGeometry(Math.round(W / mc), Math.round(H / mc), b.minX, b.minZ, mc, heightAt, uvOf, 40);
  const mid = new THREE.Mesh(midGeo, midMat);
  mid.receiveShadow = true;
  mid.name = 'terrain-mid';
  ctx.scene.add(mid);

  // far backdrop: vertex coloured
  const fg = ctx.farGrid;
  const stride = ctx.quality === 'low' ? 3 : 2;
  const fcell = fg.cell * stride;
  const fn = Math.floor((fg.nx - 1) / stride);
  const farGeo = gridGeometry(fn, fn, fg.x0, fg.z0, fcell, heightAt, () => [0, 0], 0);
  const fp = farGeo.attributes.position, fnrm = farGeo.attributes.normal;
  const colors = new Float32Array(fp.count * 3);
  const cSage = new THREE.Color(P.sage), cDirt = new THREE.Color(P.dirt), cDry = new THREE.Color(P.grassDry);
  const cPine = new THREE.Color(P.conifer), cSnow = new THREE.Color(0xf4f6fa), cCity = new THREE.Color(P.concreteWarm ?? P.concrete);
  const elev0 = world.meta.origin.elev0;
  const tmp = new THREE.Color();
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i), y = fp.getY(i), z = fp.getZ(i), e = y + elev0;
    const slope = 1 - fnrm.getY(i);
    const n = Math.sin(x * 0.0021 + z * 0.0013) * 0.5 + Math.sin(x * 0.0007 - z * 0.0017) * 0.5;
    if (e < 1420 && slope < 0.02) tmp.copy(cCity).lerp(cDry, 0.35 + 0.25 * n);           // valley floor: the city
    else tmp.copy(cSage).lerp(cDirt, Math.min(1, slope * 6 + 0.25 * n));
    if (e > 1900) tmp.lerp(cPine, Math.min(0.75, (e - 1900) / 500) * (0.6 + 0.4 * n));    // Sierra forest
    if (e > 2250) tmp.lerp(cSnow, Math.min(1, (e - 2250) / 350) * (slope > 0.5 ? 0.5 : 1)); // December snow line
    colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
  }
  farGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const boxRect = { value: new THREE.Vector4(b.minX + 2, b.minZ + 2, b.maxX - 2, b.maxZ - 2) };
  const farMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }), { discardInside: boxRect, noise: 0.12, key: 'far' });
  const far = new THREE.Mesh(farGeo, farMat);
  far.name = 'terrain-far';
  far.receiveShadow = false;
  ctx.scene.add(far);

  // near: 2 m around the player
  let near = null, cx = 1e9, cz = 1e9;
  function rebuild(px, pz) {
    const half = (NEAR_CELLS / 2) * 2;
    let x0 = Math.round((px - half) / 2) * 2, z0 = Math.round((pz - half) / 2) * 2;
    x0 = Math.max(b.minX, Math.min(b.maxX - NEAR_CELLS * 2, x0));
    z0 = Math.max(b.minZ, Math.min(b.maxZ - NEAR_CELLS * 2, z0));
    const geo = gridGeometry(NEAR_CELLS, NEAR_CELLS, x0, z0, 2, heightAt, uvOf, 3);
    if (!near) {
      near = new THREE.Mesh(geo, groundMat);
      near.receiveShadow = true;
      near.name = 'terrain-near';
      ctx.scene.add(near);
    } else { near.geometry.dispose(); near.geometry = geo; }
    nearRect.value.set(x0 + 0.5, z0 + 0.5, x0 + NEAR_CELLS * 2 - 0.5, z0 + NEAR_CELLS * 2 - 0.5);
    cx = px; cz = pz;
  }
  return {
    update(px, pz) { if (Math.hypot(px - cx, pz - cz) > REBUILD_DIST) rebuild(px, pz); },
    meshes: () => [near, mid, far],
  };
}
