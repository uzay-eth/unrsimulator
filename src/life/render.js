// Instanced drawing of the animals: one draw call per shape (duck, goose, squirrel, bird), all movement in the
// vertex stage from a few per-instance numbers. No skinned meshes, no per-animal draw call, no shadows cast.
//   iPos  = (x, y, z, scale)            iRot = (heading, pitch, roll, pose)
//   iAnim = (phase, amplitude, a, b)    iColA, iColB = tints for slots 1 and 2 of the shape
import * as THREE from 'three';

export const lifeTime = { value: 0 };

const HEAD = /* glsl */ `
attribute vec4 iPos; attribute vec4 iRot; attribute vec4 iAnim; attribute vec3 iColA; attribute vec3 iColB;
attribute vec4 aRig; attribute vec3 aPivot;
uniform float uLifeTime;
vec3 lifeRotX(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); }
vec3 lifeRotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c); }
vec3 lifeRotZ(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z); }
`;
const TINT = /* glsl */ `
if (aRig.z > 0.5 && aRig.z < 1.5) vColor.rgb *= iColA; else if (aRig.z > 1.5) vColor.rgb *= iColB;
`;
// iAnim = (walk phase, walk amplitude, wing flap 0..1, head dip 0..1), pose = asleep 0..1
const FOWL = /* glsl */ `
float sleep = iRot.w, flap = iAnim.z, dip = iAnim.w;
if (part > 0.5 && part < 1.5) {            // neck and head: dip to feed, pump while walking, tuck away to sleep
  vec3 r = lp - aPivot;
  r.x += sin(iAnim.x * 2.0) * 0.022 * iAnim.y * w;
  r = lifeRotZ(r, -(dip * 2.1 + sleep * 1.15) * (0.35 + 0.65 * w));
  r = lifeRotY(r, sleep * 2.7);
  lp = aPivot + r;
} else if (part > 1.5 && part < 3.5) {     // wings: folded back along the body until they beat
  float side = part < 2.5 ? -1.0 : 1.0;
  vec3 r = lp - aPivot;
  float fold = 1.0 - flap;
  r.z *= 1.0 - 0.25 * fold;
  r = lifeRotY(r, -side * fold * 1.5);
  r = lifeRotX(r, side * fold * 0.95);      // draped down the flank, not lying flat across the back
  r.y -= fold * 0.02; r.z -= side * fold * 0.02;
  r = lifeRotX(r, -side * (0.25 + sin(uLifeTime * 26.0 + iPos.w * 97.0) * 0.95) * flap);
  lp = aPivot + r;
} else if (part > 3.5) {                   // legs
  float side = part < 4.5 ? 1.0 : -1.0;
  lp = aPivot + lifeRotZ(lp - aPivot, side * sin(iAnim.x) * 0.75 * iAnim.y);
  lp = mix(lp, vec3(aPivot.x, 0.0, aPivot.z), sleep);
}
lp.y -= aRig.w * sleep * 0.92;             // settle onto the ground
lp = lifeRotX(lp, sin(iAnim.x) * 0.17 * iAnim.y);   // the waddle
`;
// iAnim = (gait phase, gait amplitude, tail flick 0..1, digging 0..1), pose = sitting up 0..1
const SQUIRREL = /* glsl */ `
const vec3 HIP = vec3(-0.06, 0.06, 0.0);
float up = iRot.w, s = sin(iAnim.x), amp = iAnim.y;
if (part > 3.5) {                          // tail: streams out behind at a run, flicks when uneasy
  float a = (0.95 * min(amp, 1.2) - 0.2 * up) * w + sin(uLifeTime * 9.0 + iPos.w * 97.0) * 0.26 * iAnim.z * w;
  lp = aPivot + lifeRotZ(lp - aPivot, a);
} else {
  if (part > 2.5) lp = aPivot + lifeRotZ(lp - aPivot, -s * 0.9 * amp);
  else {
    vec3 piv = aPivot;
    if (part > 1.5) lp = aPivot + lifeRotZ(lp - aPivot, s * 0.9 * amp - up * 0.9);
    lp = HIP + lifeRotZ(lp - HIP, up * 1.05);
    if (part > 0.5 && part < 1.5) {        // head stays level when the body rears up; nibbles when digging
      piv = HIP + lifeRotZ(aPivot - HIP, up * 1.05);
      lp = piv + lifeRotZ(lp - piv, -up * 0.85 - iAnim.w * (0.45 + 0.12 * sin(uLifeTime * 15.0 + iPos.w * 61.0)));
    }
  }
  lp = HIP + lifeRotZ(lp - HIP, cos(iAnim.x) * 0.2 * amp);
}
`;
// iAnim = (flap phase, flap amplitude, -, -), pose = wings open 0..1
const BIRD = /* glsl */ `
float open = iRot.w;
if (part > 0.5) {
  float side = part < 1.5 ? -1.0 : 1.0;
  vec3 r = lp - aPivot;
  r = lifeRotY(r, -side * (1.0 - open) * 1.38);
  r.y -= (1.0 - open) * 0.012;
  r *= mix(0.72, 1.0, open);
  r = lifeRotX(r, -side * (0.16 + sin(iAnim.x - w * 0.9) * 1.05 * iAnim.y) * open);
  lp = aPivot + r;
}
lp.y -= sin(iAnim.x) * 0.012 * iAnim.y * open;
`;
const BODY = { duck: FOWL, goose: FOWL, squirrel: SQUIRREL, bird: BIRD, wake: '' };

function makeMaterial(kind, patchNight) {
  const flat = kind === 'bird' || kind === 'wake'; // single-sheet wings and wakes are seen from both sides
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.86, metalness: 0, side: flat ? THREE.DoubleSide : THREE.FrontSide,
    ...(kind === 'wake' ? { transparent: true, opacity: 0.42, depthWrite: false } : null) });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLifeTime = lifeTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + HEAD)
      .replace('#include <color_vertex>', '#include <color_vertex>\n' + TINT)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 lp = transformed; float part = aRig.x; float w = aRig.y;
  ${BODY[kind]}
  lp *= iPos.w;
  lp = lifeRotX(lp, iRot.z);
  lp = lifeRotZ(lp, iRot.y);
  lp = lifeRotY(lp, iRot.x);
  transformed = lp + iPos.xyz;
}`);
  };
  mat.customProgramCacheKey = () => 'unr-life-' + kind;
  if (patchNight) patchNight(mat); // the same night readability lift the characters get
  return mat;
}

// geometry: a BufferGeometry from src/life/geo.js. Returns a layer whose buffers the caller fills each frame.
export function makeLayer(scene, kind, geometry, max, patchNight) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = geometry.index;
  for (const k of Object.keys(geometry.attributes)) g.setAttribute(k, geometry.attributes[k]);
  const attr = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const pos = attr(4), rot = attr(4), anim = attr(4), colA = attr(3), colB = attr(3);
  g.setAttribute('iPos', pos); g.setAttribute('iRot', rot); g.setAttribute('iAnim', anim); g.setAttribute('iColA', colA); g.setAttribute('iColB', colB);
  g.instanceCount = 0;
  const material = makeMaterial(kind, patchNight);
  const mesh = new THREE.Mesh(g, material);
  mesh.name = 'life:' + kind;
  mesh.frustumCulled = false; // instances surround the camera; the vertex stage places them
  mesh.castShadow = false; mesh.receiveShadow = true;
  mesh.visible = false;
  if (kind === 'wake') { mesh.receiveShadow = false; mesh.renderOrder = 3; } // drawn after the water surface it lies on
  scene.add(mesh);
  const tris = geometry.attributes.position.count / 3;
  let n = 0;
  return {
    kind, mesh, max, tris,
    begin() { n = 0; },
    // one animal
    put(x, y, z, scale, heading, pitch, roll, pose, a0, a1, a2, a3, ca, cb) {
      if (n >= max) return;
      const i4 = n * 4, i3 = n * 3;
      pos.array[i4] = x; pos.array[i4 + 1] = y; pos.array[i4 + 2] = z; pos.array[i4 + 3] = scale;
      rot.array[i4] = heading; rot.array[i4 + 1] = pitch; rot.array[i4 + 2] = roll; rot.array[i4 + 3] = pose;
      anim.array[i4] = a0; anim.array[i4 + 1] = a1; anim.array[i4 + 2] = a2; anim.array[i4 + 3] = a3;
      colA.array[i3] = ca.r; colA.array[i3 + 1] = ca.g; colA.array[i3 + 2] = ca.b;
      if (cb) { colB.array[i3] = cb.r; colB.array[i3 + 1] = cb.g; colB.array[i3 + 2] = cb.b; }
      n++;
    },
    end() {
      g.instanceCount = n;
      mesh.visible = n > 0; // nothing in range: no draw call
      if (n > 0) { pos.needsUpdate = rot.needsUpdate = anim.needsUpdate = colA.needsUpdate = colB.needsUpdate = true; }
      return n;
    },
    get count() { return n; },
    dispose() { scene.remove(mesh); g.dispose(); geometry.dispose(); material.dispose(); },
  };
}
