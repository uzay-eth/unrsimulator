// Direction C ("Sierra Timber & Stone") people pass, lane P of the night look push.
// Loaded only through src/realm/skin.js, so with ?skin=classic none of this is downloaded or run.
//
// What it does, all at render time and without touching movement, animation, colliders or vehicle numbers:
//   1. Grounding: one instanced soft contact shadow ("blob") under every avatar, horse, bike, far-player marker and
//      ambient crowd figure. It works on every quality level with no shadow map, follows the ground (terrain or the
//      walkable collider top under a figure), tilts with the slope, and fades and widens as a figure jumps.
//      Cost: 1 draw call, 2 triangles per blob.
//   2. Material match: the shared character, costume, horse, bike and crowd materials get the Realm's grade
//      (chroma pulled slightly toward the timber-and-stone palette, warm cast, softened whites, rain damp) and the
//      same lamp-pool light the buildings receive from the shared LAMPLIGHT map. Sun, hemisphere, fill and fog are the
//      scene's own lights, read every frame by three.js, so lane O's atmosphere changes carry over without copies.
//   3. Readability: at night a restrained, distance-weighted lift and silhouette rim keep far people and riders
//      above the dark lawn on a phone. It scales with nightFactor; there is no bloom, halo or glow sprite.
//   The ambient crowd (and far-player marker) material, which on `main` gets no night treatment at all, also gets a
//   soft sky/bounce fill like the one src/avatar/nightMat.js gives full avatars.
//
// Hook: installRealmPeople(ctx) from createRealmBuilders(). It chains scene.onBeforeRender, which three.js calls once
// per frame after world matrices update and before any program is compiled, so a newly dressed avatar or a freshly
// created horse is patched before its first draw.

import * as THREE from 'three';
import { LAMPLIGHT } from '../../world/night.js';
import { REALM_WET } from './materials.js';

const FLAG = '__realmPeopleV1';
const MAX_BLOBS = 384;
const SCAN_MS = 250;

// Shared uniforms (objects, so every patched program sees live values without per-material updates).
// uPplNight is written once per frame from ctx.nightFactor() (the value the atmosphere also gives the night patch);
// nothing new is imported from the entry chunk, so the classic bundle is unchanged.
const U = {
  uPplNight: { value: 0 },
  uPplLampMap: LAMPLIGHT.map,
  uPplLampRect: LAMPLIGHT.rect,
  uPplWet: REALM_WET,
};

const VERT_DECL = /* glsl */ `
varying float vPplH;
varying vec3 vPplWP;
`;
const VERT_BODY = /* glsl */ `
#include <project_vertex>
vPplH = transformed.y;
{
  vec4 _pW = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  _pW = instanceMatrix * _pW;
#endif
  vPplWP = (modelMatrix * _pW).xyz;
}
`;

const FRAG_DECL = /* glsl */ `
uniform float uPplNight;
uniform sampler2D uPplLampMap;
uniform vec4 uPplLampRect;
uniform float uPplWet;
varying float vPplH;
varying vec3 vPplWP;
`;

// Before the lighting model reads the albedo: grade into the Realm palette. Runs after the night patch so the
// bike's head and tail light detection (which keys on the raw vertex colour) is unchanged.
const FRAG_GRADE = /* glsl */ `
{
  vec3 _c = diffuseColor.rgb;
  float _l = dot(_c, vec3(0.2126, 0.7152, 0.0722));
  _c = mix(vec3(_l), _c, 0.85);          // chroma 15 % toward the earthy timber & stone palette (hue kept)
  _c *= vec3(1.035, 1.0, 0.95);          // the warm Sierra cast the buildings carry
  _c *= 1.0 - 0.16 * _c;                 // soften pure whites so cloth sits beside lime plaster and granite
  _c *= mix(1.0, 0.92, uPplWet);         // damp in rain, like the masonry
  diffuseColor.rgb = _c;
}
#include <lights_physical_fragment>
`;

// After direct and indirect light are summed: ground occlusion, lamp pools, night readability.
const FRAG_LIGHT = /* glsl */ `
#include <lights_fragment_end>
{
  // feet, hooves and wheels sit in the occlusion of the ground (local height above the figure's own origin)
  float _ao = mix(0.70, 1.0, smoothstep(0.02, 0.55, vPplH));
  reflectedLight.indirectDiffuse *= _ao;
  reflectedLight.directDiffuse *= mix(0.86, 1.0, smoothstep(0.02, 0.40, vPplH));

  float _nf = smoothstep(0.08, 0.85, uPplNight);
  if (_nf > 0.001) {
    // the same warm lamp pools the walls and flagstones get (shared LAMPLIGHT map, same tint and strength)
    vec2 _luv = (vPplWP.xz - uPplLampRect.xy) / (uPplLampRect.zw - uPplLampRect.xy);
    float _inb = step(0.0, _luv.x) * step(_luv.x, 1.0) * step(0.0, _luv.y) * step(_luv.y, 1.0);
    float _pool = texture2D(uPplLampMap, clamp(_luv, 0.0, 1.0)).r * _inb;
    float _on = smoothstep(0.12, 0.55, uPplNight);
    // (0.65 rather than the walls' 0.85: the avatar night patch already lifts character albedo up to 1.5x)
    totalEmissiveRadiance += material.diffuseColor * vec3(1.0, 0.64, 0.28) * (_pool * _on * 0.65);

    // restrained readability: a little more value and a cool silhouette edge the farther the figure is,
    // so a rider 30-45 m away on a 390 px wide screen still separates from the night lawn
    float _dist = length(vViewPosition);
    // lift only in real night (not dusk), and not inside a lamp pool, which already lights the figure
    float _far = smoothstep(9.0, 45.0, _dist) * (1.0 - _pool * _on);
    float _nl = smoothstep(0.45, 1.0, uPplNight);
    vec3 _n = normalize(normal);
    float _ndv = clamp(dot(_n, normalize(vViewPosition)), 0.0, 1.0);
    float _edge = pow(1.0 - _ndv, mix(3.2, 2.5, _far));
    vec3 _moon = vec3(0.56, 0.66, 0.86);
    float _lumC = dot(material.diffuseColor, vec3(0.2126, 0.7152, 0.0722));
    totalEmissiveRadiance += (material.diffuseColor * 0.9 + vec3(0.012)) * _moon * ((0.06 + 0.15 * _far) * _nl);
    totalEmissiveRadiance += _moon * _edge * ((0.03 + 0.09 * _far) * mix(1.0, 0.55, smoothstep(0.1, 0.5, _lumC)) * _nl);
#ifdef PPL_CROWD_FILL
    // crowd and markers lack the avatar night patch: the same kind of soft sky-above / warm-bounce-below fill
    float _upG = clamp(dot(_n, normalize(viewMatrix[1].xyz)) * 0.5 + 0.5, 0.0, 1.0);
    vec3 _bounce = mix(vec3(0.76, 0.62, 0.46), vec3(0.56, 0.72, 0.98), _upG);
    totalEmissiveRadiance += material.diffuseColor * _bounce * ((0.32 + 0.68 * _ndv) * 0.12 * _nf);
#endif
  }
}
`;

export function patchRealmPeopleMaterial(mat, opts = {}) {
  if (!mat || !mat.isMeshStandardMaterial) return false;
  if (!mat.userData) mat.userData = {};
  if (mat.userData[FLAG]) return false;
  mat.userData[FLAG] = true;
  const prevCompile = mat.onBeforeCompile;
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
  const crowdFill = Boolean(opts.crowdFill);
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile.call(mat, shader, renderer);
    Object.assign(shader.uniforms, U);
    if (crowdFill) shader.fragmentShader = '#define PPL_CROWD_FILL 1\n' + shader.fragmentShader;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>' + VERT_DECL)
      .replace('#include <project_vertex>', VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>' + FRAG_DECL)
      .replace('#include <lights_physical_fragment>', FRAG_GRADE)
      .replace('#include <lights_fragment_end>', FRAG_LIGHT);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|' + FLAG + (crowdFill ? 'c' : '');
  mat.needsUpdate = true;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// contact shadows
// ---------------------------------------------------------------------------------------------------------------
function createBlobMesh() {
  const geo = new THREE.PlaneGeometry(2, 2);
  geo.rotateX(-Math.PI / 2);
  const strength = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS), 1);
  strength.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aBlob', strength);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x17110c, transparent: true, depthWrite: false, fog: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBlob;\nvarying float vBlob;\nvarying vec2 vBlobUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlob = aBlob;\nvBlobUv = uv * 2.0 - 1.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBlob;\nvarying vec2 vBlobUv;')
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
float _r = length(vBlobUv);
float _k = 1.0 - smoothstep(0.08, 1.0, _r);
float _core = 1.0 - smoothstep(0.0, 0.62, _r);   // denser right under the feet, hooves and wheels
diffuseColor.a *= vBlob * (0.6 * _k * _k + 0.4 * _core);
if (diffuseColor.a < 0.004) discard;`);
  };
  mat.customProgramCacheKey = () => 'realm-people-blob-v2';
  const mesh = new THREE.InstancedMesh(geo, mat, MAX_BLOBS);
  mesh.name = 'realm:people-contact-shadows';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -1; // before other transparent effects (hunt beacons, rain)
  mesh.count = 0;
  return { mesh, strength };
}

// ambient crowd layers (src/npc/meshes.js names them npc:<layer>): blob half-size [across, along] in local metres
const CROWD_BLOB = {
  'npc:walkersA': [0.36, 0.36], 'npc:walkersB': [0.36, 0.36], 'npc:walkersC': [0.36, 0.36],
  'npc:sitters': [0.46, 0.46], 'npc:cyclists': [0.28, 0.92], 'npc:scooters': [0.26, 0.62],
  'npc:geese': [0.2, 0.26],
};

export function installRealmPeople(ctx) {
  const scene = ctx.scene;
  const { mesh: blobs, strength } = createBlobMesh();
  scene.add(blobs);

  const roots = [];      // avatar root groups ('PlayerAvatar', talkable NPCs 'npc:talkable:<id>')
  const crowd = [];      // ambient crowd instanced layers with a blob size
  let markers = null;    // far remote players (net-markers capsules)
  let lastScan = -1e9;
  const stats = { avatars: 0, blobs: 0, crowdBlobs: 0, patched: 0, scans: 0, visited: 0 };

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qt = new THREE.Quaternion(), _p = new THREE.Vector3();
  const _s = new THREE.Vector3(), _n = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _cam = new THREE.Vector3();
  const sArr = strength.array;
  let n = 0;

  // per-frame work allocates nothing: hoisted callbacks and scratch objects only
  let kindHorse = false, kindBike = false;
  const patchVisit = (o) => {
    if (!o.isMesh || !o.material) return;
    if (Array.isArray(o.material)) { for (const m of o.material) if (patchRealmPeopleMaterial(m)) stats.patched++; }
    else if (patchRealmPeopleMaterial(o.material)) stats.patched++;
  };
  // Every frame: groups and meshes only. A skeleton is three quarters of an avatar's nodes (14 to 21 of 17 to 27) and
  // no mesh hangs under a bone, so a bone and everything below it is skipped. scan() still walks the whole tree four
  // times a second, so a mesh that some later code does hang under a bone is patched within 250 ms.
  const patchTree = (o) => {
    const ch = o.children;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (c.isBone) continue;
      stats.visited++;
      patchVisit(c);
      if (c.children.length) patchTree(c);
    }
  };
  // mounts hang directly under the avatar implementation group, so two levels are enough (no bone walk)
  const kindOf = (r) => {
    kindHorse = false; kindBike = false;
    for (const impl of r.children) {
      if (!impl.visible) continue;
      for (const c of impl.children) {
        if (!c.visible) continue;
        if (c.name === 'CampusHorse') kindHorse = true;
        else if (c.name === 'CampusBicycle') kindBike = true;
      }
    }
  };
  const isAvatarRoot = (o) => o.name === 'PlayerAvatar' || o.name.startsWith('npc:talkable:');

  let seenTop = -1, seenRemotes = -1, remotesGroup = null;
  function scan() {
    roots.length = 0; crowd.length = 0; markers = null; remotesGroup = null;
    for (const c of scene.children) {
      if (isAvatarRoot(c)) roots.push(c);
      else if (c.name === 'net-remotes') {
        remotesGroup = c;
        for (const r of c.children) {
          if (r.name === 'PlayerAvatar') roots.push(r);
          else if (r.name === 'net-markers') markers = r;
        }
      } else if (CROWD_BLOB[c.name] && c.isInstancedMesh) crowd.push(c);
    }
    seenTop = scene.children.length;
    seenRemotes = remotesGroup ? remotesGroup.children.length : -1;
    // the whole tree, bones included: the safety net of patchTree (same visibility rule as the frame loop)
    for (const r of roots) if (r.visible && r.parent && (r.parent === scene || r.parent.visible)) r.traverse(patchVisit);
    for (const c of crowd) if (patchRealmPeopleMaterial(c.material, { crowdFill: true })) stats.patched++;
    if (markers && patchRealmPeopleMaterial(markers.material, { crowdFill: true })) stats.patched++;
    stats.scans++;
  }

  const ground = { g: 0, onCollider: false };
  function groundAt(x, z, y) {
    let g = ctx.heightAt(x, z);
    const top = ctx.collision?.topUnder ? ctx.collision.topUnder(x, z, y + 0.3) : -Infinity;
    ground.onCollider = top > g + 0.02;
    if (ground.onCollider) g = top;
    ground.g = g;
    return ground;
  }

  function normalAt(x, z, out) {
    const e = 0.6;
    out.set(ctx.heightAt(x - e, z) - ctx.heightAt(x + e, z), 2 * e, ctx.heightAt(x, z - e) - ctx.heightAt(x, z + e));
    return out.normalize();
  }

  // flat: true on a collider top (stairs, decks, stands), where the terrain normal does not apply
  function pushBlob(x, g, z, yaw, across, along, alpha, flat) {
    if (n >= MAX_BLOBS || alpha < 0.01) return false;
    _p.set(x, g + 0.035, z);
    _q.setFromAxisAngle(_up, yaw);
    if (!flat) { normalAt(x, z, _n); _qt.setFromUnitVectors(_up, _n); _q.premultiply(_qt); }
    _s.set(across, 1, along);
    _m.compose(_p, _q, _s);
    blobs.setMatrixAt(n, _m);
    sArr[n] = alpha;
    n++;
    return true;
  }

  function frame(renderer, camera) {
    const now = performance.now();
    // rescan on the clock, or at once when something joined the scene or the remote-player group
    if (now - lastScan > SCAN_MS || scene.children.length !== seenTop || (remotesGroup && remotesGroup.children.length !== seenRemotes)) {
      lastScan = now; scan();
    }
    n = 0;
    const night = Math.min(1, Math.max(0, Number(ctx.nightFactor?.()) || 0));
    U.uPplNight.value = night;
    const base = 0.72 - 0.2 * night; // contact occlusion is softer under moon and lamps than under the sun
    const far = ctx.quality === 'low' ? 60 : 85;
    camera.getWorldPosition(_cam);

    let av = 0;
    stats.visited = 0; // nodes the per-frame material walk looked at
    for (const r of roots) {
      if (!r.visible || !r.parent || (r.parent !== scene && !r.parent.visible)) continue;
      patchVisit(r); patchTree(r); // a flag check per mesh after the first time; catches a horse or bike made this frame
      const e = r.matrixWorld.elements;
      const x = e[12], y = e[13], z = e[14];
      const d = Math.hypot(x - _cam.x, z - _cam.z);
      if (d > far) continue;
      kindOf(r);
      const gr = groundAt(x, z, y);
      const h = Math.max(0, y - gr.g);
      const lift = Math.min(1, h / 1.8);
      const spread = 1 + lift * 0.45;
      const fade = (1 - lift) * (1 - smoothstep(far * 0.8, far, d));
      const yaw = Math.atan2(e[8], e[10]);
      let ok;
      if (kindHorse) ok = pushBlob(x, gr.g, z, yaw, 0.62 * spread, 1.45 * spread, base * 1.05 * fade, gr.onCollider);
      else if (kindBike) ok = pushBlob(x, gr.g, z, yaw, 0.36 * spread, 1.0 * spread, base * fade, gr.onCollider);
      else ok = pushBlob(x, gr.g, z, yaw, 0.5 * spread, 0.5 * spread, base * fade, gr.onCollider);
      if (ok) av++;
    }
    stats.avatars = av;

    let cb = 0;
    const crowdFar = far * 0.8;
    for (const layer of crowd) {
      if (!layer.visible || layer.count === 0) continue;
      const blob = CROWD_BLOB[layer.name];
      const a = layer.instanceMatrix.array;
      for (let i = 0; i < layer.count && n < MAX_BLOBS; i++) {
        const o = i * 16;
        const x = a[o + 12], y = a[o + 13], z = a[o + 14];
        const d = Math.hypot(x - _cam.x, z - _cam.z);
        if (d > crowdFar) continue;
        const sc = Math.hypot(a[o], a[o + 1], a[o + 2]) || 1;
        const yaw = Math.atan2(a[o + 8], a[o + 10]);
        // on the terrain (not a bench, step or deck) the blob tilts with the slope like the avatars' do
        const flat = Math.abs(y - ctx.heightAt(x, z)) > 0.1;
        if (pushBlob(x, y, z, yaw, blob[0] * sc, blob[1] * sc, base * 0.92 * (1 - smoothstep(crowdFar * 0.75, crowdFar, d)), flat)) cb++;
      }
    }
    if (markers && markers.visible && markers.count > 0) {
      // far remote players (low quality draws only the nearest 10 as avatars): same ground and jump fade as avatars
      const a = markers.instanceMatrix.array;
      for (let i = 0; i < markers.count && n < MAX_BLOBS; i++) {
        const o = i * 16;
        const x = a[o + 12], y = a[o + 13], z = a[o + 14];
        const d = Math.hypot(x - _cam.x, z - _cam.z);
        if (d > far) continue;
        const gr = groundAt(x, z, y);
        const lift = Math.min(1, Math.max(0, y - gr.g) / 1.8);
        if (pushBlob(x, gr.g, z, 0, 0.4 * (1 + lift * 0.45), 0.4 * (1 + lift * 0.45), base * 0.9 * (1 - lift) * (1 - smoothstep(far * 0.8, far, d)), gr.onCollider)) cb++;
      }
    }
    stats.crowdBlobs = cb;
    stats.blobs = n;
    blobs.count = n;
    blobs.visible = n > 0;
    if (n > 0) { blobs.instanceMatrix.needsUpdate = true; strength.needsUpdate = true; }
  }

  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (renderer, sc, camera, target) {
    if (typeof prev === 'function') prev.call(this, renderer, sc, camera, target);
    if (target) return; // only the main view (shadow passes do not call this; render targets skip)
    try { frame(renderer, camera); } catch (err) { console.error('realm people', err); }
  };

  const api = {
    stats,
    dispose() {
      scene.onBeforeRender = prev;
      scene.remove(blobs);
      blobs.geometry.dispose();
      blobs.material.dispose();
    },
  };
  if (typeof window !== 'undefined') window.__realmPeople = api;
  return api;
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
