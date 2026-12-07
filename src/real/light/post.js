// Post chain for the `real` look (lane T6): contact shading (screen-space ambient occlusion) and the final tone map.
// Only on `high` and `medium`. `low` (phones) never builds it: the scene is drawn straight to the screen with tone mapping
// in the materials, so the phone tier pays for no full-screen pass at all.
//
//  high:   scene -> half-float target with 4x MSAA + depth texture; AO at half resolution, 2 scales x 10 samples (0.8 m contact, 2.8 m structure);
//          one depth-aware blur at half resolution; bloom (bright pass + 2 blur passes at quarter resolution);
//          composite (AO, bloom, faint vignette, Khronos Neutral tone map, sRGB) to the screen.
//  medium: the same with 2 x 6 AO samples and no MSAA (the medium tier has no antialiasing to begin with).
// Cost at 1440x900 (DPR 1): high = 1 full-res pass (composite) + 2 quarter-area passes (AO, AO blur) + 3 sixteenth-area
// passes (bloom) + the MSAA resolve; medium = the same without MSAA. No second scene draw: the AO uses the depth of the
// main render (normals from depth).
import * as THREE from 'three';

const VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const AO_FS = /* glsl */ `
#include <packing>
varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 uProjInv;
uniform mat4 uProj;
uniform vec2 uTexel;     // 1 / full-res size
uniform float uRadius;
uniform float uIntensity;
uniform float uNear;
uniform float uFar;
uniform float uFrame;
#ifndef AO_SAMPLES
#define AO_SAMPLES 12
#endif
vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
void main() {
  float d0 = texture2D(tDepth, vUv).x;
  if (d0 >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv);
  // normal from the depth: the smaller of the two one-sided differences avoids halos at silhouettes
  vec2 tx = uTexel * 2.0;
  vec3 Pr = viewPos(vUv + vec2(tx.x, 0.0)), Pl = viewPos(vUv - vec2(tx.x, 0.0));
  vec3 Pu = viewPos(vUv + vec2(0.0, tx.y)), Pd = viewPos(vUv - vec2(0.0, tx.y));
  vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
  vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
  vec3 N = normalize(cross(dx, dy));
  float projScale = uProj[1][1] * 0.5 / uTexel.y;  // pixels per metre at depth 1
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFrame * 0.618);
  float ang0 = ign * 6.2831853;
  // two scales: contact (uRadius, where things touch: feet, bench legs, sills) and structure (3.5 x: under balconies
  // and eaves, wall/ground corners, tree bases), so a facade at 40 m still gets its recesses
  float sSmall = 0.0, sLarge = 0.0;
  for (int k = 0; k < 2; k++) {
    float R = k == 0 ? uRadius : uRadius * 3.5;
    float rPx = clamp(R * projScale / max(-P.z, 0.1), 3.0, k == 0 ? 80.0 : 160.0);
    float sum = 0.0;
    for (int i = 0; i < AO_SAMPLES; i++) {
      float fi = (float(i) + 0.5) / float(AO_SAMPLES);
      float ang = ang0 + float(i) * 2.39996323 + float(k) * 1.3;
      float r = rPx * fi * fi + 1.5;
      vec2 suv = vUv + vec2(cos(ang), sin(ang)) * r * uTexel;
      if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
      vec3 S = viewPos(suv);
      vec3 v = S - P;
      float vv = dot(v, v);
      float vn = dot(v, N);
      float f = max(0.0, 1.0 - vv / (R * R * 2.0));
      // depth-precision bias grows with distance; the angle bias keeps flat ground from shading itself
      // (the 4 cm floor ignores the terrain's 2 cm height steps; feet, kerbs and walls are far taller)
      sum += f * max(0.0, (vn - 0.04 - 0.003 * -P.z) / sqrt(vv + 1e-4) - 0.18);
    }
    if (k == 0) sSmall = sum / float(AO_SAMPLES); else sLarge = sum / float(AO_SAMPLES);
  }
  float aoS = max(0.0, 1.0 - uIntensity * sSmall * 6.5);
  float aoL = max(0.0, 1.0 - uIntensity * sLarge * 3.2);
  float ao = aoS * aoS * mix(1.0, aoL, 0.85);
  // fade out with distance: AO is for what is near the eye (the structure scale reaches further)
  ao = mix(ao, 1.0, smoothstep(90.0, 220.0, -P.z));
  gl_FragColor = vec4(vec3(ao), 1.0);
}
`;

const BLUR_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uTexel; // of the AO target
uniform mat4 uProjInv;
float vz(vec2 uv) { float d = texture2D(tDepth, uv).x; vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.z / p.w; }
void main() {
  float z0 = vz(vUv);
  float s = 0.0, w = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 o = vec2(float(i), float(j)) * uTexel;
    float z = vz(vUv + o);
    float wk = exp(-abs(z - z0) / max(0.02 * abs(z0), 0.05)) * (1.0 - 0.12 * float(abs(i) + abs(j)));
    s += texture2D(tAO, vUv + o).r * wk; w += wk;
  }
  gl_FragColor = vec4(vec3(s / max(w, 1e-4)), 1.0);
}
`;

// bloom: bright parts of the frame at quarter resolution, blurred, added back faintly (lamp heads at night, the sun,
// glints on glass). Two quarter-res passes.
const BRIGHT_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform vec2 uTexel;     // of the source
uniform float uThreshold;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(tColor, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(tColor, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture2D(tColor, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture2D(tColor, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
  gl_FragColor = vec4(min(c * k, vec3(40.0)), 1.0);
}
`;
const BLUR_DIR_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSrc;
uniform vec2 uDir;       // texel step
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.2270;
  c += (texture2D(tSrc, vUv + uDir * 1.3846).rgb + texture2D(tSrc, vUv - uDir * 1.3846).rgb) * 0.3162;
  c += (texture2D(tSrc, vUv + uDir * 3.2308).rgb + texture2D(tSrc, vUv - uDir * 3.2308).rgb) * 0.0703;
  gl_FragColor = vec4(c, 1.0);
}
`;

const COMP_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tAO;
uniform float uAOStrength;
uniform float uUseAO;
uniform float uDebug;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uVignette;
void main() {
  vec4 c = texture2D(tColor, vUv);
  c.rgb += texture2D(tBloom, vUv).rgb * uBloom;
  vec2 q = vUv - 0.5;
  c.rgb *= 1.0 - uVignette * dot(q, q) * 1.6;
  float ao = uUseAO > 0.5 ? texture2D(tAO, vUv).r : 1.0;
  c.rgb *= mix(1.0, ao, uAOStrength);
  if (uDebug > 0.5) c.rgb = vec3(ao * ao * 0.6);
  gl_FragColor = vec4(c.rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // 1/255 dither against banding in the smooth sky
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor.rgb += (n - 0.5) / 255.0;
}
`;

export const POST_TIERS = {
  high: { enabled: true, msaa: 4, aoSamples: 10, aoScale: 0.5, radius: 0.8, intensity: 1.0, strength: 1.0, bloom: 0.08, vignette: 0.22 },
  medium: { enabled: true, msaa: 0, aoSamples: 6, aoScale: 0.5, radius: 0.8, intensity: 0.9, strength: 0.9, bloom: 0.06, vignette: 0.18 },
  low: { enabled: false },
};

export function createPost(renderer, quality) {
  let tier = POST_TIERS[quality] || POST_TIERS.high;
  let colorRT = null, aoRT = null, blurRT = null, bloomA = null, bloomB = null, w = 0, h = 0;
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mk = (fs, uniforms, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, defines, depthTest: false, depthWrite: false });
  const aoMat = mk(AO_FS, {
    tDepth: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() },
    uTexel: { value: new THREE.Vector2() }, uRadius: { value: 0.9 }, uIntensity: { value: 1 }, uNear: { value: 0.3 }, uFar: { value: 3e4 }, uFrame: { value: 0 },
  }, { AO_SAMPLES: tier.aoSamples || 8 });
  const blurMat = mk(BLUR_FS, { tAO: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uProjInv: aoMat.uniforms.uProjInv });
  const compMat = mk(COMP_FS, { tColor: { value: null }, tAO: { value: null }, uAOStrength: { value: 0.8 }, uUseAO: { value: 1 }, uDebug: { value: 0 }, tBloom: { value: null }, uBloom: { value: 0.0 }, uVignette: { value: 0.0 } });
  const brightMat = mk(BRIGHT_FS, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.6 } });
  const blurDirMat = mk(BLUR_DIR_FS, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
  compMat.toneMapped = true;
  const quad = new THREE.Mesh(quadGeo, aoMat);
  quad.frustumCulled = false;
  const qs = new THREE.Scene();
  qs.add(quad);
  let frame = 0;
  let aoOn = true;

  function alloc(width, height) {
    colorRT?.dispose(); aoRT?.dispose(); blurRT?.dispose(); bloomA?.dispose(); bloomB?.dispose();
    w = width; h = height;
    const bw = Math.max(1, Math.round(w / 4)), bh = Math.max(1, Math.round(h / 4));
    bloomA = new THREE.WebGLRenderTarget(bw, bh, { depthBuffer: false, type: THREE.HalfFloatType });
    bloomB = new THREE.WebGLRenderTarget(bw, bh, { depthBuffer: false, type: THREE.HalfFloatType });
    brightMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.type = THREE.UnsignedIntType;
    colorRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: tier.msaa || 0, depthTexture, depthBuffer: true });
    const aw = Math.max(1, Math.round(w * tier.aoScale)), ah = Math.max(1, Math.round(h * tier.aoScale));
    aoRT = new THREE.WebGLRenderTarget(aw, ah, { depthBuffer: false, type: THREE.UnsignedByteType });
    blurRT = new THREE.WebGLRenderTarget(aw, ah, { depthBuffer: false, type: THREE.UnsignedByteType });
    aoMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    blurMat.uniforms.uTexel.value.set(1 / aw, 1 / ah);
  }

  const _size = new THREE.Vector2();
  function pass(mat, target) {
    quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(qs, cam);
  }

  return {
    get enabled() { return !!tier.enabled; },
    // docs/fix/C: link the pass programs together with the scene's (Engine.precompile) instead of one by one in the
    // first frame. As in render(): the four inner passes draw into targets, the composite to the screen; three.js
    // keys tone mapping and output colour space on that, so these are the same programs the first frame would make.
    // Synchronous (renderer.compile issues the links and returns); the temporary target is disposed before returning.
    // Returns the materials compiled, for the caller's readiness wait.
    precompile() {
      if (!tier.enabled || typeof renderer.compile !== 'function' || renderer.getContext?.()?.isContextLost?.()) return [];
      const inner = new THREE.Scene();
      for (const m of [aoMat, blurMat, brightMat, blurDirMat]) { const q = new THREE.Mesh(quadGeo, m); q.frustumCulled = false; inner.add(q); }
      const target = new THREE.WebGLRenderTarget(1, 1);
      const prev = renderer.getRenderTarget();
      const out = [];
      try {
        renderer.setRenderTarget(target);
        out.push(...renderer.compile(inner, cam));
        renderer.setRenderTarget(null);
        quad.material = compMat;
        out.push(...renderer.compile(qs, cam));
      } finally {
        renderer.setRenderTarget(prev);
        target.dispose();
      }
      return out;
    },
    setAO(on) { aoOn = !!on; compMat.uniforms.uDebug.value = on === 'debug' ? 1 : 0; },
    setTier(q) {
      tier = POST_TIERS[q] || POST_TIERS.high;
      aoMat.defines.AO_SAMPLES = tier.aoSamples || 8;
      aoMat.needsUpdate = true;
      w = 0; // realloc on next frame (MSAA may change)
    },
    // renderFn: the original renderer.render
    render(scene, camera, renderFn) {
      renderer.getDrawingBufferSize(_size);
      if (_size.x !== w || _size.y !== h || !colorRT) alloc(_size.x, _size.y);
      frame++;
      const prevTarget = renderer.getRenderTarget();
      // count the whole frame (scene + shadow maps + passes) in renderer.info, as one render() would
      const info = renderer.info;
      const autoReset = info.autoReset;
      info.reset();
      info.autoReset = false;
      renderer.setRenderTarget(colorRT);
      renderFn.call(renderer, scene, camera);
      const useAO = aoOn && tier.enabled;
      if (useAO) {
        aoMat.uniforms.tDepth.value = colorRT.depthTexture;
        aoMat.uniforms.uProjInv.value.copy(camera.projectionMatrixInverse);
        aoMat.uniforms.uProj.value.copy(camera.projectionMatrix);
        aoMat.uniforms.uRadius.value = tier.radius;
        aoMat.uniforms.uIntensity.value = tier.intensity;
        aoMat.uniforms.uFrame.value = frame % 64;
        pass(aoMat, aoRT);
        blurMat.uniforms.tAO.value = aoRT.texture;
        blurMat.uniforms.tDepth.value = colorRT.depthTexture;
        pass(blurMat, blurRT);
      }
      // bloom (threshold in scene units before exposure: the exposure divides it so night lamps bloom too)
      const exposure = renderer.toneMappingExposure || 1;
      brightMat.uniforms.tColor.value = colorRT.texture;
      brightMat.uniforms.uThreshold.value = 1.1 / exposure;
      pass(brightMat, bloomA);
      blurDirMat.uniforms.tSrc.value = bloomA.texture;
      blurDirMat.uniforms.uDir.value.set(1 / bloomA.width, 0);
      pass(blurDirMat, bloomB);
      blurDirMat.uniforms.tSrc.value = bloomB.texture;
      blurDirMat.uniforms.uDir.value.set(0, 1 / bloomA.height);
      pass(blurDirMat, bloomA);
      compMat.uniforms.tBloom.value = bloomA.texture;
      compMat.uniforms.uBloom.value = tier.bloom || 0;
      compMat.uniforms.uVignette.value = tier.vignette || 0;
      compMat.uniforms.tColor.value = colorRT.texture;
      compMat.uniforms.tAO.value = blurRT.texture;
      compMat.uniforms.uUseAO.value = useAO ? 1 : 0;
      compMat.uniforms.uAOStrength.value = tier.strength || 0.8;
      pass(compMat, prevTarget);
      info.autoReset = autoReset;
    },
    dispose() {
      colorRT?.dispose(); aoRT?.dispose(); blurRT?.dispose(); bloomA?.dispose(); bloomB?.dispose();
      brightMat.dispose(); blurDirMat.dispose();
      aoMat.dispose(); blurMat.dispose(); compMat.dispose(); quadGeo.dispose();
    },
  };
}
