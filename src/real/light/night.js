// Night light for the `real` look (lane T6): the lamp posts do the work.
//  - Light pools: one instanced draw call of ground discs, blended as dst * (1 + pool), which is the lamp's light
//    multiplied by whatever albedo the ground has (paving, lawn, asphalt) on every tier, with no change to any material.
//  - Real point lights: a small fixed pool (high 6, medium 3, low 0) moved each half second to the lamps nearest the
//    camera, so people, walls and benches near you are lit by the lamp above them. Switched on only after dusk (one shader
//    variant change at dusk, none per frame).
// Lamp positions: from setLamps([{x, y, z}]) when a lane registers its lamp posts, otherwise read from the instanced
// 'lamp-heads' mesh the world lamps already keep around the camera (their instance matrices hold the head positions).
import * as THREE from 'three';

export const NIGHT_TIERS = { high: { lights: 6, pools: 400 }, medium: { lights: 3, pools: 260 }, low: { lights: 0, pools: 160 } };
const POOL_R = 7.5;
const LAMP_COLOR = new THREE.Color().setRGB(1.0, 0.72, 0.42); // ~2900 K sodium-white LED, linear

const POOL_VS = /* glsl */ `
attribute float aOn;
varying vec2 vP;
varying float vOn;
void main() {
  vP = position.xz / ${POOL_R.toFixed(1)};
  vOn = aOn;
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
    uniforms: { uColor: { value: LAMP_COLOR.clone().multiplyScalar(0.85) }, uOn: { value: 0 } },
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
  let lastScan = -1e9, lastCX = 1e9, lastCZ = 1e9;
  let lightsOn = false;
  const m4 = new THREE.Matrix4();
  const v3 = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);

  function scanHeads() {
    const heads = scene.getObjectByName('lamp-heads');
    if (!heads || !heads.isInstancedMesh) return [];
    const out = [];
    const a = heads.instanceMatrix.array;
    for (let i = 0; i < heads.count; i++) out.push({ x: a[i * 16 + 12], y: a[i * 16 + 13], z: a[i * 16 + 14] });
    return out;
  }

  function rebuildPools(cx, cz) {
    const src = registered || scanHeads();
    // nearest first, cap to the tier
    lamps = src.map((p) => ({ ...p, d2: (p.x - cx) ** 2 + (p.z - cz) ** 2 })).sort((p, q) => p.d2 - q.d2).slice(0, tier.pools);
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
    // on: 0..1 lamp switch-on factor; camera position for the nearest lamps
    update(t, on, cam) {
      const cx = cam.x, cz = cam.z;
      if (on > 0.001 && (t - lastScan > 0.5 || (cx - lastCX) ** 2 + (cz - lastCZ) ** 2 > 64)) {
        lastScan = t; lastCX = cx; lastCZ = cz;
        rebuildPools(cx, cz);
        // nearest lamps get the real lights
        for (let i = 0; i < lights.length; i++) {
          const p = lamps[i];
          const l = lights[i];
          if (p && i < tier.lights) l.position.set(p.x, p.y - 0.35, p.z);
        }
      }
      mat.uniforms.uOn.value = on;
      pools.visible = on > 0.001 && pools.count > 0;
      const want = on > 0.05;
      if (want !== lightsOn) lightsOn = want; // one variant switch at dusk / dawn
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        const use = lightsOn && i < tier.lights && !!lamps[i];
        l.visible = use;
        l.intensity = use ? 32 * on : 0; // candela; ~3 lux on the ground below a 4.2 m head before exposure
      }
    },
    dispose() {
      scene.remove(pools); for (const l of lights) scene.remove(l);
      geo.dispose(); mat.dispose();
    },
  };
}
