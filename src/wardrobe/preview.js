// Still portrait of the local player's avatar for the wear panel (src/wardrobe/panel.js).
// Reuses the engine's own WebGLRenderer (no second GL context) and reads back pixels asynchronously with
// renderer.readRenderTargetPixelsAsync (no synchronous GPU stall). Every piece of renderer, scene, pose and visibility
// state touched during the render is restored synchronously in a finally block before the async read-back waits, so
// the main canvas never flashes or loses the avatar on any frame.
import * as THREE from 'three';

const RESOLVE_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// 2x2 supersampled resolve: reads a 2x-sized linear colour target, averages the four sub-texels without premultiplying
// opaque/alpha-tested fragments, applies Khronos PBR Neutral tone mapping and linear-to-sRGB encoding, and flips Y so
// the output rows are already top-down for Canvas 2D ImageData.
const RESOLVE_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform vec2 uStep;

vec3 neutralToneMap(vec3 color) {
  const float StartCompression = 0.76;
  const float Desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < StartCompression) return color;
  float d = 1.0 - StartCompression;
  float newPeak = 1.0 - d * d / (peak + d - StartCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (Desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

vec3 linearToSRGB(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

void main() {
  vec2 base = vec2(vUv.x, 1.0 - vUv.y);
  vec3 sum = vec3(0.0);
  float cov = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 off = vec2(float(i) - 0.5, float(j) - 0.5) * uStep;
      vec4 s = texture2D(tColor, base + off);
      if (s.a > 0.01) {
        float w = smoothstep(0.01, 0.55, s.a);
        sum += max(s.rgb, vec3(0.0)) * w;
        cov += w;
      }
    }
  }
  if (cov <= 0.001) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 lin = sum / cov;
  vec3 srgb = linearToSRGB(clamp(neutralToneMap(lin), 0.0, 1.0));
  gl_FragColor = vec4(srgb, clamp(cov * 0.25, 0.0, 1.0));
}
`;

// Cached studio resources per WebGLRenderer so repeated wear changes allocate no GPU targets.
const STUDIOS = new WeakMap();

function createStudio(renderer) {
  const scene = new THREE.Scene();
  scene.background = null;
  scene.fog = null;
  const holder = new THREE.Group();
  scene.add(holder);

  // Neutral, front-lit studio rig so the portrait stays readable at night and in bad weather.
  const hemi = new THREE.HemisphereLight(0xeef4ff, 0x786e64, 1.65);
  const key = new THREE.DirectionalLight(0xfffaf2, 1.95);
  key.position.set(0.9, 2.2, 3.2);
  scene.add(hemi, key);

  const cam = new THREE.PerspectiveCamera(28, 240 / 400, 0.1, 20);

  // Fullscreen resolve pass (2x supersampled linear sceneRT -> 1x sRGB top-down outRT).
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMat = new THREE.ShaderMaterial({
    vertexShader: RESOLVE_VS,
    fragmentShader: RESOLVE_FS,
    uniforms: {
      tColor: { value: null },
      uStep: { value: new THREE.Vector2(1 / 480, 1 / 800) },
    },
    depthTest: false,
    depthWrite: false,
  });
  const quadMesh = new THREE.Mesh(quadGeo, quadMat);
  quadMesh.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const studio = {
    scene,
    holder,
    cam,
    quadScene,
    quadCam,
    quadMat,
    sceneRT: null,
    outRT: null,
    w: 0,
    h: 0,
    ss: 2,
    queue: Promise.resolve(),
    disposeTargets() {
      this.sceneRT?.dispose();
      this.outRT?.dispose();
      this.sceneRT = null;
      this.outRT = null;
      this.w = 0;
      this.h = 0;
    },
  };

  renderer.domElement?.addEventListener?.('webglcontextlost', () => {
    studio.disposeTargets();
    STUDIOS.delete(renderer);
  }, { once: true });

  return studio;
}

function getStudio(renderer) {
  let studio = STUDIOS.get(renderer);
  if (!studio) {
    studio = createStudio(renderer);
    STUDIOS.set(renderer, studio);
  }
  return studio;
}

function ensureTargets(studio, renderer, w, h) {
  if (studio.sceneRT && studio.outRT && studio.w === w && studio.h === h) return;
  studio.disposeTargets();
  const gl = renderer.getContext?.();
  const isWebGL2 = !!renderer.capabilities?.isWebGL2;
  const maxTex = renderer.capabilities?.maxTextureSize || 2048;
  const ss = w * 2 <= maxTex && h * 2 <= maxTex ? 2 : 1;
  const canHalfFloat = isWebGL2 && !!(gl?.getExtension?.('EXT_color_buffer_float') || gl?.getExtension?.('EXT_color_buffer_half_float'));
  const sceneType = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

  studio.ss = ss;
  studio.w = w;
  studio.h = h;
  studio.sceneRT = new THREE.WebGLRenderTarget(w * ss, h * ss, {
    type: sceneType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
    samples: 0,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  studio.outRT = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  studio.quadMat.uniforms.tColor.value = studio.sceneRT.texture;
  studio.quadMat.uniforms.uStep.value.set(ss > 1 ? 1 / (w * ss) : 0, ss > 1 ? 1 / (h * ss) : 0);
}

function resolveTarget(engine) {
  const av = engine?.avatar;
  const root = av?.object;
  if (!root) return null;
  const rp = root.userData?.realPeople;
  if (rp) {
    const person = typeof rp.person === 'function' ? rp.person() : null;
    if (!person || !person.object) return null;
    return { target: person.object, person, height: person.asset?.meta?.height || av.height || 1.75 };
  }
  // Classic avatar: ensure at least one mesh is present.
  let hasMesh = false;
  root.traverse?.((o) => { if (o.isMesh || o.isSkinnedMesh) hasMesh = true; });
  if (!hasMesh) return null;
  return { target: root, person: null, height: av.height || 1.75 };
}

function poseStanding(person) {
  if (!person?.poseBones?.length || !person.rig) return null;
  const clip = person.clips?.[person.idleName || 'idle'] || person.clips?.idle;
  if (!clip) return null;
  const saved = person.poseBones.map((b) => ({
    b,
    p: b.position.clone(),
    q: b.quaternion.clone(),
    s: b.scale.clone(),
  }));
  // Clear live pose layers (sitting, broom, airborne, crouch) back to the last clip pose before sampling idle.
  if (person.poseKept && person.poseSaved?.length === person.poseBones.length) {
    for (let i = 0; i < person.poseBones.length; i++) {
      person.poseBones[i].quaternion.copy(person.poseSaved[i]);
    }
  }
  if (person.restPelvis && person.bones?.pelvis) {
    person.bones.pelvis.position.copy(person.restPelvis);
  }
  // Do not call tmpMixer.stopAllAction(): Three's stopAllAction restores the original (pre-idle) bone state.
  // The temporary mixer holds no references from person.rig and is collected as soon as this function returns.
  const tmpMixer = new THREE.AnimationMixer(person.rig);
  const act = tmpMixer.clipAction(clip);
  act.reset();
  act.setEffectiveWeight(1);
  act.setEffectiveTimeScale(1);
  act.play();
  tmpMixer.update(0.01);
  person.object.updateMatrixWorld(true);
  if (typeof person.groundFeet === 'function') person.groundFeet(1, 1);
  if (typeof person.restHandsPose === 'function') person.restHandsPose(1);
  person.object.updateMatrixWorld(true);
  return saved;
}

function restorePose(saved, target) {
  if (!saved) return;
  for (const s of saved) {
    s.b.position.copy(s.p);
    s.b.quaternion.copy(s.q);
    s.b.scale.copy(s.s);
  }
  target?.updateMatrixWorld?.(true);
}

function collectSkeletons(root) {
  const out = new Set();
  try {
    root?.traverse?.((o) => {
      if (o?.isSkinnedMesh && o.skeleton) out.add(o.skeleton);
    });
  } catch {}
  return out;
}

function updateSkeletons(skeletons) {
  for (const sk of skeletons) {
    if (typeof sk?.update === 'function') {
      try { sk.update(); } catch {}
    }
  }
}

async function renderOnce(engine, canvas) {
  const renderer = engine?.renderer;
  if (!renderer || !canvas) return false;
  const gl = renderer.getContext?.();
  if (!gl || gl.isContextLost?.()) return false;
  if (typeof renderer.readRenderTargetPixelsAsync !== 'function') return false;

  const w = Math.floor(Number(canvas.width) || 0);
  const h = Math.floor(Number(canvas.height) || 0);
  if (w <= 0 || h <= 0) return false;
  const ctx2d = canvas.getContext?.('2d');
  if (!ctx2d) return false;

  const info = resolveTarget(engine);
  if (!info) return false;
  const { target, person, height } = info;

  const studio = getStudio(renderer);
  ensureTargets(studio, renderer, w, h);

  // Save renderer state before touching anything.
  const prevTarget = renderer.getRenderTarget();
  const prevCubeFace = renderer.getActiveCubeFace?.() ?? 0;
  const prevMipLevel = renderer.getActiveMipmapLevel?.() ?? 0;
  const prevViewport = renderer.getViewport(new THREE.Vector4());
  const prevScissor = renderer.getScissor(new THREE.Vector4());
  const prevScissorTest = renderer.getScissorTest();
  const prevClearColor = renderer.getClearColor(new THREE.Color());
  const prevClearAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  const prevToneMapping = renderer.toneMapping;
  const prevExposure = renderer.toneMappingExposure;
  const prevShadowEnabled = renderer.shadowMap.enabled;
  const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;

  // Save target hierarchy, transform, LOD and hidden children.
  const prevParent = target.parent;
  const prevPos = target.position.clone();
  const prevRot = target.rotation.clone();
  const prevScale = target.scale.clone();
  const prevVisible = target.visible;
  const prevShadowVis = person?.shadow ? person.shadow.visible : null;
  const prevLod = person && typeof person.lod === 'number' ? person.lod : null;
  const hiddenChildren = [];
  const skeletons = collectSkeletons(target);
  let savedPose = null;

  const pixels = new Uint8Array(w * h * 4);
  let readPromise = null;

  try {
    // Move avatar cleanly into the private studio scene, standing at the origin facing +Z toward the camera.
    studio.holder.add(target);
    target.position.set(0, 0, 0);
    target.rotation.set(0, Math.PI, 0);
    target.scale.set(1, 1, 1);
    target.visible = true;

    if (person) {
      if (person.shadow) person.shadow.visible = false;
      if (prevLod !== null && prevLod !== 0 && person.lod0 && person.lod1 && typeof person.setLOD === 'function') {
        person.setLOD(0);
      }
      savedPose = poseStanding(person);
    } else {
      // Classic avatar: hide mounts (broom, bike, horse) so only the standing character appears.
      for (const c of target.children) {
        if (!c.visible) continue;
        if (c.isBone || c.isSkinnedMesh || c.name === 'AvatarCharacter') continue;
        hiddenChildren.push([c, c.visible]);
        c.visible = false;
      }
    }

    // Frame the full standing body plus headroom for tall hats/antlers, seen from the front and slightly above.
    const cam = studio.cam;
    const hAv = Math.max(1.2, Math.min(2.4, Number(height) || 1.75));
    const headRoom = 0.34;
    const footPad = 0.08;
    const spanY = hAv + headRoom + footPad;
    const centerY = (hAv + headRoom - footPad) * 0.5;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const halfFov = THREE.MathUtils.degToRad(cam.fov * 0.5);
    const dist = (spanY * 0.5) / Math.tan(halfFov);
    cam.position.set(0, centerY + 0.32, dist);
    cam.lookAt(0, centerY, 0);
    cam.updateMatrixWorld(true);

    studio.scene.updateMatrixWorld(true);
    // Three.js updates each skeleton at most once per renderer frame number; force a studio-space update here so
    // SkinnedMeshes never render with world-space bone matrices when called during the same frame as the main view.
    updateSkeletons(skeletons);

    // Pass 1: draw avatar alone into linear supersampled studio target with transparent background.
    // Do not call renderer.setViewport while a render target is bound: Three.js multiplies setViewport by the
    // renderer's pixelRatio even on offscreen targets, whereas setRenderTarget already applies target.viewport
    // at exact target backing pixels regardless of DPR.
    renderer.shadowMap.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.autoClear = true;
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0);

    renderer.setRenderTarget(studio.sceneRT);
    renderer.clear(true, true, false);
    renderer.render(studio.scene, cam);

    // Pass 2: resolve supersamples, apply neutral tone map + sRGB, and flip Y into outRT.
    renderer.setRenderTarget(studio.outRT);
    renderer.clear(true, false, false);
    renderer.render(studio.quadScene, studio.quadCam);
  } finally {
    try {
      // Restore pose, visibility, LOD, transform and scene parent before any async wait so the world never glitches.
      restorePose(savedPose, target);
      for (const [c, vis] of hiddenChildren) c.visible = vis;
      if (person) {
        if (person.shadow && prevShadowVis !== null) person.shadow.visible = prevShadowVis;
        if (prevLod !== null && person.lod !== prevLod && typeof person.setLOD === 'function') {
          person.setLOD(prevLod);
        }
      }
      if (prevParent) prevParent.add(target);
      else studio.holder.remove(target);
      target.position.copy(prevPos);
      target.rotation.copy(prevRot);
      target.scale.copy(prevScale);
      target.visible = prevVisible;
      target.updateWorldMatrix?.(true, false);
      target.updateMatrixWorld(true);
      // Re-sync world-space bone matrices so the main view cannot draw with the studio matrices on the same frame.
      updateSkeletons(skeletons);
    } finally {
      // Restore every piece of renderer state we touched (even if a scene/LOD restore step above threw).
      // Restore viewport/scissor before rebinding prevTarget so a non-null prevTarget keeps its own target.viewport
      // unscaled while a null prevTarget gets prevViewport * pixelRatio via setRenderTarget(null).
      renderer.setViewport(prevViewport);
      renderer.setScissor(prevScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.setRenderTarget(prevTarget, prevCubeFace, prevMipLevel);
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.toneMapping = prevToneMapping;
      renderer.toneMappingExposure = prevExposure;
      renderer.shadowMap.enabled = prevShadowEnabled;
      renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
    }
  }

  // Queue async GPU -> CPU transfer now that all scene and renderer state is already restored.
  readPromise = renderer.readRenderTargetPixelsAsync(studio.outRT, 0, 0, w, h, pixels);
  if (gl.PIXEL_PACK_BUFFER != null) {
    try { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); } catch {}
  }

  await readPromise;
  if (gl.isContextLost?.()) return false;

  const img = ctx2d.createImageData(w, h);
  img.data.set(pixels);
  ctx2d.putImageData(img, 0, 0);
  return true;
}

/**
 * Draw the local player's standing avatar alone on a transparent background into `canvas` at its backing size.
 * Never throws; resolves to true on success and false when the avatar/body is not loaded yet or rendering fails.
 */
export function renderAvatarStill(engine, canvas) {
  try {
    const renderer = engine?.renderer;
    if (!renderer) return Promise.resolve(false);
    const studio = getStudio(renderer);
    const run = studio.queue.then(
      () => renderOnce(engine, canvas).catch(() => false),
      () => renderOnce(engine, canvas).catch(() => false),
    );
    studio.queue = run.catch(() => false);
    return run;
  } catch {
    return Promise.resolve(false);
  }
}
