// Far crowd impostors: each of the 16 real people is rendered once, at run time, into a sprite atlas
// (8 view angles x 2 walking frames, lit neutrally), and every far walker becomes one camera-facing quad of one
// instanced draw call. The shader picks the angle cell from where the camera stands relative to the walker's
// heading and swaps the two stride frames at walking cadence. Nothing is downloaded for it.
import * as THREE from 'three';

const ANGLES = 8, FRAMES = 2;
const CELL_W_M = 1.0, CELL_H_M = 2.0; // metres covered by one cell (person centred, feet at the bottom)

const VERT = /* glsl */`
attribute vec4 iPosRot;   // xyz, heading
attribute vec4 iMeta;     // person row, phase, scale, frames-per-second
uniform float uTime; uniform float uRows;
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vec3 c = iPosRot.xyz;
  vec3 toCam = cameraPosition - c; toCam.y = 0.0;
  vec3 dir = normalize(toCam + vec3(1e-4, 0.0, 0.0));
  vec3 right = vec3(dir.z, 0.0, -dir.x);
  float s = iMeta.z;
  vec3 wp = c + right * (position.x * ${CELL_W_M.toFixed(1)} * s) + vec3(0.0, position.y * ${CELL_H_M.toFixed(1)} * s, 0.0);
  // viewer angle in the walker's frame -> cell
  float h = iPosRot.w;
  vec2 d = toCam.xz;
  vec2 l = vec2(d.x * cos(-h) + d.y * sin(-h), -d.x * sin(-h) + d.y * cos(-h));
  float th = atan(l.x, l.y);
  float a = mod(floor(-th / ${(Math.PI * 2 / ANGLES).toFixed(6)} + 0.5) + ${ANGLES}.0, ${ANGLES}.0);
  float f = mod(floor(uTime * iMeta.w + iMeta.y), ${FRAMES}.0);
  float col = f * ${ANGLES}.0 + a;
  vUv = vec2((col + position.x + 0.5) / ${ANGLES * FRAMES}.0, (iMeta.x + position.y) / uRows);
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
uniform sampler2D uAtlas; uniform vec3 uLight;
varying vec2 vUv;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uAtlas, vUv);
  if (t.a < 0.5) discard;
  gl_FragColor = vec4(t.rgb * uLight, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class ImpostorLayer {
  constructor(ctx, max = 160) {
    this.ctx = ctx; this.max = max; this.ready = false; this.rows = 16;
    const quad = new THREE.PlaneGeometry(1, 1); quad.translate(0, 0.5, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.getAttribute('position'));
    this.posRot = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); this.posRot.setUsage(THREE.DynamicDrawUsage);
    this.meta = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); this.meta.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPosRot', this.posRot); g.setAttribute('iMeta', this.meta);
    g.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uAtlas: { value: null }, uTime: { value: 0 }, uRows: { value: 16 }, uLight: { value: new THREE.Vector3(1, 1, 1) } }]),
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false; this.mesh.name = 'real:crowdImpostors'; this.mesh.visible = false;
    ctx.scene.add(this.mesh);
  }

  /** Bake the atlas. persons: array of Person (one per row), all loaded. Must run outside a render pass. */
  bake(renderer, persons, cellPx) {
    const rows = persons.length; this.rows = rows;
    const W = cellPx * ANGLES * FRAMES, H = cellPx * 2 * rows;
    const rt = new THREE.WebGLRenderTarget(W, H, { colorSpace: THREE.SRGBColorSpace, samples: 0 });
    rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x6f6455, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(0.4, 1, 0.8); scene.add(sun);
    const cam = new THREE.OrthographicCamera(-CELL_W_M / 2, CELL_W_M / 2, CELL_H_M, 0, -5, 5);
    cam.position.set(0, 0, 2); cam.lookAt(0, 0, 0); cam.position.set(0, 0, 2);
    const prev = { rt: renderer.getRenderTarget(), tm: renderer.toneMapping, auto: renderer.autoClear, shadow: renderer.shadowMap.enabled };
    const clear = renderer.getClearColor(new THREE.Color()); const clearA = renderer.getClearAlpha();
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear();
    renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; renderer.shadowMap.enabled = false;
    const holder = new THREE.Group(); scene.add(holder);
    persons.forEach((p, row) => {
      const parent = p.object.parent; const pos = p.object.position.clone(); const rot = p.object.rotation.y; const sc = p.object.scale.x;
      const shadowVis = p.shadow.visible; p.shadow.visible = false;
      holder.add(p.object); p.object.position.set(0, 0, 0); p.object.scale.setScalar(1); p.setLOD(1);
      const walk = p.action(p.walkName);
      p.mixer.stopAllAction(); walk.reset(); walk.play(); walk.setEffectiveWeight(1); walk.setEffectiveTimeScale(1);
      for (let f = 0; f < FRAMES; f++) {
        walk.time = (0.25 + f * 0.5) * walk.getClip().duration; p.mixer.update(0);
        for (let a = 0; a < ANGLES; a++) {
          p.object.rotation.y = (a * Math.PI * 2) / ANGLES;
          scene.updateMatrixWorld(true);
          const x = (f * ANGLES + a) * cellPx, y = row * cellPx * 2;
          rt.viewport.set(x, y, cellPx, cellPx * 2); rt.scissor.set(x, y, cellPx, cellPx * 2); rt.scissorTest = true;
          renderer.setRenderTarget(rt);
          renderer.render(scene, cam);
        }
      }
      p.mixer.stopAllAction(); p.wIdle = 1; p.locoName = null; p.action(p.idleName).play();
      if (parent) parent.add(p.object); else holder.remove(p.object);
      p.object.position.copy(pos); p.object.rotation.y = rot; p.object.scale.setScalar(sc); p.shadow.visible = shadowVis;
    });
    rt.scissorTest = false; rt.viewport.set(0, 0, W, H); rt.scissor.set(0, 0, W, H);
    renderer.setRenderTarget(prev.rt); renderer.setClearColor(clear, clearA);
    renderer.toneMapping = prev.tm; renderer.autoClear = prev.auto; renderer.shadowMap.enabled = prev.shadow;
    this.rt?.dispose(); this.rt = rt;
    this.material.uniforms.uAtlas.value = rt.texture; this.material.uniforms.uRows.value = rows;
    this.ready = true;
  }

  begin() { this.n = 0; }
  push(x, y, z, heading, row, phase, scale, fps) {
    if (this.n >= this.max) return false;
    const i = this.n++;
    this.posRot.array.set([x, y, z, heading], i * 4);
    this.meta.array.set([row, phase, scale, fps], i * 4);
    return true;
  }
  end(time, light) {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.ready && this.n > 0;
    this.posRot.needsUpdate = true; this.meta.needsUpdate = true;
    this.material.uniforms.uTime.value = time;
    if (light != null) this.material.uniforms.uLight.value.setScalar(light);
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.material.dispose(); this.rt?.dispose(); }
}
