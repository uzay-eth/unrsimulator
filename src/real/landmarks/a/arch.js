import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NIGHT, HOUR } from '../../../world/night.js';
import {
  ensureCCW,
  ensureCW,
  offsetRing,
  extrudeFootprint,
  analyzeFootprint,
  polygonCentroid,
  signedAreaXZ,
  groundY,
  ringGroundStats,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  resolveBuildings,
  resolveArea,
  buildingHeights,
} from '../../../landmarks/lib.js';

export {
  ensureCCW,
  ensureCW,
  offsetRing,
  extrudeFootprint,
  analyzeFootprint,
  polygonCentroid,
  signedAreaXZ,
  groundY,
  ringGroundStats,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  resolveBuildings,
  resolveArea,
  buildingHeights,
};

// ============================================================================
// Material Resolution (T1 Canonical IDs via T0 Registry + Safe Fallbacks)
// ============================================================================

const FALLBACK_SPECS = {
  brick_historic:     { color: 0x864234, roughness: 0.89, metalness: 0.02 },
  brick_red:          { color: 0xa84c38, roughness: 0.86, metalness: 0.02 },
  brick_buff:         { color: 0xc2a37a, roughness: 0.87, metalness: 0.02 },
  sandstone:          { color: 0xd5c7ad, roughness: 0.84, metalness: 0.02 },
  granite:            { color: 0xb2b0aa, roughness: 0.82, metalness: 0.04 },
  concrete:           { color: 0xc0bcb4, roughness: 0.88, metalness: 0.02 },
  board_concrete:     { color: 0xb8b2a8, roughness: 0.89, metalness: 0.02 },
  concrete_precast:   { color: 0xc8c2b6, roughness: 0.82, metalness: 0.02 },
  stucco:             { color: 0xdcd2be, roughness: 0.90, metalness: 0.01 },
  wood_painted:       { color: 0xe3dac6, roughness: 0.72, metalness: 0.02 },
  wood:               { color: 0x7d583a, roughness: 0.84, metalness: 0.02 },
  wood_door:          { color: 0x6e4324, roughness: 0.56, metalness: 0.04 },
  roof_shingle:       { color: 0x7a6554, roughness: 0.90, metalness: 0.02 },
  slate:              { color: 0x4c4f55, roughness: 0.76, metalness: 0.05 },
  copper_patina:      { color: 0x568d79, roughness: 0.52, metalness: 0.35 },
  roof_standing_seam: { color: 0x5c636a, roughness: 0.48, metalness: 0.55 },
  roof_membrane:      { color: 0x8e8d88, roughness: 0.90, metalness: 0.02 },
  clay_tile:          { color: 0x9c5238, roughness: 0.82, metalness: 0.02 },
  metal_panel:        { color: 0xa4aab0, roughness: 0.42, metalness: 0.65 },
  metal_dark:         { color: 0x26292d, roughness: 0.44, metalness: 0.62 },
  bronze_patina:      { color: 0x424d44, roughness: 0.40, metalness: 0.62 },
  glass:              { color: 0x0b1219, roughness: 0.04, metalness: 0.06 },
  glass_curtain:      { color: 0x101c26, roughness: 0.04, metalness: 0.10 },
  glass_lit:          { color: 0x0e161e, roughness: 0.04, metalness: 0.06 },
  sidewalk_concrete:  { color: 0xc9c3b8, roughness: 0.90, metalness: 0.01 },
  brick_pavers:       { color: 0x8f4e3d, roughness: 0.88, metalness: 0.02 },
  lawn:               { color: 0x5d8442, roughness: 0.95, metalness: 0.00 },
  gravel:             { color: 0x969188, roughness: 0.94, metalness: 0.01 },
  stone_riprap:       { color: 0x9e9a91, roughness: 0.90, metalness: 0.02 },
  lamp_globe:         { color: 0xded7c8, roughness: 0.56, metalness: 0.00, emissive: 0xffdf9e, emissiveIntensity: 0.34 },
  interior_dark:      { color: 0x111418, roughness: 0.97, metalness: 0.00 },
};

const _fallbackCache = new Map();
const _glassMatCache = new Map();
const _brickCloneByBase = new WeakMap();
const _brickStandaloneCache = new Map();

const LOCAL_ACCENT_IDS = new Set(['lamp_globe', 'interior_dark']);
const HISTORIC_GLASS_IDS = new Set(['glass', 'glass_lit', 'glass_curtain']);
const HISTORIC_BRICK_IDS = new Set(['brick_historic', 'brick_red']);

const T3A_NOISE_GLSL = /* glsl */ `
float t3aHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
vec2 t3aHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float t3aNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(t3aHash21(i), t3aHash21(i + vec2(1.0, 0.0)), u.x),
    mix(t3aHash21(i + vec2(0.0, 1.0)), t3aHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`;

/**
 * Dedicated historic architectural window glass (MeshPhysicalMaterial):
 * - Deep ink-dark recessed interior contrast (never chalky flat blue/grey in sun or shadow)
 * - Per-sash antique crown-glass bow aligned to exact pane UVs (no misaligned world-space cuts)
 * - Vivid dielectric Fresnel reflection of Reno sky, sunlit clouds, and undulating campus tree-crown horizon
 *   working together with T6's PMREM environment map and real cast shadows
 * - Crisp top lintel/meeting-rail cast-shadow vignette & dusk/night warm interior room glow
 */
function resolveHistoricGlassMaterial(id) {
  if (_glassMatCache.has(id)) return _glassMatCache.get(id);
  const isLit = id === 'glass_lit';
  const isCurtain = id === 'glass_curtain';
  const mat = new THREE.MeshPhysicalMaterial({
    color: isCurtain ? 0x0d1a24 : 0x080f16,
    roughness: 0.032,
    metalness: isCurtain ? 0.10 : 0.06,
    ior: 1.52,
    reflectivity: 0.96,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: isCurtain ? 2.15 : 1.95,
  });
  const occ = isLit ? 0.84 : (isCurtain ? 0.56 : 0.52);
  const skyBoost = isCurtain ? 1.08 : 0.96;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uT3aNight = NIGHT;
    shader.uniforms.uT3aHour = HOUR;
    shader.uniforms.uT3aOcc = { value: occ };
    shader.uniforms.uT3aSkyBoost = { value: skyBoost };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vT3aGlassWp;\nvarying vec3 vT3aGlassWn;\nvarying vec2 vT3aGlassUv;'
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 t3aGwp = modelMatrix * vec4(transformed, 1.0);
vT3aGlassWp = t3aGwp.xyz;
vT3aGlassWn = normalize(mat3(modelMatrix) * objectNormal);
vT3aGlassUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vT3aGlassWp;
varying vec3 vT3aGlassWn;
varying vec2 vT3aGlassUv;
uniform float uT3aNight;
uniform float uT3aHour;
uniform float uT3aOcc;
uniform float uT3aSkyBoost;
${T3A_NOISE_GLSL}
vec2 t3aGlassPaneHash(vec3 wp, vec3 wn) {
  vec3 aw = abs(wn);
  vec2 faceCoord = aw.x > aw.z ? vec2(wp.z, wp.y) : vec2(wp.x, wp.y);
  return t3aHash22(floor(faceCoord * 0.58) + floor(wp.xz * 0.06));
}
vec2 t3aGlassCrownBow(vec2 wuv, vec2 h) {
  vec2 c = wuv - 0.5;
  return c * 0.17 + (h - 0.5) * 0.085
       + vec2(sin(wuv.y * 6.2831 + h.x * 6.2), cos(wuv.x * 6.2831 + h.y * 6.2)) * 0.018;
}
`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec2 t3aWuvN = fract(vT3aGlassUv);
  vec2 t3aHN = t3aGlassPaneHash(vT3aGlassWp, vT3aGlassWn);
  vec2 t3aBowN = t3aGlassCrownBow(t3aWuvN, t3aHN);
  normal = normalize(normal + vec3(t3aBowN.x * 0.72, t3aBowN.y * 0.72, 0.0));
}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec3 N = normalize(vT3aGlassWn);
  vec3 V = normalize(cameraPosition - vT3aGlassWp);
  vec2 wuv = fract(vT3aGlassUv);
  vec2 h = t3aGlassPaneHash(vT3aGlassWp, N);
  vec2 bow = t3aGlassCrownBow(wuv, h);

  // Build facade tangent basis for world-space bowed crown-glass normal
  vec3 gRight = abs(N.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 gUp = normalize(cross(N, gRight));
  vec3 bowedN = normalize(N + gRight * bow.x + gUp * bow.y);
  vec3 R = reflect(-V, bowedN);

  float ndotv = clamp(dot(bowedN, V), 0.0, 1.0);
  // Crisp architectural Fresnel: clearly reflective even straight-on, vivid mirror at grazing angles
  float fresnel = mix(0.24, 0.96, pow(1.0 - ndotv, 2.5));
  float dayAmt = 1.0 - smoothstep(0.14, 0.72, uT3aNight);

  // Subtle vertical sky-catch tilt across each sash pane (varied per bay so neighboring panes never repeat a flat band!)
  float rUp = clamp(R.y + (wuv.y - 0.28) * 0.30 + 0.07 + (h.y - 0.5) * 0.14, -0.6, 1.0);
  float az = atan(R.z, R.x) + (h.x - 0.5) * 1.15;
  // Undulating campus tree-canopy & Sierra foothill horizon line reflected in the glass!
  float canopyH = -0.02 + (h.x - 0.5) * 0.14
                        + 0.11 * t3aNoise2(vec2(az * 4.4 + h.x * 5.7, 1.9 + h.y * 3.1))
                        + 0.05 * t3aNoise2(vec2(az * 12.8 + h.y * 4.3, 5.1));

  // Vivid Reno cobalt-cerulean sky + soft sunlit high-Sierra cumulus clouds
  vec3 skyZenith = mix(vec3(0.015, 0.03, 0.07), vec3(0.055, 0.21, 0.58), dayAmt);
  vec3 skyHorizon = mix(vec3(0.035, 0.05, 0.08), vec3(0.42, 0.63, 0.88), dayAmt);
  vec3 skyGrad = mix(skyHorizon, skyZenith, pow(clamp((rUp - canopyH) / max(0.25, 1.0 - canopyH), 0.0, 1.0), 0.55));
  vec2 clUv = R.xz / (max(0.06, rUp) + 0.26) * 1.45 + h * 4.7;
  float cloud = smoothstep(0.46, 0.78, t3aNoise2(clUv) * 0.62 + t3aNoise2(clUv * 2.4 + 3.7) * 0.38);
  vec3 skyWithClouds = mix(skyGrad, vec3(0.95, 0.97, 1.0) * (0.14 + 0.86 * dayAmt), cloud * 0.58 * smoothstep(canopyH, canopyH + 0.24, rUp));

  // Afternoon sun specular sky-glint streak
  vec3 sunDir = normalize(vec3(-0.48, 0.54, 0.69));
  float sunGlint = pow(max(dot(R, sunDir), 0.0), 26.0) * dayAmt;
  skyWithClouds += vec3(1.0, 0.94, 0.82) * sunGlint * 0.42;

  // Shaded emerald & warm autumn-olive campus tree crowns + dark shaded ground below horizon
  float leafTex = t3aNoise2(vec2(az * 18.0 + R.y * 8.0, R.y * 14.0 + h.y * 5.0));
  vec3 treeShade = mix(vec3(0.025, 0.055, 0.022), vec3(0.11, 0.14, 0.06), leafTex) * dayAmt;
  vec3 groundRefl = vec3(0.045, 0.042, 0.038) * dayAmt;
  vec3 lowerRefl = mix(groundRefl, treeShade, smoothstep(-0.32, canopyH, rUp));
  vec3 envRefl = mix(lowerRefl, skyWithClouds, smoothstep(canopyH - 0.035, canopyH + 0.045, rUp));

  // Deep ink-dark interior room behind glass + subtle recessed darkened roller/venetian shade on ~30% of bays
  vec2 paraUv = clamp(wuv + vec2(dot(V, gRight), dot(V, gUp)) * 0.18, 0.0, 1.0);
  float hasShade = step(0.70, h.x);
  float shadeDrop = mix(0.24, 0.54, h.y) * hasShade;
  float inShade = step(1.0 - shadeDrop, paraUv.y) * hasShade;
  float slats = 0.84 + 0.16 * sin(paraUv.y * 84.0);
  float roomPart = 1.0 - 0.42 * smoothstep(0.03, 0.0, abs(paraUv.x - mix(0.32, 0.68, h.y)) - 0.02);
  vec3 deepRoom = vec3(0.007, 0.011, 0.016) * roomPart;
  // Kept physically dim so interior shades NEVER turn chalky or glow in shadow
  vec3 shadeTint = mix(vec3(0.052, 0.049, 0.043), vec3(0.082, 0.077, 0.068), h.y) * slats * dayAmt;
  vec3 interiorCol = mix(deepRoom, shadeTint, inShade * 0.72);

  // Crisp top arch/lintel & meeting-rail recess shadow vignette + outer sash rebate shadow
  float topShadow = mix(0.26, 1.0, smoothstep(1.0, 0.72, wuv.y));
  float sideShadow = smoothstep(0.0, 0.065, min(wuv.x, 1.0 - wuv.x)) * smoothstep(0.0, 0.05, wuv.y);
  float recessMask = topShadow * mix(0.45, 1.0, sideShadow);
  float paneTone = mix(0.76, 1.24, fract(h.x * 5.9 + h.y * 3.7));

  diffuseColor.rgb = mix(interiorCol, envRefl * 0.42, fresnel * 0.65) * recessMask;
  totalEmissiveRadiance += envRefl * (fresnel * uT3aSkyBoost * paneTone * recessMask * (0.18 + 0.82 * dayAmt));
  totalEmissiveRadiance += interiorCol * ((1.0 - fresnel) * 0.35 * recessMask);

  // Dusk & night warm interior illumination (synced with src/world/night.js)
  float nightOn = smoothstep(0.12, 0.55, uT3aNight);
  float lateFactor = (uT3aHour > 23.0 || uT3aHour < 5.0) ? 0.55 : 1.0;
  float litMask = step(1.0 - uT3aOcc * lateFactor, t3aHash21(floor(vT3aGlassWp.xz * 0.45) + floor(vT3aGlassWp.y * 0.45) + vec2(17.1, 9.3)));
  vec3 roomLamp = mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.80, 0.48), h.x);
  float roomGrad = mix(0.32, 0.95, smoothstep(0.12, 0.88, paraUv.y)) * roomPart;
  float blindNight = mix(1.0, 0.34 * slats, inShade * 0.85);
  totalEmissiveRadiance += roomLamp * (litMask * nightOn * 1.15 * roomGrad * blindNight * mix(0.65, 1.15, h.y) * sideShadow);
}
`
      );
  };
  mat.customProgramCacheKey = () => `t3a_historic_glass_${id}_v2`;
  mat.name = `local_${id}`;
  _glassMatCache.set(id, mat);
  return mat;
}

/**
 * Non-mutating course-locked anti-tiled brick material synced to T1's streamed PBR textures:
 * - Never mutates ctx.real.materials.get(id); subscribes to T1 realMaterial.onUpdate to receive WebP maps
 * - Preserves horizontal brick courses razor-sharp while horizontally shifting, U-mirroring, and smoothly
 *   cross-blending adjacent ~1.7m patches across each tile-height course band (eliminates visible 2m repeat!)
 * - Adds multi-scale historic kiln-fired brick & mortar patina + subtle per-brick-course firing variation
 */
function patchHistoricBrickMaterial(mat, id, isLow) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vT3aBrickWp;\nvarying vec3 vT3aBrickWn;'
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vT3aBrickWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
vT3aBrickWn = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vT3aBrickWp;
varying vec3 vT3aBrickWn;
${T3A_NOISE_GLSL}
struct T3aBrickTap {
  vec2 uvA; vec2 uvB;
  vec2 ddxA; vec2 ddyA;
  vec2 ddxB; vec2 ddyB;
  float signA; float signB;
  float blend;
};
void t3aBuildBrickTap(vec2 uv, out T3aBrickTap t) {
  vec2 ddx = dFdx(uv);
  vec2 ddy = dFdy(uv);
  // Lock bandY to full seamless tile intervals so horizontal mortar joints stay 100% aligned!
  float bandY = floor(uv.y);
  float sx = uv.x * 1.15 + bandY * 0.43;
  float cellX = floor(sx);
  float fx = fract(sx);
  vec2 hA = t3aHash22(vec2(cellX, bandY));
  vec2 hB = t3aHash22(vec2(cellX + 1.0, bandY));
  t.signA = hA.y > 0.5 ? -1.0 : 1.0;
  t.signB = hB.y > 0.5 ? -1.0 : 1.0;
  t.uvA = vec2(t.signA * uv.x + hA.x, uv.y);
  t.uvB = vec2(t.signB * uv.x + hB.x, uv.y);
  t.ddxA = vec2(t.signA * ddx.x, ddx.y);
  t.ddyA = vec2(t.signA * ddy.x, ddy.y);
  t.ddxB = vec2(t.signB * ddx.x, ddx.y);
  t.ddyB = vec2(t.signB * ddy.x, ddy.y);
  t.blend = ${isLow ? '0.0' : 'smoothstep(0.68, 1.0, fx)'};
}
float t3aBrickMacro(vec3 wp, vec3 wn) {
  vec3 aw = abs(wn);
  vec2 p = aw.y > 0.65 ? wp.xz : (aw.x > aw.z ? wp.zy : wp.xy);
  float n1 = t3aNoise2(p * 0.11 + vec2(3.7, -8.2));
  float n2 = t3aNoise2(p * 0.27 + vec2(-11.4, 5.9));
  float n3 = t3aNoise2(p * 0.68 + vec2(19.1, 14.3));
  return n1 * 0.48 + n2 * 0.34 + n3 * 0.18;
}
`
      )
      .replace(
        '#include <map_fragment>',
        `
float t3aMacro = t3aBrickMacro(vT3aBrickWp, vT3aBrickWn);
float t3aWarm = t3aNoise2(vT3aBrickWp.xz * 0.085 + vT3aBrickWp.yy * 0.11 + vec2(4.3, -9.1));
float t3aFootprint = 0.0;
#ifdef USE_MAP
  T3aBrickTap t3aTap;
  t3aBuildBrickTap(vMapUv, t3aTap);
  t3aFootprint = max(length(dFdx(vMapUv)), length(dFdy(vMapUv)));
  vec4 bColA = textureGrad(map, t3aTap.uvA, t3aTap.ddxA, t3aTap.ddyA);
  vec4 bColB = ${isLow ? 'bColA' : 'textureGrad(map, t3aTap.uvB, t3aTap.ddxB, t3aTap.ddyB)'};
  vec4 sampledDiffuseColor = mix(bColA, bColB, t3aTap.blend);
  diffuseColor *= sampledDiffuseColor;
#endif
// Individual historic kiln-fired brick tonal variation (distance-faded beyond 26m for zero moire)
vec3 t3aAw = abs(vT3aBrickWn);
float t3aHoriz = t3aAw.x > t3aAw.z ? vT3aBrickWp.z : vT3aBrickWp.x;
float t3aCourse = floor(vT3aBrickWp.y * 13.5);
float t3aBrickIdx = floor(t3aHoriz * 4.2 + mod(t3aCourse, 2.0) * 0.5);
float t3aKiln = t3aHash21(vec2(t3aBrickIdx, t3aCourse));
float t3aDistFade = 1.0 - smoothstep(14.0, 32.0, length(cameraPosition - vT3aBrickWp));
float t3aKilnMod = (t3aKiln - 0.5) * 0.14 * t3aDistFade * (1.0 - step(0.65, t3aAw.y));
// Broad historic weathered facade variation (breaks uniform new-brick read across 20m walls)
diffuseColor.rgb *= (1.0 + (t3aMacro - 0.5) * 0.24 + t3aKilnMod);
diffuseColor.rgb *= vec3(1.0 + (t3aWarm - 0.5) * 0.10, 1.0 + (t3aMacro - 0.5) * 0.03, 1.0 - (t3aWarm - 0.5) * 0.10);
`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  #ifdef USE_MAP
    float rA = textureGrad(roughnessMap, t3aTap.uvA, t3aTap.ddxA, t3aTap.ddyA).g;
    float rB = ${isLow ? 'rA' : 'textureGrad(roughnessMap, t3aTap.uvB, t3aTap.ddxB, t3aTap.ddyB).g'};
    roughnessFactor *= mix(rA, rB, t3aTap.blend);
  #else
    roughnessFactor *= texture2D(roughnessMap, vRoughnessMapUv).g;
  #endif
#endif
roughnessFactor = clamp(roughnessFactor + (0.5 - t3aMacro) * 0.12 + smoothstep(0.012, 0.13, t3aFootprint) * 0.16, 0.06, 1.0);`
      )
      .replace(
        '#include <aomap_fragment>',
        `#ifdef USE_AOMAP
  #ifdef USE_MAP
    float aoA = textureGrad(aoMap, t3aTap.uvA, t3aTap.ddxA, t3aTap.ddyA).r;
    float aoB = ${isLow ? 'aoA' : 'textureGrad(aoMap, t3aTap.uvB, t3aTap.ddxB, t3aTap.ddyB).r'};
    float t3aAoVal = mix(aoA, aoB, t3aTap.blend);
  #else
    float t3aAoVal = texture2D(aoMap, vAoMapUv).r;
  #endif
  float ambientOcclusion = ( t3aAoVal - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
#endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_OBJECTSPACE
  normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #ifdef FLIP_SIDED
    normal = - normal;
  #endif
  #ifdef DOUBLE_SIDED
    normal = normal * faceDirection;
  #endif
  normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
  #ifdef USE_MAP
    vec3 nA = textureGrad(normalMap, t3aTap.uvA, t3aTap.ddxA, t3aTap.ddyA).xyz * 2.0 - 1.0;
    nA.x *= t3aTap.signA;
    ${isLow ? 'vec3 mapN = nA;' : `vec3 nB = textureGrad(normalMap, t3aTap.uvB, t3aTap.ddxB, t3aTap.ddyB).xyz * 2.0 - 1.0;
    nB.x *= t3aTap.signB;
    vec3 mapN = normalize(mix(nA, nB, t3aTap.blend));`}
  #else
    vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #endif
  float t3aNormAtten = mix(1.0, 0.34, smoothstep(0.015, 0.14, t3aFootprint));
  mapN.xy *= normalScale * t3aNormAtten;
  normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`
      );
  };
  mat.customProgramCacheKey = () => `t3a_historic_brick_${id}_${isLow ? 'low' : 'hi'}_v1`;
  return mat;
}

function resolveHistoricBrickMaterial(ctx, id, baseMat, isUntouchedPlaceholder) {
  const isLow = ctx && ctx.quality === 'low';
  if (baseMat && !isUntouchedPlaceholder) {
    let entry = _brickCloneByBase.get(baseMat);
    if (!entry) {
      entry = {};
      _brickCloneByBase.set(baseMat, entry);
    }
    const tierKey = isLow ? 'low' : 'hi';
    if (entry[tierKey]) return entry[tierKey];

    const clone = new THREE.MeshStandardMaterial({
      color: baseMat.color ? baseMat.color.clone() : new THREE.Color(FALLBACK_SPECS[id].color),
      roughness: baseMat.roughness != null ? baseMat.roughness : FALLBACK_SPECS[id].roughness,
      metalness: baseMat.metalness != null ? baseMat.metalness : FALLBACK_SPECS[id].metalness,
    });
    const syncFromBase = () => {
      if (baseMat.color) clone.color.copy(baseMat.color);
      clone.roughness = baseMat.roughness;
      clone.metalness = baseMat.metalness;
      clone.map = baseMat.map || null;
      clone.normalMap = baseMat.normalMap || null;
      if (baseMat.normalScale && clone.normalScale) clone.normalScale.copy(baseMat.normalScale);
      clone.roughnessMap = baseMat.roughnessMap || null;
      clone.aoMap = baseMat.aoMap || null;
      if (baseMat.aoMapIntensity != null) clone.aoMapIntensity = baseMat.aoMapIntensity;
      clone.needsUpdate = true;
    };
    syncFromBase();
    const meta = baseMat.userData && baseMat.userData.realMaterial;
    if (meta && typeof meta.onUpdate === 'function') {
      meta.onUpdate(syncFromBase);
    }
    patchHistoricBrickMaterial(clone, id, isLow);
    clone.name = `t3a_${id}`;
    entry[tierKey] = clone;
    return clone;
  }

  const sKey = `${id}_${isLow ? 'low' : 'hi'}`;
  if (_brickStandaloneCache.has(sKey)) return _brickStandaloneCache.get(sKey);
  const spec = FALLBACK_SPECS[id] || { color: 0x864234, roughness: 0.89, metalness: 0.02 };
  const mat = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
  });
  patchHistoricBrickMaterial(mat, id, isLow);
  mat.name = `local_${id}`;
  _brickStandaloneCache.set(sKey, mat);
  return mat;
}

export function resolveMaterial(ctx, id) {
  if (HISTORIC_GLASS_IDS.has(id)) {
    return resolveHistoricGlassMaterial(id);
  }
  // Local non-catalog architectural accent materials (frosted lamp globes, recessed window dark backing)
  let m = null;
  let isUntouchedPlaceholder = true;
  if (!LOCAL_ACCENT_IDS.has(id) && ctx) {
    if (ctx.real && ctx.real.materials && typeof ctx.real.materials.get === 'function') {
      m = ctx.real.materials.get(id);
    } else if (ctx.materials && typeof ctx.materials.get === 'function') {
      m = ctx.materials.get(id);
    } else if (typeof ctx.getMaterial === 'function') {
      m = ctx.getMaterial(id);
    } else if (ctx.materials && ctx.materials[id] && ctx.materials[id].isMaterial) {
      m = ctx.materials[id];
    }
    if (m) {
      // NEVER mutate a shared material object from ctx.real.materials!
      // If T1 (or any caller) registered/configured this material, return it untouched (or wrap non-mutatingly for brick).
      // Only fall through to our own local unshared fallback when T0 returned an untouched default placeholder.
      isUntouchedPlaceholder = !m.map && !m.userData?.realMaterial && !m.isMeshPhysicalMaterial && !m.name
        && m.color && m.color.getHex() === 0xb9b2a5 && Math.abs(m.roughness - 0.85) < 1e-6 && m.metalness === 0;
    }
  }
  if (HISTORIC_BRICK_IDS.has(id)) {
    return resolveHistoricBrickMaterial(ctx, id, m, isUntouchedPlaceholder);
  }
  if (m && !isUntouchedPlaceholder) {
    return m;
  }
  if (_fallbackCache.has(id)) return _fallbackCache.get(id);
  const spec = FALLBACK_SPECS[id] || { color: 0x99958e, roughness: 0.86, metalness: 0.04 };
  const mat = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    emissive: spec.emissive || 0x000000,
    emissiveIntensity: spec.emissiveIntensity || 0.0,
  });
  if (id === 'lamp_globe') {
    // Milky frosted glass in bright daylight; warm glowing campus lantern at dusk & night!
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = NIGHT;
      shader.fragmentShader = 'uniform float uNight;\n' + shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(0.0, 2.1, smoothstep(0.14, 0.55, uNight));'
      );
    };
    mat.customProgramCacheKey = () => 't3a_lamp_globe_night';
  }
  mat.name = `local_${id}`;
  _fallbackCache.set(id, mat);
  return mat;
}

const NON_SHADOW_CASTERS = new Set([
  'glass', 'glass_curtain', 'glass_lit', 'lamp_globe',
  'interior_dark', 'sidewalk_concrete', 'brick_pavers', 'gravel', 'lawn', 'roof_membrane',
]);

/**
 * Merge an array of landmark THREE.Groups into one material-batched THREE.Group
 * (preserving castShadow, receiveShadow, renderOrder, raycast, and exact triangles).
 */
export function mergeLandmarkGroups(groups, name) {
  const out = new THREE.Group();
  out.name = name;
  const buckets = new Map();
  const lamps = [];

  for (const grp of groups) {
    if (!grp) continue;
    if (grp.userData && Array.isArray(grp.userData.lamps)) {
      lamps.push(...grp.userData.lamps);
    }
    grp.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const mat = o.material;
      const hasColor = Boolean(o.geometry.attributes.color);
      const isNoRay = o.raycast && o.raycast.length === 0 && o.renderOrder === 2;
      const key = `${mat.uuid}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}|${o.renderOrder}|${hasColor ? 1 : 0}|${isNoRay ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat, castShadow: o.castShadow, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder, isNoRay, geoms: [] };
        buckets.set(key, b);
      }
      b.geoms.push(o.geometry);
    });
  }

  let drawCalls = 0;
  let triangles = 0;
  let shadowCasters = 0;
  const materials = [];

  for (const b of buckets.values()) {
    if (!b.geoms.length) continue;
    const merged = b.geoms.length === 1 ? b.geoms[0] : mergeGeometries(b.geoms, false);
    if (b.geoms.length > 1) {
      for (const g of b.geoms) g.dispose();
    }
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.mat);
    mesh.name = `${name}_${b.mat.name || 'mat'}`;
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    mesh.renderOrder = b.renderOrder;
    if (b.isNoRay) mesh.raycast = () => {};
    out.add(mesh);
    drawCalls += 1;
    if (b.castShadow) shadowCasters += 1;
    triangles += Math.round((merged.attributes.position.count || 0) / 3);
    materials.push(b.mat.name || 'mat');
  }

  out.userData.stats = { drawCalls, shadowCasters, triangles, materials };
  out.userData.lamps = lamps;
  return out;
}

/**
 * Compact an array of live scene landmark THREE.Groups in-place:
 * merges all meshes by shared material into groups[0] and empties groups[1..k-1]
 * so existing engine.landmarkObjects references stay valid with zero dangling handles.
 */
export function compactLandmarkGroups(groups, name = 't3a_historic_core') {
  const live = groups.filter(g => g && g.isGroup && g.children.length > 0);
  if (live.length < 2) return live[0] || null;
  const merged = mergeLandmarkGroups(live, name);
  const host = live[0];
  // Clear old children across all live groups (merged already disposed multi-geom inputs; detach all old meshes)
  for (const g of live) {
    while (g.children.length > 0) g.remove(g.children[0]);
    g.userData._t3aCompacted = true;
  }
  while (merged.children.length > 0) {
    host.add(merged.children[0]);
  }
  host.name = name;
  host.userData.stats = merged.userData.stats;
  host.userData.lamps = merged.userData.lamps;
  return host;
}

const _aoMatCache = new Map();

/**
 * Local non-catalog architectural contact-shadow & weathering overlay material.
 * Uses NormalBlending with RGBA vertex colors (out = dst*(1-a) + tint*a) so it is
 * color-space invariant across both linear HDR EffectComposer (high/med) and sRGB (low),
 * with smooth distance fade beyond 85m so far Sierra haze is never darkened.
 */
function resolveAOMaterial(nightAware = false) {
  const key = nightAware ? 'ao_glass' : 'ao_shadow';
  if (_aoMatCache.has(key)) return _aoMatCache.get(key);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  mat.onBeforeCompile = (shader) => {
    if (nightAware) shader.uniforms.uNight = NIGHT;
    shader.vertexShader = 'varying float vAoDist;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvec4 aoWp = modelMatrix * vec4(transformed, 1.0);\nvAoDist = length(aoWp.xyz - cameraPosition);'
    );
    const nightHeader = nightAware ? 'uniform float uNight;\n' : '';
    const nightFade = nightAware ? '\ndiffuseColor.a *= (1.0 - smoothstep(0.14, 0.55, uNight) * 0.86);' : '';
    shader.fragmentShader = 'varying float vAoDist;\n' + nightHeader + shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.a *= (1.0 - smoothstep(85.0, 195.0, vAoDist));' + nightFade
    );
  };
  mat.customProgramCacheKey = () => `t3a_${key}_v1`;
  mat.name = `local_${key}`;
  _aoMatCache.set(key, mat);
  return mat;
}

// ============================================================================
// Surface-Aligned Physical Meter UV Projection (1.0 UV unit = 1.0 meter)
// Matches T1's exact UV contract across walls, roofs, moldings, and arches!
// ============================================================================

export function assignMeterUVs(geom, { uvScale = 1.0, uOffset = 0, vOffset = 0 } = {}) {
  const pos = geom.attributes.position;
  if (!pos || pos.count === 0) return geom;
  const count = pos.count;
  const uvs = new Float32Array(count * 2);

  const ax = 0, ay = 0, az = 0;
  for (let i = 0; i < count; i += 3) {
    if (i + 2 >= count) break;
    const x0 = pos.getX(i),     y0 = pos.getY(i),     z0 = pos.getZ(i);
    const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
    const x2 = pos.getX(i + 2), y2 = pos.getY(i + 2), z2 = pos.getZ(i + 2);

    const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
    const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-9) {
      nx = 0; ny = 1; nz = 0;
    } else {
      nx /= nLen; ny /= nLen; nz /= nLen;
    }

    let tx, ty, tz, bx, by, bz;
    if (Math.abs(ny) > 0.80) {
      // Horizontal / near-flat surface (floors, sills, treads, flat decks)
      tx = 1; ty = 0; tz = 0;
      bx = 0; by = 0; bz = ny >= 0 ? -1 : 1;
    } else {
      // Vertical walls AND sloped roofs (mansard, hip, gable):
      // t = horizontal eave-aligned right tangent = normalize(UP x N) = normalize(nz, 0, -nx)
      const hLen = Math.hypot(nz, nx) || 1;
      tx = nz / hLen; ty = 0; tz = -nx / hLen;
      // b = up-slope bitangent = N x T (points straight up on vertical walls, up-slope on roofs!)
      bx = ny * tz - nz * ty;
      by = nz * tx - nx * tz;
      bz = nx * ty - ny * tx;
      const bLen = Math.hypot(bx, by, bz) || 1;
      bx /= bLen; by /= bLen; bz /= bLen;
    }

    const pts = [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]];
    for (let k = 0; k < 3; k++) {
      const p = pts[k];
      const u = (p[0] * tx + p[1] * ty + p[2] * tz) * uvScale + uOffset;
      const v = (p[0] * bx + p[1] * by + p[2] * bz) * uvScale + vOffset;
      uvs[(i + k) * 2] = u;
      uvs[(i + k) * 2 + 1] = v;
    }
  }
  void ax; void ay; void az;
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geom;
}

/** Scale existing parametric cylinder/lathe [0..1] UVs to exact meters. */
export function scaleUVs(geom, uScale, vScale) {
  const uv = geom.attributes.uv;
  if (!uv) return geom;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  }
  return geom;
}

// ============================================================================
// PBR Material-Bucketed Landmark Builder (1 draw call per material ID)
// ============================================================================

export class RealLandmarkBuilder {
  constructor(ctx, name) {
    this.ctx = ctx;
    this.name = name;
    this.buckets = new Map();
    this.aoPos = [];
    this.aoCol = [];
    this.glassAoPos = [];
    this.glassAoCol = [];
    this.meta = {
      lamps: [],
      colliderBoxes: [],
    };
  }

  /** Push a world-space architectural AO/weathering quad (CCW p0->p1->p2->p3, linear RGBA [r,g,b,a]). */
  addAOQuad(p0, p1, p2, p3, c0, c1, c2, c3, { nightAware = false } = {}) {
    const pos = nightAware ? this.glassAoPos : this.aoPos;
    const col = nightAware ? this.glassAoCol : this.aoCol;
    pos.push(
      p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2],
      p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]
    );
    col.push(
      c0[0], c0[1], c0[2], c0[3], c1[0], c1[1], c1[2], c1[3], c2[0], c2[1], c2[2], c2[3],
      c0[0], c0[1], c0[2], c0[3], c2[0], c2[1], c2[2], c2[3], c3[0], c3[1], c3[2], c3[3]
    );
  }

  /** Push a building-local AO quad: a,b,c,d are [lx, y, lz] in frame space. */
  addLocalAOQuad(frame, a, b, c, d, c0, c1, c2, c3, opts = null) {
    const [ax, az] = frame.toWorld(a[0], a[2]);
    const [bx, bz] = frame.toWorld(b[0], b[2]);
    const [cx, cz] = frame.toWorld(c[0], c[2]);
    const [dx, dz] = frame.toWorld(d[0], d[2]);
    this.addAOQuad(
      [ax, a[1], az], [bx, b[1], bz], [cx, c[1], cz], [dx, d[1], dz],
      c0, c1, c2, c3, opts || undefined
    );
  }

  /** Place a vertical architectural AO gradient strip along wall edge (lx0,lz0)->(lx1,lz1) spanning y0..y1. */
  addWallAOStrip(frame, lx0, lz0, lx1, lz1, y0, y1, colBot, colTop, normalOff = 0.015, opts = null) {
    const dx = lx1 - lx0, dz = lz1 - lz0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05 || y1 - y0 < 0.02) return;
    const nx = -dz / len, nz = dx / len;
    const ox = nx * normalOff, oz = nz * normalOff;
    this.addLocalAOQuad(
      frame,
      [lx0 + ox, y0, lz0 + oz],
      [lx1 + ox, y0, lz1 + oz],
      [lx1 + ox, y1, lz1 + oz],
      [lx0 + ox, y1, lz0 + oz],
      colBot, colBot, colTop, colTop, opts
    );
  }

  /** Wrap a horizontal contact-shadow strip around every outer edge of a CCW footprint ring. */
  addFootprintAOStrip(frame, ring, y0, y1, colBot, colTop, normalOff = 0.018, inset = 0) {
    const worldRing = inset !== 0 ? offsetRing(ring, inset) : ensureCCW(ring);
    if (worldRing.length < 3) return;
    const lr = worldRing.map(([x, z]) => frame.toLocal(x, z));
    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], b = lr[(i + 1) % lr.length];
      this.addWallAOStrip(frame, a[0], a[1], b[0], b[1], y0, y1, colBot, colTop, normalOff);
    }
  }

  /** Ground/floor-contact shadow collar around a column, pilaster, or pier foot at (lx, y0, lz). */
  addBaseContactAO(frame, lx, y0, lz, sx, sz, spread = 0.40, alpha = 0.46) {
    const hx = sx * 0.5, hz = sz * 0.5;
    const ox = hx + spread, oz = hz + spread;
    const y = y0 + 0.016;
    const dark = [0.02, 0.022, 0.028, alpha];
    const clear = [0.02, 0.022, 0.028, 0.0];
    // 4 trapezoid aprons around base (+Z, -Z, +X, -X) facing upward (+Y)
    this.addLocalAOQuad(frame, [lx - hx, y, lz + hz], [lx - ox, y, lz + oz], [lx + ox, y, lz + oz], [lx + hx, y, lz + hz], dark, clear, clear, dark);
    this.addLocalAOQuad(frame, [lx + hx, y, lz - hz], [lx + ox, y, lz - oz], [lx - ox, y, lz - oz], [lx - hx, y, lz - hz], dark, clear, clear, dark);
    this.addLocalAOQuad(frame, [lx + hx, y, lz + hz], [lx + ox, y, lz + oz], [lx + ox, y, lz - oz], [lx + hx, y, lz - hz], dark, clear, clear, dark);
    this.addLocalAOQuad(frame, [lx - hx, y, lz - hz], [lx - ox, y, lz - oz], [lx - ox, y, lz + oz], [lx - hx, y, lz + hz], dark, clear, clear, dark);
    // Vertical rising foot darkening on the 4 shaft/plinth sides
    const footH = Math.min(0.65, spread * 1.4);
    const vDark = [0.02, 0.022, 0.028, alpha * 0.78];
    this.addWallAOStrip(frame, lx - hx, lz + hz, lx + hx, lz + hz, y0, y0 + footH, vDark, clear, 0.014);
    this.addWallAOStrip(frame, lx + hx, lz - hz, lx - hx, lz - hz, y0, y0 + footH, vDark, clear, 0.014);
    this.addWallAOStrip(frame, lx + hx, lz + hz, lx + hx, lz - hz, y0, y0 + footH, vDark, clear, 0.014);
    this.addWallAOStrip(frame, lx - hx, lz - hz, lx - hx, lz + hz, y0, y0 + footH, vDark, clear, 0.014);
  }

  _bucket(matId) {
    let list = this.buckets.get(matId);
    if (!list) {
      list = [];
      this.buckets.set(matId, list);
    }
    return list;
  }

  /**
   * Add a geometry into a T1 material bucket.
   * Note: UVs are projected in local geometry space BEFORE applying `matrix`
   * so brick courses, shingles, and stone blocks align cleanly with each building's walls!
   */
  add(matId, geom, opts = null) {
    if (!geom) return;
    let g = geom.index ? geom.toNonIndexed() : geom.clone();
    // Strip unused attributes so mergeGeometries stays strictly uniform: position + normal + uv
    for (const attr of Object.keys(g.attributes)) {
      if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
        g.deleteAttribute(attr);
      }
    }
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) {
      g.dispose();
      return;
    }

    if (!opts || !opts.preserveUV) {
      assignMeterUVs(g, {
        uvScale: (opts && opts.uvScale) || 1.0,
        uOffset: (opts && opts.uOffset) || 0,
        vOffset: (opts && opts.vOffset) || 0,
      });
    } else if (!g.attributes.uv) {
      assignMeterUVs(g);
    }

    if (opts && opts.matrix) {
      g.applyMatrix4(opts.matrix);
    }
    // Strip zero-area degenerate triangles so every vertex normal has finite unit length
    {
      const pAttr = g.attributes.position;
      const uAttr = g.attributes.uv;
      const nAttr = g.attributes.normal;
      let hasDegen = false;
      for (let i = 0; i + 2 < pAttr.count; i += 3) {
        const ax = pAttr.getX(i), ay = pAttr.getY(i), az = pAttr.getZ(i);
        const e1x = pAttr.getX(i + 1) - ax, e1y = pAttr.getY(i + 1) - ay, e1z = pAttr.getZ(i + 1) - az;
        const e2x = pAttr.getX(i + 2) - ax, e2y = pAttr.getY(i + 2) - ay, e2z = pAttr.getZ(i + 2) - az;
        const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
        if (cx * cx + cy * cy + cz * cz < 1e-10) { hasDegen = true; break; }
      }
      let hasBadNorm = false;
      if (!hasDegen && nAttr) {
        for (let i = 0; i < nAttr.count; i++) {
          const nl = Math.hypot(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
          if (!Number.isFinite(nl) || nl < 1e-3) { hasBadNorm = true; break; }
        }
      }
      if (hasDegen) {
        const fPos = [], fUv = [], fNrm = [];
        for (let i = 0; i + 2 < pAttr.count; i += 3) {
          const ax = pAttr.getX(i), ay = pAttr.getY(i), az = pAttr.getZ(i);
          const e1x = pAttr.getX(i + 1) - ax, e1y = pAttr.getY(i + 1) - ay, e1z = pAttr.getZ(i + 1) - az;
          const e2x = pAttr.getX(i + 2) - ax, e2y = pAttr.getY(i + 2) - ay, e2z = pAttr.getZ(i + 2) - az;
          const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
          if (cx * cx + cy * cy + cz * cz < 1e-10) continue;
          for (let k = 0; k < 3; k++) {
            const idx = i + k;
            fPos.push(pAttr.getX(idx), pAttr.getY(idx), pAttr.getZ(idx));
            if (uAttr) fUv.push(uAttr.getX(idx), uAttr.getY(idx));
            if (nAttr) fNrm.push(nAttr.getX(idx), nAttr.getY(idx), nAttr.getZ(idx));
          }
        }
        g.dispose();
        if (!fPos.length) return;
        g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
        if (fUv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
        if (fNrm.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(fNrm, 3));
        g.computeVertexNormals();
      } else if (!nAttr || hasBadNorm || (opts && opts.recomputeNormals)) {
        g.computeVertexNormals();
      }
    }

    this._bucket(matId).push(g);
  }

  /** Add a world-oriented box with bottom at y0. */
  addBox(matId, x, y0, z, sx, sy, sz, rotY = 0, opts = null) {
    if (sx <= 0.001 || sy <= 0.001 || sz <= 0.001) return;
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Matrix4();
    if (rotY !== 0) {
      m.makeRotationY(rotY);
      m.setPosition(x, y0 + sy * 0.5, z);
    } else {
      m.makeTranslation(x, y0 + sy * 0.5, z);
    }
    this.add(matId, g, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  /** Add a building-local box with bottom at y0. */
  addLocalBox(matId, frame, lx, y0, lz, sx, sy, sz, localRotY = 0, opts = null) {
    if (sx <= 0.001 || sy <= 0.001 || sz <= 0.001) return;
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = frame.localMatrix(lx, y0 + sy * 0.5, lz, localRotY);
    this.add(matId, g, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  /** Add a smooth cylinder in local space with true meter cylindrical UVs. */
  addLocalCyl(matId, frame, lx, y0, lz, rTop, rBot, h, segs = 16, opts = null) {
    if (h <= 0.001) return;
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    const rAvg = Math.max(0.05, (rTop + rBot) * 0.5);
    scaleUVs(g, 2 * Math.PI * rAvg, h);
    const m = frame.localMatrix(lx, y0 + h * 0.5, lz, 0);
    this.add(matId, g, Object.assign({ preserveUV: true }, opts, { matrix: m }));
    g.dispose();
  }

  /** Add a world cylinder with true meter cylindrical UVs. */
  addWorldCyl(matId, x, y0, z, rTop, rBot, h, segs = 16, opts = null) {
    if (h <= 0.001) return;
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    const rAvg = Math.max(0.05, (rTop + rBot) * 0.5);
    scaleUVs(g, 2 * Math.PI * rAvg, h);
    const m = new THREE.Matrix4().makeTranslation(x, y0 + h * 0.5, z);
    this.add(matId, g, Object.assign({ preserveUV: true }, opts, { matrix: m }));
    g.dispose();
  }

  /** Add a LatheGeometry profile in local space: points = [[radius, y], ...]. */
  addLocalLathe(matId, frame, lx, y0, lz, profile, segs = 18, opts = null) {
    const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
    const g = new THREE.LatheGeometry(pts, segs);
    let maxR = 0.1, minY = Infinity, maxY = -Infinity;
    for (const [r, y] of profile) {
      if (r > maxR) maxR = r;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    scaleUVs(g, 2 * Math.PI * maxR, Math.max(0.1, maxY - minY));
    const m = frame.localMatrix(lx, y0, lz, (opts && opts.localRotY) || 0);
    this.add(matId, g, Object.assign({ preserveUV: true }, opts, { matrix: m }));
    g.dispose();
  }

  /** Add a LatheGeometry profile in world space. */
  addWorldLathe(matId, x, y0, z, profile, segs = 16, opts = null) {
    const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
    const g = new THREE.LatheGeometry(pts, segs);
    let maxR = 0.1, minY = Infinity, maxY = -Infinity;
    for (const [r, y] of profile) {
      if (r > maxR) maxR = r;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    scaleUVs(g, 2 * Math.PI * maxR, Math.max(0.1, maxY - minY));
    const m = new THREE.Matrix4().makeTranslation(x, y0, z);
    this.add(matId, g, Object.assign({ preserveUV: true }, opts, { matrix: m }));
    g.dispose();
  }

  /** Add a triangular prism (pediment / gable) in local space, base at y0. */
  addLocalTriPrism(matId, frame, lx, y0, lz, width, height, depth, localRotY = 0, opts = null) {
    if (width <= 0.001 || height <= 0.001 || depth <= 0.001) return;
    const shape = new THREE.Shape();
    shape.moveTo(-width * 0.5, 0);
    shape.lineTo(width * 0.5, 0);
    shape.lineTo(0, height);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    g.translate(0, 0, -depth * 0.5);
    const m = frame.localMatrix(lx, y0, lz, localRotY);
    this.add(matId, g, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  /** Extrude a footprint polygon in local frame so horizontal UVs align with walls! */
  addFootprintExtrude(matId, frame, ring, y0, y1, holes = [], inset = 0, opts = null) {
    const h = y1 - y0;
    if (h <= 0.001) return;
    const worldRing = inset !== 0 ? offsetRing(ring, inset) : ensureCCW(ring);
    if (worldRing.length < 3) return;
    const localRing = worldRing.map(([x, z]) => frame.toLocal(x, z));

    const shape = new THREE.Shape();
    shape.moveTo(localRing[0][0], -localRing[0][1]);
    for (let i = 1; i < localRing.length; i++) {
      shape.lineTo(localRing[i][0], -localRing[i][1]);
    }
    shape.closePath();

    if (holes && holes.length) {
      for (const hRing of holes) {
        const cw = ensureCW(hRing);
        if (cw.length < 3) continue;
        const lHole = cw.map(([x, z]) => frame.toLocal(x, z));
        const path = new THREE.Path();
        path.moveTo(lHole[0][0], -lHole[0][1]);
        for (let i = 1; i < lHole.length; i++) path.lineTo(lHole[i][0], -lHole[i][1]);
        path.closePath();
        shape.holes.push(path);
      }
    }

    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y0, 0);
    const m = frame.localMatrix(0, 0, 0, 0);
    this.add(matId, g, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  recordLamp(x, y, z) {
    this.meta.lamps.push([x, y, z]);
  }

  build() {
    const group = new THREE.Group();
    group.name = this.name;
    let drawCalls = 0;
    let triangles = 0;
    const materials = [];

    for (const [matId, list] of this.buckets.entries()) {
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      list.length = 0;
      if (!merged) continue;
      const mat = resolveMaterial(this.ctx, matId);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${this.name}_${matId}`;
      const isGlow = matId === 'lamp_globe';
      mesh.castShadow = !NON_SHADOW_CASTERS.has(matId);
      mesh.receiveShadow = !isGlow && matId !== 'interior_dark';
      group.add(mesh);
      drawCalls += 1;
      triangles += Math.round((merged.attributes.position.count || 0) / 3);
      materials.push(matId);
    }

    const emitAO = (posArr, colArr, nightAware) => {
      if (!posArr.length) return;
      const g = new THREE.BufferGeometry();
      const vCount = posArr.length / 3;
      g.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 4));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(vCount * 2), 2));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, resolveAOMaterial(nightAware));
      mesh.name = `${this.name}_${nightAware ? 'ao_glass' : 'ao_shadow'}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 2;
      mesh.raycast = () => {};
      group.add(mesh);
      drawCalls += 1;
      triangles += Math.round(vCount / 3);
      materials.push(nightAware ? 'ao_glass' : 'ao_shadow');
    };
    emitAO(this.aoPos, this.aoCol, false);
    emitAO(this.glassAoPos, this.glassAoCol, true);

    group.userData.stats = { drawCalls, triangles, materials };
    group.userData.lamps = this.meta.lamps;
    return group;
  }
}

// ============================================================================
// REAL-DEPTH PIERCED MASONRY WALL WITH TRUE RECESSED WINDOWS & DOORS
// Uses THREE.Shape holes + ExtrudeGeometry so every opening has genuine
// 0.24-0.32m brick/stone jambs, arch intrados, sills, lintels, sashes & muntins!
// ============================================================================

function makeOpeningPath(u, yRel, w, h, arch = 'rect', archRise = 0) {
  const hw = w * 0.5;
  const path = new THREE.Path();
  path.moveTo(u - hw, yRel);
  path.lineTo(u + hw, yRel);

  if (arch === 'round') {
    const r = Math.min(hw, h * 0.48);
    const springY = yRel + h - r;
    path.lineTo(u + hw, springY);
    const segs = 12;
    for (let i = 1; i <= segs; i++) {
      const a = (Math.PI * i) / segs;
      path.lineTo(u + Math.cos(a) * hw, springY + Math.sin(a) * r);
    }
    path.lineTo(u - hw, yRel);
  } else if (arch === 'segmental') {
    const rise = archRise > 0 ? Math.min(archRise, hw * 0.65) : Math.min(w * 0.14, 0.26);
    const springY = yRel + h - rise;
    path.lineTo(u + hw, springY);
    // Circular arc through (+hw, 0), (0, rise), (-hw, 0)
    const R = (hw * hw + rise * rise) / (2 * rise);
    const cy = springY + rise - R;
    const halfAng = Math.asin(Math.min(0.999, hw / R));
    const segs = 8;
    for (let i = 1; i <= segs; i++) {
      const a = Math.PI * 0.5 - halfAng + (2 * halfAng * i) / segs;
      path.lineTo(u + Math.cos(a) * R, cy + Math.sin(a) * R);
    }
    path.lineTo(u - hw, yRel);
  } else {
    path.lineTo(u + hw, yRel + h);
    path.lineTo(u - hw, yRel + h);
    path.lineTo(u - hw, yRel);
  }
  path.closePath();
  return path;
}

/**
 * Build a raised curved brick/stone arch brow hood molding proud of a pierced wall!
 */
function buildArchHoodGeometry(w, rise, arch, bandThickness, depth) {
  const hw = w * 0.5;
  const shape = new THREE.Shape();
  const segs = arch === 'round' ? 14 : 10;

  if (arch === 'round') {
    const rIn = hw;
    const rOut = hw + bandThickness;
    shape.moveTo(rIn, -0.06);
    shape.lineTo(rOut, -0.06);
    for (let i = 0; i <= segs; i++) {
      const a = (Math.PI * i) / segs;
      shape.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    }
    shape.lineTo(-rOut, -0.06);
    shape.lineTo(-rIn, -0.06);
    for (let i = segs; i >= 0; i--) {
      const a = (Math.PI * i) / segs;
      shape.lineTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    }
  } else {
    const r = Math.max(0.05, Math.min(rise, hw * 0.65));
    const R = (hw * hw + r * r) / (2 * r);
    const cy = r - R;
    const halfAng = Math.asin(Math.min(0.999, hw / R));
    const rOut = R + bandThickness;
    const halfAngOut = Math.min(Math.PI * 0.48, halfAng * 1.08);
    shape.moveTo(Math.cos(Math.PI * 0.5 - halfAng) * R, cy + Math.sin(Math.PI * 0.5 - halfAng) * R);
    shape.lineTo(Math.cos(Math.PI * 0.5 - halfAngOut) * rOut, cy + Math.sin(Math.PI * 0.5 - halfAngOut) * rOut);
    for (let i = 1; i <= segs; i++) {
      const a = Math.PI * 0.5 - halfAngOut + (2 * halfAngOut * i) / segs;
      shape.lineTo(Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
    }
    shape.lineTo(Math.cos(Math.PI * 0.5 + halfAng) * R, cy + Math.sin(Math.PI * 0.5 + halfAng) * R);
    for (let i = segs - 1; i >= 0; i--) {
      const a = Math.PI * 0.5 - halfAng + (2 * halfAng * i) / segs;
      shape.lineTo(Math.cos(a) * R, cy + Math.sin(a) * R);
    }
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
}

/**
 * Build a TRUE RECESSED masonry facade panel between two points (lx0,lz0)->(lx1,lz1) in local frame,
 * spanning y0..y1, extruded INWARD by `depth` (so outer face sits EXACTLY on the OSM footprint wall!).
 *
 * Outward normal follows CCW footprint convention: tangent T = normalize((lx1-lx0, lz1-lz0)),
 * outward N = (-Tz, Tx).
 */
export function addPiercedWall(builder, frame, lx0, lz0, lx1, lz1, y0, y1, wallMat, openings = [], {
  depth = 0.36,
  backingMat = 'interior_dark',
  includeBacking = true,
  weathering = true,
} = {}) {
  const dx = lx1 - lx0;
  const dz = lz1 - lz0;
  const len = Math.hypot(dx, dz);
  const wallH = y1 - y0;
  if (len < 0.1 || wallH < 0.1) return;

  const tx = dx / len, tz = dz / len;
  // Outward normal for CCW ring in XZ: (-tz, tx)
  const nx = -tz, nz = tx;
  // Local rotation mapping wall-local +X -> (tx, tz), wall-local +Z -> (nx, nz):
  // frame.localMatrix maps local X -> (c*rx - s*fx, ...), local Z -> (s*rx + c*fx, ...)
  // So in frame-local coords: c = tx, s = -tz => wallRotY = atan2(-tz, tx)
  const wallRotY = Math.atan2(-tz, tx);
  const mx = (lx0 + lx1) * 0.5;
  const mz = (lz0 + lz1) * 0.5;

  // Wall-local coordinates: X in [-len/2, +len/2], Y in [0, wallH], Z = 0 is OUTER face, Z = -depth is INNER face.
  const wallMatrix = (wx, wy, wz) => {
    const flx = mx + tx * wx + nx * wz;
    const flz = mz + tz * wx + nz * wz;
    return frame.localMatrix(flx, y0 + wy, flz, wallRotY);
  };
  const wallLocalPt = (wx, wy, wz) => [mx + tx * wx + nx * wz, y0 + wy, mz + tz * wx + nz * wz];

  // Clamp & validate openings strictly inside wall bounds so Three.js earcut never fails
  const valid = [];
  for (const op of openings) {
    const u = op.u - len * 0.5; // convert [0..len] -> [-len/2..+len/2]
    const w = op.w;
    const h = op.h;
    const yRel = op.y - y0;
    if (w < 0.15 || h < 0.15) continue;
    if (u - w * 0.5 < -len * 0.5 + 0.08 || u + w * 0.5 > len * 0.5 - 0.08) continue;
    if (yRel < 0.06 || yRel + h > wallH - 0.06) continue;
    valid.push(Object.assign({}, op, { uC: u, yRel }));
  }

  // 1. Extrude the masonry wall shell INWARD (from Z = -depth to Z = 0) with punched holes!
  const shape = new THREE.Shape();
  shape.moveTo(-len * 0.5, 0);
  shape.lineTo(len * 0.5, 0);
  shape.lineTo(len * 0.5, wallH);
  shape.lineTo(-len * 0.5, wallH);
  shape.closePath();

  for (const op of valid) {
    shape.holes.push(makeOpeningPath(op.uC, op.yRel, op.w, op.h, op.arch || 'rect', op.archRise || 0));
  }

  const wallGeo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 6 });
  wallGeo.translate(0, 0, -depth); // front face at Z = 0, back face at Z = -depth
  builder.add(wallMat, wallGeo, { matrix: wallMatrix(0, 0, 0) });
  wallGeo.dispose();

  // 2. Dark interior backing sheet behind the openings (prevents sky bleed-through at oblique angles)
  if (includeBacking && valid.length > 0) {
    const bg = new THREE.BoxGeometry(Math.max(0.1, len - 0.14), Math.max(0.1, wallH - 0.14), 0.06);
    builder.add(backingMat, bg, { matrix: wallMatrix(0, wallH * 0.5, -depth - 0.04) });
    bg.dispose();
  }

  // 3. Populate every punched opening with REAL recessed 3D frames, double-hung sashes, muntins, glass, sills & hoods!
  for (const op of valid) {
    const u = op.uC;
    const w = op.w;
    const h = op.h;
    const yRel = op.yRel;
    const arch = op.arch || 'rect';
    const archRise = op.archRise || (arch === 'segmental' ? Math.min(w * 0.14, 0.24) : arch === 'round' ? Math.min(w * 0.5, h * 0.48) : 0);
    const rectH = h - archRise;

    const frameMat = op.frameMat || 'wood_painted';
    const sillMat = op.sillMat || 'sandstone';
    const lintelMat = op.lintelMat || null;
    const glassMat = op.glassMat || 'glass';
    const revealZ = -Math.min(depth - 0.05, op.reveal != null ? op.reveal : depth * 0.76);

    const addLocal = (matId, sx, sy, sz, ox, oy, oz) => {
      if (sx <= 0.002 || sy <= 0.002 || sz <= 0.002) return;
      const g = new THREE.BoxGeometry(sx, sy, sz);
      builder.add(matId, g, { matrix: wallMatrix(u + ox, yRel + oy, oz) });
      g.dispose();
    };

    // A. Projecting Window Sill (or Door Threshold) extending +0.14m proud of wall!
    const sillW = w + (op.sillExtend != null ? op.sillExtend : 0.24);
    const sillH = op.sillH || 0.14;
    if (op.sill !== false) {
      const sillD = depth * 0.72 + 0.15;
      addLocal(sillMat, sillW, sillH, sillD, 0, -sillH * 0.45, -depth * 0.26 + 0.12);
      // Subtle sill lug / underside shadow lip
      if (op.sillCorbels) {
        addLocal(sillMat, 0.14, 0.10, 0.14, -sillW * 0.44, -sillH - 0.02, 0.07);
        addLocal(sillMat, 0.14, 0.10, 0.14,  sillW * 0.44, -sillH - 0.02, 0.07);
      }
      // Crisp sill underside shadow + subtle twin rain-runoff weathering streaks (reads clearly at 40m!)
      if (!op.isDoor && yRel > 0.35) {
        const dropH = Math.min(0.46, yRel - 0.04);
        const sTop = yRel - sillH * 0.85;
        const sBot = sTop - dropH;
        const shDark = [0.02, 0.022, 0.028, 0.56];
        const shClear = [0.02, 0.022, 0.028, 0.0];
        builder.addLocalAOQuad(
          frame,
          wallLocalPt(u - sillW * 0.50, sBot, 0.015),
          wallLocalPt(u + sillW * 0.50, sBot, 0.015),
          wallLocalPt(u + sillW * 0.50, sTop, 0.015),
          wallLocalPt(u - sillW * 0.50, sTop, 0.015),
          shClear, shClear, shDark, shDark
        );
        // Subtle historic sill-corner rainwater weathering streaks descending down the brick below
        if (weathering && yRel > 0.95) {
          const runH = Math.min(1.05, yRel - 0.12);
          const runCol = [0.06, 0.035, 0.028, 0.20];
          const runClr = [0.06, 0.035, 0.028, 0.0];
          for (const side of [-1, 1]) {
            const rx = u + side * (sillW * 0.44);
            builder.addLocalAOQuad(
              frame,
              wallLocalPt(rx - 0.16, sTop - runH, 0.013),
              wallLocalPt(rx + 0.16, sTop - runH, 0.013),
              wallLocalPt(rx + 0.12, sTop, 0.013),
              wallLocalPt(rx - 0.12, sTop, 0.013),
              runClr, runClr, runCol, runCol
            );
          }
        }
      }
    }

    // Deep baked architectural AO inside the 3D window/door masonry reveal (jambs + top/arch soffit)
    // Makes every opening read as a deeply punched 3D cavity at 5m and 40m even on shaded North walls!
    {
      const rDeep = [0.012, 0.015, 0.020, 0.78];
      const rEdge = [0.012, 0.015, 0.020, 0.20];
      const zIn = Math.min(-0.05, revealZ + 0.02);
      const zOut = -0.008;
      // Left inner brick jamb (faces +X)
      builder.addLocalAOQuad(
        frame,
        wallLocalPt(u - w * 0.5 + 0.010, yRel + 0.02, zOut),
        wallLocalPt(u - w * 0.5 + 0.010, yRel + 0.02, zIn),
        wallLocalPt(u - w * 0.5 + 0.010, yRel + rectH - 0.02, zIn),
        wallLocalPt(u - w * 0.5 + 0.010, yRel + rectH - 0.02, zOut),
        rEdge, rDeep, rDeep, rEdge
      );
      // Right inner brick jamb (faces -X)
      builder.addLocalAOQuad(
        frame,
        wallLocalPt(u + w * 0.5 - 0.010, yRel + 0.02, zIn),
        wallLocalPt(u + w * 0.5 - 0.010, yRel + 0.02, zOut),
        wallLocalPt(u + w * 0.5 - 0.010, yRel + rectH - 0.02, zOut),
        wallLocalPt(u + w * 0.5 - 0.010, yRel + rectH - 0.02, zIn),
        rDeep, rEdge, rEdge, rDeep
      );
      // Top reveal soffit (faces downward into cavity) for rectangular AND arched openings!
      const sDeep = [0.012, 0.015, 0.020, 0.82];
      const sEdge = [0.012, 0.015, 0.020, 0.30];
      if (arch === 'rect') {
        builder.addLocalAOQuad(
          frame,
          wallLocalPt(u - w * 0.5 + 0.02, yRel + h - 0.010, zIn),
          wallLocalPt(u + w * 0.5 - 0.02, yRel + h - 0.010, zIn),
          wallLocalPt(u + w * 0.5 - 0.02, yRel + h - 0.010, zOut),
          wallLocalPt(u - w * 0.5 + 0.02, yRel + h - 0.010, zOut),
          sDeep, sDeep, sEdge, sEdge
        );
      } else {
        // Curved inner arch soffit shadow band (4 smooth chord segments hugging the inside of the brick arch)
        const hw = w * 0.5 - 0.012;
        const segs = 4;
        const archPt = (t) => {
          const ang = Math.PI * (1 - t);
          if (arch === 'round') {
            return [u + Math.cos(ang) * hw, yRel + rectH + Math.sin(ang) * Math.max(0.05, archRise - 0.01)];
          }
          const r = Math.max(0.05, Math.min(archRise, hw * 0.65));
          const R = (hw * hw + r * r) / (2 * r);
          const cy = yRel + rectH + (r - R);
          const halfA = Math.asin(Math.min(0.999, hw / R));
          const a = Math.PI * 0.5 + halfA - 2 * halfA * t;
          return [u + Math.cos(a) * R, cy + Math.sin(a) * R - 0.01];
        };
        for (let k = 0; k < segs; k++) {
          const [x0, y0a] = archPt(k / segs);
          const [x1, y1a] = archPt((k + 1) / segs);
          builder.addLocalAOQuad(
            frame,
            wallLocalPt(x0, y0a, zIn),
            wallLocalPt(x1, y1a, zIn),
            wallLocalPt(x1, y1a, zOut),
            wallLocalPt(x0, y0a, zOut),
            sDeep, sDeep, sEdge, sEdge
          );
        }
      }
    }

    const addGlassPane = (matId, pw, ph, ox, oy, oz) => {
      if (pw <= 0.04 || ph <= 0.04) return;
      const g = new THREE.PlaneGeometry(pw, ph);
      builder.add(matId, g, { matrix: wallMatrix(u + ox, yRel + oy, oz), preserveUV: true });
      g.dispose();
    };

    // B. Header: Flat stone lintel, splayed brick jack-arch + keystone, OR curved raised brick/stone arch hood!
    if (op.hoodMat && (arch === 'round' || arch === 'segmental')) {
      const hoodThick = op.hoodThick || 0.17;
      const hoodGeo = buildArchHoodGeometry(w, archRise, arch, hoodThick, 0.14);
      const springRelY = yRel + rectH;
      builder.add(op.hoodMat, hoodGeo, { matrix: wallMatrix(u, springRelY, -0.01) });
      hoodGeo.dispose();
    } else if (lintelMat && arch === 'rect') {
      const lintelH = op.lintelH || 0.22;
      const lintelW = w + (op.lintelExtend != null ? op.lintelExtend : 0.26);
      addLocal(lintelMat, lintelW, lintelH, 0.14, 0, h + lintelH * 0.5, 0.045);
    }

    if (op.keystone) {
      const ksMat = op.keystoneMat || 'sandstone';
      const ksH = op.keystoneH || 0.36;
      const ksW = op.keystoneW || 0.24;
      // Subtle proud splayed brick jack-arch lintel flanking the central limestone keystone (Mackay Mines & Thompson!)
      addLocal(wallMat, w + 0.16, ksH * 0.80, 0.06, 0, h + ksH * 0.36, 0.025);
      // Tapered limestone keystone prism proud of the brick jack-arch
      addLocal(ksMat, ksW, ksH, 0.13, 0, h + ksH * 0.42, 0.05);
      addLocal(ksMat, ksW * 1.18, 0.09, 0.15, 0, h + ksH * 0.85, 0.055);
    }

    // C. Door vs Window interior assembly inside the real recess!
    if (op.isDoor) {
      const doorMat = op.doorMat || 'wood_door';
      const casingW = 0.12;
      // Molded door surround casing
      addLocal(frameMat, casingW, rectH, 0.14, -w * 0.5 + casingW * 0.5, rectH * 0.5, revealZ + 0.05);
      addLocal(frameMat, casingW, rectH, 0.14,  w * 0.5 - casingW * 0.5, rectH * 0.5, revealZ + 0.05);
      addLocal(frameMat, w, casingW, 0.14, 0, rectH - casingW * 0.5, revealZ + 0.05);

      const transomH = op.transomH != null ? op.transomH : (arch !== 'rect' ? archRise + 0.32 : 0.48);
      const leafH = Math.max(2.0, h - transomH);
      const innerW = w - casingW * 2;

      // Transom bar & reflective glazed transom above door
      addLocal(frameMat, w, 0.11, 0.14, 0, leafH, revealZ + 0.05);
      const transGlassH = Math.max(0.25, h - leafH - 0.05);
      addGlassPane(glassMat, innerW, transGlassH, 0, leafH + transGlassH * 0.5, revealZ + 0.01);

      // Double paneled door leaves (2 leaves with raised stiles/rails & recessed panels or upper glazing!)
      const leafW = innerW * 0.5 - 0.025;
      for (const side of [-1, 1]) {
        const lx = side * (leafW * 0.5 + 0.015);
        // Solid door panel core
        addLocal(doorMat, leafW, leafH, 0.07, lx, leafH * 0.5, revealZ - 0.02);
        // Raised stiles & rails creating genuine recessed door panels!
        const stileW = Math.min(0.14, leafW * 0.22);
        addLocal(doorMat, stileW, leafH, 0.10, lx - leafW * 0.5 + stileW * 0.5, leafH * 0.5, revealZ);
        addLocal(doorMat, stileW, leafH, 0.10, lx + leafW * 0.5 - stileW * 0.5, leafH * 0.5, revealZ);
        addLocal(doorMat, leafW, 0.22, 0.10, lx, 0.11, revealZ); // kick rail
        addLocal(doorMat, leafW, 0.16, 0.10, lx, leafH * 0.44, revealZ); // lock rail
        addLocal(doorMat, leafW, 0.16, 0.10, lx, leafH - 0.08, revealZ); // top rail
        if (op.glazedDoor) {
          addGlassPane(glassMat, leafW - stileW * 2, leafH * 0.44, lx, leafH * 0.70, revealZ + 0.024);
        } else {
          // 2nd horizontal muntin rail for 6-panel historic oak door (Mackay Mines!)
          addLocal(doorMat, leafW, 0.10, 0.10, lx, leafH * 0.72, revealZ);
          addLocal(doorMat, 0.09, leafH - 0.28, 0.10, lx, leafH * 0.5, revealZ);
        }
        // Brass/bronze door pull handle
        addLocal('bronze_patina', 0.04, 0.24, 0.08, side * 0.12, leafH * 0.42, revealZ + 0.07);
      }
      continue;
    }

    // D. Deep Two-Track Recessed Double-Hung Architectural Window Unit!
    // Layer 1: Outer stepped wood box-frame casing recessed cleanly behind the outer brick reveal
    const fThick = 0.080;
    const frameCenterZ = revealZ + 0.055;
    addLocal(frameMat, fThick, rectH, 0.14, -w * 0.5 + fThick * 0.5, rectH * 0.5, frameCenterZ);
    addLocal(frameMat, fThick, rectH, 0.14,  w * 0.5 - fThick * 0.5, rectH * 0.5, frameCenterZ);
    addLocal(frameMat, w, fThick, 0.16, 0, fThick * 0.5, frameCenterZ + 0.01); // sloped inner wood sill stool
    if (arch === 'rect') {
      addLocal(frameMat, w, fThick, 0.14, 0, h - fThick * 0.5, frameCenterZ);
    } else {
      // Curved top frame molding inside the arch!
      const archFrameGeo = buildArchHoodGeometry(w - 0.14, Math.max(0.04, archRise - 0.04), arch, 0.085, 0.13);
      builder.add(frameMat, archFrameGeo, { matrix: wallMatrix(u, yRel + rectH, revealZ - 0.01) });
      archFrameGeo.dispose();
    }

    // Layer 2 & 3: Stepped double-hung upper sash (outer track) + lower sash (inner track, 6 cm deeper!)
    // Each sash gets its own real 3D stiles, proud meeting rail, muntins, and exact-UV crown-glass pane!
    const muntinMat = op.muntinMat || frameMat;
    const subCount = op.paired ? 2 : 1;
    const centerMullionW = op.paired ? 0.13 : 0;
    if (op.paired) {
      addLocal(frameMat, centerMullionW, h - 0.04, 0.15, 0, (h - 0.04) * 0.5, frameCenterZ + 0.008);
    }
    const panesX = op.panesX != null ? op.panesX : (op.paired ? 1 : 2);
    const panesY = op.panesY != null ? op.panesY : 2;
    const subW = (w - fThick * 2 - centerMullionW) / subCount;
    const meetY = op.meetingRailFrac != null ? h * op.meetingRailFrac : h * 0.50;
    const upperTrackZ = revealZ + 0.045;
    const lowerTrackZ = revealZ - 0.015; // 6 cm step behind upper sash casts real meeting-rail shadow!
    const sashStileW = 0.042;

    for (let si = 0; si < subCount; si++) {
      const subCenterX = op.paired
        ? (si === 0 ? -(centerMullionW * 0.5 + subW * 0.5) : (centerMullionW * 0.5 + subW * 0.5))
        : 0;

      // Twin arched upper sash top casing on paired arched windows (Morrill_Hall_2008-11-08.JPG!)
      if (op.paired && (arch === 'segmental' || arch === 'round')) {
        const subArchRise = arch === 'round' ? Math.min(subW * 0.45, archRise * 0.85) : Math.min(subW * 0.24, archRise * 0.85);
        const subArchGeo = buildArchHoodGeometry(subW - 0.04, subArchRise, arch === 'round' ? 'round' : 'segmental', 0.075, 0.09);
        builder.add(frameMat, subArchGeo, { matrix: wallMatrix(u + subCenterX, yRel + rectH - subArchRise * 0.22, upperTrackZ - 0.03) });
        subArchGeo.dispose();
      }

      // Upper sash inner wood stiles (outer track)
      const upperH = Math.max(0.18, h - meetY - 0.04);
      const upperRectH = Math.max(0.12, rectH - meetY);
      if (upperRectH > 0.12) {
        addLocal(muntinMat, sashStileW, upperRectH, 0.06, subCenterX - subW * 0.5 + sashStileW * 0.5, meetY + upperRectH * 0.5, upperTrackZ);
        addLocal(muntinMat, sashStileW, upperRectH, 0.06, subCenterX + subW * 0.5 - sashStileW * 0.5, meetY + upperRectH * 0.5, upperTrackZ);
      }

      // Lower sash inner wood stiles & bottom rail (recessed 6 cm deeper in inner track!)
      const lowerH = Math.max(0.18, meetY - fThick * 0.7);
      const lowerMidY = fThick * 0.7 + lowerH * 0.5;
      addLocal(muntinMat, sashStileW, lowerH, 0.055, subCenterX - subW * 0.5 + sashStileW * 0.5, lowerMidY, lowerTrackZ);
      addLocal(muntinMat, sashStileW, lowerH, 0.055, subCenterX + subW * 0.5 - sashStileW * 0.5, lowerMidY, lowerTrackZ);
      addLocal(muntinMat, subW, 0.058, 0.058, subCenterX, fThick + 0.025, lowerTrackZ);

      // Thick double-hung horizontal meeting rail stepping cleanly out over the recessed lower sash!
      addLocal(muntinMat, subW, 0.082, 0.080, subCenterX, meetY, upperTrackZ + 0.010);

      // Upper & lower stepped glass panes with exact [0..1, 0..1] sash UVs for bowed sky/tree reflections!
      const paneW = Math.max(0.08, subW - sashStileW * 1.4);
      addGlassPane(glassMat, paneW, upperH + 0.04, subCenterX, meetY + upperH * 0.5 + 0.01, upperTrackZ - 0.018);
      addGlassPane(glassMat, paneW, lowerH + 0.04, subCenterX, lowerMidY, lowerTrackZ - 0.018);

      // Vertical muntins (stepped cleanly in upper vs lower sash tracks!)
      for (let mx = 1; mx < panesX; mx++) {
        const offX = subCenterX - subW * 0.5 + (subW * mx) / panesX;
        addLocal(muntinMat, 0.032, upperH, 0.052, offX, meetY + upperH * 0.5, upperTrackZ + 0.004);
        addLocal(muntinMat, 0.032, lowerH, 0.048, offX, lowerMidY, lowerTrackZ + 0.004);
      }
      // Horizontal muntins (upper & lower sashes in their respective stepped tracks)
      if (panesY >= 2) {
        const lowerSteps = Math.max(1, Math.floor(panesY / 2));
        const upperSteps = Math.max(1, Math.ceil(panesY / 2));
        for (let my = 1; my < lowerSteps; my++) {
          addLocal(muntinMat, subW - sashStileW * 2, 0.032, 0.048, subCenterX, fThick + (lowerH * my) / lowerSteps, lowerTrackZ + 0.004);
        }
        for (let my = 1; my < upperSteps; my++) {
          const uy = meetY + ((rectH - meetY) * my) / upperSteps;
          addLocal(muntinMat, subW - sashStileW * 2, 0.032, 0.052, subCenterX, uy, upperTrackZ + 0.006);
        }
      }
    }
  }
}

/**
 * Convenience: stamp a regular multi-story grid of pierced openings on a single wall segment!
 */
export function buildRegularOpenings(wallLen, {
  yFloors,
  winW = 1.4,
  winH = 2.4,
  spacing = 3.6,
  margin = 1.6,
  countOverride = null,
  skipPredicate = null,
  arch = 'rect',
  archRise = 0,
  paired = false,
  panesX = 2,
  panesY = 2,
  frameMat = 'wood_painted',
  muntinMat = null,
  sillMat = 'sandstone',
  lintelMat = 'sandstone',
  hoodMat = null,
  keystone = false,
  keystoneMat = 'sandstone',
  glassMat = 'glass',
} = {}) {
  const usable = wallLen - margin * 2;
  if (usable < winW + 0.2) return [];
  const count = countOverride != null ? countOverride : Math.max(1, Math.floor(usable / spacing));
  const step = usable / count;
  const openings = [];

  for (let i = 0; i < count; i++) {
    const u = margin + (i + 0.5) * step;
    for (let f = 0; f < yFloors.length; f++) {
      if (skipPredicate && skipPredicate(u, f, i, count)) continue;
      const h = Array.isArray(winH) ? winH[f] : winH;
      const w = Array.isArray(winW) ? winW[f] : winW;
      const a = Array.isArray(arch) ? arch[f] : arch;
      const px = Array.isArray(panesX) ? panesX[f] : panesX;
      const py = Array.isArray(panesY) ? panesY[f] : panesY;
      const ks = Array.isArray(keystone) ? keystone[f] : keystone;
      const lm = Array.isArray(lintelMat) ? lintelMat[f] : lintelMat;
      const hm = Array.isArray(hoodMat) ? hoodMat[f] : hoodMat;
      openings.push({
        u,
        y: yFloors[f],
        w,
        h,
        arch: a,
        archRise,
        paired,
        panesX: px,
        panesY: py,
        frameMat,
        muntinMat,
        sillMat,
        lintelMat: lm,
        hoodMat: hm,
        keystone: ks,
        keystoneMat,
        glassMat,
      });
    }
  }
  return openings;
}

// ============================================================================
// Architectural Detail Components: Columns, Cornices, Brackets, Balustrades,
// Mansard Roofs, Dormers, Hipped/Gabled Roofs, Arches, Stairs, Lamps, Benches
// ============================================================================

/**
 * True Lathe-turned Classical Column (Tuscan/Doric OR Ionic with sculpted twin volutes!).
 */
export function addClassicalColumn(builder, frame, lx, y0, lz, h, rBot, matId = 'sandstone', {
  order = 'doric', // 'doric' | 'ionic'
  segs = null,
  localRotY = 0,
} = {}) {
  const isLow = builder.ctx && builder.ctx.quality === 'low';
  const rSegs = segs != null ? (isLow ? Math.min(12, segs) : segs) : (isLow ? 12 : 20);
  const rTop = rBot * 0.85;
  const plinthH = Math.min(0.36, h * 0.05);
  const baseH = Math.min(0.38, h * 0.055);
  const capH = Math.min(0.56, h * 0.085);
  const shaftH = Math.max(0.8, h - plinthH - baseH - capH);

  // Square plinth
  builder.addLocalBox(matId, frame, lx, y0, lz, rBot * 2.55, plinthH, rBot * 2.55, localRotY);

  // Lathe-turned Attic base + subtle entasis shaft + astragal necking ring!
  const profile = [
    [rBot * 1.24, 0],
    [rBot * 1.26, baseH * 0.25],
    [rBot * 1.12, baseH * 0.50],
    [rBot * 1.18, baseH * 0.78],
    [rBot * 1.03, baseH],
    [rBot * 1.00, baseH + shaftH * 0.12],
    [rBot * 0.97, baseH + shaftH * 0.35],
    [rBot * 0.92, baseH + shaftH * 0.68],
    [rTop * 1.00, baseH + shaftH * 0.95],
    [rTop * 1.08, baseH + shaftH * 0.975], // astragal ring
    [rTop * 1.00, baseH + shaftH],
  ];
  if (order === 'doric') {
    profile.push(
      [rTop * 1.08, baseH + shaftH + capH * 0.18],
      [rTop * 1.32, baseH + shaftH + capH * 0.54], // curved echinus
      [rTop * 1.34, baseH + shaftH + capH * 0.62],
    );
  } else {
    profile.push(
      [rTop * 1.18, baseH + shaftH + capH * 0.36], // Ionic egg-and-dart cushion
    );
  }
  builder.addLocalLathe(matId, frame, lx, y0 + plinthH, lz, profile, rSegs, { localRotY });

  // Capital abacus + Ionic double-scroll volutes
  if (order === 'ionic') {
    const volY = y0 + h - capH * 0.52;
    // Sculpted horizontal volute bolster scrolls on left and right!
    const volR = rBot * 0.42;
    const volLen = rBot * 2.15;
    for (const s of [-1, 1]) {
      const vg = new THREE.CylinderGeometry(volR, volR, volLen, 14);
      vg.rotateX(Math.PI * 0.5);
      scaleUVs(vg, 2 * Math.PI * volR, volLen);
      const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
      const ox = s * rBot * 1.06;
      const m = frame.localMatrix(lx + cos * ox, volY, lz - sin * ox, localRotY);
      builder.add(matId, vg, { preserveUV: true, matrix: m });
      vg.dispose();
    }
    // Center volute cushion connecting the scrolls
    builder.addLocalBox(matId, frame, lx, volY - volR * 0.65, lz, rBot * 2.15, volR * 1.35, rBot * 1.85, localRotY);
    // Molded square abacus
    builder.addLocalBox(matId, frame, lx, y0 + h - capH * 0.24, lz, rBot * 2.50, capH * 0.24, rBot * 2.50, localRotY);
  } else {
    // Bold Tuscan/Doric square abacus
    const abH = capH * 0.38;
    builder.addLocalBox(matId, frame, lx, y0 + h - abH, lz, rBot * 2.55, abH, rBot * 2.55, localRotY);
  }
  // Baked contact-shadow collar grounding the column base onto the podium/deck
  builder.addBaseContactAO(frame, lx, y0, lz, rBot * 2.55, rBot * 2.55, rBot * 0.85, 0.44);
}

/**
 * Curved Victorian scroll corbel bracket (for Italianate eave cornices & porch column heads!).
 */
export function addScrollBracket(builder, frame, lx, y0, lz, width, height, depth, matId = 'wood_painted', localRotY = 0) {
  const shape = new THREE.Shape();
  // Profile in YZ (extruded across width X): back edge at z=0, top projection out to z=depth
  shape.moveTo(0, 0);
  shape.lineTo(0, height);
  shape.lineTo(depth, height);
  shape.lineTo(depth, height * 0.78);
  shape.bezierCurveTo(depth * 0.82, height * 0.65, depth * 0.38, height * 0.56, depth * 0.42, height * 0.24);
  shape.quadraticCurveTo(depth * 0.38, height * 0.04, 0.02, 0);
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 5 });
  g.translate(0, 0, -width * 0.5);
  g.rotateY(-Math.PI * 0.5); // profile now lies in +Z projection, extruded across X
  const m = frame.localMatrix(lx, y0, lz, localRotY);
  builder.add(matId, g, { matrix: m });
  g.dispose();
}

/**
 * Multi-step classical / Victorian projecting cornice around a footprint ring,
 * with optional dentil row or paired Italianate scroll corbel brackets!
 */
export function addMoldedCornice(builder, frame, ring, eaveY, matId, {
  friezeH = 0.42,
  corniceH = 0.36,
  proj = 0.52,
  holes = [],
  dentils = false,
  brackets = false,
  bracketSpacing = 2.4,
  pairedBrackets = false,
} = {}) {
  const y0 = eaveY - friezeH - corniceH;
  // Lower architrave molding bead
  builder.addFootprintExtrude(matId, frame, ring, y0, y0 + 0.11, holes, -0.14);
  // Frieze band
  builder.addFootprintExtrude(matId, frame, ring, y0 + 0.11, eaveY - corniceH, holes, -0.07);
  // Bed mold step
  builder.addFootprintExtrude(matId, frame, ring, eaveY - corniceH, eaveY - corniceH * 0.52, holes, -proj * 0.50);
  // Deep projecting corona + crown lip
  builder.addFootprintExtrude(matId, frame, ring, eaveY - corniceH * 0.52, eaveY + 0.06, holes, -proj);

  // Crisp baked shadow band directly beneath the projecting cornice overhang (reads at 40m even on shaded faces!)
  const aoDrop = Math.max(0.80, proj * 1.70);
  builder.addFootprintAOStrip(
    frame, ring,
    y0 - aoDrop, y0 + 0.02,
    [0.02, 0.02, 0.026, 0.0],
    [0.02, 0.02, 0.026, 0.60],
    0.018
  );

  if (dentils || brackets) {
    const ccw = ensureCCW(ring);
    for (let i = 0; i < ccw.length; i++) {
      const a = ccw[i], b = ccw[(i + 1) % ccw.length];
      const [ax, az] = frame.toLocal(a[0], a[1]);
      const [bx, bz] = frame.toLocal(b[0], b[1]);
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 1.2) continue;
      const tx = dx / len, tz = dz / len;
      const nx = -tz, nz = tx;
      const edgeRotY = Math.atan2(-tz, tx);

      if (dentils) {
        const step = 0.34;
        const n = Math.max(2, Math.floor((len - 0.3) / step));
        for (let k = 0; k < n; k++) {
          const u = 0.20 + (k + 0.5) * ((len - 0.40) / n);
          const lx = ax + tx * u + nx * (proj * 0.42);
          const lz = az + tz * u + nz * (proj * 0.42);
          builder.addLocalBox(matId, frame, lx, eaveY - corniceH - 0.04, lz, 0.15, 0.19, 0.18, edgeRotY);
        }
      }
      if (brackets) {
        const count = Math.max(1, Math.round((len - 0.8) / bracketSpacing));
        for (let k = 0; k <= count; k++) {
          const u = 0.42 + (len - 0.84) * (count === 0 ? 0.5 : k / count);
          const offsets = pairedBrackets ? [-0.17, 0.17] : [0];
          for (const off of offsets) {
            const uu = Math.max(0.18, Math.min(len - 0.18, u + off));
            const lx = ax + tx * uu + nx * 0.05;
            const lz = az + tz * uu + nz * 0.05;
            addScrollBracket(builder, frame, lx, y0 - 0.04, lz, 0.13, friezeH + corniceH * 0.52, proj * 0.86, matId, edgeRotY);
          }
        }
      }
    }
  }
}

/**
 * Victorian balustraded railing with molded handrail, bottom rail, square paneled newels, and pickets!
 */
export function addBalustrade(builder, frame, lx, y0, lz, width, matId = 'wood_painted', {
  height = 0.92,
  localRotY = 0,
  newelFracs = null,
  picketSpacing = 0.24,
} = {}) {
  if (width < 0.3) return;
  const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
  // Bottom shoe rail & top molded handrail
  builder.addLocalBox(matId, frame, lx, y0 + 0.06, lz, width, 0.09, 0.14, localRotY);
  builder.addLocalBox(matId, frame, lx, y0 + height - 0.11, lz, width, 0.07, 0.14, localRotY);
  builder.addLocalBox(matId, frame, lx, y0 + height - 0.04, lz, width + 0.06, 0.06, 0.20, localRotY);

  // Turned/square vertical balusters (slightly wider spacing on mobile 'low' tier)
  const stepSpacing = (builder.ctx && builder.ctx.quality === 'low') ? Math.max(0.36, picketSpacing * 1.55) : picketSpacing;
  const n = Math.max(3, Math.round((width - 0.24) / stepSpacing));
  const picketH = height - 0.25;
  for (let i = 0; i <= n; i++) {
    const off = -width * 0.48 + width * 0.96 * (i / n);
    builder.addLocalBox(matId, frame, lx + cos * off, y0 + 0.15, lz - sin * off, 0.065, picketH, 0.065, localRotY);
  }

  // Optional paneled square newel pedestals along the balustrade
  if (newelFracs && newelFracs.length) {
    for (const frac of newelFracs) {
      const off = frac * width;
      const nx = lx + cos * off, nz = lz - sin * off;
      builder.addLocalBox(matId, frame, nx, y0, nz, 0.28, height + 0.02, 0.28, localRotY);
      builder.addLocalBox(matId, frame, nx, y0 + height + 0.02, nz, 0.34, 0.07, 0.34, localRotY);
    }
  }
}

/**
 * Steep 2-tier slight-bellcast Second Empire mansard roof shell (eave-aligned meter shingle UVs!).
 */
export function addBatteredMansard(builder, frame, ring, y0, y1, roofMat, trimMat, {
  eaveOverhang = -0.34,
  topInset = 1.9,
  bellcastCurve = 0.22,
  deckMat = 'roof_membrane',
} = {}) {
  const localBase = offsetRing(ring, eaveOverhang).map(([x, z]) => frame.toLocal(x, z));
  const midInset = eaveOverhang + (topInset - eaveOverhang) * (0.48 - bellcastCurve * 0.35);
  const localMid = offsetRing(ring, midInset).map(([x, z]) => frame.toLocal(x, z));
  const localTop = offsetRing(ring, topInset).map(([x, z]) => frame.toLocal(x, z));
  const n = localBase.length;
  if (n < 3 || localMid.length !== n || localTop.length !== n) return;

  const yMid = y0 + (y1 - y0) * 0.42;
  const pos = [];
  const pushBand = (rLo, rHi, ya, yb) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const b0 = rLo[i], b1 = rLo[j], t0 = rHi[i], t1 = rHi[j];
      pos.push(
        b0[0], ya, b0[1],
        b1[0], ya, b1[1],
        t1[0], yb, t1[1],
        b0[0], ya, b0[1],
        t1[0], yb, t1[1],
        t0[0], yb, t0[1]
      );
    }
  };
  pushBand(localBase, localMid, y0, yMid);
  pushBand(localMid, localTop, yMid, y1);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  builder.add(roofMat, g, { matrix: frame.localMatrix(0, 0, 0, 0) });
  g.dispose();

  // Molded upper mansard cornice rail crowning the flat roof deck
  if (trimMat) {
    builder.addFootprintExtrude(trimMat, frame, ring, y1 - 0.16, y1 + 0.04, [], topInset - 0.08);
    builder.addFootprintExtrude(trimMat, frame, ring, y1 + 0.04, y1 + 0.22, [], topInset - 0.26);
  }
  // Flat deck cap recessed neatly inside the upper cornice rail
  builder.addFootprintExtrude(deckMat, frame, ring, y1 - 0.10, y1 + 0.02, [], topInset + 0.05);
}

/**
 * Detailed Pedimented Dormer Window (Single OR Paired Twin Arched) with real recessed glazing,
 * side pilasters, triangular pediment with raking cornice returns, and shingled dormer roof!
 */
export function addPedimentedDormer(builder, frame, lx, y0, lz, width, height, localRotY, {
  bodyMat = 'wood_painted',
  trimMat = 'wood_painted',
  roofMat = 'roof_shingle',
  glassMat = 'glass',
  depth = 1.95,
  paired = false,
  arched = true,
  pedH = 0.72,
} = {}) {
  const m = frame.localMatrix(lx, y0, lz, localRotY);
  const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
  const frontZ = depth * 0.5;

  // Dormer side cheeks & recessed back body
  builder.addLocalBox(bodyMat, frame, lx, y0, lz, width, height, depth, localRotY);

  // Corner pilasters framing the dormer face
  for (const s of [-1, 1]) {
    const px = s * (width * 0.5 - 0.11);
    const fx = lx + cos * px + sin * (frontZ + 0.04);
    const fz = lz - sin * px + cos * (frontZ + 0.04);
    builder.addLocalBox(trimMat, frame, fx, y0, fz, 0.20, height, 0.16, localRotY);
  }

  // Projecting molded sill & eave cornice with return ears
  const fdx = sin * (frontZ + 0.06), fdz = cos * (frontZ + 0.06);
  builder.addLocalBox(trimMat, frame, lx + fdx, y0 - 0.06, lz + fdz, width + 0.22, 0.13, 0.24, localRotY);
  builder.addLocalBox(trimMat, frame, lx + fdx, y0 + height - 0.06, lz + fdz, width + 0.42, 0.14, 0.28, localRotY);

  // Triangular pediment tympanum + crisp overhanging raking cornice boards + shingled gable roof!
  builder.addLocalTriPrism(bodyMat, frame, lx, y0 + height + 0.06, lz, width + 0.04, pedH, depth, localRotY);
  const slopeLen = Math.hypot(width * 0.5 + 0.26, pedH + 0.14);
  const slopeAng = Math.atan2(pedH + 0.10, width * 0.5 + 0.22);
  for (const s of [-1, 1]) {
    // Shingled dormer roof slope extending back into mansard
    const rg = new THREE.BoxGeometry(slopeLen, 0.12, depth + 0.48);
    rg.rotateZ(-s * slopeAng);
    rg.translate(s * (width * 0.25 + 0.10), height + pedH * 0.5 + 0.14, 0.04);
    builder.add(roofMat, rg, { matrix: m });
    rg.dispose();
    // Crisp front raking pediment cornice molding
    const cg = new THREE.BoxGeometry(slopeLen + 0.06, 0.14, 0.22);
    cg.rotateZ(-s * slopeAng);
    cg.translate(s * (width * 0.25 + 0.10), height + pedH * 0.5 + 0.10, frontZ + 0.14);
    builder.add(trimMat, cg, { matrix: m });
    cg.dispose();
  }

  // Recessed single OR paired arched windows on the front face
  const winCount = paired ? 2 : 1;
  const winW = paired ? width * 0.34 : width * 0.56;
  const winH = height * 0.74;
  const winY = y0 + 0.14;
  for (let i = 0; i < winCount; i++) {
    const off = paired ? (i === 0 ? -width * 0.21 : width * 0.21) : 0;
    const wx = lx + cos * off + sin * (frontZ + 0.03);
    const wz = lz - sin * off + cos * (frontZ + 0.03);
    // Deep shadow surround + dark glass + double-hung meeting rail & muntins
    builder.addLocalBox('interior_dark', frame, wx, winY, wz, winW + 0.06, winH, 0.06, localRotY);
    builder.addLocalBox(glassMat, frame, wx + sin * 0.025, winY + 0.03, wz + cos * 0.025, winW - 0.04, winH - 0.06, 0.04, localRotY);
    builder.addLocalBox(trimMat, frame, wx + sin * 0.055, winY + winH * 0.46, wz + cos * 0.055, winW, 0.065, 0.06, localRotY);
    // Side window frame strips
    for (const sx of [-1, 1]) {
      const sxOff = off + sx * (winW * 0.5);
      builder.addLocalBox(trimMat, frame, lx + cos * sxOff + sin * (frontZ + 0.055), winY, lz - sin * sxOff + cos * (frontZ + 0.055), 0.065, winH, 0.08, localRotY);
    }
    if (arched) {
      const archGeo = buildArchHoodGeometry(winW - 0.04, winW * 0.48, 'round', 0.11, 0.10);
      const am = frame.localMatrix(lx + cos * off + sin * (frontZ + 0.01), winY + winH - winW * 0.48, lz - sin * off + cos * (frontZ + 0.01), localRotY);
      builder.add(trimMat, archGeo, { matrix: am });
      archGeo.dispose();
    }
  }

  // Contact shadow under dormer pediment overhang & beneath dormer sill where it seats into the mansard shingles!
  const shDark = [0.015, 0.018, 0.024, 0.58];
  const shClear = [0.015, 0.018, 0.024, 0.0];
  const zFace = frontZ + 0.022;
  const fp = (ox, oy) => [lx + cos * ox + sin * zFace, oy, lz - sin * ox + cos * zFace];
  // Shadow directly beneath dormer pediment cornice
  builder.addLocalAOQuad(frame, fp(-width * 0.52, y0 + height - 0.46), fp(width * 0.52, y0 + height - 0.46), fp(width * 0.52, y0 + height - 0.04), fp(-width * 0.52, y0 + height - 0.04), shClear, shClear, shDark, shDark);
  // Shadow apron beneath dormer sill onto mansard slope
  const zSill = frontZ + 0.14;
  const sp = (ox, oy, oz) => [lx + cos * ox + sin * oz, oy, lz - sin * ox + cos * oz];
  builder.addLocalAOQuad(frame, sp(-width * 0.58, y0 - 0.46, zSill + 0.12), sp(width * 0.58, y0 - 0.46, zSill + 0.12), sp(width * 0.54, y0 - 0.04, zSill), sp(-width * 0.54, y0 - 0.04, zSill), shClear, shClear, shDark, shDark);
}

/**
 * Clean 4-sided hipped roof with true eave-aligned meter UVs and solid eave soffit.
 */
export function addHippedRoof(builder, frame, lx, y0, lz, w, d, roofH, roofMat, {
  overhang = 0.55,
  ridgeAlong = 'auto',
  flatTopFrac = 0.0,
  hipSlopeRatio = 1.0,
  soffitMat = 'sandstone',
  deckMat = 'roof_membrane',
} = {}) {
  const W = w + overhang * 2;
  const D = d + overhang * 2;
  const hw = W * 0.5;
  const hd = D * 0.5;
  const y1 = y0 + Math.max(0.25, roofH);

  const alongX = ridgeAlong === 'x' || (ridgeAlong === 'auto' && W >= D);
  let tw, td;
  if (alongX) {
    td = hd * Math.min(0.6, Math.max(0, flatTopFrac));
    tw = Math.max(0, hw - (hd - td) * hipSlopeRatio);
  } else {
    tw = hw * Math.min(0.6, Math.max(0, flatTopFrac));
    td = Math.max(0, hd - (hw - tw) * hipSlopeRatio);
  }

  const pSW = [-hw, y0, hd], pSE = [hw, y0, hd], pNE = [hw, y0, -hd], pNW = [-hw, y0, -hd];
  const tSW = [-tw, y1, td], tSE = [tw, y1, td], tNE = [tw, y1, -td], tNW = [-tw, y1, -td];

  const pos = [];
  const pushTri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-10) return;
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (a, b, c, dPt) => { pushTri(a, b, c); pushTri(a, c, dPt); };

  pushQuad(pSW, pSE, tSE, tSW);
  pushQuad(pSE, pNE, tNE, tSE);
  pushQuad(pNE, pNW, tNW, tNE);
  pushQuad(pNW, pSW, tSW, tNW);

  const m = frame.localMatrix(lx, 0, lz, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  builder.add(roofMat, g, { matrix: m });
  g.dispose();

  if (tw > 0.05 && td > 0.05) {
    const dpos = [];
    const pt = (a, b, c) => dpos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    pt(tSW, tSE, tNE);
    pt(tSW, tNE, tNW);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dpos, 3));
    dg.computeVertexNormals();
    builder.add(deckMat, dg, { matrix: m });
    dg.dispose();
  }

  if (overhang > 0.05) {
    const spos = [];
    const pt = (a, b, c) => spos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    pt(pSW, pNW, pNE);
    pt(pSW, pNE, pSE);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3));
    sg.computeVertexNormals();
    builder.add(soffitMat, sg, { matrix: m });
    sg.dispose();
  }
}

/**
 * Clean pitched gabled roof with solid masonry gable ends, overhanging eaves, and stone/wood rake copings!
 */
export function addGabledRoof(builder, frame, lx, y0, lz, w, d, roofH, roofMat, {
  overhang = 0.55,
  rakeOverhang = 0.42,
  gableMat = 'brick_historic',
  trimMat = 'sandstone',
  ridgeAlong = 'x',
  closeEnds = true,
  endInset = 0.02,
} = {}) {
  const localRotY = ridgeAlong === 'z' ? Math.PI * 0.5 : 0;
  const L = ridgeAlong === 'z' ? d : w;
  const S = ridgeAlong === 'z' ? w : d;
  const hL = L * 0.5 + rakeOverhang;
  const hS = S * 0.5 + overhang;
  const slopeLen = Math.hypot(hS, roofH);
  const slopeAngle = Math.atan2(roofH, hS);
  const thick = 0.24;
  const m = frame.localMatrix(lx, 0, lz, localRotY);

  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(hL * 2, thick, slopeLen + 0.14);
    g.rotateX(s * slopeAngle);
    g.translate(0, y0 + roofH * 0.5 + thick * 0.35, s * hS * 0.5);
    builder.add(roofMat, g, { matrix: m });
    g.dispose();
  }

  // Ridge cap flashing
  builder.addLocalBox(roofMat, frame, lx, y0 + roofH - 0.02, lz, hL * 2 + 0.08, 0.24, 0.34, localRotY);

  if (closeEnds && gableMat) {
    const gL = Math.max(0.2, L - endInset * 2);
    const shape = new THREE.Shape();
    shape.moveTo(-S * 0.5, 0);
    shape.lineTo(S * 0.5, 0);
    shape.lineTo(0, roofH + 0.05);
    shape.closePath();
    const eg = new THREE.ExtrudeGeometry(shape, { depth: gL, bevelEnabled: false });
    eg.translate(0, 0, -gL * 0.5);
    eg.rotateY(Math.PI * 0.5);
    builder.add(gableMat, eg, { matrix: frame.localMatrix(lx, y0, lz, localRotY) });
    eg.dispose();

    if (trimMat) {
      const rakeSpan = Math.hypot(S * 0.5 + 0.14, roofH + 0.14);
      for (const endS of [-1, 1]) {
        for (const sideS of [-1, 1]) {
          const rg = new THREE.BoxGeometry(0.36, 0.26, rakeSpan + 0.16);
          rg.rotateX(sideS * slopeAngle);
          rg.translate(endS * (L * 0.5 + 0.06), y0 + roofH * 0.5 + 0.18, sideS * (S * 0.25 + 0.05));
          builder.add(trimMat, rg, { matrix: m });
          rg.dispose();
        }
      }
    }
  }
}

/**
 * Curved semicircular arch bay (used for Romanesque porches, Lincoln/Manzanita/Clark/Jones portals).
 */
export function addLocalArchBay(builder, frame, lx, y0, lz, bayW, clearH, totalH, depth, wallMat, trimMat = null, localRotY = 0) {
  const archW = bayW * 0.72;
  const r = archW * 0.5;
  const springY = Math.max(1.1, clearH - r);

  const shape = new THREE.Shape();
  shape.moveTo(-bayW * 0.5, 0);
  shape.lineTo(-r, 0);
  shape.lineTo(-r, springY);
  const segs = 16;
  for (let i = 1; i <= segs; i++) {
    const a = Math.PI - (Math.PI * i) / segs;
    shape.lineTo(Math.cos(a) * r, springY + Math.sin(a) * r);
  }
  shape.lineTo(r, 0);
  shape.lineTo(bayW * 0.5, 0);
  shape.lineTo(bayW * 0.5, totalH);
  shape.lineTo(-bayW * 0.5, totalH);
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth * 0.5);
  builder.add(wallMat, g, { matrix: frame.localMatrix(lx, y0, lz, localRotY) });
  g.dispose();

  // Molded impost blocks & optional stone pier bases
  if (trimMat) {
    const pierW = (bayW - archW) * 0.5 + 0.08;
    for (const s of [-1, 1]) {
      const px = s * (bayW * 0.5 - pierW * 0.45);
      const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
      builder.addLocalBox(trimMat, frame, lx + cos * px, y0, lz - sin * px, pierW + 0.14, 1.30, depth + 0.16, localRotY);
      builder.addLocalBox(trimMat, frame, lx + cos * px, y0 + springY - 0.12, lz - sin * px, pierW + 0.18, 0.18, depth + 0.20, localRotY);
    }
  }
}

/**
 * Exterior stair flight with optional step nosings, cheek walls, handrails, and walkable box colliders.
 */
export function addLocalStairs(builder, frame, lx, yBot, yTop, lzTop, width, run, steps, matId, dirZ = 1, ctx = null, {
  withCollider = false,
  cheekMat = null,
  handrails = true,
  nosingMat = null,
  skirt = 0.55,
} = {}) {
  const n = Math.max(2, steps);
  const rise = yTop - yBot;
  if (rise <= 0.05) return;
  const stepH = rise / n;
  const stepD = run / n;

  for (let i = 0; i < n; i++) {
    const sy = stepH * (n - i);
    const zPos = lzTop + dirZ * (i + 0.5) * stepD;
    builder.addLocalBox(matId, frame, lx, yBot - skirt, zPos, width, sy + skirt, stepD + 0.02);
    if (nosingMat) {
      builder.addLocalBox(nosingMat, frame, lx, yBot + sy - 0.045, zPos + dirZ * (stepD * 0.45), width + 0.04, 0.05, 0.09);
    }
    if (withCollider && ctx) {
      addLocalColliderBox(ctx, frame, lx, yBot - skirt, zPos, width, stepD, yBot + sy);
    }
  }

  if (cheekMat) {
    for (const s of [-1, 1]) {
      const cx = lx + s * (width * 0.5 + 0.22);
      const cz = lzTop + dirZ * (run * 0.5);
      builder.addLocalBox(cheekMat, frame, cx, yBot - skirt, cz, 0.42, rise + 0.35 + skirt, run + 0.25);
      builder.addLocalBox(nosingMat || cheekMat, frame, cx, yBot + rise + 0.35, cz, 0.50, 0.12, run + 0.34);
    }
  }

  if (handrails) {
    const railLen = Math.hypot(run, rise);
    const pitch = Math.atan2(rise, run);
    for (const s of [-1, 1]) {
      const rx = lx + s * (width * 0.5 - 0.10);
      // Bottom & top vertical posts
      builder.addLocalCyl('metal_dark', frame, rx, yBot, lzTop + dirZ * (run - 0.08), 0.028, 0.032, 0.96, 8);
      builder.addLocalCyl('metal_dark', frame, rx, yTop, lzTop + dirZ * 0.06, 0.028, 0.032, 0.96, 8);
      // Sloped tubular iron rail
      const rg = new THREE.BoxGeometry(0.05, 0.05, railLen + 0.12);
      rg.rotateX(dirZ * pitch);
      const m = frame.localMatrix(rx, (yBot + yTop) * 0.5 + 0.92, lzTop + dirZ * (run * 0.5), 0);
      builder.add('metal_dark', rg, { matrix: m });
      rg.dispose();
    }
  }
}

/**
 * Authentic UNR Historic Campus Fluted Cast-Iron Acorn-Globe Lamppost
 * Matched to University_of_Nevada_Reno_2009b.jpg & 3162493930_.jpg!
 */
export function addUNRLamp(builder, x, y0, z, height = 4.25) {
  // Square concrete base pad + chamfered cast-iron plinth
  builder.addBox('concrete', x, y0 - 0.15, z, 0.52, 0.28, 0.52);
  const poleH = height - 0.72;
  const poleProfile = [
    [0.21, 0.00],
    [0.20, 0.16],
    [0.14, 0.24],
    [0.13, 0.78],
    [0.16, 0.84], // molded decorative base collar
    [0.10, 0.92],
    [0.082, poleH * 0.55],
    [0.068, poleH - 0.22],
    [0.095, poleH - 0.16], // upper collar ring
    [0.072, poleH - 0.10],
    [0.165, poleH], // luminaire fitter cup
  ];
  builder.addWorldLathe('metal_dark', x, y0 + 0.13, z, poleProfile, 12);

  // Frosted ribbed acorn/teardrop glass globe + dark bronze finial spike
  const globeY = y0 + 0.13 + poleH;
  const globeProfile = [
    [0.14, 0.00],
    [0.21, 0.12],
    [0.24, 0.28],
    [0.21, 0.44],
    [0.12, 0.54],
    [0.04, 0.58],
  ];
  builder.addWorldLathe('lamp_globe', x, globeY, z, globeProfile, 14);
  builder.addWorldCyl('metal_dark', x, globeY + 0.56, z, 0.008, 0.035, 0.16, 8);
  builder.recordLamp(x, globeY + 0.30, z);
}

/**
 * UNR Historic Wood-Slat & Cast-Iron Campus Park Bench (with slatted backrest & curved armrests!).
 */
export function addUNRBench(builder, x, y0, z, rotY = 0) {
  const cos = Math.cos(rotY), sin = Math.sin(rotY);
  const tx = cos, tz = -sin;
  const nx = sin, nz = cos;

  // 3 seat wood slats + 3 angled backrest wood slats
  for (let i = 0; i < 3; i++) {
    const off = -0.15 + i * 0.15;
    builder.addBox('wood', x + nx * off, y0 + 0.44, z + nz * off, 1.88, 0.045, 0.11, rotY);
  }
  for (let i = 0; i < 3; i++) {
    const by = y0 + 0.60 + i * 0.12;
    const bz = -0.22 - i * 0.035;
    builder.addBox('wood', x + nx * bz, by, z + nz * bz, 1.88, 0.085, 0.04, rotY);
  }
  // Cast-iron legs, crossbars & armrests
  for (const side of [-0.76, 0, 0.76]) {
    const sx = x + tx * side, sz = z + tz * side;
    builder.addBox('metal_dark', sx + nx * 0.18, y0 - 0.04, sz + nz * 0.18, 0.055, 0.48, 0.06, rotY);
    builder.addBox('metal_dark', sx - nx * 0.22, y0 - 0.04, sz - nz * 0.22, 0.055, 0.90, 0.06, rotY);
    builder.addBox('metal_dark', sx, y0 + 0.38, sz, 0.05, 0.05, 0.48, rotY);
    if (side !== 0) {
      builder.addBox('metal_dark', sx + nx * 0.02, y0 + 0.62, sz + nz * 0.02, 0.055, 0.045, 0.44, rotY);
      builder.addBox('metal_dark', sx + nx * 0.18, y0 + 0.44, sz + nz * 0.18, 0.05, 0.20, 0.05, rotY);
    }
  }
}

/**
 * Clamp local-Z of a footprint ring so a projecting 1-story porch/portico stub
 * can be built as open classical columns/arches rather than a solid wall!
 */
export function clampRingLocalZ(frame, maxLz) {
  return frame.localRing.map(([lx, lz]) => frame.toWorld(lx, Math.min(lz, maxLz)));
}
