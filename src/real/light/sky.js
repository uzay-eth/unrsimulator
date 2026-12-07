// Sky dome, clouds, sun, moon, stars and the image-based light for the `real` look (lane T6).
//
// - skyLUT: 128x64 half-float target, the physical sky (skymodel.js) for the current sun and air. Re-rendered only when
//   the sun moved more than ~0.15 degrees or the weather changed (a few times a minute of game time, not per frame).
// - dome: one draw call, a sphere around the camera at the far plane. Clear sky from the LUT, a cumulus layer whose cover is
//   the weather's cloud fraction, thin cirrus on clear days, the sun disc, the moon with its phase, stars, Reno's city
//   glow on the horizon at night, and a wash toward the haze colour in rain, snow and fog.
// - environment: the same sky (without the sun disc and stars) rendered into a 256x128 equirect target and filtered by
//   PMREMGenerator into scene.environment, so every PBR material is lit by the sky that is on screen. Refreshed with the LUT
//   and when the clouds drifted enough to matter, at most every 0.5 s of real time.
import * as THREE from 'three';
import { ATMOS_GLSL, LUT_PARAM_GLSL, LUT_W, LUT_H } from './skymodel.js';

// ---------- tileable noise texture (made here, 0 bytes downloaded) ----------
function makeNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  // periodic value noise with quintic fade; hash on lattice coordinates modulo the period
  const hash = (x, y, s) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const vnoise = (x, y, period, seed) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = hash(x0, y0, seed), b = hash(x1, y0, seed), c = hash(x0, y1, seed), d = hash(x1, y1, seed);
    const u = fade(xf), v = fade(yf);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y, basePeriod, oct, seed, warp = 0) => {
    let s = 0, amp = 0.5, norm = 0, p = basePeriod;
    if (warp) {
      const wx = vnoise(x * basePeriod + 13.1, y * basePeriod + 7.7, basePeriod, seed + 91) - 0.5;
      const wy = vnoise(x * basePeriod + 3.3, y * basePeriod + 29.1, basePeriod, seed + 47) - 0.5;
      x += wx * warp; y += wy * warp;
    }
    for (let o = 0; o < oct; o++) {
      s += amp * vnoise(x * p, y * p, p, seed + o * 17);
      norm += amp; amp *= 0.5; p *= 2;
    }
    return s / norm;
  };
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size, y = j / size;
      const r = fbm(x, y, 4, 6, 1, 0.12);                  // cumulus body
      const g = fbm(x, y, 8, 5, 7);                        // detail / erosion
      const b = fbm(x, y, 2, 5, 23, 0.25);                 // cirrus streak base
      const a = fbm(x, y, 16, 3, 41);                      // fine grain (moon maria, star twinkle)
      const k = (j * size + i) * 4;
      data[k] = Math.round(r * 255); data[k + 1] = Math.round(g * 255); data[k + 2] = Math.round(b * 255); data[k + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const FULLSCREEN_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const LUT_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uSunDir;
uniform float uMie;
uniform vec3 uGroundAlbedo;
uniform float uObsAlt;
${ATMOS_GLSL}
${LUT_PARAM_GLSL}
void main() {
  vec3 dir = skyLutDir(vUv, uSunDir);
  vec3 L = uSunDir;
  vec3 c = scatterSky(dir, L, uMie, uGroundAlbedo, uObsAlt);
  // multiple scattering is missing from a single-scattering model and matters most overhead: a measured-sky style lift
  float up = clamp(dir.y, 0.0, 1.0);
  c *= 1.55 + 1.35 * sqrt(up);
  gl_FragColor = vec4(c, 1.0);
}
`;

// the shared sky function; ENV_PASS drops the sun disc, the stars and the moon disc (they would be fireflies in the IBL)
const SKY_FS_BODY = /* glsl */ `
uniform sampler2D uLut;
uniform sampler2D uNoise;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSkyScale;      // SUN_SCALE: LUT units -> scene radiance
uniform vec3 uSunColor;       // direct sun at the ground (radiance units of the scene), white balanced
uniform vec3 uAmbient;        // mean sky radiance, lights the cloud undersides
uniform float uCloudCover;    // 0..1 cumulus / stratus fraction from the weather
uniform float uCirrus;        // 0..1 thin high cloud
uniform vec2 uCloudOffset;
uniform float uStars;
uniform float uMoonPhase;     // 0 new .. 0.5 full .. 1 new
uniform vec3 uMoonColor;      // moonlight colour * strength for the moon disc and the moonlit sky
uniform vec3 uNightSky;       // the dark-sky base (airglow + scattered moonlight), already in scene units
uniform vec3 uCityGlow;       // Reno's light dome on the horizon
uniform vec3 uHazeColor;
uniform float uHazeAmt;       // rain / snow / fog wash
uniform float uTime;
uniform vec3 uGroundBounce;   // light bounced off the campus, for the lower half of the image-based light
${LUT_PARAM_GLSL}

float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }

vec4 clouds(vec3 d, vec3 skyCol) {
  if (d.y <= 0.0 || (uCloudCover < 0.01 && uCirrus < 0.01)) return vec4(0.0);
  float t = 1.0 / max(d.y, 0.03);
  vec2 p = d.xz * t * 0.15 + uCloudOffset;
  // cumulus / stratus: big shapes from R, edges eroded by two finer octaves
  float n = texture2D(uNoise, p).r;
  float det = texture2D(uNoise, p * 2.7 + vec2(0.37, 0.71)).g;
  float det2 = texture2D(uNoise, p * 7.3 + vec2(0.11, 0.53)).a;
  float body = n * 0.68 + det * 0.24 + det2 * 0.08;
  float cov = uCloudCover;
  // the noise sits mostly in 0.3..0.7: a threshold that walks through that range gives a cover close to the fraction
  float thr = 0.69 - 0.5 * cov;
  float dens = smoothstep(thr, thr + mix(0.08, 0.22, cov), body);
  // self shadowing: march two samples toward the sun
  vec2 sd2 = normalize(uSunDir.xz + 1e-4);
  float occ = 0.0;
  for (int k = 1; k <= 2; k++) {
    vec2 ps = p + sd2 * 0.018 * float(k);
    float ns = texture2D(uNoise, ps).r * 0.68 + texture2D(uNoise, ps * 2.7 + vec2(0.37, 0.71)).g * 0.24 + det2 * 0.08;
    occ += smoothstep(thr, thr + 0.2, ns);
  }
  float mu = dot(d, uSunDir);
  float fwd = 0.65 + 1.8 * pow(max(mu, 0.0), 8.0);
  float lit = exp(-occ * 1.3) * fwd;
  // thin edges catch light (silver lining), thick middles show the shaded base
  float edge = 1.0 - dens;
  vec3 base = uAmbient * mix(1.2, 0.6, cov * cov);
  vec3 cCol = base * (0.72 + 0.28 * d.y) + uSunColor * 0.2 * lit * (1.0 - 0.55 * cov) * (1.0 + 0.8 * edge);
  cCol *= mix(1.05, 0.7, dens * dens * (0.5 + 0.5 * cov));
  float a = dens * mix(0.92, 1.0, cov);
  // cirrus: long thin streaks high up, mostly on clear days
  float tc = 1.0 / max(d.y, 0.05);
  vec2 pc = d.xz * tc * 0.035 + uCloudOffset * 0.6;
  pc = vec2(pc.x * 0.55 + pc.y * 0.25, pc.y * 2.6 - pc.x * 0.4);
  float ci = texture2D(uNoise, pc).b * 0.7 + texture2D(uNoise, pc * 4.0).g * 0.3;
  float cirr = smoothstep(0.56, 0.86, ci) * uCirrus * (1.0 - cov * 0.7);
  vec3 ciCol = uAmbient * 1.1 + uSunColor * 0.16 * (0.7 + 0.9 * pow(max(mu, 0.0), 6.0));
  vec3 col = mix(ciCol, cCol, a / max(a + cirr * 0.5, 1e-4));
  float alpha = clamp(a + cirr * 0.55 * (1.0 - a), 0.0, 1.0);
  // aerial perspective: far clouds melt into the horizon
  // (the layer is fully faded by 2 degrees up: below that the noise is minified into streaks)
  float far = smoothstep(0.035, 0.22, d.y);
  alpha *= far;
  col = mix(skyCol, col, mix(0.35, 1.0, far));
  return vec4(col, alpha);
}

vec3 skyColor(vec3 d) {
  vec3 sky = texture2D(uLut, skyLutUV(d, uSunDir)).rgb * uSkyScale;
  // night: airglow + scattered moonlight + the city's light dome low on the horizon
  float up = max(d.y, 0.0);
  sky += uNightSky * mix(1.15, 0.7, sqrt(up));
  sky += uCityGlow * exp(-up * 9.0) * step(-0.05, d.y);
#ifndef ENV_PASS
  // stars (fade with daylight, cloud, haze)
  if (uStars > 0.001 && d.y > 0.0) {
    vec3 sd = d * 190.0;
    vec3 cell = floor(sd);
    float h = hash13(cell);
    if (h > 0.972) {
      vec3 off = hash33(cell) * 0.7 + 0.15;
      vec3 f = fract(sd);
      float r = length(f - off);
      float w = max(fwidth(sd.x) + fwidth(sd.y), 0.02);
      float tw = 0.75 + 0.25 * sin(uTime * (1.5 + h * 4.0) + h * 40.0);
      float b = smoothstep(w * 1.2, 0.0, r) * pow((h - 0.972) / 0.028, 3.0) * tw;
      vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.88, 0.72), fract(h * 91.0));
      sky += tint * b * uStars * 0.9 * smoothstep(0.0, 0.12, d.y);
    }
  }
  // moon
  float cm = dot(d, uMoonDir);
  float mr = 0.0115;
  if (cm > cos(mr * 4.0)) {
    vec3 q = (d - uMoonDir * cm) / mr;
    float qq = dot(q, q);
    if (qq < 1.0) {
      vec3 n = normalize(q - uMoonDir * sqrt(1.0 - qq));
      float lit = smoothstep(-0.03, 0.08, dot(n, uSunDir));
      vec2 muv = vec2(q.x + q.z, q.y) * 0.18 + 0.5;
      float maria = 0.78 + 0.22 * texture2D(uNoise, muv).a;
      float limb = 0.82 + 0.18 * sqrt(1.0 - qq);
      sky = mix(sky, uMoonColor * 7.0 * maria * limb * (lit + 0.025), smoothstep(1.0, 0.92, qq));
    } else {
      float halo = exp(-(sqrt(qq) - 1.0) * 1.6);
      sky += uMoonColor * 0.12 * halo * (0.3 + 0.7 * uMoonPhase);
    }
  }
#endif
  vec4 cl = clouds(d, sky);
  sky = mix(sky, cl.rgb, cl.a);
#ifndef ENV_PASS
  // the sun disc, seen through the cloud layer
  float cs = dot(d, uSunDir);
  float disc = smoothstep(0.999935, 0.99997, cs);
  float clear = 1.0 - cl.a;
  float deck = smoothstep(0.6, 0.95, uCloudCover);           // a closed deck hides the disc entirely
  sky += uSunColor * disc * 40.0 * clear * clear * clear * (1.0 - deck);
  sky += uSunColor * 0.06 * pow(max(cs, 0.0), 600.0) * clear * (1.0 - deck);
  sky += uSunColor * 0.035 * pow(max(cs, 0.0), 40.0) * cl.a; // the bright patch where the sun is behind cloud
#endif
  // weather wash (rain, snow, fog): strongest at the horizon
  float wash = uHazeAmt * mix(1.0, 0.65, sqrt(up));
  sky = mix(sky, uHazeColor, clamp(wash, 0.0, 1.0));
#ifdef ENV_PASS
  // shade is lit by the whole sky, which multiple scattering makes whiter than the single-scattering blue
  float lum = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  sky = mix(sky, vec3(lum), 0.38);
  if (d.y < 0.0) sky = mix(sky, uGroundBounce, smoothstep(0.0, -0.06, d.y));
#else
  if (d.y < 0.0) sky = mix(sky, uHazeColor, smoothstep(0.0, -0.08, d.y) * 0.85);
#endif
  return sky;
}
`;

const DOME_VS = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // at the far plane
}
`;
const DOME_FS = /* glsl */ `
varying vec3 vDir;
${SKY_FS_BODY}
void main() {
  vec3 d = normalize(vDir);
  gl_FragColor = vec4(skyColor(d), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
const ENV_FS = /* glsl */ `
#define ENV_PASS 1
varying vec2 vUv;
${SKY_FS_BODY}
void main() {
  float phi = (vUv.x - 0.5) * 6.2831853;
  float th = (vUv.y - 0.5) * 3.14159265;
  vec3 d = vec3(cos(th) * cos(phi), sin(th), cos(th) * sin(phi));
  gl_FragColor = vec4(skyColor(d), 1.0);
}
`;

export function createSky(renderer, quality = 'high') {
  const noise = makeNoiseTexture(256);
  const lutRT = new THREE.WebGLRenderTarget(LUT_W, LUT_H, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
  });
  lutRT.texture.colorSpace = THREE.NoColorSpace;
  const lutMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VS, fragmentShader: LUT_FS, depthTest: false, depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMie: { value: 3e-6 },
      uGroundAlbedo: { value: new THREE.Vector3(0.21, 0.19, 0.16) },
      uObsAlt: { value: 1400 },
    },
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lutMat);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const uniforms = {
    uLut: { value: lutRT.texture },
    uNoise: { value: noise },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSkyScale: { value: 1 },
    uSunColor: { value: new THREE.Vector3(1, 1, 1) },
    uAmbient: { value: new THREE.Vector3(0.3, 0.35, 0.45) },
    uCloudCover: { value: 0 },
    uCirrus: { value: 0.35 },
    uCloudOffset: { value: new THREE.Vector2(0.13, 0.41) },
    uStars: { value: 0 },
    uMoonPhase: { value: 0.5 },
    uMoonColor: { value: new THREE.Vector3(0, 0, 0) },
    uNightSky: { value: new THREE.Vector3(0, 0, 0) },
    uCityGlow: { value: new THREE.Vector3(0, 0, 0) },
    uHazeColor: { value: new THREE.Vector3(0.6, 0.65, 0.7) },
    uHazeAmt: { value: 0 },
    uTime: { value: 0 },
    uGroundBounce: { value: new THREE.Vector3(0.2, 0.18, 0.15) },
  };
  const domeMat = new THREE.ShaderMaterial({
    name: 'real-sky-dome', vertexShader: DOME_VS, fragmentShader: DOME_FS, uniforms,
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: true,
  });
  domeMat.extensions = { derivatives: true };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, quality === 'low' ? 32 : 48, quality === 'low' ? 16 : 24), domeMat);
  dome.name = 'real-sky';
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  dome.onBeforeRender = (r, s, cam) => { dome.position.copy(cam.position); dome.updateMatrixWorld(); };

  // environment (IBL)
  const envW = quality === 'low' ? 128 : 256;
  const envRT = new THREE.WebGLRenderTarget(envW, envW / 2, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter,
  });
  envRT.texture.mapping = THREE.EquirectangularReflectionMapping;
  envRT.texture.colorSpace = THREE.NoColorSpace;
  const envMat = new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VS, fragmentShader: ENV_FS, uniforms, depthTest: false, depthWrite: false });
  const pmrem = new THREE.PMREMGenerator(renderer);
  let pmremRT = null;

  function renderLUT(sunDir, mie, groundAlbedo) {
    lutMat.uniforms.uSunDir.value.copy(sunDir);
    lutMat.uniforms.uMie.value = mie;
    if (groundAlbedo) lutMat.uniforms.uGroundAlbedo.value.copy(groundAlbedo);
    quad.material = lutMat;
    const prevT = renderer.getRenderTarget();
    const prevTM = renderer.toneMapping;
    const prevAuto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(lutRT);
    renderer.render(quadScene, quadCam);
    renderer.setRenderTarget(prevT);
    renderer.toneMapping = prevTM;
    renderer.autoClear = prevAuto;
  }

  function renderEnv() {
    quad.material = envMat;
    const prevT = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(envRT);
    renderer.render(quadScene, quadCam);
    renderer.setRenderTarget(prevT);
    renderer.autoClear = prevAuto;
    pmremRT = pmrem.fromEquirectangular(envRT.texture, pmremRT);
    return pmremRT.texture;
  }

  return {
    dome,
    uniforms,
    renderLUT,
    renderEnv,
    get envTexture() { return pmremRT ? pmremRT.texture : null; },
    dispose() {
      noise.dispose(); lutRT.dispose(); envRT.dispose(); pmremRT?.dispose(); pmrem.dispose();
      lutMat.dispose(); envMat.dispose(); domeMat.dispose(); dome.geometry.dispose(); quad.geometry.dispose();
    },
  };
}
