// Direction-tuned atmosphere for the Realm style proof:
// Warm early-2000s sunlight, painterly sky gradients, atmospheric depth haze,
// and glowing dusk illumination (windows + lanterns) tailored to Directions A, B, and C.

import * as THREE from 'three';
import { createSkyDome } from '../atmosphere/sky.js';
import { computeSolarPosition, RENO_LAT, RENO_LON } from '../atmosphere/solar.js';

const PRESETS = {
  a: {
    day: {
      zenith: 0x3b6ca3,
      midSky: 0x86abcc,
      horizon: 0xdfd3b4,
      ground: 0x9c8964,
      sunGlow: 0xffe2a6,
      antiSolar: 0xd6c7a8,
      cloudLit: 0xfff3dc,
      cloudShade: 0x9fa3a8,
      sunColor: 0xffe2ae,
      sunInt: 2.65,
      hemiSky: 0xd6e6f5,
      hemiGround: 0xa38d64,
      hemiInt: 1.24,
      fillColor: 0xb6cce0,
      fillInt: 0.50,
      fogDensity: 0.00068,
      exposure: 1.07,
      sunGlowStr: 0.65,
      alpenglowStr: 0.14,
      stars: 0.0,
      moonVis: 0.0,
    },
    dusk: {
      zenith: 0x161f47,
      midSky: 0x5c3e68,
      horizon: 0xdc7648,
      ground: 0x452d26,
      sunGlow: 0xff8c3e,
      antiSolar: 0x9e5c78,
      cloudLit: 0xffa666,
      cloudShade: 0x3d2e52,
      sunColor: 0xff8244,
      sunInt: 1.05,
      hemiSky: 0x876fa6,
      hemiGround: 0x54382c,
      hemiInt: 0.92,
      fillColor: 0x8c70a8,
      fillInt: 0.28,
      fogDensity: 0.00105,
      exposure: 1.12,
      sunGlowStr: 1.35,
      alpenglowStr: 0.82,
      stars: 0.42,
      moonVis: 0.65,
    },
  },
  b: {
    day: {
      zenith: 0x1e5eb5,
      midSky: 0x6ea6dc,
      horizon: 0xe6dcc4,
      ground: 0xa48b66,
      sunGlow: 0xffebc0,
      antiSolar: 0xd8d3c8,
      cloudLit: 0xfff8eb,
      cloudShade: 0x92a4bd,
      sunColor: 0xffe8be,
      sunInt: 2.75,
      hemiSky: 0xbdd9f8,
      hemiGround: 0x917456,
      hemiInt: 0.94,
      fillColor: 0x8ab0dc,
      fillInt: 0.24,
      fogDensity: 0.00038,
      exposure: 1.03,
      sunGlowStr: 0.52,
      alpenglowStr: 0.08,
      stars: 0.0,
      moonVis: 0.0,
    },
    dusk: {
      zenith: 0x14265c,
      midSky: 0x4b478c,
      horizon: 0xeb8a5a,
      ground: 0x4e3936,
      sunGlow: 0xff9d4a,
      antiSolar: 0xc27aa4,
      cloudLit: 0xffb87e,
      cloudShade: 0x474175,
      sunColor: 0xff9254,
      sunInt: 1.10,
      hemiSky: 0x8b86bf,
      hemiGround: 0x594238,
      hemiInt: 0.96,
      fillColor: 0x9685bf,
      fillInt: 0.26,
      fogDensity: 0.00072,
      exposure: 1.12,
      sunGlowStr: 1.28,
      alpenglowStr: 0.78,
      stars: 0.35,
      moonVis: 0.58,
    },
  },
  c: {
    day: {
      zenith: 0x225a9e,
      midSky: 0x739ec9,
      horizon: 0xe9cfa6,
      ground: 0xa1835c,
      sunGlow: 0xffd58e,
      antiSolar: 0xd8c1ac,
      cloudLit: 0xfff1d6,
      cloudShade: 0x8e95ad,
      sunColor: 0xffd796,
      sunInt: 2.75,
      hemiSky: 0xd2e2f7,
      hemiGround: 0xa0825d,
      hemiInt: 1.14,
      fillColor: 0xb0c4dc,
      fillInt: 0.44,
      fogDensity: 0.00052,
      exposure: 1.07,
      sunGlowStr: 0.76,
      alpenglowStr: 0.22,
      stars: 0.0,
      moonVis: 0.0,
    },
    dusk: {
      zenith: 0x12224d,
      midSky: 0x463d78,
      horizon: 0xe8834a,
      ground: 0x4d3428,
      sunGlow: 0xff9a44,
      antiSolar: 0xb87596,
      cloudLit: 0xffb470,
      cloudShade: 0x433b68,
      sunColor: 0xff8d48,
      sunInt: 1.08,
      hemiSky: 0x857cb5,
      hemiGround: 0x593d2d,
      hemiInt: 0.94,
      fillColor: 0x8c82b8,
      fillInt: 0.28,
      fogDensity: 0.00090,
      exposure: 1.13,
      sunGlowStr: 1.40,
      alpenglowStr: 0.88,
      stars: 0.45,
      moonVis: 0.68,
    },
  },
};

function lerpColorHex(out, hexA, hexB, t) {
  const a = new THREE.Color(hexA);
  const b = new THREE.Color(hexB);
  return out.copy(a).lerp(b, t);
}

export function createRealmAtmosphere(ctx, dir) {
  const { scene, renderer } = ctx;
  const preset = PRESETS[dir] || PRESETS.b;

  if (renderer) {
    renderer.toneMapping = THREE.AgXToneMapping !== undefined ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  const sky = createSkyDome();
  scene.add(sky.mesh);

  const fog = new THREE.FogExp2(preset.day.horizon, preset.day.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(preset.day.horizon);

  const shadowSize = ctx.quality === 'low' ? 1024 : 2048;
  const shadowHalf = ctx.quality === 'low' ? 95 : 150;
  const sun = new THREE.DirectionalLight(preset.day.sunColor, preset.day.sunInt);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.left = -shadowHalf;
  sun.shadow.camera.right = shadowHalf;
  sun.shadow.camera.top = shadowHalf;
  sun.shadow.camera.bottom = -shadowHalf;
  sun.shadow.camera.near = 40;
  sun.shadow.camera.far = 1600;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(preset.day.hemiSky, preset.day.hemiGround, preset.day.hemiInt);
  scene.add(hemi);

  const fill = new THREE.DirectionalLight(preset.day.fillColor, preset.day.fillInt);
  fill.castShadow = false;
  scene.add(fill);
  scene.add(fill.target);

  let hours = 15.0;
  const solar = {
    sunDir: new THREE.Vector3(0.45, 0.42, 0.78).normalize(),
    moonDir: new THREE.Vector3(-0.4, 0.5, -0.7).normalize(),
    elevationDeg: 24,
  };

  function update(dt, focus, emissiveMaterials = [], lanternHaloMat = null) {
    const f = focus || new THREE.Vector3(140, 20, 507);
    const lat = ctx.world?.meta?.origin?.lat || RENO_LAT;
    const lon = ctx.world?.meta?.origin?.lon || RENO_LON;
    // Use an October autumn reference date so 15:00 is golden clear afternoon & ~17:00 is dramatic dusk!
    const refDate = new Date(Date.UTC(2026, 9, 18, 22, 0, 0));
    computeSolarPosition(refDate, hours, lat, lon, solar);

    // Compute smooth dusk factor (0 at afternoon >= 15.3, 1 at dusk ~ 17.0+)
    const duskT = THREE.MathUtils.smoothstep(hours, 15.6, 17.05);
    const A = preset.day;
    const B = preset.dusk;
    const L = (k) => A[k] + (B[k] - A[k]) * duskT;

    const u = sky.uniforms;
    lerpColorHex(u.uZenithColor.value, A.zenith, B.zenith, duskT);
    lerpColorHex(u.uMidSkyColor.value, A.midSky, B.midSky, duskT);
    lerpColorHex(u.uHorizonColor.value, A.horizon, B.horizon, duskT);
    lerpColorHex(u.uGroundColor.value, A.ground, B.ground, duskT);
    lerpColorHex(u.uSunGlowColor.value, A.sunGlow, B.sunGlow, duskT);
    lerpColorHex(u.uAntiSolarColor.value, A.antiSolar, B.antiSolar, duskT);
    lerpColorHex(u.uCloudLitColor.value, A.cloudLit, B.cloudLit, duskT);
    lerpColorHex(u.uCloudShadeColor.value, A.cloudShade, B.cloudShade, duskT);

    // Frame sun cleanly across the Quad so south/west facades & roofs cast rich raking shadows!
    const sDir = solar.sunDir.clone();
    if (duskT < 0.5) {
      // Clear afternoon: raking warm light from SW-W so Morrill Hall, Mackay Mines & flank paths have sculptural relief
      sDir.set(-0.62, 0.44, 0.65).normalize();
    } else {
      // Dusk: low glowing western sun skimming across the Quad rooftops
      sDir.set(-0.84, 0.16, 0.52).normalize();
    }
    u.uSunDir.value.copy(sDir);
    u.uMoonDir.value.set(0.55, 0.48, -0.68).normalize();
    u.uSunGlowStrength.value = L('sunGlowStr');
    u.uAlpenglowStrength.value = L('alpenglowStr');
    u.uStarIntensity.value = L('stars');
    u.uMoonIntensity.value = L('moonVis');
    u.uMoonPhase.value = 0.32;
    u.uCloudCover.value = dir === 'a' ? 0.24 : dir === 'c' ? 0.28 : 0.18;
    u.uFogWash.value = dir === 'a' ? 0.12 : 0.05;
    u.uTime.value += dt || 0;

    fog.color.copy(u.uHorizonColor.value);
    fog.density = L('fogDensity');
    scene.background.copy(u.uHorizonColor.value);

    lerpColorHex(sun.color, A.sunColor, B.sunColor, duskT);
    sun.intensity = L('sunInt');
    const lightDir = sDir.clone();
    if (lightDir.y < 0.20) { lightDir.y = 0.20; lightDir.normalize(); }
    sun.target.position.copy(f);
    sun.position.copy(f).addScaledVector(lightDir, 620);
    sun.target.updateMatrixWorld();

    lerpColorHex(hemi.color, A.hemiSky, B.hemiSky, duskT);
    lerpColorHex(hemi.groundColor, A.hemiGround, B.hemiGround, duskT);
    hemi.intensity = L('hemiInt');

    lerpColorHex(fill.color, A.fillColor, B.fillColor, duskT);
    fill.intensity = L('fillInt');
    fill.target.position.copy(f);
    fill.position.copy(f).add(new THREE.Vector3(-lightDir.x * 120, 65, -lightDir.z * 120));
    fill.target.updateMatrixWorld();

    if (renderer) renderer.toneMappingExposure = L('exposure');

    // Warm glowing windows & lantern halos bloom warmly as dusk arrives!
    const winGlow = duskT * 1.45;
    for (const m of emissiveMaterials) {
      m.emissiveIntensity = winGlow;
    }
    if (lanternHaloMat) {
      lanternHaloMat.opacity = 0.10 + duskT * 0.82;
      lanternHaloMat.size = 3.2 + duskT * 4.4;
    }
  }

  return {
    sun,
    setTime(h) { hours = h; },
    getTime() { return hours; },
    update,
  };
}
