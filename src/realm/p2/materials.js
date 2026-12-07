// Unified WebGL 2 sampler2DArray PBR material for all Direction C buildings,
// landmarks, and architectural props. Shares Milestone 2's NIGHT, HOUR, and
// LAMPLIGHT uniforms so windows obey the real dorm/academic clock schedule,
// lower walls catch warm ground lamp pools, and rain adds damp surface sheen.
//
// Surface relief upgrade (lane K): samples paired tangent-space normal,
// per-texel roughness, and cavity-AO from `archArray.userData.detailArray`
// with screen-space cotangent normal perturbation, distance/grazing anti-shimmer
// attenuation + roughness broadening, and palette-centered multi-scale world
// weathering (broad patina, vertical rain streaks, damp base, sun-bleached top).

import * as THREE from 'three';
import { NIGHT, HOUR, LAMPLIGHT } from '../../world/night.js';

// Shared rain wetness uniform driven by createRealmAtmosphereP2 (0 = dry, 1 = soaked)
export const REALM_WET = { value: 0 };

// Per-vertex material finish modes encoded in aMat.w
export const MODE = {
  MATTE: 0,   // Stone, brick, plaster, slate, wood (per-texel roughness ~0.58-0.96, metalness ~0.03)
  METAL: 1,   // Oxidized copper, bronze, iron (per-texel roughness ~0.30-0.66, metalness ~0.24-0.42)
  GLASS: 2,   // Reflective mullioned glazing (glass ~0.18, mullions ~0.56)
  GLOW: 3,    // Lantern glass, beacons, stadium lights/scoreboard (emissive at dusk/night)
  SOLID: 4,   // Untextured vertex-colored trim, stadium turf/lines, heraldic cloth
};

// 1x1x1 neutral fallback detail texture (flat normal, 0.88 roughness, 1.0 AO) if caller supplies a bare archArray
let _fallbackDetail = null;
function getFallbackDetail() {
  if (!_fallbackDetail) {
    _fallbackDetail = new THREE.DataArrayTexture(new Uint8Array([128, 128, 224, 255]), 1, 1, 1);
    _fallbackDetail.format = THREE.RGBAFormat;
    _fallbackDetail.type = THREE.UnsignedByteType;
    _fallbackDetail.colorSpace = THREE.NoColorSpace;
    _fallbackDetail.needsUpdate = true;
  }
  return _fallbackDetail;
}

/**
 * Create the single shared Realm architectural material.
 * All 21 landmarks, all 155 campus buildings, all 3,517 context buildings, and
 * campus props draw with this ONE shader & material (minimising draw calls).
 */
export function createRealmArchMaterial(archArray) {
  const detailArray = archArray?.userData?.detailArray || null;
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.03,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRealmTex = { value: archArray };
    shader.uniforms.uRealmDetail = { value: detailArray || getFallbackDetail() };
    shader.uniforms.uHasDetail = { value: detailArray ? 1.0 : 0.0 };
    shader.uniforms.uNight = NIGHT;
    shader.uniforms.uHour = HOUR;
    shader.uniforms.uLampMap = LAMPLIGHT.map;
    shader.uniforms.uLampRect = LAMPLIGHT.rect;
    shader.uniforms.uWet = REALM_WET;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aMat;
varying vec4 vMat;
varying vec2 vArchUv;
varying vec3 vArchWP;
varying vec3 vArchWN;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
vMat = aMat;
vArchUv = uv;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vArchWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
vArchWN = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform mediump sampler2DArray uRealmTex;
uniform mediump sampler2DArray uRealmDetail;
uniform float uHasDetail;
uniform float uNight;
uniform float uHour;
uniform sampler2D uLampMap;
uniform vec4 uLampRect;
uniform float uWet;
varying vec4 vMat;
varying vec2 vArchUv;
varying vec3 vArchWP;
varying vec3 vArchWN;

float rHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float rNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x),
    mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
vec3 rSrgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
// Exact Milestone 2 lit-window schedule by building class (0 other, 1 academic, 2 dorm, 3 apartments, 4 house)
// across 17, 19, 21, 23, 01, 03, 05, 07 Reno hours.
const float R_LIT[40] = float[40](
  0.34, 0.28, 0.20, 0.12, 0.08, 0.06, 0.08, 0.14,
  0.54, 0.46, 0.26, 0.09, 0.03, 0.02, 0.03, 0.12,
  0.66, 0.84, 0.88, 0.78, 0.56, 0.36, 0.28, 0.40,
  0.54, 0.68, 0.66, 0.56, 0.38, 0.22, 0.20, 0.32,
  0.46, 0.60, 0.54, 0.34, 0.14, 0.07, 0.11, 0.24
);
float rLitShare(float cls, float hour) {
  float hh = hour < 12.0 ? hour + 24.0 : hour;
  float t = clamp((hh - 17.0) * 0.5, 0.0, 7.0);
  int i0 = int(floor(t));
  int i1 = min(i0 + 1, 7);
  int c = clamp(int(cls + 0.5), 0, 4) * 8;
  return mix(R_LIT[c + i0], R_LIT[c + i1], fract(t));
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float rMode = floor(vMat.w + 0.5);
float rWinMask = 0.0;
float rLayer = clamp(floor(vMat.x + 0.5), 0.0, 9.0);
vec2 rTexUv = vec2(vArchUv.x, 1.0 - vArchUv.y);
// Screen-space derivatives computed in uniform control flow (zero quad artifacts at material seams!)
vec2 rDuvX = dFdx(rTexUv);
vec2 rDuvY = dFdy(rTexUv);
vec3 rDpX = dFdx(-vViewPosition);
vec3 rDpY = dFdy(-vViewPosition);
float rUvFoot = max(length(rDuvX), length(rDuvY));
// The elevation stagger below moves the sample with world height. On a level tread that adds nothing to the
// footprint; on a slope it does, so its screen-space rate is taken here, in uniform control flow like the rest.
vec2 rStagX = dFdx(vArchWP.y) * vec2(0.618, 0.382);
vec2 rStagY = dFdy(vArchWP.y) * vec2(0.618, 0.382);

vec2 rNormalXY = vec2(0.0);
float rTexRough = 0.88;
float rCavityAO = 1.0;
float rFlatCalm = 1.0;
// Quantize interpolated per-building seed to exact 1/256 grid (eliminates 1-ULP triangle drift & night window pixel speckle!)
float rBldSeed = floor(vMat.z * 256.0 + 0.5) * (1.0 / 256.0);
float rMacroBroad = rNoise(vArchWP.xz * 0.042 + vec2(vArchWP.y * 0.048, rBldSeed * 19.3));
float rMacroMid = rNoise(vArchWP.xz * 0.13 + vec2(vArchWP.y * 0.11, rBldSeed * 31.7));

if (rMode < 2.5) {
  bool rIsFlatStone = (rLayer < 0.5 && vArchWN.y > 0.65);
  bool rIsFlatWood = (rLayer > 5.5 && rLayer < 6.5 && vArchWN.y > 0.65);
  // Stagger horizontal stone treads and cedar bench tops smoothly by world elevation so stepped stadium rows never align in vertical columns.
  // Passing uniform-flow gradients to textureGrad keeps mip selection exact with zero edge-quad artifacts. Staggered
  // surfaces add the stagger's own rate (rStagX, rStagY), so a sloped stone or cedar face picks the mip of what it samples.
  bool rStagger = rIsFlatStone || rIsFlatWood;
  vec2 rSampleUv = rStagger ? (rTexUv + vArchWP.y * vec2(0.618, 0.382)) : rTexUv;
  vec2 rGradX = rStagger ? (rDuvX + rStagX) : rDuvX;
  vec2 rGradY = rStagger ? (rDuvY + rStagY) : rDuvY;

  vec4 rTex = textureGrad(uRealmTex, vec3(rSampleUv, rLayer), rGradX, rGradY);
  vec3 rAlbedo = rSrgbToLinear(rTex.rgb);
  rWinMask = rTex.a;

  if (uHasDetail > 0.5) {
    vec4 rDet = textureGrad(uRealmDetail, vec3(rSampleUv, rLayer), rGradX, rGradY);
    rNormalXY = rDet.rg * 2.0 - 1.0;
    rTexRough = rDet.b;
    rCavityAO = rDet.a;
  }

  // Calm contrast on upward-facing stone treads/aprons and cedar seating tops (e.g. Mackay Stadium bleachers)
  // while keeping full chiseled relief on vertical walls, piers, and colonnades.
  if (rIsFlatStone || rIsFlatWood) {
    vec3 rLayerMean = rSrgbToLinear(textureLod(uRealmTex, vec3(0.5, 0.5, rLayer), 9.0).rgb);
    float rCalmMix = rIsFlatStone ? 0.64 : 0.48;
    rAlbedo = mix(rAlbedo, rLayerMean, rCalmMix);
    rFlatCalm = rIsFlatStone ? 0.26 : 0.35;
    rCavityAO = mix(1.0, rCavityAO, rIsFlatStone ? 0.28 : 0.42);
  }

  // Slow multi-scale world weathering (>= 4 m wavelengths, zero shimmer, mean-neutral around Direction C palette!)
  float rAbsNy = abs(vArchWN.y);
  float rIsWall = 1.0 - smoothstep(0.32, 0.62, rAbsNy);
  float rIsRoof = smoothstep(0.25, 0.78, vArchWN.y);
  float rStreak = rNoise(vec2((vArchWP.x * 0.72 + vArchWP.z * 0.69) * 0.24 + rBldSeed * 13.1, vArchWP.y * 0.038));

  // Broad 24 m patina + 7.7 m masonry/roof patchiness + subtle vertical rain-runoff streaks on tall walls
  float rMacroVar = (rMacroBroad - 0.5) * 0.18 + (rMacroMid - 0.5) * 0.10 + (rStreak - 0.5) * 0.08 * rIsWall;
  // Non-repeating damp base on walls (modulates gently with world noise so base line undulates organically)
  float rBaseSpan = rLayer < 0.5 ? 1.25 : 0.78;
  float rDampMask = rIsWall * (1.0 - smoothstep(0.0, rBaseSpan + 0.40 * rMacroMid, max(0.0, vArchUv.y)));
  // Non-repeating sun-bleached upper stories & sunlit roof upper slopes (leaves eaves slightly deeper)
  float rSunWall = rIsWall * smoothstep(1.15, 3.9, vArchUv.y) * (0.65 + 0.35 * max(0.0, vArchWN.z * 0.75 - vArchWN.x * 0.45 + 0.5));
  float rRoofEave = rIsRoof * (1.0 - smoothstep(0.0, 0.55 + 0.25 * rMacroMid, max(0.0, vArchUv.y)));
  float rRoofSun = rIsRoof * smoothstep(0.55, 2.2, vArchUv.y);

  // Dampen weathering inside luminous/reflective glass panes so windows remain crisp
  float rWeatherW = mix(1.0, 0.22, clamp(step(0.15, rWinMask) + step(1.5, rMode) * 0.5, 0.0, 1.0));
  float rLumMod = 1.0 + (rMacroVar - 0.13 * rDampMask + 0.065 * rSunWall - 0.08 * rRoofEave + 0.07 * rRoofSun) * rWeatherW;

  // Mean-neutral warm/cool temperature drift + subtle cool-mossy base & sun-warmed top
  vec3 rTempShift = mix(vec3(0.975, 0.992, 1.020), vec3(1.025, 1.008, 0.980), rMacroBroad);
  vec3 rDampTint = mix(vec3(1.0), vec3(0.94, 0.99, 0.92), rDampMask * (rLayer < 0.5 ? 0.55 : 0.25) * rWeatherW);
  vec3 rSunTint = mix(vec3(1.0), vec3(1.035, 1.015, 0.975), clamp(rSunWall + rRoofSun, 0.0, 1.0) * 0.55 * rWeatherW);

  rAlbedo *= clamp(rLumMod, 0.74, 1.24) * mix(vec3(1.0), rTempShift, rWeatherW) * rDampTint * rSunTint;
  // Subtle recessed joint cavity shading into direct diffuse (main AO applied to indirectDiffuse below)
  rAlbedo *= mix(1.0, rCavityAO, 0.26);

  diffuseColor.rgb *= rAlbedo;
}
// Wet rain darkening on porous masonry, wood, and slate (subtle so stone stays sculpted)
if (uWet > 0.01 && rMode < 2.5) {
  float damp = (rMode > 0.5 && rMode < 1.5) ? 0.07 : 0.12;
  diffuseColor.rgb *= mix(1.0, 1.0 - damp, uWet);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float rRoughBase = rMode < 0.5 ? 0.88 : (rMode < 1.5 ? 0.44 : (rMode < 2.5 ? 0.22 : (rMode < 3.5 ? 0.35 : 0.86)));
if (uHasDetail > 0.5 && rMode < 2.5) {
  // Per-texel roughness from paired detail array + gentle macro weathering variation
  rRoughBase = clamp(rTexRough + (rMacroMid - 0.5) * 0.07, 0.14, 0.97);
  // Anti-shimmer Toksvig-like roughness broadening at far distances so distant roofs/walls never sparkle
  float rDistBroaden = smoothstep(0.008, 0.048, rUvFoot);
  float rBroadenAmt = (rMode < 0.5) ? 0.11 : (rMode < 1.5 ? 0.14 : 0.06);
  rRoughBase = clamp(rRoughBase + rDistBroaden * rBroadenAmt, 0.14, 0.97);
}
// Slightly shinier roofs & stone when rain-soaked
float wetSlip = (rMode < 1.5 || rMode > 3.5) ? mix(1.0, 0.54, uWet * (0.45 + 0.55 * max(0.0, vArchWN.y))) : 1.0;
roughnessFactor = clamp(rRoughBase * wetSlip, 0.14, 0.97);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
float rMetalBase = rMode < 0.5 ? 0.03 : (rMode < 1.5 ? 0.34 : (rMode < 2.5 ? 0.08 : 0.02));
if (uHasDetail > 0.5) {
  if (rMode > 0.5 && rMode < 1.5) {
    // Burnished copper ribs glint more metallically than chalky oxidized verdigris valleys
    rMetalBase = mix(0.44, 0.22, smoothstep(0.30, 0.62, rTexRough));
  } else if (rMode > 1.5 && rMode < 2.5) {
    // Bronze/cedar mullions vs reflective glass panes
    rMetalBase = mix(0.08, 0.24, smoothstep(0.30, 0.52, rTexRough));
  }
}
metalnessFactor = rMetalBase;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (uHasDetail > 0.5 && rMode < 2.5) {
  // Screen-space cotangent frame (Schuler/Mikkelsen) using uniform-flow derivatives above
  vec3 rDp2Perp = cross(rDpY, normal);
  vec3 rDp1Perp = cross(normal, rDpX);
  vec3 rT = rDp2Perp * rDuvX.x + rDp1Perp * rDuvY.x;
  vec3 rB = rDp2Perp * rDuvX.y + rDp1Perp * rDuvY.y;
  float rMaxTB = max(dot(rT, rT), dot(rB, rB));
  float rUvDet = abs(rDuvX.x * rDuvY.y - rDuvX.y * rDuvY.x);
  // Smooth UV-footprint & grazing-angle attenuation suppresses distant normal-map shimmer
  float rNdotV = abs(dot(normal, normalize(vViewPosition)));
  float rBumpFade = (1.0 - smoothstep(0.022, 0.085, rUvFoot)) * smoothstep(0.05, 0.24, rNdotV) * rFlatCalm;
  if (rMaxTB > 1e-10 && rUvDet > 1e-10 && rBumpFade > 0.005) {
    float rInvMax = inversesqrt(rMaxTB);
    vec2 rNxy = rNormalXY * rBumpFade;
    float rNz = sqrt(max(0.12, 1.0 - dot(rNxy, rNxy)));
    vec3 rMapN = normalize(vec3(rNxy, rNz));
    normal = normalize(mat3(rT * rInvMax, rB * rInvMax, normal) * rMapN);
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (rMode > 2.5 && rMode < 3.5) {
  // Glowing lanterns, beacons, stadium floodlights, scoreboard displays
  float glowBoost = mix(0.45, 2.65, smoothstep(0.08, 0.55, uNight));
  totalEmissiveRadiance += diffuseColor.rgb * glowBoost;
} else {
  // Clock- and class-scheduled warm glowing windows inside crisp painted mullions
  if (rWinMask > 0.02 && uNight > 0.03) {
    bool isCivic = rLayer > 8.5;
    // 2 windows per UV tile horizontally (1 architectural bay on wide CIVIC_GLASS), 1 story vertically
    float wCol = floor(vArchUv.x * (isCivic ? 1.0 : 2.0) + 0.002);
    float wRow = floor(vArchUv.y + 0.002);
    float sd = rBldSeed * 53.0;
    float r1 = rHash(vec2(wCol, wRow) + sd);
    float room = rNoise(vec2(wCol * 0.45 + sd, wRow * 0.8 + sd * 1.7));
    float rv = clamp(0.5 + (mix(r1, room, 0.45) - 0.5) * 1.7, 0.0, 1.0);
    float share = (rLayer > 6.5 && rLayer < 7.5) ? 0.72 : rLitShare(vMat.y, uHour);
    float duskRamp = smoothstep(0.06, 0.62, uNight);
    float lit = step(rv, share * smoothstep(0.04, 0.50, uNight));
    float tv = rHash(vec2(wCol, wRow) * 1.7 + sd + 9.0);
    vec3 tint = mix(vec3(1.0, 0.56, 0.18), vec3(1.0, 0.75, 0.36), smoothstep(0.25, 0.85, tv));
    if (isCivic) {
      // Wide civic atriums & press boxes carry a warm architectural base glow plus lit bays (zero patchy speckles)
      float bayGlow = mix(0.32, 0.96, lit);
      totalEmissiveRadiance += rWinMask * bayGlow * duskRamp * tint * 0.88;
    } else {
      tint = mix(tint, vec3(0.95, 0.86, 0.68), step(0.92, tv) * 0.5);
      float intensity = (rLayer > 6.5 && rLayer < 7.5) ? 0.55 : 1.12;
      totalEmissiveRadiance += rWinMask * lit * duskRamp * tint * intensity;
    }
  }
  // Subtle moonlit Sierra night sky fill (modulated by cavity AO so mortar/timber relief stays sculpted at night!)
  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.048, 0.064, 0.110) * (uNight * mix(0.72, 1.06, rCavityAO));
  // Milestone 2 warm ground lamp pools spilling upward onto lower walls
  if (abs(vArchWN.y) < 0.55 && uNight > 0.10) {
    vec2 luv = (vArchWP.xz - uLampRect.xy) / (uLampRect.zw - uLampRect.xy);
    float inb = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0);
    float pool = texture2D(uLampMap, clamp(luv, 0.0, 1.0)).r * inb;
    float on = smoothstep(0.12, 0.55, uNight);
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.64, 0.28) * (pool * on * 0.85 * mix(0.76, 1.05, rCavityAO));
  }
}`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
if (uHasDetail > 0.5 && rMode < 2.5) {
  reflectedLight.indirectDiffuse *= mix(1.0, rCavityAO, 0.68);
}`,
      );
  };

  mat.customProgramCacheKey = () => (detailArray ? 'realm-p2-uber-v2-detail' : 'realm-p2-uber-v2-flat');
  return mat;
}
