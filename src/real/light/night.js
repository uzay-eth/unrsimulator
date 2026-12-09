// Night light for the `real` look (lane T6): the lamp posts do the work.
//  - Light pools: one instanced draw call of ground discs, blended as dst * (1 + pool), which is the lamp's light
//    multiplied by whatever albedo the ground has (paving, lawn, asphalt) on every tier, with no change to any material.
//  - Real point lights: a small fixed pool (high 6, medium 3, low 0) kept on the lamps nearest the camera, so people,
//    walls and benches near you are lit by the lamp above them. A light never jumps while it is lit: each one's
//    brightness falls to nothing as its lamp becomes the farthest of the set, it moves to its next lamp dark, and comes
//    up again there (stepLights below). Switched on only after dusk (one shader variant change at dusk, none per frame:
//    a light with no lamp stays in the scene at zero).
//  - Both fade out with distance before the place where the lamp posts themselves stop being drawn, so walking or
//    flying never makes a pool or a lit globe appear or vanish at full strength.
// Lamp positions: from setLamps([{x, y, z}]) when a lane registers its lamp posts, otherwise read from the instanced
// 'lamp-heads' mesh the world lamps already keep around the camera (their instance matrices hold the head positions).
import * as THREE from 'three';

export const NIGHT_TIERS = { high: { lights: 6, pools: 400 }, medium: { lights: 3, pools: 260 }, low: { lights: 0, pools: 160 } };
const POOL_R = 7.5;
export const LIGHT_PEAK = 26;      // candela at full night; ~2.5 lux on the ground below a 4.2 m head before exposure
export const LIGHT_FADE_S = 0.3;   // a light's full swing, dark to lit
export const LIGHT_BAND = 0.7;     // a lamp dims from this share of the distance to the first lamp left without a light
const POOL_FADE_M = 40;            // pools and globes fade over the last metres before the lamp list ends
const LAMP_LIST_SLACK_M = 30;      // the list of posts is refreshed every 20 m of travel and read here every 8 m

// (an empty span, two lamps on one spot, is a step: never 0 / 0)
const smooth01 = (a, b, x) => { if (!(b > a)) return x < b ? 0 : 1; const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Which lamp each point light sits on and how bright it is (0..1), one step. No three.js: tested as it is.
//   slots  [{ lamp, cur }]  kept between calls; lamp is one of the objects in cands or null, cur its brightness now
//   cands  lamps near the camera, nearest first as of the last scan (only the first few can matter)
//   n      how many lights the tier has (the first n slots are used, the rest are put out at once)
// The n nearest lamps want a light. The brightness a lamp asks for is 1 near the camera and falls to 0 at the distance
// of the nearest lamp that gets none, so the set changes only where a light is already dark. A light whose lamp left
// the set goes dark first (LIGHT_FADE_S at most) and only then moves; a new lamp starts from dark.
export function stepLights(slots, cands, cx, cz, n, dt) {
  const m = Math.min(cands.length, Math.max(n * 4, n + 8));
  const near = [];
  for (let i = 0; i < m; i++) {
    const c = cands[i], d = Math.hypot(c.x - cx, c.z - cz);
    if (!(d >= 0)) continue; // a lamp without a place gets no light
    let k = near.length;
    if (k === n + 1 && d >= near[n].d) continue;
    while (k > 0 && near[k - 1].d > d) k--;
    near.splice(k, 0, { lamp: c, d });
    if (near.length > n + 1) near.length = n + 1;
  }
  const edge = near.length > n ? near[n].d : Infinity;
  const want = new Map();
  for (let i = 0; i < Math.min(n, near.length); i++) {
    const { lamp, d } = near[i];
    want.set(lamp, edge === Infinity ? 1 : 1 - smooth01(edge * LIGHT_BAND, edge, d));
  }
  const step = !(dt > 0) ? 0 : LIGHT_FADE_S > 0 ? Math.min(1, dt / LIGHT_FADE_S) : 1;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (i >= n) { s.lamp = null; s.cur = 0; continue; }
    const target = s.lamp && want.has(s.lamp) ? want.get(s.lamp) : 0;
    if (s.lamp) want.delete(s.lamp); // taken (or leaving: then it is not in the map anyway)
    s.cur += Math.max(-step, Math.min(step, target - s.cur));
    if (target === 0 && s.cur <= 0.001) { s.cur = 0; s.lamp = null; }
  }
  // dark lights with no lamp take the lamps still waiting, nearest first
  for (const [lamp] of want) {
    const free = slots.find((s, i) => i < n && !s.lamp);
    if (!free) break;
    free.lamp = lamp; free.cur = 0;
  }
  return slots;
}
const LAMP_COLOR = new THREE.Color().setRGB(1.0, 0.72, 0.42); // ~2900 K sodium-white LED, linear

const POOL_VS = /* glsl */ `
attribute float aOn;
uniform vec2 uFade; // metres from the camera: full strength up to x, nothing from y on
varying vec2 vP;
varying float vOn;
void main() {
  vP = position.xz / ${POOL_R.toFixed(1)};
  vOn = aOn * (1.0 - smoothstep(uFade.x, uFade.y, distance(instanceMatrix[3].xz, cameraPosition.xz)));
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;
const POOL_FS = /* glsl */ `
uniform vec3 uColor;
uniform float uOn;
varying vec2 vP;
varying float vOn;
void main() {
  float r2 = dot(vP, vP);
  if (r2 > 1.0) discard;
  // inverse-square fall-off from a head 4.2 m up, with the cut-off of the luminaire's shade toward the rim
  float d2 = r2 * ${(POOL_R * POOL_R).toFixed(1)} + 17.6;
  float f = 17.6 / d2;
  f = f * f * 0.6 + f * 0.4; // tighter core: the luminaire is a downlight
  f *= 1.0 - smoothstep(0.55, 1.0, sqrt(r2));
  gl_FragColor = vec4(uColor * f * uOn * vOn, 1.0);
}
`;

export function createNightLights(ctx, quality) {
  const scene = ctx.scene;
  let tier = NIGHT_TIERS[quality] || NIGHT_TIERS.high;
  const MAXP = NIGHT_TIERS.high.pools;
  const geo = new THREE.CircleGeometry(POOL_R, 28).rotateX(-Math.PI / 2);
  const onAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAXP).fill(1), 1);
  geo.setAttribute('aOn', onAttr);
  const mat = new THREE.ShaderMaterial({
    name: 'real-lamp-pools', vertexShader: POOL_VS, fragmentShader: POOL_FS,
    uniforms: { uColor: { value: LAMP_COLOR.clone().multiplyScalar(0.72) }, uOn: { value: 0 }, uFade: { value: new THREE.Vector2(1e6, 2e6) } },
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, fog: false,
  });
  const pools = new THREE.InstancedMesh(geo, mat, MAXP);
  pools.name = 'real-lamp-pools';
  pools.count = 0;
  pools.frustumCulled = false;
  pools.renderOrder = 2;
  pools.visible = false;
  scene.add(pools);

  const lights = [];
  for (let i = 0; i < NIGHT_TIERS.high.lights; i++) {
    const l = new THREE.PointLight(LAMP_COLOR, 0, 22, 2);
    l.castShadow = false;
    l.visible = false;
    l.name = 'real-lamp-light';
    scene.add(l);
    lights.push(l);
  }

  let registered = null;    // [{x,y,z}] from a lane
  let lamps = [];           // current candidate list near the camera
  let lastScan = -1e9, lastCX = 1e9, lastCZ = 1e9, lastT = null;
  let lightsOn = false;
  let listEnd = Infinity;   // metres from the camera where the lamp list itself ends (the posts' draw distance), if it does
  const slots = lights.map(() => ({ lamp: null, cur: 0 }));
  const m4 = new THREE.Matrix4();
  const v3 = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);

  function scanHeads() {
    const heads = scene.getObjectByName('lamp-heads');
    if (!heads || !heads.isInstancedMesh) return [];
    listEnd = Number.isFinite(heads.userData?.drawR) ? heads.userData.drawR - LAMP_LIST_SLACK_M : Infinity;
    const out = [];
    const a = heads.instanceMatrix.array;
    // where a head's matrix holds the post's foot (userData.headY: the globe's height above it, before the post's scale)
    // the globe is that much higher; without it the matrix is the head itself
    const up = Number(heads.userData?.headY) || 0;
    for (let i = 0; i < heads.count; i++) {
      const o = i * 16;
      out.push({ x: a[o + 12], y: a[o + 13] + up * Math.hypot(a[o + 4], a[o + 5], a[o + 6]), z: a[o + 14] });
    }
    return out;
  }

  function rebuildPools(cx, cz) {
    if (registered) listEnd = Infinity;
    const src = registered || scanHeads();
    // nearest first, cap to the tier; a lamp a light sits on keeps its object, so the light stays with it
    const held = new Map();
    for (const s of slots) if (s.lamp) held.set(s.lamp.x + ',' + s.lamp.z, s.lamp);
    const sorted = src.map((p) => ({ ...p, d2: (p.x - cx) ** 2 + (p.z - cz) ** 2 })).sort((p, q) => p.d2 - q.d2);
    lamps = sorted.slice(0, tier.pools).map((p) => { const h = held.get(p.x + ',' + p.z); return h ? Object.assign(h, p) : p; });
    // the pools end where the list does: at the tier's cap, or where the posts stop being drawn, whichever is nearer
    const end = Math.min(listEnd, sorted.length > tier.pools ? Math.sqrt(sorted[tier.pools].d2) - 8 : Infinity);
    if (Number.isFinite(end)) mat.uniforms.uFade.value.set(Math.max(1, end - POOL_FADE_M), Math.max(2, end)); else mat.uniforms.uFade.value.set(1e6, 2e6);
    let k = 0;
    for (const p of lamps) {
      const gy = ctx.heightAt ? ctx.heightAt(p.x, p.z) : p.y - 4.2;
      const n = ctx.normalAt ? ctx.normalAt(p.x, p.z) : _up;
      _q.setFromUnitVectors(_up, n);
      m4.compose(v3.set(p.x, gy + 0.06, p.z), _q, _s);
      pools.setMatrixAt(k, m4);
      onAttr.array[k] = 0.85 + 0.3 * ((Math.abs(Math.sin(p.x * 12.9898 + p.z * 78.233)) * 43758.5453) % 1);
      k++;
    }
    pools.count = k;
    pools.instanceMatrix.needsUpdate = true;
    onAttr.needsUpdate = true;
  }

  return {
    pools, lights,
    setLamps(list) { registered = Array.isArray(list) ? list.map((p) => ({ x: +p.x, y: +p.y, z: +p.z })) : null; lastScan = -1e9; },
    setTier(q) { tier = NIGHT_TIERS[q] || NIGHT_TIERS.high; lastScan = -1e9; },
    slots, // for tools
    // on: 0..1 lamp switch-on factor; camera position for the nearest lamps
    update(t, on, cam) {
      const cx = cam.x, cz = cam.z;
      const dt = lastT == null ? 0 : Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      if (on > 0.001 && (t - lastScan > 0.5 || (cx - lastCX) ** 2 + (cz - lastCZ) ** 2 > 64)) {
        lastScan = t; lastCX = cx; lastCZ = cz;
        rebuildPools(cx, cz);
      }
      mat.uniforms.uOn.value = on;
      pools.visible = on > 0.001 && pools.count > 0;
      const want = on > 0.05;
      if (want !== lightsOn) lightsOn = want; // one variant switch at dusk / dawn
      // the lights follow the camera every frame (a handful of distances), not at the scan
      if (lightsOn) stepLights(slots, lamps, cx, cz, tier.lights, dt);
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i], s = slots[i];
        // every light of the tier stays in the scene from dusk to dawn, lit or not: the number of lights the shaders
        // are built for never changes while playing
        l.visible = lightsOn && i < tier.lights;
        if (!lightsOn) { s.lamp = null; s.cur = 0; }
        if (s.lamp) l.position.set(s.lamp.x, s.lamp.y - 0.35, s.lamp.z);
        l.intensity = l.visible ? LIGHT_PEAK * on * s.cur : 0;
      }
    },
    dispose() {
      scene.remove(pools); for (const l of lights) scene.remove(l);
      geo.dispose(); mat.dispose();
    },
  };
}
