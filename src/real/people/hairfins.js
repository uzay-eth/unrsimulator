// Hair fins: the Rocketbox hair is a shell with painted strands, so its outline reads as a smooth cap. Along every
// edge of the hair triangles we stand a thin quad up out of the surface (a "fin", the classic fur technique) and
// draw it only where the hair surface turns edge-on to the camera, cut into strands by a comb pattern. The result
// breaks the silhouette into strands without adding a file: everything is built at run time from the LOD0 mesh.
// One extra draw call per nearby person on the high and medium tiers; phones never build fins.
import * as THREE from 'three';

const cache = new WeakMap(); // source geometry -> fin geometry

/** Fin geometry for the hair region (atlas u >= 0.75, v <= 0.5) of `geo`; heightUnits in the mesh's own units. */
export function buildHairFins(geo, heightUnits) {
  if (cache.has(geo)) return cache.get(geo);
  const idx = geo.index, uv = geo.getAttribute('uv'), pos = geo.getAttribute('position'), nor = geo.getAttribute('normal');
  const si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight');
  if (!idx || !uv || !pos || !nor || !si || !sw) { cache.set(geo, null); return null; }
  const isHair = (v) => uv.getX(v) >= 0.75 && uv.getY(v) <= 0.5;
  const edges = new Map();
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    if (!isHair(a) || !isHair(b) || !isHair(c)) continue;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const k = p < q ? p * 1e6 + q : q * 1e6 + p;
      if (!edges.has(k)) edges.set(k, [p, q]);
    }
  }
  const n = edges.size;
  if (n < 20) { cache.set(geo, null); return null; }
  const P = new Float32Array(n * 4 * 3), N = new Float32Array(n * 4 * 3), U = new Float32Array(n * 4 * 2);
  const SI = new Uint16Array(n * 4 * 4), SW = new Float32Array(n * 4 * 4), F = new Float32Array(n * 4 * 3);
  const I = new Uint32Array(n * 6);
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), na = new THREE.Vector3(), nb = new THREE.Vector3();
  let e = 0;
  const minLen = heightUnits * 1.7; // ~1.2 cm: skips the eyelash cards and tiny inner edges
  for (const [a, b] of edges.values()) {
    pa.fromBufferAttribute(pos, a); pb.fromBufferAttribute(pos, b);
    if (pa.distanceTo(pb) < minLen) continue;
    na.fromBufferAttribute(nor, a).normalize(); nb.fromBufferAttribute(nor, b).normalize();
    const len = pa.distanceTo(pb);
    const seed = ((a * 7919 + b * 104729) % 1000) / 1000;
    const verts = [[a, pa, na, 0, 0], [b, pb, nb, 1, 0], [a, pa, na, 0, 1], [b, pb, nb, 1, 1]];
    for (let j = 0; j < 4; j++) {
      const [vi, p, nn, s, t] = verts[j];
      const o = e * 4 + j;
      const h = t * heightUnits * (0.7 + 0.6 * seed);
      P[o * 3] = p.x + nn.x * h; P[o * 3 + 1] = p.y + nn.y * h; P[o * 3 + 2] = p.z + nn.z * h;
      N[o * 3] = nn.x; N[o * 3 + 1] = nn.y; N[o * 3 + 2] = nn.z; // lit like the hair surface it grows from
      U[o * 2] = uv.getX(vi); U[o * 2 + 1] = uv.getY(vi);
      for (let c = 0; c < 4; c++) { SI[o * 4 + c] = si.getComponent(vi, c); SW[o * 4 + c] = sw.getComponent(vi, c); }
      F[o * 3] = s; F[o * 3 + 1] = t; F[o * 3 + 2] = len / heightUnits * 1.2 + seed; // strands per edge, phase
    }
    I.set([e * 4, e * 4 + 1, e * 4 + 3, e * 4, e * 4 + 3, e * 4 + 2], e * 6);
    e++;
  }
  if (e < 20) { cache.set(geo, null); return null; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
  g.setAttribute('aFin', new THREE.BufferAttribute(F, 3));
  g.setIndex(new THREE.BufferAttribute(I.subarray(0, e * 6), 1));
  cache.set(geo, g);
  return g;
}

/** A fin material derived from the person's material (same recolour uniforms, so hair colour choices apply). */
export function finMaterial(base) {
  // a fresh material (not base.clone(): cloning would JSON-copy userData, textures included)
  const m = new THREE.MeshStandardMaterial({ map: base.map, roughness: base.roughness, metalness: 0 });
  m.userData.recolor = base.userData.recolor;
  const parent = base.onBeforeCompile;
  m.onBeforeCompile = (sh) => {
    parent(sh);
    sh.uniforms.uFold = { value: 0 }; // fins stand edge-on: no albedo bump on them
    // fins sit on card edges where the texture is transparent (its colour there is junk): use the hair colour
    sh.uniforms.uFinCol = { value: base.userData.means?.hair || new THREE.Vector3(0.05, 0.04, 0.03) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aFin;\nvarying vec3 vFin;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFin = aFin;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFin;\nuniform vec3 uFinCol;')
      .replace('#include <alphatest_fragment>', `{
  // strands: a comb along the edge, thinning toward the tips; only where the hair surface is edge-on
  // many thin strands of random length, sparse, only right at the silhouette
  float strands = max(4.0, floor(vFin.z * 9.0));
  float k = vFin.x * strands + vFin.z * 7.13;
  float id = floor(k);
  float r1 = fract(sin(id * 12.9898 + vFin.z * 78.233) * 43758.5453);
  float r2 = fract(sin(id * 39.3468 + vFin.z * 11.135) * 24634.6345);
  float x = fract(k);
  float comb = (1.0 - smoothstep(0.08, 0.16, abs(x - 0.5))) * step(0.45, r1) * step(vFin.y, 0.35 + 0.65 * r2);
  vec3 vdir = normalize(-vViewPosition);
  float edgeOn = 1.0 - abs(dot(normalize(vNormal), vdir));
  diffuseColor.a = comb * smoothstep(0.72, 0.92, edgeOn);
  diffuseColor.rgb = mix(uFinCol, uHair * 0.85, uHairOn) * (0.85 + 0.3 * vFin.y);
}
#include <alphatest_fragment>`);
  };
  m.customProgramCacheKey = () => 'real-person-fins-v4';
  m.alphaTest = 0.5;
  m.side = THREE.DoubleSide;
  return m;
}

/** Add fins to a Person (its LOD0 mesh); returns the fin mesh or null. */
export function addHairFins(person, heightMetres = 0.007) {
  const lod0 = person.lod0;
  if (!lod0?.geometry) return null;
  const g0 = lod0.geometry;
  g0.computeBoundingBox();
  const bb = g0.boundingBox;
  const ext = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
  const units = ext / (person.asset.meta.height || 1.75);
  const g = buildHairFins(g0, heightMetres * units);
  if (!g) return null;
  const mesh = new THREE.SkinnedMesh(g, finMaterial(person.material));
  mesh.bind(lod0.skeleton, lod0.bindMatrix);
  mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true; mesh.name = 'hairFins';
  lod0.parent.add(mesh);
  mesh.visible = lod0.visible;
  person.extras.push(mesh);
  return mesh;
}
