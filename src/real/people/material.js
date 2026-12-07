// One physically based material per person instance: the photographed Rocketbox atlas, its normal atlas, and a
// recolour pass driven by a mask texture (R skin, G hair 1.0 / eyes 0.5, B top, A bottom=1 / none=0.5 / shoes=0.25).
// Recolouring keeps the texture's own light and folds (luminance ratio) and swaps the hue, so a chosen colour reads
// as real fabric or skin across the full light-to-dark range without clipping highlights.
import * as THREE from 'three';

const _c = new THREE.Color();
function srgbArrToLinear(arr) {
  _c.setRGB(arr[0], arr[1], arr[2], THREE.SRGBColorSpace);
  return new THREE.Vector3(_c.r, _c.g, _c.b);
}
const lum = (v) => Math.max(0.02, v.x * 0.2126 + v.y * 0.7152 + v.z * 0.0722);
const sqrtVec = (v, out = new THREE.Vector3()) => out.set(Math.sqrt(Math.max(v.x, 0)), Math.sqrt(Math.max(v.y, 0)), Math.sqrt(Math.max(v.z, 0)));
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

/**
 * Hair weight matching the fragment shader's realHairW(vec4 m): blends toward exact `mg` using
 * smoothstep(0.85, 0.97, mr + mg) (exact on pure/soft skin+hair pairs where r + g ≈ 1) and falls back to
 * smoothstep(0.75, 0.9, mg) elsewhere so eyes (0, 0.5) and skin/eye seams never pick up hair tint.
 */
export function realHairWeight(mr, mg) {
  const seam = smoothstep(0.85, 0.97, mr + mg);
  const plain = smoothstep(0.75, 0.9, mg);
  return plain + (mg - plain) * seam;
}

/**
 * Perceptual (gamma-2) skin transfer matching the fragment shader's realSkinRecolor: preserves photographed face
 * shading and subtle lip/cheek warmth across all 16 base skins and every light-to-dark creator swatch without
 * clipping bright highlights or turning lifted dark bases ashen/grey-beige.
 * @param {number} r linear red
 * @param {number} g linear green
 * @param {number} b linear blue
 * @param {{x:number,y:number,z:number}} pb sqrt(linear base skin mean)
 * @param {{x:number,y:number,z:number}} pt sqrt(linear target skin)
 * @param {number[]} [out]
 */
export function recolorSkinLinear(r, g, b, pb, pt, out = [0, 0, 0]) {
  const pr = Math.sqrt(Math.max(r, 0)), pg = Math.sqrt(Math.max(g, 0)), pbl = Math.sqrt(Math.max(b, 0));
  const lp = 0.2126 * pr + 0.7152 * pg + 0.0722 * pbl;
  const lb = Math.max(0.2126 * pb.x + 0.7152 * pb.y + 0.0722 * pb.z, 0.04);
  const lt = Math.max(0.2126 * pt.x + 0.7152 * pt.y + 0.0722 * pt.z, 0.04);
  const rawRel = lp / lb;
  const lift = clamp01((lt - lb) / 0.45);
  // Dark-melanin photographs (m18, m12; lb < 0.36) lack the subsurface hemoglobin warmth baked into light-skin photos
  // and carry brighter specular/lip highlights (rawRel > 1). wLift restores warm peach base chroma only on dark bases
  // lifted toward light swatches, while lifted shadow warming (sVec), highlight compression, and ashen damping scale
  // smoothly with lift (exact identity when lift == 0, e.g. at base colour or darker swatches).
  const wLift = (1.0 - smoothstep(0.22, 0.36, lb)) * smoothstep(0.25, 0.85, lift);
  const rel = rawRel > 1.0
    ? Math.pow(rawRel, 1.0 - 0.42 * lift)
    : Math.pow(Math.max(rawRel, 1e-4), 1.0 - 0.22 * lift);
  const ptx = pt.x;
  const pty = pt.y * (1.0 - 0.040 * wLift);
  const ptz = pt.z * (1.0 - 0.096 * wLift);
  const maxT = Math.max(ptx, pty, ptz, 0.01);
  const maxS = 0.985 / maxT;
  let s = rel;
  if (rel > 1.0) {
    if (maxS > 1.0) {
      const span = Math.max(maxS - 1.0, 0.02);
      s = 1.0 + span * (1.0 - Math.exp(-(rel - 1.0) / span));
    } else s = 1.0;
  }
  const sLo = Math.max(Math.min(s, 1.0), 1e-4);
  const sHi = s > 1.0 ? s : 1.0;
  const sr = Math.pow(sLo, 1.0 - 0.20 * lift) * sHi;
  const sg = Math.pow(sLo, 1.0 + 0.05 * lift) * sHi;
  const sb = Math.pow(sLo, 1.0 + 0.24 * lift) * sHi;
  const shadowDamp = 1.0 - 0.60 * lift * (1.0 - smoothstep(0.18, 0.52, rawRel));
  const dr = pr - pb.x * rawRel, dg = pg - pb.y * rawRel, db = pbl - pb.z * rawRel;
  // Damp both cool-blue speculars and ashen/olive-green shadows (max(dg, db) > dr) when lifting dark bases,
  // while keeping rosy lip/cheek warmth (dr > max(dg, db)) intact.
  const ashen = smoothstep(-0.005, 0.02, Math.max(dg, db) - dr);
  const cScale = Math.max(0.35, Math.min(1.15, lt / lb)) * shadowDamp * (1.0 - 0.92 * lift * ashen);
  const or = clamp01(ptx * sr + dr * cScale);
  const og = clamp01(pty * sg + dg * cScale);
  const ob = clamp01(ptz * sb + db * cScale);
  out[0] = or * or; out[1] = og * og; out[2] = ob * ob;
  return out;
}

/**
 * @param asset person asset from assets.js
 * @param look  null (keep the photographed clothes) or { skin, hair, top, bottom, shoes } hex numbers (any may be null)
 */
export function createPersonMaterial(asset, look = null, quality = 'high') {
  const { map, normalMap, maskMap } = asset.textures;
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap: normalMap || null,
    roughness: 0.82,
    metalness: 0.0,
    alphaTest: 0.45, // a lower cut opened bright holes in the hair cards (pass-2 cold reader)
    side: THREE.DoubleSide,
  });
  if (normalMap) mat.normalScale.set(1.35, 1.35); // cloth folds and seams read at 3 m
  // smoother hair edges where the renderer has MSAA (the engine enables antialias on high only)
  mat.alphaToCoverage = quality === 'high';
  const m = asset.meta;
  const means = {
    skin: srgbArrToLinear(m.skin), hair: srgbArrToLinear(m.hair), top: srgbArrToLinear(m.top),
    bottom: srgbArrToLinear(m.bottom), shoes: srgbArrToLinear(m.shoes),
  };
  const skinBaseP = sqrtVec(means.skin);
  const u = {
    uMask: { value: maskMap },
    uSkinBase: { value: skinBaseP }, uSkinTarget: { value: skinBaseP.clone() }, uSkinOn: { value: 0 },
    uHair: { value: new THREE.Vector3(1, 1, 1) }, uHairLum: { value: lum(means.hair) }, uHairOn: { value: 0 },
    uTop: { value: new THREE.Vector3(1, 1, 1) }, uTopLum: { value: lum(means.top) }, uTopOn: { value: 0 },
    uBot: { value: new THREE.Vector3(1, 1, 1) }, uBotLum: { value: lum(means.bottom) }, uBotOn: { value: 0 },
    uShoe: { value: new THREE.Vector3(1, 1, 1) }, uShoeLum: { value: lum(means.shoes) }, uShoeOn: { value: 0 },
    uUnrOutfit: { value: 0 }, // 1 = exclusive original Nevada navy & silver varsity outfit (UNR-verified accounts)
    uNight: { value: 0 },
    // cloth folds, seams and creases from the photographed colour itself (no extra download): a bump on top of the
    // normal map, strongest on garments, gentle on skin, none on eyes
    uFold: { value: quality === 'low' ? 0 : 2.2 },
  };
  mat.userData.recolor = u;
  mat.userData.means = means;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vBindPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vBindPos = position;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBindPos;
uniform sampler2D uMask;
uniform vec3 uSkinBase; uniform vec3 uSkinTarget; uniform float uSkinOn;
uniform vec3 uHair; uniform float uHairLum; uniform float uHairOn;
uniform vec3 uTop; uniform float uTopLum; uniform float uTopOn;
uniform vec3 uBot; uniform float uBotLum; uniform float uBotOn;
uniform vec3 uShoe; uniform float uShoeLum; uniform float uShoeOn;
uniform float uUnrOutfit;
uniform float uFold;
// mask G: hair 1.0, eyes 0.5. On pure or soft-feathered skin/hair blends (m.r + m.g ≈ 1), m.g is the exact hair
// weight across [0, 1]; elsewhere (eyes (0, 0.5), none (0, 0), skin/eye borders), require g > 0.75.
float realHairW(vec4 m) {
  return mix(smoothstep(0.75, 0.9, m.g), m.g, smoothstep(0.85, 0.97, m.r + m.g));
}
// eyes are surrounded by dilated eye/none texels; reject hair/skin or hair/garment seams where m.r or m.b is non-zero
float realEyeW(vec4 m) { return smoothstep(0.3, 0.42, m.g) * (1.0 - smoothstep(0.58, 0.7, m.g)) * (1.0 - smoothstep(0.05, 0.25, m.r + m.b)); }
vec3 realSkinRecolor(vec3 c, vec3 pb, vec3 pt) {
  vec3 lw = vec3(0.2126, 0.7152, 0.0722);
  vec3 p = sqrt(max(c, vec3(0.0)));
  float lp = dot(p, lw);
  float lb = max(dot(pb, lw), 0.04);
  float lt = max(dot(pt, lw), 0.04);
  float rawRel = lp / lb;
  float lift = clamp((lt - lb) / 0.45, 0.0, 1.0);
  float wLift = (1.0 - smoothstep(0.22, 0.36, lb)) * smoothstep(0.25, 0.85, lift);
  float rel = rawRel > 1.0
    ? pow(rawRel, 1.0 - 0.42 * lift)
    : pow(max(rawRel, 1e-4), 1.0 - 0.22 * lift);
  vec3 ptW = vec3(pt.r, pt.g * (1.0 - 0.040 * wLift), pt.b * (1.0 - 0.096 * wLift));
  float maxT = max(max(ptW.r, ptW.g), max(ptW.b, 0.01));
  float maxS = 0.985 / maxT;
  float s = rel;
  if (rel > 1.0) {
    if (maxS > 1.0) {
      float span = max(maxS - 1.0, 0.02);
      s = 1.0 + span * (1.0 - exp(-(rel - 1.0) / span));
    } else {
      s = 1.0;
    }
  }
  float sLo = max(min(s, 1.0), 1e-4);
  float sHi = max(s, 1.0);
  vec3 sVec = pow(vec3(sLo), vec3(1.0 - 0.20 * lift, 1.0 + 0.05 * lift, 1.0 + 0.24 * lift)) * sHi;
  float shadowDamp = 1.0 - 0.60 * lift * (1.0 - smoothstep(0.18, 0.52, rawRel));
  vec3 delta = p - pb * rawRel;
  float ashen = smoothstep(-0.005, 0.02, max(delta.g, delta.b) - delta.r);
  float cScale = clamp(lt / lb, 0.35, 1.15) * shadowDamp * (1.0 - 0.92 * lift * ashen);
  vec3 po = clamp(ptW * sVec + delta * cScale, vec3(0.0), vec3(1.0));
  return po * po;
}
vec3 realPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir) {
  vec3 dx = dFdx(surf_pos.xyz), dy = dFdy(surf_pos.xyz);
  if (dot(dx, dx) < 1e-12 || dot(dy, dy) < 1e-12) return surf_norm;
  vec3 vSigmaX = normalize(dx);
  vec3 vSigmaY = normalize(dy);
  vec3 R1 = cross(vSigmaY, surf_norm);
  vec3 R2 = cross(surf_norm, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDir;
  if (abs(fDet) < 1e-4) return surf_norm; // edge-on or degenerate: keep the plain normal (never NaN)
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  vec3 n = abs(fDet) * surf_norm - vGrad;
  return dot(n, n) > 1e-12 ? normalize(n) : surf_norm;
}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec4 realMask = texture2D(uMask, vMapUv);
{
  vec4 mk = realMask;
  vec3 c = diffuseColor.rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float hairW = realHairW(mk);
  float sw = mk.r * uSkinOn;
  float hw = hairW * uHairOn;
  float sumSH = sw + hw;
  if (sumSH > 0.001) {
    vec3 skinC = sw > 0.001 ? realSkinRecolor(c, uSkinBase, uSkinTarget) : c;
    vec3 hairC = hw > 0.001 ? uHair * clamp(l / uHairLum, 0.0, 2.4) : c;
    c = mix(c, (skinC * sw + hairC * hw) / sumSH, clamp(sumSH, 0.0, 1.0));
  }
  // hair reads as strands, not a cap: stronger strand contrast, darker roots toward the scalp-side texels,
  // lighter tips (texel brightness stands in for depth in the painted cards)
  {
    float hl = dot(c, vec3(0.2126, 0.7152, 0.0722));
    vec3 strands = c * mix(0.62, 1.32, smoothstep(0.015, 0.2, hl));
    c = mix(c, strands, hairW);
  }
  float bot = smoothstep(0.7, 0.9, mk.a);
  float sh = 1.0 - smoothstep(0.3, 0.42, mk.a);
  if (uUnrOutfit > 0.5) {
    // Original Nevada navy & silver varsity outfit (no logos or marks), anchored in bind-pose body coordinates
    // (normalized y in [-1, 1], x in [-0.75, 0.75] across all 16 shipped bodies) so seams stay locked during animation.
    vec3 unrNavy = vec3(0.002, 0.033, 0.133);      // sRGB #003366 in linear
    vec3 unrNavyDeep = vec3(0.011, 0.020, 0.042);  // sRGB #192536 in linear
    vec3 unrSilver = vec3(0.651, 0.701, 0.761);    // sRGB #d2dae2 in linear
    vec3 unrWhite = vec3(0.807, 0.847, 0.888);     // sRGB #e8edf2 in linear
    float ax = abs(vBindPos.x);
    float by = vBindPos.y;
    // Varsity raglan sleeves (|x| > 0.215) in silver with twin navy athletic armbands; navy torso with silver chest & hem bars
    float sleeve = smoothstep(0.20, 0.23, ax);
    float band1 = smoothstep(0.35, 0.365, ax) * (1.0 - smoothstep(0.395, 0.41, ax));
    float band2 = smoothstep(0.43, 0.445, ax) * (1.0 - smoothstep(0.465, 0.48, ax));
    float sleeveColMix = clamp(band1 + band2, 0.0, 1.0);
    vec3 sleeveCol = mix(unrSilver, unrNavy, sleeveColMix);
    float chestBar = smoothstep(0.33, 0.348, by) * (1.0 - smoothstep(0.425, 0.443, by));
    float hemBar = smoothstep(0.06, 0.075, by) * (1.0 - smoothstep(0.105, 0.12, by));
    vec3 torsoCol = mix(unrNavy, unrSilver, clamp(chestBar + hemBar, 0.0, 1.0));
    vec3 topCol = mix(torsoCol, sleeveCol, sleeve);
    // Deep navy trousers with subtle silver outer-seam athletic stripe
    float legStripe = smoothstep(0.132, 0.148, ax);
    vec3 botCol = mix(unrNavyDeep, unrSilver, legStripe * 0.85);
    // Silver-white & navy court shoes
    float shoeUpper = smoothstep(-0.92, -0.89, by);
    vec3 shoeCol = mix(unrWhite, unrNavy, shoeUpper * 0.75);
    c = mix(c, topCol * clamp(l / uTopLum, 0.15, 2.2), mk.b);
    c = mix(c, botCol * clamp(l / uBotLum, 0.15, 2.2), bot);
    c = mix(c, shoeCol * clamp(l / uShoeLum, 0.15, 2.2), sh);
  } else {
    c = mix(c, uTop * clamp(l / uTopLum, 0.0, 2.4), mk.b * uTopOn);
    c = mix(c, uBot * clamp(l / uBotLum, 0.0, 2.4), bot * uBotOn);
    c = mix(c, uShoe * clamp(l / uShoeLum, 0.0, 2.4), sh * uShoeOn);
  }
  diffuseColor.rgb = c;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.62, realMask.r);
roughnessFactor = mix(roughnessFactor, 0.74, realHairW(realMask)); // matte strands, not a lacquered cap
roughnessFactor = mix(roughnessFactor, 0.06, realEyeW(realMask)); // wet eyes catch the sun`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (uFold > 0.0) {
  vec2 sdx = dFdx(vMapUv), sdy = dFdy(vMapUv);
  vec3 lw = vec3(0.299, 0.587, 0.114);
  float h0 = dot(texture2D(map, vMapUv).rgb, lw);
  float hx = dot(texture2D(map, vMapUv + sdx).rgb, lw);
  float hy = dot(texture2D(map, vMapUv + sdy).rgb, lw);
  float cloth = clamp(realMask.b + step(0.7, realMask.a) + 1.0 - step(0.42, realMask.a), 0.0, 1.0);
  float k = uFold * mix(0.3, 1.0, cloth) * mix(1.0, 0.4, realMask.r) * mix(1.0, 1.6, realHairW(realMask)) * (1.0 - realEyeW(realMask)); // hair: strand relief; skin: smooth
  normal = realPerturb(-vViewPosition, normal, vec2(hx - h0, hy - h0) * k, faceDirection);
}`);
  };
  mat.customProgramCacheKey = () => 'real-person-v12';
  if (look) applyLook(mat, look);
  return mat;
}

function hexToLin(hex, out) {
  _c.setHex(hex); // three converts sRGB hex to linear working space
  return out.set(_c.r, _c.g, _c.b);
}

/** Apply chosen colours; a null/undefined field keeps the photographed value. */
export function applyLook(mat, look) {
  const u = mat.userData.recolor;
  if (!u) return;
  if (look && Number.isFinite(look.skin)) {
    hexToLin(look.skin, u.uSkinTarget.value);
    sqrtVec(u.uSkinTarget.value, u.uSkinTarget.value);
    u.uSkinOn.value = 1;
  } else u.uSkinOn.value = 0;
  const set = (key, uv, on) => {
    if (look && Number.isFinite(look[key])) { hexToLin(look[key], u[uv].value); u[on].value = 1; } else u[on].value = 0;
  };
  set('hair', 'uHair', 'uHairOn');
  set('top', 'uTop', 'uTopOn');
  set('bottom', 'uBot', 'uBotOn');
  set('shoes', 'uShoe', 'uShoeOn');
  u.uUnrOutfit.value = look?.outfit === 'unr' ? 1 : 0;
}
