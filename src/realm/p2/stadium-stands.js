// Anti-aliased, distance-adaptive grandstand seating geometry & PBR material for
// Mackay Stadium in Direction C ("Sierra Timber & Stone").
//
// Eliminates seat-row moire at every distance (5 m to 300+ m) and on both desktop
// (1440x900 high) and mobile (390x844 low, antialias: false, 512px shadow map)
// without changing a single walkable collider:
//   1. Close-up (step height >= 12 px): genuine 3D stepped granite risers & treads
//      aligned millimetre-for-millimetre with the walkable colliders (base `position`
//      attribute = exact stepped surface so CPU raycasts and feathers stay flush).
//   2. Mid-to-far (step height 12 px -> 6 px): vertex shader smoothly morphs each
//      step nosing (B_i) onto the exact midpoint (B'_i) of the inclined ramp plane
//      between A_i and C_i, blending normals continuously to N_ramp (zero sub-pixel
//      triangle edges, zero cracks, zero overlap).
//   3. Fragment shader: exact analytic box-filtered periodic pulses driven by
//      fwidth(vRow) smoothly merge individual rows into calm 4-row seating banks
//      before Nyquist (1/fwidth < 2.2 px/cycle) and cleanly draw all 7 sideline &
//      3 endzone dressed-sandstone aisles with zero texture-frequency aliasing.
//   4. Shadows: the seating ribbon receives real shadows cleanly (castShadow=false)
//      while a smooth recessed under-slab in the main stadium mesh casts the macro
//      grandstand shadow without 33-step shadow-map self-shadowing striping.

import * as THREE from 'three';
import { NIGHT, LAMPLIGHT } from '../../world/night.js';
import { REALM_WET } from './materials.js';

export class StadiumStandsBuilder {
  constructor() {
    this.pos = [];
    this.rampPos = [];
    this.nrm = [];
    this.rampNrm = [];
    // Exact bowl row-cycle displacement vector [du_x, stepRise, du_z] shared identically by
    // risers, treads, and end-cheek triangles so shared vertices always morph bit-for-bit together.
    this.rowVec = [];
    // aRowMeta: [rowCoord, alongCoord, aisleSpacing, aisleCountHalf]
    // aisleCountHalf = 3.0 for sidelines (-3..+3), 1.0 for endzones (-1..+1)
    this.rowMeta = [];
    // aAisleMeta: [aisleHalfW, standHalfL, isEndzone, stepCount]
    this.aisleMeta = [];
  }

  get triangleCount() {
    return (this.pos.length / 9) | 0;
  }

  _pushVert(p, rp, n, rn, rv, rm, am) {
    this.pos.push(p[0], p[1], p[2]);
    this.rampPos.push(rp[0], rp[1], rp[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.rampNrm.push(rn[0], rn[1], rn[2]);
    this.rowVec.push(rv[0], rv[1], rv[2]);
    this.rowMeta.push(rm[0], rm[1], rm[2], rm[3]);
    this.aisleMeta.push(am[0], am[1], am[2], am[3]);
  }

  _pushTri(p0, p1, p2, rp0, rp1, rp2, n, rn, rv, rm0, rm1, rm2, am) {
    // Guarantee front-face CCW winding aligned with target outward normal `n`
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx * n[0] + cy * n[1] + cz * n[2] < 0) {
      this._pushVert(p0, rp0, n, rn, rv, rm0, am);
      this._pushVert(p2, rp2, n, rn, rv, rm2, am);
      this._pushVert(p1, rp1, n, rn, rv, rm1, am);
    } else {
      this._pushVert(p0, rp0, n, rn, rv, rm0, am);
      this._pushVert(p1, rp1, n, rn, rv, rm1, am);
      this._pushVert(p2, rp2, n, rn, rv, rm2, am);
    }
  }

  _pushQuad(p0, p1, p2, p3, rp0, rp1, rp2, rp3, n, rn, rv, rm0, rm1, rm2, rm3, am) {
    this._pushTri(p0, p1, p2, rp0, rp1, rp2, n, rn, rv, rm0, rm1, rm2, am);
    this._pushTri(p0, p2, p3, rp0, rp2, rp3, n, rn, rv, rm0, rm2, rm3, am);
  }

  /**
   * Emit one complete seating bowl (either sideline or endzone) as a continuous
   * folded stepped ribbon + closing side-cheek step triangles.
   */
  addStandBowl({
    frame,
    toWorldUV,      // (u, y, v) => [wx, wy, wz]
    dirToWorld,     // (du, dy, dv) => unit [nx, ny, nz]
    stepCount,
    stepRise,
    stepDepth,
    lengthL,
    aisleSpacing,
    aisleCountHalf,
    aisleW,
    isEndzone = 0,
    flipWinding = false,
  }) {
    const halfL = lengthL * 0.5;
    const rnLen = Math.hypot(stepRise, stepDepth);
    // Outward-facing ramp normal points back toward field (-u) and up (+y)
    const nRamp = dirToWorld(-stepRise / rnLen, stepDepth / rnLen, 0);
    // Exact bowl row-cycle vector from A_i to C_i (shared by risers, treads, AND end cheeks!)
    const rowVec = dirToWorld(stepDepth, stepRise, 0);
    const nRiser = dirToWorld(-1, 0, 0);
    const nTread = [0, 1, 0];
    const nEndLo = dirToWorld(0, 0, -1);
    const nEndHi = dirToWorld(0, 0, 1);
    const am = [aisleW * 0.5, halfL, isEndzone, stepCount];

    const emitOrientedQuad = (a, b, c, d, ra, rb, rc, rd, n, rn, ma, mb, mc, md) => {
      if (flipWinding) {
        this._pushQuad(a, d, c, b, ra, rd, rc, rb, n, rn, rowVec, ma, md, mc, mb, am);
      } else {
        this._pushQuad(a, b, c, d, ra, rb, rc, rd, n, rn, rowVec, ma, mb, mc, md, am);
      }
    };

    const emitOrientedTri = (a, b, c, ra, rb, rc, n, rn, ma, mb, mc, flip) => {
      if (flip) this._pushTri(a, c, b, ra, rc, rb, n, rn, rowVec, ma, mc, mb, am);
      else this._pushTri(a, b, c, ra, rb, rc, n, rn, rowVec, ma, mb, mc, am);
    };

    // Subdivide along length into 2 spans only if needed? No, 1 span along v is
    // exact for linear vAlong interpolation (and camera-distance vertex morphing is
    // evaluated smoothly across ~4 spans so near end stays stepped while far end flattens!).
    const vSegs = isEndzone ? 4 : 8;
    for (let s = 0; s < vSegs; s++) {
      const v0 = -halfL + (lengthL * s) / vSegs;
      const v1 = -halfL + (lengthL * (s + 1)) / vSegs;

      for (let i = 0; i < stepCount; i++) {
        const u0 = i * stepDepth;
        const u1 = (i + 1) * stepDepth;
        const y0 = i * stepRise;
        const y1 = (i + 1) * stepRise;

        // Stepped 3D vertices
        const A0 = toWorldUV(u0, y0, v0), A1 = toWorldUV(u0, y0, v1);
        const B0 = toWorldUV(u0, y1, v0), B1 = toWorldUV(u0, y1, v1);
        const C0 = toWorldUV(u1, y1, v0), C1 = toWorldUV(u1, y1, v1);

        // Exact ramp-morphed vertices: A and C lie on the ramp; B morphs to midpoint BM kept
        // 0.001 (0.38 mm, < 0.007 px at morph range) on the outward nosing side of A->C so IEEE
        // float32 quantization (~30 um at z=-515) never pushes BM across A->C and flips a cheek tri!
        const rampEps = 0.001;
        const BM0 = [
          0.5 * (A0[0] + C0[0]) * (1 - rampEps) + B0[0] * rampEps,
          0.5 * (A0[1] + C0[1]) * (1 - rampEps) + B0[1] * rampEps,
          0.5 * (A0[2] + C0[2]) * (1 - rampEps) + B0[2] * rampEps,
        ];
        const BM1 = [
          0.5 * (A1[0] + C1[0]) * (1 - rampEps) + B1[0] * rampEps,
          0.5 * (A1[1] + C1[1]) * (1 - rampEps) + B1[1] * rampEps,
          0.5 * (A1[2] + C1[2]) * (1 - rampEps) + B1[2] * rampEps,
        ];

        const mA0 = [i, v0, aisleSpacing, aisleCountHalf];
        const mA1 = [i, v1, aisleSpacing, aisleCountHalf];
        const mB0 = [i + 0.5, v0, aisleSpacing, aisleCountHalf];
        const mB1 = [i + 0.5, v1, aisleSpacing, aisleCountHalf];
        const mC0 = [i + 1.0, v0, aisleSpacing, aisleCountHalf];
        const mC1 = [i + 1.0, v1, aisleSpacing, aisleCountHalf];

        // Riser face (A -> B): facing inward toward field (-u)
        emitOrientedQuad(A0, A1, B1, B0, A0, A1, BM1, BM0, nRiser, nRamp, mA0, mA1, mB1, mB0);
        // Tread face (B -> C): facing upward (+y)
        emitOrientedQuad(B0, B1, C1, C0, BM0, BM1, C1, C0, nTread, nRamp, mB0, mB1, mC1, mC0);

        // Closing sawtooth side-cheek triangles at the outer ends of the stand
        // (shrink cleanly to zero area on the ramp line as flatT -> 1!)
        if (s === 0) {
          emitOrientedTri(A0, B0, C0, A0, BM0, C0, nEndLo, nEndLo, mA0, mB0, mC0, flipWinding);
        }
        if (s === vSegs - 1) {
          emitOrientedTri(A1, C1, B1, A1, C1, BM1, nEndHi, nEndHi, mA1, mC1, mB1, flipWinding);
        }
      }
    }
    void frame;
  }

  buildGeometry() {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aRampPos', new THREE.Float32BufferAttribute(this.rampPos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aRampNrm', new THREE.Float32BufferAttribute(this.rampNrm, 3));
    g.setAttribute('aRowVec', new THREE.Float32BufferAttribute(this.rowVec, 3));
    g.setAttribute('aRowMeta', new THREE.Float32BufferAttribute(this.rowMeta, 4));
    g.setAttribute('aAisleMeta', new THREE.Float32BufferAttribute(this.aisleMeta, 4));
    g.computeBoundingSphere();
    if (g.boundingSphere) g.boundingSphere.radius += 1.0;
    return g;
  }
}

/**
 * Create the shared distance-adaptive, analytically band-limited PBR material
 * for Mackay Stadium's seating bowls. Zero extra texture VRAM.
 */
export function createStadiumStandsMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.03,
  });

  const pxScale = { value: 780.0 };
  mat.userData.uPxScale = pxScale;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPxScale = pxScale;
    shader.uniforms.uNight = NIGHT;
    shader.uniforms.uLampMap = LAMPLIGHT.map;
    shader.uniforms.uLampRect = LAMPLIGHT.rect;
    shader.uniforms.uWet = REALM_WET;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aRampPos;
attribute vec3 aRampNrm;
attribute vec3 aRowVec;
attribute vec4 aRowMeta;
attribute vec4 aAisleMeta;
uniform float uPxScale;
varying vec4 vRowMeta;
varying vec4 vAisleMeta;
varying vec3 vStandWP;
varying vec3 vStandWN;
varying float vFlatT;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
vec3 rRampWorld = (modelMatrix * vec4(aRampPos, 1.0)).xyz;
vec3 rToCam = cameraPosition - rRampWorld;
float rEyeDist = length(rToCam);
vec3 rViewDir = rToCam / max(1e-4, rEyeDist);
// Exact projected pixel span of this bowl's row-cycle vector (shared identically across risers,
// treads, and closing end cheeks so shared vertices always receive bit-for-bit identical rFlatT)
vec3 rRowVecW = mat3(modelMatrix) * aRowVec;
float rRowPx = (uPxScale * length(cross(rRowVecW, rViewDir))) / max(1.0, rEyeDist);
// Keep genuine 3D steps close up (>= 10 px/row); morph smoothly to continuous ramp by 4.5 px/row (well before Nyquist)
float rFlatT = 1.0 - smoothstep(4.5, 10.0, rRowPx);
vFlatT = rFlatT;
objectNormal = normalize(mix(objectNormal, aRampNrm, rFlatT));`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
transformed = mix(transformed, aRampPos, vFlatT);
vRowMeta = aRowMeta;
vAisleMeta = aAisleMeta;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vStandWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
vStandWN = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
uniform sampler2D uLampMap;
uniform vec4 uLampRect;
uniform float uWet;
varying vec4 vRowMeta;
varying vec4 vAisleMeta;
varying vec3 vStandWP;
varying vec3 vStandWN;
varying float vFlatT;

float sHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float sNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x),
    mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
// Exact antiderivative of a periodic pulse [a, b] on period 1
float pulseInt(float x, float a, float b) {
  float fl = floor(x);
  float fr = x - fl;
  float duty = b - a;
  return fl * duty + clamp(fr - a, 0.0, duty);
}
// Strictly Nyquist-safe band-limited periodic pulse [a, b] on period 1:
// fw is the true pixel footprint in cycles/pixel (fwidth(x)).
// Box-filter width = 2 * fw integrates 1 full cycle at Nyquist (0.50 cyc/px), and smooth
// dissolve completes by fw = 0.46 so phase variation is identically 0.0000 at & above Nyquist.
float bandPulse(float x, float a, float b, float fw) {
  float duty = b - a;
  float ww = clamp(fw * 2.0, 1e-4, 1.0);
  float box = (pulseInt(x + 0.5 * ww, a, b) - pulseInt(x - 0.5 * ww, a, b)) / ww;
  float dissolve = smoothstep(0.20, 0.46, fw);
  return mix(box, duty, dissolve);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float row = vRowMeta.x;
float along = vRowMeta.y;
float aisleStep = max(1.0, vRowMeta.z);
float aisleCountHalf = vRowMeta.w;
float aisleHalfW = vAisleMeta.x;
float standHalfL = vAisleMeta.y;
float stepCount = vAisleMeta.w;

// True per-pixel filter footprint in cycles/pixel (row) and meters/pixel (along):
// automatically adapts to 1440x900 (FOV 60) vs 390x844 (FOV 72), distance, and grazing angles.
float rowFW = max(fwidth(row), 0.001);
float alongFW = max(fwidth(along), 0.004);

// 1. Band-limited vertical sandstone aisles matching the open kickwall portals
//    (fades smoothly to area average if viewport distance makes entire aisle pitch sub-Nyquist)
float aIdx = clamp(floor(along / aisleStep + 0.5), -aisleCountHalf, aisleCountHalf);
float distToAisle = abs(along - aIdx * aisleStep);
float rawAisle = 1.0 - smoothstep(aisleHalfW - alongFW, aisleHalfW + alongFW, distToAisle);
float aisleDuty = clamp((aisleHalfW * 2.0) / aisleStep, 0.0, 1.0);
float aisleMask = mix(rawAisle, aisleDuty, smoothstep(0.25, 0.46, alongFW / aisleStep));
// Keep 0.55 m granite coping margin at outer ends of the stand
float endMargin = smoothstep(standHalfL - 0.65 - alongFW, standHalfL - 0.35 + alongFW, abs(along));
// Keep top row (where hunt feathers sit) clean granite concourse lip
float topRowMask = smoothstep(stepCount - 1.05, stepCount - 0.92, row);
float seatingZone = (1.0 - aisleMask) * (1.0 - endMargin) * (1.0 - topRowMask);

// 2. Band-limited individual seating row pattern (period = 1 row; strictly 0 oscillation for rowFW >= 0.46):
//    - Warm cedar bench wraps upper riser nosing [0.36, 0.50] + tread [0.50, 0.84]
//      so rows stay unmistakably legible both looking UP from field level and DOWN from concourse!
//    - Dressed granite riser below the seat lip on [0.00, 0.36]
//    - Crisp shadow slot directly under bench lip on [0.27, 0.36] (dissolves by rowFW = 0.40)
float seatBand = bandPulse(row, 0.36, 0.84, rowFW);
float riserBand = bandPulse(row, 0.00, 0.36, rowFW);
float lipShadow = bandPulse(row, 0.27, 0.36, rowFW * 1.15);

// 3. Macro 4-row merged seating bank cadence (period = 4 rows = ~3.55 m):
//    Bridges mid/far views as individual rows dissolve, and strictly band-limits itself
//    to exact DC mean before macroFW reaches Nyquist (rowFW >= 1.84)!
float macroFW = rowFW * 0.25;
float macroFadeIn = smoothstep(0.20, 0.44, rowFW);
float macroTier = bandPulse(row * 0.25, 0.08, 0.52, macroFW);
float macroDelta = (macroTier - 0.44) * macroFadeIn;

// 4. Direction C warm Sierra palette in linear RGB (harmonized with Press Box sandstone & cheek walls;
//    moderate ~1.9:1 seat-to-stone contrast so rows read cleanly without shimmer)
vec3 graniteTread = vec3(0.45, 0.39, 0.32);   // warm Sierra granite tread
vec3 graniteRiser = vec3(0.30, 0.25, 0.20);   // gently shaded warm granite riser
vec3 cedarSeat    = vec3(0.23, 0.145, 0.088); // warm weathered honey-cedar bench + nosing
vec3 sandstoneAisle = vec3(0.54, 0.48, 0.39); // crisp pale dressed sandstone stairs

// Fine close-up stone & timber grain (strictly zero before 2x-frequency Nyquist!)
float detailFade = 1.0 - smoothstep(0.05, 0.18, rowFW);
float grain = (sNoise(vec2(along * 0.65, row * 2.1)) - 0.5) * 0.09 * detailFade;
float plankJoin = (sNoise(vec2(along * 0.28, floor(row) * 3.7)) - 0.5) * 0.07 * detailFade;

// Compose seating section color
vec3 stoneCol = mix(graniteTread, graniteRiser, riserBand);
vec3 seatCol = mix(stoneCol, cedarSeat * (1.0 + plankJoin), seatBand);
// Subtle shadow right under the seat lip (fades smoothly to DC mean before Nyquist)
seatCol *= 1.0 - 0.18 * lipShadow;
// Apply calm 4-row merged tier cadence at mid-distance
seatCol *= 1.0 + 0.20 * macroDelta;

// Compose sandstone aisle stair color (subtle nosing line that also dissolves before Nyquist!)
float aisleNosing = bandPulse(row, 0.44, 0.54, rowFW * 1.15);
vec3 aisleCol = sandstoneAisle * (1.0 - 0.14 * aisleNosing + 0.07 * macroDelta);

vec3 baseCol = mix(aisleCol, seatCol, seatingZone);
baseCol *= 1.0 + grain;

// World-space macro Sierra weathering (breaks uniformity across 114 m length)
float macro = sNoise(vStandWP.xz * 0.075 + vec2(vStandWP.y * 0.09, 4.3));
baseCol *= 0.93 + 0.14 * macro;

// Subtle vertical bowl ambient gradient (slightly grounded near turf, airy at concourse)
float bowlAO = mix(0.88, 1.02, clamp(row / max(1.0, stepCount), 0.0, 1.0));
baseCol *= bowlAO;

// Rain darkening matching Direction C archMat
if (uWet > 0.01) {
  baseCol *= mix(1.0, 0.88, uWet);
}
diffuseColor.rgb = baseCol;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float wetSlip = mix(1.0, 0.56, uWet * (0.45 + 0.55 * max(0.0, vStandWN.y)));
roughnessFactor = clamp(0.87 * wetSlip, 0.22, 0.96);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
// Moonlit Sierra night fill matching archMat so stands stay sculpted at night
totalEmissiveRadiance += diffuseColor.rgb * vec3(0.048, 0.064, 0.110) * uNight;
// Warm ground lamp pools if nearby
if (uNight > 0.10) {
  vec2 luv = (vStandWP.xz - uLampRect.xy) / (uLampRect.zw - uLampRect.xy);
  float inb = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0);
  float pool = texture2D(uLampMap, clamp(luv, 0.0, 1.0)).r * inb;
  float on = smoothstep(0.12, 0.55, uNight);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.64, 0.28) * (pool * on * 0.65);
}`,
      );
  };

  mat.customProgramCacheKey = () => 'realm-p2-stadium-stands-v1';
  return mat;
}

const _vp = new THREE.Vector4();

/**
 * Wrap a StadiumStandsBuilder into a single-draw-call THREE.Mesh that automatically
 * tracks the live camera projection scale (works on both desktop high and phone low).
 */
export function buildStadiumStandsMesh(standsBuilder, material) {
  const geo = standsBuilder.buildGeometry();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'landmark:mackay-stadium-stands';
  mesh.castShadow = false;    // smooth recessed under-slab casts macro shadow (zero step-acne)
  mesh.receiveShadow = true;
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    if (!camera || !material.userData?.uPxScale) return;
    renderer.getCurrentViewport(_vp);
    const hPx = _vp.w > 0 ? _vp.w : 900;
    const p11 = camera.projectionMatrix?.elements?.[5] || 1.732;
    material.userData.uPxScale.value = hPx * 0.5 * p11;
  };
  mesh.userData.stats = { drawCalls: 1, triangles: standsBuilder.triangleCount };
  return mesh;
}
