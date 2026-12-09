// The Quad market static scenery builder: reads shared/quad-hub.js and merges everything into four draw calls.
//   hub_matte  painted stalls, tent, arches, board, props, and standing-place shadow discs (night light baked per vertex)
//   hub_glow   lantern panes, bulbs, tent crystal ball and stars (emissive twinkle, zero real lights)
//   hub_signs  every stall, back, arch, and board sign from one shared canvas atlas
//   hub_pools  warm additive light pools on the ground under the lanterns at night
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HUB_NORTH_EDGE, HUB_PROPS, quadPeople, quadStalls, quadStrings } from '../../shared/quad-hub.js';
import { Collector, bakeNightLight, makeSignAtlas, poolGeometry, rng } from './kit/collector.js';
import { buildStall, buildTent } from './kit/stalls.js';
import { buildLightString, buildProp, buildStandingDiscs } from './kit/props.js';

const POOL_GAIN = Object.freeze({ low: 0.36, medium: 0.6, high: 1.0 });

function poolGainFor(quality) {
  return POOL_GAIN[quality] ?? 1.0;
}

function triCount(geo) {
  const pos = geo.getAttribute('position');
  return pos ? Math.round(pos.count / 3) : 0;
}

/**
 * Build the Quad market scenery from shared/quad-hub.js.
 * @param {object} frame  quadFrame(ring) from shared/quad-hub.js
 * @param {(x: number, z: number) => number} heightAt  ground elevation in world metres
 * @param {{ quality?: 'low'|'medium'|'high', winter?: boolean, profErrands?: boolean }} [opts]
 *   profErrands: the five professors stand at their campus buildings (src/errands), so both FACULTY stalls, their
 *   signs and colliders, their bulb strings, and their standing discs are left out; HUB_FREE_SPOTS stays walkable.
 */
export function buildHub(frame, heightAt = () => 0, { quality = 'high', winter = true, profErrands = false } = {}) {
  const c = new Collector(frame, heightAt, { quality, winter });
  const rand = rng(0x51ad + 7919);
  const stalls = quadStalls({ profErrands });
  const people = quadPeople({ profErrands });
  const strings = quadStrings({ profErrands });

  for (const s of stalls) {
    c.at(s.lx, s.lz, s.faceDeg);
    if (s.kind === 'tent') buildTent(c, s, rand);
    else buildStall(c, s, rand);
  }
  for (const p of HUB_PROPS) {
    c.at(p.lx, p.lz, p.faceDeg || 0);
    buildProp(c, p, rand);
  }
  for (const st of strings) {
    buildLightString(c, st, rand);
  }
  buildStandingDiscs(c, people, stalls);

  const uniforms = { uHubTime: { value: 0 }, uHubNight: { value: 0 } };
  const matteGeo = mergeGeometries(c.matte, false);
  const glowGeo = mergeGeometries(c.glow, false);
  for (const g of c.matte) g.dispose();
  for (const g of c.glow) g.dispose();
  bakeNightLight(matteGeo, c.lamps);

  const matteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88, metalness: 0.02 });
  matteMat.onBeforeCompile = (sh) => {
    sh.uniforms.uHubNight = uniforms.uHubNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHubLit;\nvarying float vHubLit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHubLit = aHubLit;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHubLit;\nuniform float uHubNight;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.74, 0.46) * vHubLit * 0.95 * smoothstep(0.05, 0.6, uHubNight);',
      );
  };
  matteMat.customProgramCacheKey = () => 'hub_matte_v1';

  const glowMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.35, metalness: 0.0 });
  glowMat.onBeforeCompile = (sh) => {
    sh.uniforms.uHubNight = uniforms.uHubNight;
    sh.uniforms.uHubTime = uniforms.uHubTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHubPhase;\nvarying float vHubPhase;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHubPhase = aHubPhase;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHubPhase;\nuniform float uHubNight;\nuniform float uHubTime;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n{ float tw = 0.82 + 0.18 * sin(uHubTime * (1.6 + vHubPhase * 1.4) + vHubPhase * 6.28318);\n  totalEmissiveRadiance += diffuseColor.rgb * mix(0.35, 2.3, smoothstep(0.05, 0.55, uHubNight)) * tw; }',
      );
  };
  glowMat.customProgramCacheKey = () => 'hub_glow_v1';

  const atlas = makeSignAtlas(c.signs);
  const signGeo = new THREE.BufferGeometry();
  const uv = [];
  for (let i = 0; i < c.signUv.length; i += 3) {
    const r = atlas.rect.get(c.signUv[i]);
    uv.push(r[0] + c.signUv[i + 1] * r[2], r[1] + c.signUv[i + 2] * r[3]);
  }
  signGeo.setAttribute('position', new THREE.Float32BufferAttribute(c.signPos, 3));
  signGeo.setAttribute('normal', new THREE.Float32BufferAttribute(c.signNrm, 3));
  signGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const signMat = new THREE.MeshStandardMaterial({
    map: atlas.tex,
    roughness: 0.9,
    metalness: 0,
    emissive: 0xffffff,
    emissiveMap: atlas.tex,
    emissiveIntensity: 0,
  });

  const poolGeo = poolGeometry(c.pools, frame, heightAt, HUB_NORTH_EDGE, { low: c.low });
  const poolMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    opacity: 0,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const root = new THREE.Group();
  root.name = 'quadhub:root';
  const matte = new THREE.Mesh(matteGeo, matteMat);
  matte.name = 'hub_matte';
  matte.receiveShadow = true;
  const glow = new THREE.Mesh(glowGeo, glowMat);
  glow.name = 'hub_glow';
  const signs = new THREE.Mesh(signGeo, signMat);
  signs.name = 'hub_signs';
  const pools = new THREE.Mesh(poolGeo, poolMat);
  pools.name = 'hub_pools';
  pools.renderOrder = 2;
  pools.visible = false;
  root.add(matte, glow, signs, pools);

  let poolGain = 1.0;
  let lastNight = 0;
  let disposed = false;

  const matteTris = triCount(matteGeo);
  const glowTris = triCount(glowGeo);
  const signTris = triCount(signGeo);
  const poolTris = triCount(poolGeo);
  const stats = {
    draws: 4,
    drawCalls: 4,
    triangles: matteTris + glowTris + signTris + poolTris,
    matte: matteTris,
    glow: glowTris,
    signs: signTris,
    pools: poolTris,
    lamps: c.lamps.length,
    pointLights: 0,
    quality,
    winter: !!winter,
    profErrands: !!profErrands,
    poolStrength: poolGainFor(quality),
  };

  const syncPools = () => {
    poolMat.opacity = poolGain * Math.min(1, Math.max(0, (lastNight - 0.1) / 0.5));
    pools.visible = poolMat.opacity > 0.01;
  };

  const applyQuality = (q) => {
    matte.castShadow = q !== 'low';
    poolGain = poolGainFor(q);
    stats.quality = q;
    stats.poolStrength = poolGain;
    syncPools();
  };
  applyQuality(quality);

  return {
    root,
    colliders: c.colliders,
    stats,
    applyQuality,
    update(timeSeconds, night0to1) {
      const t = Number(timeSeconds) || 0;
      const night = Math.min(1, Math.max(0, Number(night0to1) || 0));
      lastNight = night;
      uniforms.uHubTime.value = t;
      uniforms.uHubNight.value = night;
      signMat.emissiveIntensity = 0.5 * Math.min(1, Math.max(0, (night - 0.05) / 0.5));
      syncPools();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.parent?.remove(root);
      for (const g of [matteGeo, glowGeo, signGeo, poolGeo]) g.dispose();
      for (const m of [matteMat, glowMat, signMat, poolMat]) m.dispose();
      atlas.tex?.dispose();
    },
  };
}
