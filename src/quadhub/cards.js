// Flat instanced cards for standing characters on the Quad market: each person is rendered once into a single sprite
// atlas (16 view angles of the standing idle pose, no backpack), and all far characters on the square draw in one
// instanced draw call. Reuses the atlas approach of src/real/people/impostor.js for stationary characters.
import { restBody } from '../npc/rest.js';
import * as THREE from 'three';

export const CARD_ANGLES = 16;
export const MAX_ATLAS_SIDE = 4096;
export const BAKE_TIMEOUT_MS = 20000;
// a stand-in body may be drawn on a card while a person's own model is still on its way; when one arrives the cards
// are drawn again, this long after it, so that several arriving together cost one pass
export const REBAKE_SETTLE_MS = 4000;

const CELL_W_M = 1.0;
const CELL_H_M = 2.0; // metres covered by one atlas cell (person centred, feet at the bottom)
const INITIAL_CAPACITY = 32;

/**
 * Cell pixel dimensions for a quality tier.
 * Low tier uses 64 x 128 px; medium and high use 96 x 192 px.
 */
export function cellSizeForQuality(quality) {
  return quality === 'low' ? { width: 64, height: 128 } : { width: 96, height: 192 };
}

/**
 * Compute atlas layout for `count` people at `angles` views each within `maxSide` px per side.
 * Returns null if `count` is invalid or the atlas cannot fit within `maxSide x maxSide`.
 */
export function atlasLayout(count, quality = 'high', angles = CARD_ANGLES, maxSide = MAX_ATLAS_SIDE) {
  if (!Number.isInteger(count) || count <= 0 || !Number.isInteger(angles) || angles <= 0) return null;
  if (!Number.isFinite(maxSide) || maxSide <= 0) return null;
  const { width: cellW, height: cellH } = cellSizeForQuality(quality);
  const stripW = cellW * angles;
  const maxStrips = Math.floor(maxSide / stripW);
  const maxRows = Math.floor(maxSide / cellH);
  if (maxStrips < 1 || maxRows < 1 || count > maxStrips * maxRows) return null;
  const strips = Math.ceil(count / maxRows);
  const rows = Math.ceil(count / strips);
  const cols = strips * angles;
  const width = cols * cellW;
  const height = rows * cellH;
  if (width > maxSide || height > maxSide) return null;
  return { count, angles, cellW, cellH, strips, rows, cols, width, height };
}

/**
 * Which angle slice (0 .. n-1) shows a standing person at (px, pz) with game heading `heading`
 * (facing (cos heading, -sin heading)) as seen from a camera at (camX, camZ).
 * 0 = directly in front, n/4 = person's right side, n/2 = directly behind, 3n/4 = person's left side.
 */
export function angleIndex(heading, px, pz, camX, camZ, n = CARD_ANGLES) {
  const steps = Math.max(1, Math.floor(Number(n) || CARD_ANGLES));
  const dx = camX - px;
  const dz = camZ - pz;
  if (dx === 0 && dz === 0) return 0;
  const ch = Math.cos(heading);
  const sh = Math.sin(heading);
  // Forward = (cos h, -sin h); person's right = cross(forward, up) = (sin h, cos h).
  const front = dx * ch - dz * sh;
  const side = dx * sh + dz * ch;
  const theta = Math.atan2(side, front);
  const step = (Math.PI * 2) / steps;
  const idx = Math.floor(theta / step + 0.5);
  return ((idx % steps) + steps) % steps;
}

const VERT = /* glsl */`
attribute vec4 iPosRot;   // world x, y, z, game heading
attribute vec4 iMeta;     // atlas strip, atlas row, scale, reserved
uniform float uCols;
uniform float uRows;
uniform vec2 uCellPx;
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vec3 center = iPosRot.xyz;
  vec3 toCam = cameraPosition - center;
  toCam.y = 0.0;
  float lenSq = dot(toCam, toCam);
  vec3 dir = lenSq > 1e-8 ? toCam * inversesqrt(lenSq) : vec3(0.0, 0.0, 1.0);
  vec3 right = vec3(dir.z, 0.0, -dir.x);
  float scale = iMeta.z;
  vec3 worldPos = center + right * (position.x * ${CELL_W_M.toFixed(1)} * scale)
    + vec3(0.0, position.y * ${CELL_H_M.toFixed(1)} * scale, 0.0);

  // Camera direction in the person's horizontal frame: matches angleIndex().
  float heading = iPosRot.w;
  float ch = cos(heading);
  float sh = sin(heading);
  float front = dir.x * ch - dir.z * sh;
  float side  = dir.x * sh + dir.z * ch;
  float theta = atan(side, front);
  float angle = mod(floor(theta / ${(Math.PI * 2 / CARD_ANGLES).toFixed(8)} + 0.5) + ${CARD_ANGLES}.0, ${CARD_ANGLES}.0);
  if (angle >= ${CARD_ANGLES}.0) angle = 0.0;

  float col = iMeta.x * ${CARD_ANGLES}.0 + angle;
  vec2 inset = 0.5 / max(uCellPx, vec2(1.0));
  vec2 cellUv = mix(inset, vec2(1.0) - inset, vec2(position.x + 0.5, position.y));
  vUv = vec2((col + cellUv.x) / uCols, (iMeta.y + cellUv.y) / uRows);

  vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D uAtlas;
uniform vec3 uLight;
varying vec2 vUv;
#include <fog_pars_fragment>
void main() {
  vec4 texel = texture2D(uAtlas, vUv);
  if (texel.a < 0.5) discard;
  vec3 colour = texel.rgb / texel.a;
  gl_FragColor = vec4(colour * uLight, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/**
 * Wait for each person's real body promise in parallel up to `timeoutMs`.
 * Returns the entries whose body is loaded and ready. Never rejects.
 */
function waitReady(people, timeoutMs, onCancel) {
  return new Promise((resolve) => {
    const list = Array.isArray(people) ? people : [];
    if (!list.length) { resolve([]); return; }
    const readyFlags = new Array(list.length).fill(false);
    let pending = 0;
    let settled = false;
    let timer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) { clearTimeout(timer); timer = null; }
      const loaded = [];
      const seenIds = new Set();
      for (let i = 0; i < list.length; i++) {
        if (!readyFlags[i]) continue;
        const entry = list[i];
        if (!entry || entry.id == null || seenIds.has(entry.id)) continue;
        const rp = entry.avatar?.object?.userData?.realPeople;
        const body = typeof rp?.person === 'function' ? rp.person() : null;
        if (body && body.object) {
          seenIds.add(entry.id);
          loaded.push({ id: entry.id, person: body });
        }
      }
      resolve(loaded);
    };

    onCancel(() => {
      if (settled) return;
      settled = true;
      if (timer !== null) { clearTimeout(timer); timer = null; }
      resolve([]);
    });

    for (let i = 0; i < list.length; i++) {
      const rp = list[i]?.avatar?.object?.userData?.realPeople;
      if (!rp || !rp.ready) continue;
      pending++;
      Promise.resolve(rp.ready).then(
        (ok) => { if (ok) readyFlags[i] = true; },
        () => {},
      ).finally(() => {
        pending--;
        if (pending === 0) finish();
      });
    }

    if (pending === 0) { finish(); return; }
    timer = setTimeout(finish, Math.max(0, Number(timeoutMs) || 0));
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
}

/** Save a Person's mutable render/pose state before baking, and return a restore function. */
function capturePersonState(person) {
  const actions = [];
  if (person.actions) {
    for (const action of person.actions.values()) {
      actions.push({
        action,
        scheduled: typeof action.isScheduled === 'function' ? action.isScheduled() : false,
        weight: typeof action.getEffectiveWeight === 'function' ? action.getEffectiveWeight() : 0,
        time: action.time,
        timeScale: typeof action.getEffectiveTimeScale === 'function' ? action.getEffectiveTimeScale() : 1,
        paused: action.paused,
        enabled: action.enabled,
      });
    }
  }
  const fadeMats = typeof person.fadeMaterials === 'function'
    ? person.fadeMaterials()
    : (person.material ? [person.material] : []);
  const materials = fadeMats.map((mat) => ({
    mat,
    transparent: mat.transparent,
    opacity: mat.opacity,
    alphaTest: mat.alphaTest,
    alphaToCoverage: mat.alphaToCoverage,
    visible: mat.visible,
  }));
  const saved = {
    parent: person.object.parent,
    position: person.object.position.clone(),
    rotationY: person.object.rotation.y,
    scale: person.object.scale.clone(),
    visible: person.object.visible,
    lod: person.lod,
    shadowVis: person.shadow ? person.shadow.visible : false,
    backpackVis: person.backpack ? person.backpack.visible : false,
    fade: person.fade,
    bones: person.poseBones ? person.poseBones.map((bone) => bone.quaternion.clone()) : null,
    pelvis: person.bones?.pelvis ? person.bones.pelvis.position.clone() : null,
    poseSaved: person.poseSaved ? person.poseSaved.map((q) => q.clone()) : null,
    pelvisSaved: person.pelvisSaved ? person.pelvisSaved.clone() : null,
    poseKept: person.poseKept,
    wIdle: person.wIdle,
    wEmote: person.wEmote,
    wAir: person.wAir,
    wSit: person.wSit,
    ride: person.ride,
    emoteName: person.emoteName,
    oneShot: person.oneShot,
    footLock: person.footLock,
    relaxT: person._relaxT,
    locoName: person.locoName,
    standW: person.standW,
    actions,
    materials,
  };

  return function restore() {
    if (person.mixer) {
      person.mixer.stopAllAction();
      for (const entry of saved.actions) {
        entry.action.enabled = entry.enabled;
        entry.action.paused = entry.paused;
        if (entry.scheduled) {
          entry.action.play();
          entry.action.time = entry.time;
          entry.action.setEffectiveWeight(entry.weight);
          entry.action.setEffectiveTimeScale(entry.timeScale);
        } else {
          entry.action.setEffectiveWeight(entry.weight);
          entry.action.setEffectiveTimeScale(entry.timeScale);
        }
      }
    }
    if (saved.bones && person.poseBones) {
      for (let i = 0; i < saved.bones.length; i++) person.poseBones[i].quaternion.copy(saved.bones[i]);
    }
    if (saved.pelvis && person.bones?.pelvis) person.bones.pelvis.position.copy(saved.pelvis);
    if (saved.poseSaved && person.poseSaved) {
      for (let i = 0; i < saved.poseSaved.length; i++) person.poseSaved[i].copy(saved.poseSaved[i]);
    }
    if (saved.pelvisSaved && person.pelvisSaved) person.pelvisSaved.copy(saved.pelvisSaved);
    person.poseKept = saved.poseKept;
    person.wIdle = saved.wIdle;
    person.wEmote = saved.wEmote;
    person.wAir = saved.wAir;
    person.wSit = saved.wSit;
    person.ride = saved.ride;
    person.emoteName = saved.emoteName;
    person.oneShot = saved.oneShot;
    person.footLock = saved.footLock;
    person._relaxT = saved.relaxT;
    person.locoName = saved.locoName;
    person.standW = saved.standW;
    person.fade = saved.fade;
    if (typeof person.setLOD === 'function' && saved.lod != null) person.setLOD(saved.lod);
    if (person.shadow) person.shadow.visible = saved.shadowVis;
    if (person.backpack) person.backpack.visible = saved.backpackVis;
    for (const entry of saved.materials) {
      const changed = entry.mat.transparent !== entry.transparent
        || entry.mat.alphaTest !== entry.alphaTest
        || entry.mat.alphaToCoverage !== entry.alphaToCoverage;
      entry.mat.transparent = entry.transparent;
      entry.mat.opacity = entry.opacity;
      entry.mat.alphaTest = entry.alphaTest;
      entry.mat.alphaToCoverage = entry.alphaToCoverage;
      entry.mat.visible = entry.visible;
      if (changed) entry.mat.needsUpdate = true;
    }
    if (saved.parent) saved.parent.add(person.object);
    else person.object.removeFromParent();
    person.object.position.copy(saved.position);
    person.object.rotation.y = saved.rotationY;
    person.object.scale.copy(saved.scale);
    person.object.visible = saved.visible;
  };
}

/**
 * Create the instanced standing-card layer for the Quad market.
 * -> { object, baked, failed, bake(people), begin(), push(person), end(camera, night), count, has(id), dispose() }
 */
export function createCards({ renderer = null, scene = null, quality = 'high' } = {}) {
  const quad = new THREE.PlaneGeometry(1, 1);
  quad.translate(0, 0.5, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));

  let capacity = INITIAL_CAPACITY;
  let posRot = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  let meta = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  posRot.setUsage(THREE.DynamicDrawUsage);
  meta.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPosRot', posRot);
  geometry.setAttribute('iMeta', meta);
  geometry.instanceCount = 0;

  function ensureCapacity(needed) {
    if (needed <= capacity) return;
    capacity = Math.max(needed, capacity * 2);
    posRot = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    meta = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    posRot.setUsage(THREE.DynamicDrawUsage);
    meta.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iPosRot', posRot);
    geometry.setAttribute('iMeta', meta);
  }

  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uAtlas: { value: null },
        uCols: { value: CARD_ANGLES },
        uRows: { value: 1 },
        uCellPx: { value: new THREE.Vector2(96, 192) },
        uLight: { value: new THREE.Vector3(1, 1, 1) },
      },
    ]),
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'quadhub:cards';
  mesh.frustumCulled = false;
  mesh.visible = false;
  if (scene) scene.add(mesh);

  let renderTarget = null;
  let baked = false;
  let failed = false;
  let disposed = false;
  let count = 0;
  let bakeToken = 0;
  let cancelPendingWait = null;
  let lastPeople = [];
  let lastBakeOpts = null;
  let hasBakedOnce = false;
  let rebakeTimer = null;
  const slots = new Map(); // id -> { strip, row }

  function clearRebake() {
    if (rebakeTimer !== null) { clearTimeout(rebakeTimer); rebakeTimer = null; }
  }
  /**
   * After a pass: anyone drawn from a stand-in body, or left out because no body stood yet, is drawn again once their
   * own model stands. Without this a far card would keep someone else's shape for the whole session.
   */
  function watchLateBodies(token) {
    for (const entry of lastPeople) {
      const rp = entry?.avatar?.object?.userData?.realPeople;
      if (!rp?.own || typeof rp.own.then !== 'function') continue;
      const late = (typeof rp.standIn === 'function' && rp.standIn()) || !slots.has(entry.id);
      if (!late) continue;
      rp.own.then((ok) => {
        if (!ok || disposed || token !== bakeToken || rebakeTimer !== null) return;
        rebakeTimer = setTimeout(() => {
          rebakeTimer = null;
          if (disposed || token !== bakeToken) return;
          bake(lastPeople, { ...lastBakeOpts, timeoutMs: 0 });
        }, lastBakeOpts?.settleMs ?? REBAKE_SETTLE_MS);
        rebakeTimer?.unref?.();
      }, () => {});
    }
  }

  function renderAtlas(readyPeople) {
    if (!renderer || typeof renderer.render !== 'function') return false;
    if (renderer.getContext?.()?.isContextLost?.()) return false;
    const maxTex = renderer.capabilities?.maxTextureSize;
    const maxSide = Number.isFinite(maxTex) && maxTex > 0 ? Math.min(MAX_ATLAS_SIDE, maxTex) : MAX_ATLAS_SIDE;
    const layout = atlasLayout(readyPeople.length, quality, CARD_ANGLES, maxSide);
    if (!layout) return false;

    const rt = new THREE.WebGLRenderTarget(layout.width, layout.height, {
      colorSpace: THREE.SRGBColorSpace,
      samples: 0,
    });
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;

    // Ephemeral offscreen scene for neutral daylight capture (never added to the game scene).
    const bakeScene = new THREE.Scene();
    const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x6f6455, 1.5);
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(0.4, 1, 0.8);
    bakeScene.add(hemi, sun);
    const holder = new THREE.Group();
    bakeScene.add(holder);

    const bakeCam = new THREE.OrthographicCamera(-CELL_W_M / 2, CELL_W_M / 2, CELL_H_M, 0, 0.1, 5);
    bakeCam.position.set(0, 0, 2);
    bakeCam.lookAt(0, 0, 0);
    bakeCam.updateMatrixWorld(true);

    // Save full renderer state so the bake leaves screen rendering untouched.
    const prevTarget = renderer.getRenderTarget();
    const prevViewport = renderer.getViewport(new THREE.Vector4());
    const prevScissor = renderer.getScissor(new THREE.Vector4());
    const prevScissorTest = renderer.getScissorTest();
    const prevClearColor = renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = renderer.getClearAlpha();
    const prevToneMapping = renderer.toneMapping;
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap ? renderer.shadowMap.enabled : false;
    const prevXr = renderer.xr ? renderer.xr.enabled : false;

    let ok = false;
    try {
      renderer.setRenderTarget(rt);
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.autoClear = false;
      if (renderer.shadowMap) renderer.shadowMap.enabled = false;
      if (renderer.xr) renderer.xr.enabled = false;

      const nextSlots = new Map();
      const bakeLod = quality === 'low' ? 1 : 0;

      for (let i = 0; i < readyPeople.length; i++) {
        const { id, person } = readyPeople[i];
        const strip = i % layout.strips;
        const row = Math.floor(i / layout.strips);
        const restorePerson = capturePersonState(person);
        try {
          if (person.shadow) person.shadow.visible = false;
          if (person.backpack) person.backpack.visible = false;
          if (typeof person.setLOD === 'function') person.setLOD(bakeLod);

          restBody(person.object, false); // a body at rest is woken for its picture (src/npc/rest.js)
          holder.add(person.object);
          person.object.position.set(0, 0, 0);
          person.object.rotation.y = 0;
          person.object.scale.setScalar(1);
          person.object.visible = true;

          // Pose the standing idle cleanly with feet grounded and full opacity (bypassing any in-flight fade-in).
          const fadeRef = person.fade;
          person.fade = null;
          person.poseKept = false;
          if (person.mixer && typeof person.action === 'function') {
            person.mixer.stopAllAction();
            const idle = person.action(person.idleName || 'idle');
            if (idle) {
              idle.reset();
              idle.play();
              idle.setEffectiveWeight(1);
              idle.setEffectiveTimeScale(1);
              const dur = idle.getClip?.()?.duration || 0;
              if (dur > 0) idle.time = ((person.seed || 0) * 3.7) % dur;
            }
            person.wIdle = 1;
            person.wEmote = 0;
            person.wAir = 0;
            person.wSit = 0;
            person.ride = null;
            person.emoteName = null;
            person.oneShot = null;
            person.footLock = false;
            person.standW = 0;
            person._relaxT = (person.seed || 0) % 17;
            if (typeof person.update === 'function') person.update(0, { speed: 0, grounded: true });
            else person.mixer.update(0);
          }

          const fadeMats = typeof person.fadeMaterials === 'function'
            ? person.fadeMaterials()
            : (person.material ? [person.material] : []);
          fadeMats.forEach((mat, idx) => {
            const wantAlphaTest = fadeRef?.alphaTest?.[idx] ?? mat.alphaTest;
            const changed = mat.transparent || mat.alphaTest !== wantAlphaTest || mat.alphaToCoverage;
            mat.transparent = false;
            mat.opacity = 1;
            mat.alphaTest = wantAlphaTest;
            mat.alphaToCoverage = false;
            mat.visible = true;
            if (changed) mat.needsUpdate = true;
          });

          for (let a = 0; a < CARD_ANGLES; a++) {
            // At rotation.y = PI + theta, person's front faces camera at +z for theta = 0,
            // and person's right side faces camera for theta = +PI/2 (matching angleIndex).
            person.object.rotation.y = Math.PI + (a * Math.PI * 2) / CARD_ANGLES;
            bakeScene.updateMatrixWorld(true);
            const col = strip * CARD_ANGLES + a;
            const px = col * layout.cellW;
            const py = row * layout.cellH;
            rt.viewport.set(px, py, layout.cellW, layout.cellH);
            rt.scissor.set(px, py, layout.cellW, layout.cellH);
            rt.scissorTest = true;
            renderer.setRenderTarget(rt);
            renderer.render(bakeScene, bakeCam);
          }
          nextSlots.set(id, { strip, row });
        } finally {
          restorePerson();
        }
      }

      ensureCapacity(readyPeople.length);
      slots.clear();
      for (const [id, slot] of nextSlots) slots.set(id, slot);
      renderTarget?.dispose();
      renderTarget = rt;
      material.uniforms.uAtlas.value = rt.texture;
      material.uniforms.uCols.value = layout.cols;
      material.uniforms.uRows.value = layout.rows;
      material.uniforms.uCellPx.value.set(layout.cellW, layout.cellH);
      ok = true;
    } finally {
      rt.scissorTest = false;
      rt.viewport.set(0, 0, layout.width, layout.height);
      rt.scissor.set(0, 0, layout.width, layout.height);
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(prevViewport);
      renderer.setScissor(prevScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.toneMapping = prevToneMapping;
      renderer.autoClear = prevAutoClear;
      if (renderer.shadowMap) renderer.shadowMap.enabled = prevShadow;
      if (renderer.xr) renderer.xr.enabled = prevXr;
      bakeScene.clear();
      hemi.dispose?.();
      sun.dispose?.();
      if (!ok) rt.dispose();
    }
    return ok;
  }

  async function bake(people, opts = {}) {
    if (disposed) return false;
    const token = ++bakeToken;
    cancelPendingWait?.();
    cancelPendingWait = null;
    clearRebake();
    lastPeople = Array.isArray(people) ? people.slice() : [];
    lastBakeOpts = opts;
    const timeoutMs = opts?.timeoutMs ?? BAKE_TIMEOUT_MS;

    try {
      const readyPeople = await waitReady(lastPeople, timeoutMs, (fn) => { cancelPendingWait = fn; });
      if (disposed || token !== bakeToken) return false;
      cancelPendingWait = null;

      if (!readyPeople.length) {
        failed = true;
        baked = false;
        mesh.visible = false;
        watchLateBodies(token);
        return false;
      }

      const ok = renderAtlas(readyPeople);
      if (disposed || token !== bakeToken) return false;
      baked = ok;
      failed = !ok;
      if (ok) { hasBakedOnce = true; watchLateBodies(token); }
      if (!ok) mesh.visible = false;
      return ok;
    } catch {
      if (disposed || token !== bakeToken) return false;
      baked = false;
      failed = true;
      mesh.visible = false;
      return false;
    }
  }

  const canvas = renderer?.domElement || null;
  function onContextLost() {
    if (disposed) return;
    bakeToken++;
    cancelPendingWait?.();
    cancelPendingWait = null;
    clearRebake();
    baked = false;
    mesh.visible = false;
  }
  function onContextRestored() {
    if (disposed || !lastPeople.length) return;
    baked = false;
    failed = false;
    // After an initial bake, rebake already-loaded bodies right away without waiting 20 s on a stalled asset.
    const opts = hasBakedOnce ? { ...lastBakeOpts, timeoutMs: 0 } : (lastBakeOpts || {});
    bake(lastPeople, opts);
  }
  canvas?.addEventListener?.('webglcontextlost', onContextLost);
  canvas?.addEventListener?.('webglcontextrestored', onContextRestored);

  return {
    object: mesh,
    get baked() { return baked; },
    get failed() { return failed; },
    get count() { return count; },
    has(id) { return slots.has(id); },
    bake,
    begin() {
      count = 0;
    },
    push(person) {
      if (disposed || !baked || !person) return false;
      const slot = slots.get(person.id);
      if (!slot) return false;
      if (count >= capacity) ensureCapacity(count + 1);
      const offset = count * 4;
      posRot.array[offset] = person.x;
      posRot.array[offset + 1] = person.y;
      posRot.array[offset + 2] = person.z;
      posRot.array[offset + 3] = Number(person.heading) || 0;
      meta.array[offset] = slot.strip;
      meta.array[offset + 1] = slot.row;
      meta.array[offset + 2] = 1.0;
      meta.array[offset + 3] = 0.0;
      count++;
      return true;
    },
    end(camera, night) {
      void camera;
      geometry.instanceCount = count;
      mesh.visible = !disposed && baked && count > 0;
      if (count > 0) {
        posRot.needsUpdate = true;
        meta.needsUpdate = true;
      }
      const nightVal = Math.min(1, Math.max(0, Number(night) || 0));
      const light = 1 - 0.7 * nightVal;
      material.uniforms.uLight.value.set(light, light, light);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bakeToken++;
      cancelPendingWait?.();
      cancelPendingWait = null;
      clearRebake();
      canvas?.removeEventListener?.('webglcontextlost', onContextLost);
      canvas?.removeEventListener?.('webglcontextrestored', onContextRestored);
      baked = false;
      count = 0;
      slots.clear();
      lastPeople = [];
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      renderTarget?.dispose();
      renderTarget = null;
    },
  };
}
