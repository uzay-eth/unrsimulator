// 3D companion pet world renderer (docs/designs/pets.md §6.1-§6.3).
// Renders local + nearby remote active pets using one InstancedBufferGeometry draw call per active species
// (2 for Lake Tahoe Trout: opaque swimming fish + translucent water bowl), vertex-animated on the GPU and
// patched with patchCharacterNightMaterial for crisp day/night campus readability with zero extra lights.
import * as THREE from 'three';
import { patchCharacterNightMaterial } from '../avatar/nightMat.js';
import { buildPetGeo, PET_PART } from './geo.js';
import { createPetFollower, stepPetFollower, triggerLevelUpFx, LEVELUP_FX_SEC } from './follow.js';

const CAP_BY_QUALITY = Object.freeze({ high: 16, medium: 12, low: 10 });
const MAX_INSTANCES = 16;
const CULL_DIST = 75;
const CULL_DIST2 = CULL_DIST * CULL_DIST;
const TAG_DIST = 22;
const TAG_DIST2 = TAG_DIST * TAG_DIST;

const petTime = { value: 0 };

const VERT_HEAD = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iRot;
attribute vec4 iAnim;
attribute vec4 aRig;
attribute vec3 aPivot;
uniform float uPetTime;
vec3 petRotX(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); }
vec3 petRotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c); }
vec3 petRotZ(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z); }
`;

const GAIT_SHADER = {
  trot: /* glsl */ `
float ph = iAnim.x, amp = iAnim.y, hop = iAnim.z;
if (part > 0.5 && part < 1.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(ph * 0.5) * 0.08 * amp + sin(uPetTime * 2.2) * 0.05);
} else if (part > 1.5 && part < 2.5) {
  float wag = sin(uPetTime * 7.8 + ph * 0.4) * (0.28 + 0.22 * amp) * w;
  lp = aPivot + petRotY(lp - aPivot, wag);
} else if (part > 2.5 && part < 6.5) {
  float diag = (part < 3.5 || part > 5.5) ? 1.0 : -1.0;
  lp = aPivot + petRotZ(lp - aPivot, sin(ph) * 0.58 * amp * diag);
}
lp.y += hop;
`,
  hop: /* glsl */ `
float ph = iAnim.x, amp = iAnim.y, hop = iAnim.z;
if (part > 0.5 && part < 1.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(ph * 1.5) * 0.12 * amp + sin(uPetTime * 3.0) * 0.04);
} else if (part > 1.5 && part < 2.5) {
  lp.y += sin(ph * 1.5) * 0.02 * amp;
} else if (part > 2.5 && part < 4.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(ph * 1.5) * 0.55 * amp);
} else if (part > 4.5 && part < 6.5) {
  lp = aPivot + petRotZ(lp - aPivot, -sin(ph * 1.5) * 0.65 * amp);
}
lp = petRotZ(lp, cos(ph * 1.5) * 0.14 * amp);
lp.y += hop;
`,
  waddle: /* glsl */ `
float ph = iAnim.x, amp = iAnim.y;
if (part > 0.5 && part < 1.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(ph * 2.0) * 0.12 * amp + sin(uPetTime * 2.5) * 0.05);
} else if (part > 1.5 && part < 2.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(uPetTime * 3.5 + ph) * 0.10 * (0.4 + amp));
} else if (part > 4.5 && part < 6.5) {
  float side = part < 5.5 ? 1.0 : -1.0;
  lp = aPivot + petRotZ(lp - aPivot, sin(ph) * 0.55 * amp * side);
}
lp = petRotX(lp, sin(ph) * 0.16 * amp);
`,
  float: /* glsl */ `
float bob = iAnim.w;
if (part > 1.5 && part < 2.5) {
  lp = aPivot + petRotY(lp - aPivot, sin(uPetTime * 11.0 + iPos.x) * 0.42 * w);
}
lp = petRotY(lp, uPetTime * 2.0 + iRot.w * 6.283);
lp.y += bob;
`,
  bowl: /* glsl */ `
float bob = iAnim.w;
lp = petRotX(lp, sin(uPetTime * 1.8 + iRot.w * 6.283) * 0.06);
lp = petRotZ(lp, cos(uPetTime * 1.5 + iRot.w * 6.283) * 0.05);
lp.y += bob;
`,
  fly: /* glsl */ `
float ph = iAnim.x, amp = iAnim.y, bob = iAnim.w;
if (part > 2.5 && part < 4.5) {
  float side = part < 3.5 ? -1.0 : 1.0;
  float flap = sin(ph) * (0.55 + 0.25 * amp) + 0.12;
  lp = aPivot + petRotX(lp - aPivot, -side * flap * w);
} else if (part > 1.5 && part < 2.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(ph * 0.5) * 0.10);
}
lp.y += bob;
`,
  prance: /* glsl */ `
float ph = iAnim.x, amp = iAnim.y, hop = iAnim.z;
if (part > 0.5 && part < 1.5) {
  lp = aPivot + petRotZ(lp - aPivot, sin(ph) * 0.10 * amp + sin(uPetTime * 2.6) * 0.05);
} else if (part > 1.5 && part < 2.5) {
  lp = aPivot + petRotY(lp - aPivot, sin(uPetTime * 6.0) * 0.20 * w);
} else if (part > 2.5 && part < 6.5) {
  float diag = (part < 3.5 || part > 5.5) ? 1.0 : -1.0;
  lp = aPivot + petRotZ(lp - aPivot, sin(ph) * 0.70 * amp * diag);
}
lp.y += hop;
`,
};

function makePetMaterial(gaitKey, translucent = false) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: translucent ? 0.18 : 0.82,
    metalness: translucent ? 0.08 : 0.04,
    side: gaitKey === 'fly' || translucent ? THREE.DoubleSide : THREE.FrontSide,
    ...(translucent ? { transparent: true, opacity: 0.42, depthWrite: false } : null),
  });
  const bodyCode = GAIT_SHADER[gaitKey] || GAIT_SHADER.trot;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPetTime = petTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 lp = transformed;
  float part = aRig.x;
  float w = aRig.y;
  ${bodyCode}
  lp *= iPos.w;
  lp = petRotY(lp, iRot.x);
  transformed = lp + iPos.xyz;
}`);
  };
  mat.customProgramCacheKey = () => `unr-pet-${gaitKey}${translucent ? '-glass' : ''}`;
  patchCharacterNightMaterial(mat);
  return mat;
}

function makeInstancedLayer(parent, name, baseGeo, gaitKey, translucent = false) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = baseGeo.index;
  for (const k of Object.keys(baseGeo.attributes)) g.setAttribute(k, baseGeo.attributes[k]);
  const mk = (n) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * n), n);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  };
  const iPos = mk(4);
  const iRot = mk(4);
  const iAnim = mk(4);
  g.setAttribute('iPos', iPos);
  g.setAttribute('iRot', iRot);
  g.setAttribute('iAnim', iAnim);
  g.instanceCount = 0;

  const mat = makePetMaterial(gaitKey, translucent);
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = !translucent;
  mesh.visible = false;
  if (translucent) mesh.renderOrder = 4;
  parent.add(mesh);

  let count = 0;
  return {
    mesh,
    begin() { count = 0; },
    put(x, y, z, scale, heading, seed, phase, amp, hop, bob) {
      if (count >= MAX_INSTANCES) return;
      const o = count * 4;
      iPos.array[o] = x; iPos.array[o + 1] = y; iPos.array[o + 2] = z; iPos.array[o + 3] = scale;
      iRot.array[o] = heading; iRot.array[o + 1] = 0; iRot.array[o + 2] = 0; iRot.array[o + 3] = seed;
      iAnim.array[o] = phase; iAnim.array[o + 1] = amp; iAnim.array[o + 2] = hop; iAnim.array[o + 3] = bob;
      count++;
    },
    end() {
      g.instanceCount = count;
      mesh.visible = count > 0;
      if (count > 0) {
        iPos.needsUpdate = true;
        iRot.needsUpdate = true;
        iAnim.needsUpdate = true;
      }
      return count;
    },
    dispose() {
      parent.remove(mesh);
      g.dispose();
      baseGeo.dispose();
      mat.dispose();
    },
  };
}

/** Create pooled level-up golden-blue ring + 6 rising star gems (zero per-frame allocations). */
function createLevelUpFx(parent) {
  const group = new THREE.Group();
  group.name = 'pet-levelup-fx';
  group.visible = false;

  const ringGeo = new THREE.RingGeometry(0.28, 0.44, 18);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xf2cf88,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.renderOrder = 6;
  group.add(ring);

  const starGeo = new THREE.OctahedronGeometry(0.065, 0);
  const starMat = new THREE.MeshBasicMaterial({
    color: 0x8fc2ff,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const stars = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(starGeo, starMat);
    m.renderOrder = 6;
    group.add(m);
    stars.push(m);
  }
  parent.add(group);

  return {
    update(x, y, z, fxT, reducedMotion) {
      if (!(fxT > 0)) { group.visible = false; return; }
      group.visible = true;
      const p = 1 - Math.max(0, Math.min(1, fxT / LEVELUP_FX_SEC));
      const fade = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
      group.position.set(x, y + 0.06, z);
      const s = reducedMotion ? 1.2 : 0.7 + p * 1.9;
      ring.scale.set(s, 1, s);
      ringMat.opacity = 0.85 * fade;
      starMat.opacity = 0.95 * fade;
      for (let i = 0; i < stars.length; i++) {
        const a = (i / stars.length) * Math.PI * 2 + (reducedMotion ? 0 : p * 3.8);
        const r = 0.34 + p * 0.42;
        const h = reducedMotion ? 0.45 : 0.15 + p * 1.15 + Math.sin(p * 6 + i) * 0.08;
        stars[i].position.set(Math.cos(a) * r, h, Math.sin(a) * r);
        stars[i].rotation.y = a;
        stars[i].scale.setScalar(0.6 + fade * 0.6);
      }
    },
    dispose() {
      parent.remove(group);
      ringGeo.dispose();
      ringMat.dispose();
      starGeo.dispose();
      starMat.dispose();
    },
  };
}

/**
 * Create the 3D companion pet renderer attached to `engine`.
 * Reads local + remote pet descriptors passed via `sync({ local, remotes })` and advances every frame in `update(dt)`.
 */
export function createPetRenderer(engine, { reducedMotion = () => false, isLocalFlying = null } = {}) {
  const scene = engine?.scene || engine?.ctx?.scene || null;
  if (!scene) {
    return {
      sync() {}, triggerFx() {}, update() {}, getTags: () => [], getState: () => ({ drawn: 0, local: null }), dispose() {},
    };
  }

  const root = new THREE.Group();
  root.name = 'pets-root';
  scene.add(root);

  let cap = CAP_BY_QUALITY[engine?.ctx?.quality] || 12;
  const onQuality = (e) => { cap = CAP_BY_QUALITY[e?.detail?.quality ?? engine?.ctx?.quality] || 12; };
  engine?.events?.addEventListener?.('quality', onQuality);

  // Lazily created per-species instanced layers
  const layers = new Map(); // species -> { body, bowl, labelY, gait }
  function getLayer(species) {
    let L = layers.get(species);
    if (L) return L;
    const built = buildPetGeo(species);
    const gaitMap = { 'wolf-pup': 'trot', 'jackrabbit': 'hop', 'sage-grouse': 'waddle', 'tahoe-trout': 'float', 'raven': 'fly', 'bighorn-lamb': 'prance' };
    const gait = gaitMap[species] || 'trot';
    const body = makeInstancedLayer(root, `pet:${species}`, built.body, gait, false);
    const bowl = built.bowl ? makeInstancedLayer(root, `pet:${species}:bowl`, built.bowl, 'bowl', true) : null;
    L = { body, bowl, labelY: built.labelY, gait };
    layers.set(species, L);
    return L;
  }

  const fxPool = [createLevelUpFx(root), createLevelUpFx(root)];

  let localSpec = null;     // { species, name, level } | null
  let localFollow = null;   // follower state
  const remoteSpecs = new Map();   // connId -> { id, species, name, level, blocked }
  const remoteFollows = new Map(); // connId -> follower state

  const tags = [];
  const ranked = [];
  let drawn = 0;
  let disposed = false;

  const env = {
    heightAt(x, z) {
      try {
        const w = engine?.world;
        if (typeof w?.heightAt === 'function') return w.heightAt(x, z);
        if (typeof engine?.ctx?.heightAt === 'function') return engine.ctx.heightAt(x, z);
      } catch {}
      return Number(engine?.player?.y) || 0;
    },
    solid(x, z) {
      try { return Boolean(engine?.world?.solid?.(x, z)); } catch { return false; }
    },
    waterAt(x, z) {
      try { return Boolean(engine?.world?.waterAt?.(x, z)); } catch { return false; }
    },
  };

  function readLocalOwner() {
    const p = engine?.ctx?.getPlayer?.() || engine?.player || null;
    if (!p) return null;
    return {
      x: Number(p.x) || 0,
      y: Number(p.y) || 0,
      z: Number(p.z) || 0,
      heading: Number(p.heading) || 0,
      speed: Number(p.speed) || 0,
      grounded: p.grounded !== false,
      flying: p.mode === 'broom' || Boolean(isLocalFlying ? isLocalFlying() : engine?.api?.fly?.flying),
    };
  }

  function sync({ local, remotes } = {}) {
    if (disposed) return;
    if (local !== undefined) {
      if (!local || !local.species) {
        localSpec = null;
        localFollow = null;
      } else {
        const changed = !localSpec || localSpec.species !== local.species;
        localSpec = { species: local.species, name: local.name || '', level: Number(local.level) || 1 };
        if (changed || !localFollow) {
          localFollow = createPetFollower(local.species, readLocalOwner() || { x: 0, y: 0, z: 0, heading: 0 });
        }
      }
    }
    if (remotes instanceof Map) {
      for (const id of [...remoteSpecs.keys()]) {
        if (!remotes.has(id)) {
          remoteSpecs.delete(id);
          remoteFollows.delete(id);
        }
      }
      for (const [id, r] of remotes) {
        if (!r || !r.species) {
          remoteSpecs.delete(id);
          remoteFollows.delete(id);
          continue;
        }
        const prev = remoteSpecs.get(id);
        const spec = { id, species: r.species, name: r.name || '', level: Number(r.level) || 1, blocked: Boolean(r.blocked) };
        remoteSpecs.set(id, spec);
        if (!prev || prev.species !== spec.species) {
          const rp = engine?.net?.players?.get?.(id);
          remoteFollows.set(id, createPetFollower(spec.species, rp || { x: 0, y: 0, z: 0, heading: 0 }));
        }
      }
    }
  }

  function triggerFx(target = 'local') {
    if (disposed) return;
    if (target === 'local') {
      if (localFollow) triggerLevelUpFx(localFollow);
    } else {
      const rf = remoteFollows.get(target);
      if (rf) triggerLevelUpFx(rf);
    }
  }

  function update(dt) {
    if (disposed) return;
    const hdt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    petTime.value = (petTime.value + hdt) % 6283.185;

    for (const L of layers.values()) {
      L.body.begin();
      L.bowl?.begin();
    }
    tags.length = 0;
    ranked.length = 0;
    drawn = 0;

    const cam = engine?.camera || engine?.ctx?.camera || null;
    const cx = cam?.position?.x ?? 0;
    const cz = cam?.position?.z ?? 0;
    const hiddenRemotes = Boolean(engine?.net?.remotesHidden);

    // 1. Local player's pet (always drawn first)
    const me = readLocalOwner();
    if (localSpec && localFollow && me) {
      stepPetFollower(localFollow, hdt, me, env);
      const L = getLayer(localSpec.species);
      L.body.put(localFollow.x, localFollow.y, localFollow.z, 1, localFollow.heading, 0.13, localFollow.phase, localFollow.amp, localFollow.hop, localFollow.bob);
      L.bowl?.put(localFollow.x, localFollow.y, localFollow.z, 1, localFollow.heading, 0.13, localFollow.phase, localFollow.amp, localFollow.hop, localFollow.bob);
      drawn++;
      tags.push({
        x: localFollow.x,
        y: localFollow.y + localFollow.hop + localFollow.bob + L.labelY,
        z: localFollow.z,
        text: `Lv ${localSpec.level} ${localSpec.name}`,
        own: true,
        d2: 0,
      });
    }

    // 2. Remote players' pets (only while remote player is live & visible in link.players)
    const players = !hiddenRemotes ? engine?.net?.players : null;
    if (players && remoteSpecs.size > 0) {
      for (const [id, spec] of remoteSpecs) {
        const rp = players.get(id);
        if (!rp || !rp.hasPos || !rp.dispInit) continue;
        const dx = rp.x - cx;
        const dz = rp.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 > CULL_DIST2) continue;
        ranked.push({ id, spec, rp, d2 });
      }
      ranked.sort((a, b) => a.d2 - b.d2);
      const limit = Math.max(0, cap - drawn);
      for (let i = 0; i < ranked.length && i < limit; i++) {
        const { id, spec, rp, d2 } = ranked[i];
        let rf = remoteFollows.get(id);
        if (!rf || rf.species !== spec.species) {
          rf = createPetFollower(spec.species, rp);
          remoteFollows.set(id, rf);
        }
        stepPetFollower(rf, hdt, {
          x: rp.x, y: rp.y, z: rp.z,
          heading: rp.heading, speed: rp.speed,
          grounded: rp.grounded, flying: rp.mode === 'broom' || (!rp.grounded && rp.speed > 8.5),
        }, env);
        const L = getLayer(spec.species);
        const seed = ((id * 37) % 100) / 100;
        L.body.put(rf.x, rf.y, rf.z, 1, rf.heading, seed, rf.phase, rf.amp, rf.hop, rf.bob);
        L.bowl?.put(rf.x, rf.y, rf.z, 1, rf.heading, seed, rf.phase, rf.amp, rf.hop, rf.bob);
        drawn++;
        if (d2 <= TAG_DIST2) {
          tags.push({
            x: rf.x,
            y: rf.y + rf.hop + rf.bob + L.labelY,
            z: rf.z,
            text: `Lv ${spec.level} ${spec.name}`,
            own: false,
            d2,
          });
        }
      }
    }

    for (const L of layers.values()) {
      L.body.end();
      L.bowl?.end();
    }

    // 3. Level-up VFX pool (local + first active remote fx)
    const rm = Boolean(reducedMotion());
    let fxIdx = 0;
    if (localFollow && localFollow.fxT > 0 && fxIdx < fxPool.length) {
      fxPool[fxIdx++].update(localFollow.x, localFollow.y, localFollow.z, localFollow.fxT, rm);
    }
    for (const rf of remoteFollows.values()) {
      if (fxIdx >= fxPool.length) break;
      if (rf.fxT > 0) fxPool[fxIdx++].update(rf.x, rf.y, rf.z, rf.fxT, rm);
    }
    while (fxIdx < fxPool.length) fxPool[fxIdx++].update(0, 0, 0, 0, rm);
  }

  return {
    sync,
    triggerFx,
    update,
    getTags: () => tags,
    getState: () => ({
      drawn,
      local: localFollow ? { species: localFollow.species, x: localFollow.x, y: localFollow.y, z: localFollow.z, fxT: localFollow.fxT } : null,
      remotes: [...remoteFollows.entries()].map(([id, f]) => ({ id, species: f.species, x: f.x, y: f.y, z: f.z })),
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      engine?.events?.removeEventListener?.('quality', onQuality);
      for (const L of layers.values()) {
        L.body.dispose();
        L.bowl?.dispose();
      }
      layers.clear();
      for (const fx of fxPool) fx.dispose();
      scene.remove(root);
      remoteSpecs.clear();
      remoteFollows.clear();
      localSpec = null;
      localFollow = null;
      tags.length = 0;
    },
  };
}

export { PET_PART };
