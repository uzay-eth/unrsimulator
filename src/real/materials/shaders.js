// Photographed PBR shader enhancements for UNR Simulator (`real` skin, lane T1).
// Works as standard Three.js MeshStandardMaterial / MeshPhysicalMaterial `onBeforeCompile`
// extensions so T6's global shadow cascades, height fog, PMREM sky IBL, and tone mapping
// apply automatically to every surface.
//
// Three modes:
//  - 'stochastic': WebGL2 textureGrad 3-tap hex-lattice anti-tiling (with inverse-rotated
//    tangent normals and continuous screen-space derivatives) + multi-octave world-space
//    weathering + derivative specular anti-aliasing. Ideal for asphalt, concrete, stucco,
//    lawn, dry grass, dirt, gravel, roof membrane, stone riprap, bronze.
//  - 'coursed': Course-preserving dual-scale photographic macro modulation + multi-octave
//    world-space weathering + derivative normal/roughness anti-shimmer (eliminates distance
//    moiré and specular sparkle at 15 m and 40 m). Ideal for brick, pavers, granite,
//    sandstone, siding, CMU, roofs, sidewalks, bark, wood, metal panels.
//  - 'glass': Architectural Fresnel sky reflection (PMREM + analytic Reno sky reinforcement),
//    subtle per-pane normal bow, parallax interior room/blinds hint, and automatic evening/night
//    window lighting driven by `NIGHT` and `HOUR` from `src/world/night.js`.

import * as THREE from 'three';
import { NIGHT, HOUR } from '../../world/night.js';

const SHARED_NOISE_GLSL = /* glsl */ `
float realHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
vec2 realHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float realNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(realHash21(i), realHash21(i + vec2(1.0, 0.0)), u.x),
    mix(realHash21(i + vec2(0.0, 1.0)), realHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float realWorldMacro(vec3 wp, vec3 wn) {
  // Triplanar-weighted 2D projections so vertical walls and horizontal plazas both vary smoothly.
  vec3 aw = abs(wn);
  vec2 p = aw.y > 0.65 ? wp.xz : (aw.x > aw.z ? wp.zy : wp.xy);
  float n1 = realNoise2(p * 0.14);
  float n2 = realNoise2(p * 0.043 + vec2(17.3, -9.1));
  float n3 = realNoise2(p * 0.37 + vec2(-5.4, 23.7));
  return n1 * 0.45 + n2 * 0.35 + n3 * 0.20;
}
`;

// Equilateral triangle hex-lattice helper for seamless rotated stochastic tiling.
const STOCHASTIC_GLSL = /* glsl */ `
struct RealHexTap {
  vec2 uv1; vec2 uv2; vec2 uv3;
  vec2 ddx1; vec2 ddy1;
  vec2 ddx2; vec2 ddy2;
  vec2 ddx3; vec2 ddy3;
  vec2 rot1; vec2 rot2; vec2 rot3; // (cos, sin) per tap for normal un-rotation
  vec3 w;
};

void realBuildHexTap(vec2 uv, out RealHexTap t) {
  vec2 ddx = dFdx(uv);
  vec2 ddy = dFdy(uv);
  // Skew UV into equilateral triangle lattice (scale ~0.55 so each hex covers ~1.8 tiles)
  vec2 p = uv * 0.55;
  const mat2 gridToSkewed = mat2(1.0, 0.0, -0.57735027, 1.15470054);
  vec2 sp = gridToSkewed * p;
  vec2 baseId = floor(sp);
  vec3 bary = vec3(fract(sp), 0.0);
  bary.z = 1.0 - bary.x - bary.y;

  vec2 v1, v2, v3;
  vec3 w;
  if (bary.z > 0.0) {
    v1 = baseId;
    v2 = baseId + vec2(0.0, 1.0);
    v3 = baseId + vec2(1.0, 0.0);
    w = vec3(bary.z, bary.y, bary.x);
  } else {
    v1 = baseId + vec2(1.0, 1.0);
    v2 = baseId + vec2(1.0, 0.0);
    v3 = baseId + vec2(0.0, 1.0);
    w = vec3(-bary.z, 1.0 - bary.y, 1.0 - bary.x);
  }

  // Sharpen blend weights so mortar/aggregate crispness stays intact without blurry ghosting
  w = pow(max(w, vec3(0.0001)), vec3(5.0));
  w /= (w.x + w.y + w.z);
  t.w = w;

  vec2 h1 = realHash22(v1);
  vec2 h2 = realHash22(v2);
  vec2 h3 = realHash22(v3);

  float a1 = h1.x * 6.2831853;
  float a2 = h2.x * 6.2831853;
  float a3 = h3.x * 6.2831853;

  t.rot1 = vec2(cos(a1), sin(a1));
  t.rot2 = vec2(cos(a2), sin(a2));
  t.rot3 = vec2(cos(a3), sin(a3));

  mat2 m1 = mat2(t.rot1.x, -t.rot1.y, t.rot1.y, t.rot1.x);
  mat2 m2 = mat2(t.rot2.x, -t.rot2.y, t.rot2.y, t.rot2.x);
  mat2 m3 = mat2(t.rot3.x, -t.rot3.y, t.rot3.y, t.rot3.x);

  t.uv1 = m1 * uv + h1;
  t.uv2 = m2 * uv + h2;
  t.uv3 = m3 * uv + h3;

  t.ddx1 = m1 * ddx; t.ddy1 = m1 * ddy;
  t.ddx2 = m2 * ddx; t.ddy2 = m2 * ddy;
  t.ddx3 = m3 * ddx; t.ddy3 = m3 * ddy;
}

vec4 realSampleStoch(sampler2D tex, RealHexTap t) {
  return textureGrad(tex, t.uv1, t.ddx1, t.ddy1) * t.w.x
       + textureGrad(tex, t.uv2, t.ddx2, t.ddy2) * t.w.y
       + textureGrad(tex, t.uv3, t.ddx3, t.ddy3) * t.w.z;
}

vec3 realSampleStochNormal(sampler2D tex, RealHexTap t) {
  vec3 n1 = textureGrad(tex, t.uv1, t.ddx1, t.ddy1).xyz * 2.0 - 1.0;
  vec3 n2 = textureGrad(tex, t.uv2, t.ddx2, t.ddy2).xyz * 2.0 - 1.0;
  vec3 n3 = textureGrad(tex, t.uv3, t.ddx3, t.ddy3).xyz * 2.0 - 1.0;
  // Pull back tangent XY into mesh tangent space via m^T (transpose of column-major mat2(c, -s, s, c)):
  // m * uv = (c*u + s*v, -s*u + c*v) => m^T * n = (c*nx - s*ny, s*nx + c*ny).
  n1.xy = vec2(t.rot1.x * n1.x - t.rot1.y * n1.y, t.rot1.y * n1.x + t.rot1.x * n1.y);
  n2.xy = vec2(t.rot2.x * n2.x - t.rot2.y * n2.y, t.rot2.y * n2.x + t.rot2.x * n2.y);
  n3.xy = vec2(t.rot3.x * n3.x - t.rot3.y * n3.y, t.rot3.y * n3.x + t.rot3.x * n3.y);
  return normalize(n1 * t.w.x + n2 * t.w.y + n3 * t.w.z);
}
`;

/**
 * Pure JS reference matching `realBuildHexTap` + `realSampleStochNormal` GLSL math,
 * exported for directional-normal regression testing.
 */
export function transformStochUv(cosA, sinA, u, v) {
  return [cosA * u + sinA * v, -sinA * u + cosA * v];
}
export function unrotateStochNormalXY(cosA, sinA, nx, ny) {
  return [cosA * nx - sinA * ny, sinA * nx + cosA * ny];
}
export const STOCHASTIC_NORMAL_GLSL = STOCHASTIC_GLSL;

/**
 * Patches a Three.js MeshStandardMaterial for photorealistic anti-tiling and distance AA.
 * @param {import('three').MeshStandardMaterial} mat
 * @param {{
 *   mode?: 'coursed' | 'stochastic',
 *   tier?: 'high' | 'medium' | 'low',
 *   macroAmp?: number,
 *   warmthAmp?: number,
 *   roughMacroAmp?: number,
 *   dualScaleAmp?: number,
 *   aaStrength?: number,
 *   key?: string,
 * }} opts
 */
export function patchPbrMaterial(mat, opts = {}) {
  const mode = opts.mode || 'coursed';
  const tier = opts.tier || 'high';
  // Keep 3-tap WebGL2 textureGrad hex stochastic anti-tiling enabled on ALL tiers (including low/mobile)
  // so long asphalt roads, lawns, and concrete slabs never show repeating crack seams on phones.
  const useHex = mode === 'stochastic';

  const uniforms = {
    uRealMacroAmp: { value: opts.macroAmp ?? (mode === 'stochastic' ? 0.16 : 0.13) },
    uRealWarmthAmp: { value: opts.warmthAmp ?? 0.05 },
    uRealRoughMacro: { value: opts.roughMacroAmp ?? 0.08 },
    uRealDualAmp: { value: opts.dualScaleAmp ?? (mode === 'stochastic' ? 0.16 : 0.12) },
    uRealAA: { value: opts.aaStrength ?? 1.0 },
  };
  mat.userData._realUniforms = uniforms;

  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    Object.assign(shader.uniforms, uniforms);

    // Vertex: compute world position and world normal (supports instanced meshes too)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vRealWorldPos;\nvarying vec3 vRealWorldNormal;'
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 realWp = vec4( transformed, 1.0 );
vec3 realWn = objectNormal;
#ifdef USE_INSTANCING
  realWp = instanceMatrix * realWp;
  realWn = mat3( instanceMatrix ) * realWn;
#endif
realWp = modelMatrix * realWp;
vRealWorldPos = realWp.xyz;
vRealWorldNormal = normalize( mat3( modelMatrix ) * realWn );`
      );

    // Fragment declarations
    const fragHead = `#include <common>
varying vec3 vRealWorldPos;
varying vec3 vRealWorldNormal;
uniform float uRealMacroAmp;
uniform float uRealWarmthAmp;
uniform float uRealRoughMacro;
uniform float uRealDualAmp;
uniform float uRealAA;
${SHARED_NOISE_GLSL}
${useHex ? STOCHASTIC_GLSL : ''}
`;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', fragHead);

    // Fragment diffuse + macro variation + anti-tiling
    if (useHex) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
float realMacro = realWorldMacro(vRealWorldPos, vRealWorldNormal);
float realWarm = realNoise2(vRealWorldPos.xz * 0.075 + vec2(4.2, -13.7));
float realFootprint = 0.0;
#ifdef USE_MAP
  RealHexTap realHex;
  realBuildHexTap(vMapUv, realHex);
  realFootprint = max(length(dFdx(vMapUv)), length(dFdy(vMapUv)));
  vec4 sampledDiffuseColor = realSampleStoch(map, realHex);
  // Low-frequency secondary scale from same map (breaks mid-distance pattern echo)
  vec2 macroUv = vMapUv * 0.213 + vec2(0.37, 0.71);
  vec4 macroSample = textureGrad(map, macroUv, dFdx(vMapUv) * 2.5, dFdy(vMapUv) * 2.5);
  sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * (0.55 + macroSample.rgb * 0.90), uRealDualAmp);
  diffuseColor *= sampledDiffuseColor;
#endif
diffuseColor.rgb *= (1.0 + (realMacro - 0.5) * uRealMacroAmp);
diffuseColor.rgb *= vec3(1.0 + (realWarm - 0.5) * uRealWarmthAmp, 1.0, 1.0 - (realWarm - 0.5) * uRealWarmthAmp);
`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  #ifdef USE_MAP
    vec4 texelRoughness = realSampleStoch(roughnessMap, realHex);
  #else
    vec4 texelRoughness = texture2D(roughnessMap, vRoughnessMapUv);
  #endif
  roughnessFactor *= texelRoughness.g;
#endif
roughnessFactor = clamp(roughnessFactor + (0.5 - realMacro) * uRealRoughMacro + smoothstep(0.012, 0.14, realFootprint) * 0.14 * uRealAA, 0.04, 1.0);`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  #ifdef USE_MAP
    vec4 texelMetalness = realSampleStoch(metalnessMap, realHex);
  #else
    vec4 texelMetalness = texture2D(metalnessMap, vMetalnessMapUv);
  #endif
  metalnessFactor *= texelMetalness.b;
#endif`
        )
        .replace(
          '#include <aomap_fragment>',
          `#ifdef USE_AOMAP
  #ifdef USE_MAP
    float realAoVal = realSampleStoch(aoMap, realHex).r;
  #else
    float realAoVal = texture2D(aoMap, vAoMapUv).r;
  #endif
  float ambientOcclusion = ( realAoVal - 1.0 ) * aoMapIntensity + 1.0;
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
    vec3 mapN = realSampleStochNormal(normalMap, realHex);
  #else
    vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #endif
  float realNormalAtten = mix(1.0, 0.38, smoothstep(0.015, 0.15, realFootprint) * uRealAA);
  mapN.xy *= normalScale * realNormalAtten;
  normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`
        );
    } else {
      // Coursed / architectural mode (or low-tier fast mode): preserves course alignment while
      // breaking up tiling via dual-scale photographic modulation + world-space weathering + distance AA.
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
float realMacro = realWorldMacro(vRealWorldPos, vRealWorldNormal);
float realWarm = realNoise2(vRealWorldPos.xz * 0.08 + vRealWorldPos.yy * 0.09 + vec2(3.1, 11.4));
float realFootprint = 0.0;
#ifdef USE_MAP
  realFootprint = max(length(dFdx(vMapUv)), length(dFdy(vMapUv)));
  vec4 sampledDiffuseColor = texture2D(map, vMapUv);
  // Dual-scale low-frequency photographic tonal overlay (keeps brick/stone edges razor crisp)
  vec2 macroUv = vMapUv * 0.217 + vec2(0.41, 0.63);
  vec4 macroTex = textureGrad(map, macroUv, dFdx(vMapUv) * 3.2, dFdy(vMapUv) * 3.2);
  float macroLum = dot(macroTex.rgb, vec3(0.299, 0.587, 0.114));
  sampledDiffuseColor.rgb *= (1.0 + (macroLum - 0.45) * uRealDualAmp * 0.85);
  diffuseColor *= sampledDiffuseColor;
#endif
diffuseColor.rgb *= (1.0 + (realMacro - 0.5) * uRealMacroAmp);
diffuseColor.rgb *= vec3(1.0 + (realWarm - 0.5) * uRealWarmthAmp, 1.0, 1.0 - (realWarm - 0.5) * uRealWarmthAmp);
`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D(roughnessMap, vRoughnessMapUv);
  roughnessFactor *= texelRoughness.g;
#endif
// Distance specular AA (variance-to-roughness lift stops far brick/paver shimmer)
roughnessFactor = clamp(roughnessFactor + (0.5 - realMacro) * uRealRoughMacro + smoothstep(0.012, 0.13, realFootprint) * 0.16 * uRealAA, 0.04, 1.0);`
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
  vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  float realNormalAtten = mix(1.0, 0.32, smoothstep(0.015, 0.14, realFootprint) * uRealAA);
  mapN.xy *= normalScale * realNormalAtten;
  normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`
        );
    }
  };

  mat.customProgramCacheKey = () => `real-pbr-${useHex ? 'hex' : 'coursed'}-${tier}-${opts.key || 'std'}`;
  return mat;
}

/**
 * Enhances a THREE.MeshPhysicalMaterial for realistic architectural glass:
 *  - Crisp Fresnel reflection of Reno blue sky, soft clouds, and horizon (complementing T6's PMREM IBL)
 *  - Subtle per-pane glass bow/wobble breaking rigid planar CGI reflections
 *  - View-parallax interior hint (recessed room, venetian blind slats, dim ceiling bands)
 *  - Automatic dusk/night room illumination driven by `NIGHT` and `HOUR` from `src/world/night.js`
 *
 * @param {import('three').MeshPhysicalMaterial} mat
 * @param {{
 *   variant?: 'window' | 'curtain' | 'lit',
 *   paneSize?: [number, number],
 *   nightOccupancy?: number,
 *   nightIntensity?: number,
 *   tint?: [number, number, number],
 *   skyReflectBoost?: number,
 * }} opts
 */
export function patchGlassMaterial(mat, opts = {}) {
  const variant = opts.variant || 'window';
  const pane = opts.paneSize || (variant === 'curtain' ? [1.6, 3.2] : [1.25, 2.2]);
  const occupancy = opts.nightOccupancy ?? (variant === 'lit' ? 0.85 : variant === 'curtain' ? 0.56 : 0.48);
  const nightIntensity = opts.nightIntensity ?? (variant === 'lit' ? 2.1 : variant === 'curtain' ? 1.55 : 1.7);
  const tint = opts.tint || (variant === 'curtain' ? [0.16, 0.24, 0.30] : [0.11, 0.15, 0.19]);

  const uniforms = {
    uGlassNight: NIGHT,
    uGlassHour: HOUR,
    uGlassPane: { value: new THREE.Vector2(pane[0], pane[1]) },
    uGlassOcc: { value: occupancy },
    uGlassNightInt: { value: nightIntensity },
    uGlassTint: { value: new THREE.Vector3(tint[0], tint[1], tint[2]) },
    uGlassSkyBoost: { value: opts.skyReflectBoost ?? (variant === 'curtain' ? 0.55 : 0.42) },
  };
  mat.userData._glassUniforms = uniforms;

  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vGlassWorldPos;\nvarying vec3 vGlassWorldNormal;'
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 gWp = vec4( transformed, 1.0 );
vec3 gWn = objectNormal;
#ifdef USE_INSTANCING
  gWp = instanceMatrix * gWp;
  gWn = mat3( instanceMatrix ) * gWn;
#endif
gWp = modelMatrix * gWp;
vGlassWorldPos = gWp.xyz;
vGlassWorldNormal = normalize( mat3( modelMatrix ) * gWn );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGlassWorldPos;
varying vec3 vGlassWorldNormal;
uniform float uGlassNight;
uniform float uGlassHour;
uniform vec2 uGlassPane;
uniform float uGlassOcc;
uniform float uGlassNightInt;
uniform vec3 uGlassTint;
uniform float uGlassSkyBoost;
${SHARED_NOISE_GLSL}
`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec3 N = normalize(vGlassWorldNormal);
  vec3 V = normalize(cameraPosition - vGlassWorldPos);

  // Project onto facade plane for deterministic pane & interior coordinates
  vec3 aN = abs(N);
  vec2 faceXY = aN.x > aN.z ? vec2(vGlassWorldPos.z, vGlassWorldPos.y) : vec2(vGlassWorldPos.x, vGlassWorldPos.y);
  vec2 paneId = floor(faceXY / uGlassPane);
  vec2 paneUv = fract(faceXY / uGlassPane);
  vec2 h = realHash22(paneId + floor(vGlassWorldPos.xz * 0.05));

  // Subtle architectural glass bow per pane (varies reflection angle pane-to-pane like real curtain walls)
  vec2 bow = (paneUv - 0.5) * 0.045 + (h - 0.5) * 0.035;
  vec3 bowedN = normalize(N + vec3(bow.x, bow.y, bow.x * 0.5));
  vec3 R = reflect(-V, bowedN);

  float ndotv = clamp(dot(bowedN, V), 0.0, 1.0);
  // Crisp Schlick Fresnel: dark recessed depth straight-on, strong sky/cloud reflection at oblique angles
  float fresnel = mix(0.05, 0.94, pow(1.0 - ndotv, 4.6));

  // Analytic Reno sky & cloud reflection (reinforces PMREM IBL & guarantees sky read in any lighting)
  float dayAmt = 1.0 - smoothstep(0.15, 0.72, uGlassNight);
  float rUp = clamp(R.y, -0.25, 1.0);
  vec3 skyZenith = mix(vec3(0.02, 0.04, 0.09), vec3(0.10, 0.34, 0.76), dayAmt);
  vec3 skyHorizon = mix(vec3(0.05, 0.07, 0.11), vec3(0.62, 0.76, 0.90), dayAmt);
  vec3 groundBounce = mix(vec3(0.03, 0.03, 0.04), vec3(0.24, 0.20, 0.17), dayAmt);
  vec3 skyCol = rUp >= 0.0
    ? mix(skyHorizon, skyZenith, pow(rUp, 0.52))
    : mix(skyHorizon * 0.65, groundBounce, clamp(-rUp * 3.5, 0.0, 1.0));
  // Soft high-Sierra cloud streaks in upper reflection (varies per pane via bow)
  if (rUp > 0.03) {
    vec2 cloudUv = R.xz / (rUp + 0.25) * 1.55;
    float cl = smoothstep(0.50, 0.80, realNoise2(cloudUv) * 0.65 + realNoise2(cloudUv * 2.3 + 4.1) * 0.35);
    skyCol = mix(skyCol, vec3(0.95, 0.97, 1.0) * (0.20 + 0.80 * dayAmt), cl * 0.52 * smoothstep(0.03, 0.30, rUp));
  }

  // Per-pane recessed interior room depth (some panes open to deep dark cavity, others show varied blinds)
  vec2 paraUv = clamp(paneUv + (V.xy * 0.22), 0.0, 1.0);
  float hasBlinds = step(0.36, h.x); // ~64% of panes have blinds; ~36% read as deep dark recessed rooms
  float blindDrop = mix(0.18, 0.82, h.y) * hasBlinds;
  float inBlinds = step(1.0 - blindDrop, paraUv.y) * hasBlinds;
  float blindSlats = 0.82 + 0.18 * sin(paraUv.y * 96.0);
  // Recessed interior architecture: dark floor/desk band, mid-room shadow, subtle recessed ceiling & mullion bar
  float ceilingLight = smoothstep(0.82, 0.96, paraUv.y) * (0.45 + 0.55 * step(0.5, fract(h.x * 7.3)));
  float interiorDivider = 1.0 - 0.45 * smoothstep(0.02, 0.0, abs(paraUv.x - mix(0.28, 0.72, h.y)) - 0.015);
  float deskShadow = smoothstep(0.08, 0.32, paraUv.y);
  vec3 deepCavity = vec3(0.025, 0.035, 0.048) * (0.65 + 0.35 * deskShadow) * interiorDivider
                  + vec3(0.12, 0.13, 0.14) * ceilingLight * 0.35;
  vec3 blindCol = mix(vec3(0.34, 0.33, 0.30), vec3(0.52, 0.50, 0.46), h.y) * blindSlats * 0.46;
  vec3 dayInterior = mix(deepCavity, blindCol, inBlinds * 0.78);

  // Subtle dark perimeter reveal shadow inside every pane
  vec2 edgeD = min(paneUv, 1.0 - paneUv);
  float frameMask = smoothstep(0.015, 0.075, min(edgeD.x, edgeD.y));
  float paneTone = mix(0.72, 1.22, fract(h.x * 5.7 + h.y * 3.1));

  // Combine daytime glass: deep recessed room contrast + Fresnel sky/cloud reflection
  vec3 dayGlass = mix(uGlassTint * 0.25 + dayInterior * dayAmt, skyCol * paneTone, fresnel);
  diffuseColor.rgb = mix(diffuseColor.rgb, dayGlass, 0.88);
  totalEmissiveRadiance += skyCol * (fresnel * uGlassSkyBoost * paneTone * (0.25 + 0.75 * dayAmt));
  totalEmissiveRadiance += dayInterior * ((1.0 - fresnel) * 0.28 * dayAmt * frameMask);

  // Dusk & night interior illumination (synced with src/world/night.js lampOn ramp)
  float nightOn = smoothstep(0.12, 0.55, uGlassNight);
  float lateFactor = (uGlassHour > 23.0 || uGlassHour < 5.0) ? 0.55 : 1.0;
  float litMask = step(1.0 - uGlassOcc * lateFactor, realHash21(paneId + vec2(19.3, 7.1)));
  // Natural colour temperature variety per room (warm amber-tungsten, soft warm LED, occasional cool office)
  vec3 warmCol = vec3(1.0, 0.60, 0.24);
  vec3 neutCol = vec3(1.0, 0.78, 0.46);
  vec3 coolCol = vec3(0.72, 0.86, 1.0);
  vec3 roomCol = h.x < 0.58 ? mix(warmCol, neutCol, h.x / 0.58)
               : (h.x < 0.88 ? neutCol : mix(neutCol, coolCol, (h.x - 0.88) / 0.12));
  // Recessed 3D room luminance profile: bright ceiling fixture near top, mid wall wash, dark lower desk/sill,
  // interior partition shadow, and venetian blind slat occlusion (avoids flat glowing rectangles)
  float ceilingFixture = smoothstep(0.74, 0.94, paraUv.y) * 1.45;
  float midWash = mix(0.22, 0.78, smoothstep(0.18, 0.76, paraUv.y));
  float roomProfile = (midWash + ceilingFixture * 0.42) * interiorDivider * mix(0.42, 1.0, deskShadow);
  float blindAtten = mix(1.0, 0.36 * blindSlats, inBlinds * 0.9);
  float roomBrightness = mix(0.62, 1.15, fract(h.y * 9.3));
  totalEmissiveRadiance += roomCol * (litMask * nightOn * uGlassNightInt * roomProfile * roomBrightness * blindAtten * frameMask * (0.68 + 0.32 * (1.0 - fresnel)));
}
`
      );
  };

  mat.customProgramCacheKey = () => `real-glass-${variant}`;
  return mat;
}
