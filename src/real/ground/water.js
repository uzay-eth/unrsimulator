// Realistic reflective water for Manzanita Lake (and Herman's Pond, Highland Reservoir,
// Truckee River): dual-scrolling capillary ripple normals, physical Fresnel sky & shoreline
// reflection, shallow-to-deep olive alpine color absorption, soft alpha-feathered cobble shore,
// lakeside Sierra granite boulders, and the animated fan-shaped Manzanita Lake fountain.
import * as THREE from 'three';
import { inside } from '../../world/roads.js';
import { NIGHT } from '../../world/night.js';
import { getGroundMaterial, enqueueTieredTexture } from './materials.js';

function distToRing(ring, x, z) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d < best) best = d;
  }
  return best;
}

function ringCentroid(ring) {
  let x = 0, z = 0;
  for (const [px, pz] of ring) { x += px; z += pz; }
  return [x / ring.length, z / ring.length];
}

function makeFlatNormalTex() {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// Create a soft radial frothy droplet sprite texture for the Manzanita Lake fountain
function makeSprayTexture() {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, S, S);
  // Upward-fanning fine white spray streaks matching Fountain_on_Manzinita_Lake.jpg
  let s = 1337;
  const rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 420; i++) {
    const fan = (rng() - 0.5) * 2; // -1..1
    const h = rng();
    const x0 = S * 0.5 + fan * (6 + h * 112);
    const y0 = S * (0.96 - h * 0.86);
    const r = 1.2 + rng() * 3.8 * (0.35 + h * 0.85);
    const alpha = (0.14 + rng() * 0.34) * Math.sin(Math.min(1, h * 1.15) * Math.PI) * (1 - Math.abs(fan) * 0.55);
    g.fillStyle = `rgba(244, 250, 255, ${alpha.toFixed(3)})`;
    g.beginPath();
    g.ellipse(x0, y0, r * 0.7, r * 2.2, fan * 0.42, 0, Math.PI * 2);
    g.fill();
  }
  // Dense aerated white core plume rising from nozzle
  const grad = g.createLinearGradient(S * 0.5, S * 0.98, S * 0.5, S * 0.12);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.88)');
  grad.addColorStop(0.35, 'rgba(242,249,255,0.52)');
  grad.addColorStop(0.75, 'rgba(236,246,255,0.22)');
  grad.addColorStop(1.0, 'rgba(236,246,255,0.0)');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(S * 0.47, S * 0.98);
  g.quadraticCurveTo(S * 0.36, S * 0.50, S * 0.14, S * 0.14);
  g.quadraticCurveTo(S * 0.50, S * 0.04, S * 0.86, S * 0.14);
  g.quadraticCurveTo(S * 0.64, S * 0.50, S * 0.53, S * 0.98);
  g.closePath();
  g.fill();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Create a soft white splash/foam ring texture for water surface under the fountain
function makeSplashRingTexture() {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  const cx = S * 0.5;
  const grad = g.createRadialGradient(cx, cx, S * 0.04, cx, cx, S * 0.48);
  grad.addColorStop(0.0, 'rgba(248,252,255,0.65)');
  grad.addColorStop(0.35, 'rgba(242,250,255,0.42)');
  grad.addColorStop(0.68, 'rgba(235,248,255,0.55)');
  grad.addColorStop(0.86, 'rgba(235,248,255,0.18)');
  grad.addColorStop(1.0, 'rgba(235,248,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Subdivide water polygon triangles so shore-distance alpha feathering & vertex ripples stay smooth
function buildWaterGeometry(areas, heightAt) {
  const pos = [], nrm = [], uv = [], shore = [], idx = [];
  let manzanita = null;

  for (const a of areas) {
    if (a.kind !== 'water' || !a.ring || a.ring.length < 3) continue;
    const ring = a.ring;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of ring) {
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    const hs = [];
    const step = Math.max(2, Math.min(maxx - minx, maxz - minz) / 12);
    for (let x = minx; x <= maxx; x += step) {
      for (let z = minz; z <= maxz; z += step) {
        if (inside(ring, x, z)) hs.push(heightAt(x, z));
      }
    }
    if (!hs.length) for (const [x, z] of ring) hs.push(heightAt(x, z));
    hs.sort((p, q) => p - q);
    const level = hs[Math.floor(hs.length * 0.3)] + 0.19;
    a._level = level;

    const isManz = a.id === 'r3750573' || /manzanita/i.test(a.name || '');
    if (isManz) manzanita = { area: a, level, minx, maxx, minz, maxz };

    const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const h of a.holes || []) {
      if (h.length >= 3) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    }
    const g = new THREE.ShapeGeometry(shape);
    const gpos = g.attributes.position;
    const gidx = g.index;

    const emitTri = (v0, v1, v2, depth = 0) => {
      const d01 = Math.hypot(v1[0] - v0[0], v1[1] - v0[1]);
      const d12 = Math.hypot(v2[0] - v1[0], v2[1] - v1[1]);
      const d20 = Math.hypot(v0[0] - v2[0], v0[1] - v2[1]);
      if (isManz && depth < 3 && Math.max(d01, d12, d20) > 6.5) {
        if (d01 >= d12 && d01 >= d20) {
          const m = [(v0[0] + v1[0]) * 0.5, (v0[1] + v1[1]) * 0.5];
          emitTri(v0, m, v2, depth + 1); emitTri(m, v1, v2, depth + 1);
        } else if (d12 >= d20) {
          const m = [(v1[0] + v2[0]) * 0.5, (v1[1] + v2[1]) * 0.5];
          emitTri(v0, v1, m, depth + 1); emitTri(v0, m, v2, depth + 1);
        } else {
          const m = [(v2[0] + v0[0]) * 0.5, (v2[1] + v0[1]) * 0.5];
          emitTri(v0, v1, m, depth + 1); emitTri(m, v1, v2, depth + 1);
        }
        return;
      }
      const base = pos.length / 3;
      for (const [x, z] of [v0, v1, v2]) {
        pos.push(x, level, z);
        nrm.push(0, 1, 0);
        uv.push(x * 0.12, z * 0.12);
        // Compute distance to shore (outer ring & any island holes) for soft shoreline fade!
        let sd = isManz ? distToRing(ring, x, z) : 2.5;
        if (isManz) {
          for (const h of a.holes || []) sd = Math.min(sd, distToRing(h, x, z));
        }
        shore.push(Math.min(12, sd));
      }
      const cross = (v1[0] - v0[0]) * (v2[1] - v0[1]) - (v1[1] - v0[1]) * (v2[0] - v0[0]);
      if (cross < 0) idx.push(base, base + 1, base + 2);
      else idx.push(base, base + 2, base + 1);
    };

    if (gidx) {
      const arr = gidx.array;
      for (let i = 0; i < arr.length; i += 3) {
        const i0 = arr[i], i1 = arr[i + 1], i2 = arr[i + 2];
        emitTri([gpos.getX(i0), -gpos.getY(i0)], [gpos.getX(i1), -gpos.getY(i1)], [gpos.getX(i2), -gpos.getY(i2)], 0);
      }
    }
    g.dispose();
  }

  if (!pos.length) return { geo: null, manzanita };
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aShoreDist', new THREE.Float32BufferAttribute(shore, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return { geo, manzanita };
}

export function createRealWater(ctx) {
  const { world, heightAt, quality } = ctx;
  const { geo, manzanita } = buildWaterGeometry(world.areas, heightAt);
  if (!geo) return null;

  const group = new THREE.Group();
  group.name = 'real-water';

  const uWaterTime = { value: 0 };
  const uWaterNormal = { value: makeFlatNormalTex() };
  const uSunDir = { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() };
  const uSkyZenith = { value: new THREE.Color(0x4b82c8) };
  const uSkyHorizon = { value: new THREE.Color(0xc9dff2) };
  const uFountainPos = { value: new THREE.Vector2(11.5, 583.5) };

  // Find exact open-basin fountain position inside Manzanita Lake (visible dead-center from stills `lake` view!)
  let fountainPos = null;
  if (manzanita) {
    const { area, level } = manzanita;
    const [cx, cz] = ringCentroid(area.ring);
    const candidates = [
      [11.5, 583.5],
      [cx, cz],
      [cx + 6, cz + 6],
    ];
    for (const [fx, fz] of candidates) {
      if (!inside(area.ring, fx, fz)) continue;
      if ((area.holes || []).some((h) => inside(h, fx, fz))) continue;
      fountainPos = [fx, level, fz];
      uFountainPos.value.set(fx, fz);
      break;
    }
  }

  // Reflective rippled PBR water MeshStandardMaterial (inherits T6 cascades, IBL, haze!)
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.08,
    metalness: 0.12,
    transparent: true,
    opacity: 0.96,
    depthWrite: true,
  });

  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = uWaterTime;
    shader.uniforms.uWaterNormal = uWaterNormal;
    shader.uniforms.uSunDir = uSunDir;
    shader.uniforms.uSkyZenith = uSkyZenith;
    shader.uniforms.uSkyHorizon = uSkyHorizon;
    shader.uniforms.uNight = NIGHT;
    shader.uniforms.uFountainPos = uFountainPos;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShoreDist;\nvarying vec3 vWorldPos;\nvarying float vShoreDist;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvShoreDist = aShoreDist;'
      );

    const head = `#include <common>
varying vec3 vWorldPos;
varying float vShoreDist;
uniform float uWaterTime;
uniform sampler2D uWaterNormal;
uniform vec3 uSunDir;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform float uNight;
uniform vec2 uFountainPos;
float wHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float wNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
             mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 sampleLakeRipple(vec2 wp, float t, out float gustOut) {
  float gust = smoothstep(0.22, 0.84, wNoise(wp * 0.045 + vec2(t * 0.015, -t * 0.01)) * 0.65 + wNoise(wp * 0.11 - vec2(t * 0.02, 0.0)) * 0.35);
  gustOut = gust;
  mat2 r1 = mat2(0.80, -0.60, 0.60, 0.80);
  mat2 r2 = mat2(0.45, 0.89, -0.89, 0.45);
  vec2 uv1 = wp * 0.11 + vec2(t * 0.018, t * 0.012);
  vec2 uv2 = (r1 * wp) * 0.27 - vec2(t * 0.024, -t * 0.019);
  vec2 uv3 = (r2 * wp) * 0.61 + vec2(-t * 0.016, t * 0.029);
  vec3 n1 = texture2D(uWaterNormal, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uWaterNormal, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(uWaterNormal, uv3).xyz * 2.0 - 1.0;
  float amp = 0.28 + gust * 0.58;
  return normalize(vec3((n1.xy * 0.55 + n2.xy * 0.40 + n3.xy * (0.28 * gust)) * amp, 1.0));
}
`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', head)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
float _gustN = 0.5;
vec3 wn = sampleLakeRipple(vWorldPos.xz, uWaterTime, _gustN);
// Concentric ripple waves radiating outward from the Manzanita Lake fountain
float fd = length(vWorldPos.xz - uFountainPos);
float fWave = sin(fd * 4.6 - uWaterTime * 5.2) * exp(-fd * 0.11) * smoothstep(0.6, 2.2, fd);
vec2 fDir = normalize(vWorldPos.xz - uFountainPos + vec2(0.001));
wn.xy += fDir * (fWave * 0.30);
vec3 worldWaterN = normalize(vec3(wn.x * 0.42, 1.0, -wn.y * 0.42));
normal = normalize((viewMatrix * vec4(worldWaterN, 0.0)).xyz);
`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec3 V = normalize(cameraPosition - vWorldPos);
  float gustM = 0.5;
  vec3 rn = sampleLakeRipple(vWorldPos.xz, uWaterTime, gustM);
  vec3 N = normalize(vec3(rn.x * 0.28, 1.0, -rn.y * 0.28));

  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.04 + 0.86 * pow(1.0 - ndotv, 4.6);

  // Depth-based Manzanita Lake alpine olive-green pond absorption (matching UN_RENO.jpg & Fountain_on_Manzinita_Lake.jpg!)
  float depthT = smoothstep(0.0, 4.2, vShoreDist);
  vec3 shallowCol = vec3(0.18, 0.21, 0.14);
  vec3 deepCol    = vec3(0.055, 0.105, 0.075);
  vec3 waterBody  = mix(shallowCol, deepCol, depthT);

  // Crisp reflected sky + dark shoreline treeline reflection streaks broken by wind ripples!
  vec3 R = reflect(-V, N);
  float ry = clamp(R.y, 0.0, 1.0);
  vec3 skyRefl = mix(uSkyHorizon * 0.85, uSkyZenith * 0.92, pow(ry, 0.55));
  vec3 treeRefl = vec3(0.08, 0.14, 0.07) * (1.0 - uNight * 0.82);
  float shoreReflBand = (1.0 - smoothstep(1.5, 14.0, vShoreDist)) * (1.0 - smoothstep(0.04, 0.36, ry));
  vec3 reflCol = mix(skyRefl, treeRefl, shoreReflBand * 0.72);

  // Crisp frothy fountain splash collar & expanding surface ripples
  float fdM = length(vWorldPos.xz - uFountainPos);
  float foamRing = (1.0 - smoothstep(1.6, 4.8, fdM)) * (0.50 + 0.50 * smoothstep(0.4, 2.8, fdM));
  float rippleFoam = smoothstep(0.55, 0.95, sin(fdM * 4.6 - uWaterTime * 5.2)) * exp(-fdM * 0.20) * 0.42;

  vec3 col = mix(waterBody, reflCol, clamp(fresnel * 0.78 + 0.06, 0.0, 0.84));
  col = mix(col, vec3(0.92, 0.96, 0.99), clamp(foamRing * 0.65 + rippleFoam, 0.0, 0.82));
  diffuseColor.rgb = col;
  diffuseColor.a = smoothstep(0.0, 1.35, vShoreDist) * 0.93 + 0.055;
}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // Crisp sun glitter sparkles across ripples (and subtle moonlight sparkle at night)
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 wuvS = vWorldPos.xz * 0.195 - vec2(uWaterTime * 0.018, -uWaterTime * 0.026);
  vec3 rn = texture2D(uWaterNormal, wuvS).xyz * 2.0 - 1.0;
  vec3 N = normalize(vec3(rn.x * 0.24, 1.0, -rn.y * 0.24));
  vec3 H = normalize(normalize(uSunDir) + V);
  float spec = pow(max(dot(N, H), 0.0), 180.0);
  vec3 sunTint = mix(vec3(1.0, 0.94, 0.82) * 1.4, vec3(0.55, 0.65, 0.85) * 0.35, uNight);
  totalEmissiveRadiance += sunTint * spec * smoothstep(0.1, 1.2, vShoreDist);
}`
      );
  };
  waterMat.customProgramCacheKey = () => 'real-ground-water';

  const waterMesh = new THREE.Mesh(geo, waterMat);
  waterMesh.name = 'water';
  waterMesh.receiveShadow = true;
  waterMesh.renderOrder = 2;
  group.add(waterMesh);

  // Stream seamless water ripple normal WebP through T0's tiered loader
  enqueueTieredTexture(ctx, 'ground/water-normal-{tier}.webp', {
    srgb: false, flipY: false, repeat: true, anisotropy: 4,
    onLoad(tex) {
      uWaterNormal.value = tex;
      waterMat.needsUpdate = true;
    },
  });

  // ---- Soft Natural Cobble Shore Boulders around Manzanita Lake (matching UN_RENO.jpg!) ----
  if (manzanita) {
    const { area, level } = manzanita;
    const ring = area.ring;
    const boulderGeo = new THREE.DodecahedronGeometry(1, 1);
    // Smooth organic river-worn boulder jitter
    const bp = boulderGeo.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const vx = bp.getX(i), vy = bp.getY(i), vz = bp.getZ(i);
      const n = 0.86 + 0.14 * Math.sin(vx * 4.1 + vy * 3.3 + vz * 2.7);
      bp.setXYZ(i, vx * n, vy * n * 0.72, vz * n);
    }
    boulderGeo.computeVertexNormals();
    const boulderMat = getGroundMaterial(ctx, 'stone_riprap');

    const placements = [];
    let seed = 4201;
    const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

    // Determine ring winding so outward normal points ONTO shore (away from water)
    let signedArea = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
      signedArea += x0 * z1 - x1 * z0;
    }
    const outSign = signedArea > 0 ? 1 : -1;

    const addShoreBoulders = (r, sign, spacing) => {
      for (let i = 0; i < r.length; i++) {
        const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        const nx = (dz * sign), nz = (-dx * sign);
        const cnt = Math.max(1, Math.floor(L / spacing));
        for (let k = 0; k < cnt; k++) {
          const t = (k + 0.25 + rng() * 0.5) / cnt;
          const off = 0.25 + rng() * 1.15;
          const x = ax + dx * L * t + nx * off;
          const z = az + dz * L * t + nz * off;
          // Leave clean gap around SE bank overlook area (x~34..48, z~595..620)
          if (x > 33 && x < 48 && z > 596 && z < 618) continue;
          const y = Math.max(level - 0.06, heightAt(x, z) - 0.04);
          placements.push({
            x, y, z,
            sx: 0.42 + rng() * 0.56,
            sy: 0.32 + rng() * 0.36,
            sz: 0.42 + rng() * 0.56,
            rotY: rng() * Math.PI * 2,
          });
        }
      }
    };
    addShoreBoulders(ring, outSign, quality === 'low' ? 6.5 : 3.6);
    for (const h of area.holes || []) addShoreBoulders(h, -outSign, 4.2);

    if (placements.length) {
      const inst = new THREE.InstancedMesh(boulderGeo, boulderMat, placements.length);
      inst.name = 'manzanita-shore-boulders';
      inst.castShadow = quality !== 'low';
      inst.receiveShadow = true;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0);
      placements.forEach((b, i) => {
        q.setFromAxisAngle(up, b.rotY);
        s.set(b.sx, b.sy, b.sz);
        p.set(b.x, b.y + b.sy * 0.28, b.z);
        m.compose(p, q, s);
        inst.setMatrixAt(i, m);
      });
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    }
  }

  // ---- Iconic Animated Fan-Shaped Manzanita Lake Fountain ----
  let fountainUpdate = null;
  if (fountainPos) {
    const [fx, fy, fz] = fountainPos;
    const fGroup = new THREE.Group();
    fGroup.name = 'manzanita-fountain';
    fGroup.position.set(fx, fy, fz);

    // Dark iron submerged nozzle housing
    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.36, 0.38, 10),
      getGroundMaterial(ctx, 'metal_dark')
    );
    nozzle.position.y = 0.06;
    fGroup.add(nozzle);

    // Merged 4-plane animated aerated fan spray plume (1 draw call, matching Fountain_on_Manzinita_Lake.jpg!)
    const sprayTex = makeSprayTexture();
    const sprayMat = new THREE.MeshStandardMaterial({
      map: sprayTex,
      color: 0xffffff,
      roughness: 0.30,
      metalness: 0.0,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
      emissive: 0x627482,
      emissiveIntensity: 0.35,
    });
    const plumeH = 6.4, plumeW = 5.2;
    const pPos = [], pNrm = [], pUv = [], pIdx = [];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      const ca = Math.cos(a) * plumeW * 0.5, sa = Math.sin(a) * plumeW * 0.5;
      const base = pPos.length / 3;
      pPos.push(-ca, 0, -sa, ca, 0, sa, -ca, plumeH, -sa, ca, plumeH, sa);
      for (let v = 0; v < 4; v++) pNrm.push(0, 1, 0);
      pUv.push(0, 0, 1, 0, 0, 1, 1, 1);
      pIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    const plumeGeo = new THREE.BufferGeometry();
    plumeGeo.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
    plumeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(pNrm, 3));
    plumeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(pUv, 2));
    plumeGeo.setIndex(pIdx);
    const plumeMesh = new THREE.Mesh(plumeGeo, sprayMat);
    plumeMesh.renderOrder = 3;
    fGroup.add(plumeMesh);
    const plumes = [plumeMesh];

    // Animated white frothy splash ring on the lake surface
    const ringTex = makeSplashRingTexture();
    const ringMat = new THREE.MeshStandardMaterial({
      map: ringTex,
      color: 0xffffff,
      roughness: 0.45,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const splashRing = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 6.8), ringMat);
    splashRing.rotation.x = -Math.PI / 2;
    splashRing.position.y = 0.04;
    splashRing.renderOrder = 3;
    fGroup.add(splashRing);

    // Arcing ballistic water droplets cascading out of the fan plume!
    const dropCount = quality === 'low' ? 60 : 160;
    const dropPos = new Float32Array(dropCount * 3);
    const dropSeed = new Float32Array(dropCount * 3);
    let ds = 8801;
    const drng = () => { ds = (Math.imul(ds, 1664525) + 1013904223) >>> 0; return ds / 4294967296; };
    for (let i = 0; i < dropCount; i++) {
      dropSeed[i * 3] = drng() * Math.PI * 2; // azimuth
      dropSeed[i * 3 + 1] = drng();           // phase 0..1
      dropSeed[i * 3 + 2] = 0.55 + drng() * 0.65; // radial speed factor
    }
    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPos, 3));
    const dropMat = new THREE.PointsMaterial({
      color: 0xf4faff,
      size: 0.16,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const drops = new THREE.Points(dropGeo, dropMat);
    drops.renderOrder = 4;
    fGroup.add(drops);

    group.add(fGroup);

    fountainUpdate = (t) => {
      // Gentle living pulsation in spray plume height & width
      const pulse = 1 + Math.sin(t * 3.7) * 0.04 + Math.sin(t * 6.3) * 0.025;
      for (let k = 0; k < plumes.length; k++) {
        plumes[k].scale.set(pulse, 0.96 + Math.sin(t * 4.1 + k) * 0.05, 1);
      }
      const rs = 0.96 + Math.sin(t * 2.9) * 0.06;
      splashRing.scale.set(rs, rs, 1);
      // Update parabolic water droplets
      for (let i = 0; i < dropCount; i++) {
        const az = dropSeed[i * 3];
        const life = (dropSeed[i * 3 + 1] + t * 0.68) % 1.0;
        const spd = dropSeed[i * 3 + 2];
        const r = life * 2.85 * spd;
        const y = Math.max(0.05, 6.2 * spd * life - 6.1 * spd * life * life);
        dropPos[i * 3] = Math.cos(az) * r;
        dropPos[i * 3 + 1] = y;
        dropPos[i * 3 + 2] = Math.sin(az) * r;
      }
      dropGeo.attributes.position.needsUpdate = true;
    };
    fountainUpdate(0.4); // initial seeded pose for static screenshots!
  }

  // Update water clock, sun/sky uniforms, and fountain droplets cleanly before every render!
  waterMesh.onBeforeRender = () => {
    const t = performance.now() * 0.001;
    uWaterTime.value = t;
    const atm = ctx.getAtmosphere?.();
    if (atm?.sunDir) uSunDir.value.copy(atm.sunDir);
    const n = ctx.nightFactor ? ctx.nightFactor() : NIGHT.value;
    uSkyZenith.value.setHex(0x4a82c8).lerp(new THREE.Color(0x0b1628), n);
    uSkyHorizon.value.setHex(0xc8dff2).lerp(new THREE.Color(0x1b273a), n);
    if (fountainUpdate) fountainUpdate(t);
  };

  ctx.scene.add(group);
  return waterMesh;
}
