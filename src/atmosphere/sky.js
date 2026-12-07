// Procedural high-desert sky dome shader for UNR Simulator (owner: Neon A).
// Single draw call: multi-band Rayleigh/dusk gradient, sun disc + Mie aureole,
// eastern alpenglow (Belt of Venus), sculpted phase-lit moon, cube-projected
// high-altitude stars (zero pole pinching), and wind-drifted stylized clouds.

import * as THREE from 'three';

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vDir = normalize(position);
    // Rotate sphere into camera view space without translation so it never
    // needs repositioning and never clips against camera.far.
    vec3 viewPos = mat3(viewMatrix) * (position * 20.0);
    vec4 clip = projectionMatrix * vec4(viewPos, 1.0);
    gl_Position = vec4(clip.xy, clip.w * 0.99999, clip.w);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vDir;

  uniform vec3 uZenithColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunGlowColor;
  uniform vec3 uAntiSolarColor;
  uniform vec3 uCloudLitColor;
  uniform vec3 uCloudShadeColor;

  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform float uSunGlowStrength;
  uniform float uAlpenglowStrength;
  uniform float uStarIntensity;
  uniform float uMoonIntensity;
  uniform float uMoonPhase;
  uniform float uCloudCover;
  uniform float uFogWash;
  uniform float uTime;
  uniform vec2 uCloudOffset;

  // Fast, artifact-free 2D hash & value noise for stylized clouds
  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float hash31(vec3 p) {
    p = fract(p * vec3(443.897, 441.423, 437.195));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // 4-octave stylized cloud FBM (crisp billowing detail, still cheap on phones/SwiftShader)
  float cloudFbm(vec2 p) {
    float v = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * vnoise(p);
      p = rot * p * 2.12 + vec2(17.3, 9.2);
      amp *= 0.48;
    }
    return v;
  }

  // Cube-face starfield projection: uniform density everywhere, zero zenith pinching
  vec3 starLayer(vec3 dir, float scale, float density) {
    vec3 ad = abs(dir);
    vec2 uv;
    float face;
    if (ad.y >= ad.x && ad.y >= ad.z) {
      uv = dir.xz / max(ad.y, 1e-4);
      face = dir.y > 0.0 ? 0.0 : 1.0;
    } else if (ad.x >= ad.z) {
      uv = dir.yz / max(ad.x, 1e-4);
      face = dir.x > 0.0 ? 2.0 : 3.0;
    } else {
      uv = dir.xy / max(ad.z, 1e-4);
      face = dir.z > 0.0 ? 4.0 : 5.0;
    }

    vec2 gv = uv * scale;
    vec2 id = floor(gv);
    vec2 f = fract(gv) - 0.5;

    float h = hash31(vec3(id, face * 13.7 + scale));
    if (h < density) return vec3(0.0);

    float h2 = hash31(vec3(id + 7.1, face * 5.3 + 1.1));
    float h3 = hash31(vec3(id + 19.4, face * 9.1 + 3.7));
    vec2 jitter = (vec2(h2, h3) - 0.5) * 0.62;
    float d = length(f - jitter);

    float size = mix(0.055, 0.135, fract(h * 73.1));
    float core = (1.0 - smoothstep(0.0, size, d));
    core *= core;

    float twinkle = 0.78 + 0.22 * sin(uTime * (1.2 + h2 * 2.4) + h3 * 62.83);
    // Subtle stellar temperature variation: pale blue-white, crisp white, warm gold
    vec3 tint = mix(vec3(0.76, 0.86, 1.0), vec3(1.0, 0.91, 0.78), h2);
    float mag = mix(0.38, 1.25, pow(fract(h * 19.3), 2.0));
    return tint * core * twinkle * mag;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float y = dir.y;
    float h = clamp(y, 0.0, 1.0);

    // 1. Multi-band high-desert sky gradient
    float lowerCurve = 1.0 - exp(-h * 5.4);
    float upperCurve = pow(h, 0.58);
    vec3 sky = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.72, lowerCurve));
    sky = mix(sky, uZenithColor, upperCurve);

    // Below-horizon ground blend so distant terrain edges never reveal a seam
    if (y < 0.0) {
      float below = (1.0 - smoothstep(-0.22, 0.0, y));
      sky = mix(uHorizonColor, uGroundColor, below);
    }

    // 2. Directional sunset / sunrise belt & eastern alpenglow (Belt of Venus)
    float sunCos = dot(dir, uSunDir);
    vec2 dirXZ = dir.xz;
    vec2 sunXZ = uSunDir.xz;
    float dirXZLen = length(dirXZ);
    float sunXZLen = length(sunXZ);
    float horizAlign = 0.0;
    if (dirXZLen > 1e-4 && sunXZLen > 1e-4) {
      horizAlign = dot(dirXZ / dirXZLen, sunXZ / sunXZLen);
    }

    float horizonBand = exp(-abs(y) * 6.2) * smoothstep(-0.14, 0.03, y);
    float sunBelt = pow(max(0.0, horizAlign * 0.5 + 0.5), 3.0);
    float antiBelt = pow(max(0.0, -horizAlign * 0.5 + 0.5), 2.5);

    float clearVis = 1.0 - uFogWash * 0.85;
    float cloudDim = 1.0 - uCloudCover * 0.72;

    sky += uSunGlowColor * sunBelt * horizonBand * uSunGlowStrength * clearVis;
    sky += uAntiSolarColor * antiBelt * horizonBand * uAlpenglowStrength * clearVis * (1.0 - uCloudCover * 0.5);

    // Broad Mie aureole around the sun
    float sunAbove = smoothstep(-0.08, 0.04, uSunDir.y);
    float horizonClip = smoothstep(-0.025, 0.015, y);
    float mieWide = pow(max(sunCos, 0.0), 10.0) * 0.24;
    float mieTight = pow(max(sunCos, 0.0), 96.0) * 0.72;
    sky += uSunGlowColor * (mieWide + mieTight) * sunAbove * horizonClip * cloudDim * clearVis;

    // 3. Crisp sun disc
    float sunDisc = smoothstep(0.99945, 0.99976, sunCos) * horizonClip;
    float sunCoreVis = smoothstep(-0.03, 0.02, uSunDir.y) * (1.0 - uCloudCover * 0.88) * clearVis;
    vec3 sunDiscColor = mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.96, 0.88), smoothstep(0.02, 0.25, uSunDir.y));
    sky = mix(sky, sunDiscColor * 4.2, sunDisc * sunCoreVis);

    // 4. High-altitude starfield (night & deep dusk)
    float starMask = uStarIntensity * smoothstep(0.02, 0.24, y) * (1.0 - uCloudCover * 0.92) * clearVis;
    if (starMask > 0.004) {
      vec3 stars = starLayer(dir, 34.0, 0.920) * 1.65 + starLayer(dir, 72.0, 0.948) * 0.72;
      // Dim stars right beside the glowing moon
      float moonGlare = pow(max(dot(dir, uMoonDir), 0.0), 16.0);
      stars *= (1.0 - moonGlare * 0.75 * uMoonIntensity);
      sky += stars * starMask;
    }

    // 5. Sculpted moon disc + modest crisp lunar halo
    if (uMoonIntensity > 0.005 && uMoonDir.y > -0.05) {
      float moonCos = dot(dir, uMoonDir);
      float moonVis = uMoonIntensity * smoothstep(-0.02, 0.05, uMoonDir.y) * horizonClip * clearVis;
      float moonHalo = (pow(max(moonCos, 0.0), 120.0) * 0.28 + pow(max(moonCos, 0.0), 26.0) * 0.045) * moonVis * (1.0 - uCloudCover * 0.55);
      sky += vec3(0.50, 0.66, 0.96) * moonHalo;

      float moonRadius = 0.020; // crisp celestial moon disc
      float cosInner = cos(moonRadius * 0.92);
      float cosOuter = cos(moonRadius);
      float moonDisc = smoothstep(cosOuter, cosInner, moonCos);
      if (moonDisc > 0.001) {
        // Compute local 2D coordinates on the moon disc for phase shading
        vec3 upRef = abs(uMoonDir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 mRight = normalize(cross(upRef, uMoonDir));
        vec3 mUp = cross(uMoonDir, mRight);
        vec3 delta = dir - uMoonDir;
        vec2 mPos = vec2(dot(delta, mRight), dot(delta, mUp)) / moonRadius;
        float r2 = dot(mPos, mPos);
        float nz = sqrt(max(0.0, 1.0 - r2));
        vec3 mNormal = normalize(vec3(mPos.x, mPos.y, nz));

        // Ensure at least a luminous crescent/gibbous phase for visual clarity
        float phaseAngle = mix(0.65, 2.55, abs(uMoonPhase * 2.0 - 1.0));
        vec3 phaseLight = normalize(vec3(sin(phaseAngle), 0.18, cos(phaseAngle)));
        float lit = smoothstep(-0.10, 0.22, dot(mNormal, phaseLight));
        float craterTex = 0.90 + 0.10 * vnoise(mPos * 4.5 + vec2(2.3, 1.7));
        vec3 moonCol = mix(vec3(0.06, 0.09, 0.16), vec3(0.95, 0.97, 1.0) * 1.95, lit) * craterTex;
        sky = mix(sky, moonCol, moonDisc * moonVis * (1.0 - uCloudCover * 0.80));
      }
    }

    // 6. Stylized high-desert clouds (crisp Sierra wisps when clear, sculpted cumulus when cloudy)
    if (y > 0.015) {
      vec2 cp = dir.xz / (y + 0.16);
      // Higher spatial scale + gentle wind-axis elongation produces recognizable, crisp
      // stylized clouds instead of large low-frequency smudges.
      vec2 windUV = vec2(cp.x * 0.95 + cp.y * 0.25, -cp.x * 0.25 + cp.y * 1.85);
      float baseFbm = cloudFbm(windUV * 1.15 + uCloudOffset * 1.8);
      float detail = cloudFbm(cp * 2.6 + uCloudOffset * 2.4 + vec2(4.7, 2.9));
      float shape = baseFbm * 0.72 + detail * 0.28;

      // Clear sky (uCloudCover ~ 0): sparse, delicate high-altitude cirrus ribbons;
      // higher cloud cover builds into crisp cumulus banks and full overcast decks.
      float threshold = mix(0.69, 0.24, uCloudCover);
      float softness = mix(0.065, 0.19, uCloudCover);
      float density = smoothstep(threshold, threshold + softness, shape);
      // Carve crisp puff edges so individual clouds read cleanly rather than as blurs
      density *= smoothstep(0.32, 0.62, detail + uCloudCover * 0.45);

      // Sunward thickness shading (lit upper rims, cooler undersides)
      float shadeSample = vnoise(windUV * 1.15 + uCloudOffset * 1.8 + uSunDir.xz * 0.18);
      float litFactor = clamp(0.50 + (baseFbm - shadeSample) * 2.6 + smoothstep(0.0, 0.35, uSunDir.y) * 0.24, 0.0, 1.0);
      vec3 cloudCol = mix(uCloudShadeColor, uCloudLitColor, litFactor);

      // Golden-hour & sunset silver-lining / coral forward scatter
      float forward = pow(max(sunCos, 0.0), 5.0) * smoothstep(-0.08, 0.14, uSunDir.y);
      cloudCol += uSunGlowColor * forward * (0.65 - uCloudCover * 0.25);

      // Dissolve smoothly toward the horizon and respect clear vs cloudy opacity
      float horizFade = smoothstep(0.02, 0.20, y);
      float maxAlpha = mix(0.28, 0.92, uCloudCover);
      float cloudAlpha = density * horizFade * maxAlpha * (1.0 - uFogWash * 0.65);

      sky = mix(sky, cloudCol, clamp(cloudAlpha, 0.0, 0.94));
    }

    // 7. Heavy weather fog wash blends sky gently toward horizon mist
    if (uFogWash > 0.001) {
      float fogBand = mix(0.45, 1.0, exp(-max(y, 0.0) * 2.2));
      sky = mix(sky, uHorizonColor, clamp(uFogWash * fogBand, 0.0, 0.96));
    }

    // 8. Output through renderer's exact tone mapping (AgX) and sRGB encoding
    // so horizon matches scene.fog pixel-for-pixel!
    gl_FragColor = vec4(max(sky, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    // Subtle post-sRGB dither to eliminate 8-bit dusk gradient banding
    float dither = (hash21(gl_FragCoord.xy + fract(uTime) * 13.0) - 0.5) / 255.0;
    gl_FragColor.rgb = clamp(gl_FragColor.rgb + dither, 0.0, 1.0);
  }
`;

export function createSkyDome() {
  const geo = new THREE.SphereGeometry(1, 32, 20);
  const uniforms = {
    uZenithColor: { value: new THREE.Color(0x1d5fa8) },
    uMidSkyColor: { value: new THREE.Color(0x6ca9dc) },
    uHorizonColor: { value: new THREE.Color(0xd5e4ec) },
    uGroundColor: { value: new THREE.Color(0x9a8d78) },
    uSunGlowColor: { value: new THREE.Color(0xffd78c) },
    uAntiSolarColor: { value: new THREE.Color(0xb87fa3) },
    uCloudLitColor: { value: new THREE.Color(0xfff9f0) },
    uCloudShadeColor: { value: new THREE.Color(0x8ea3bd) },
    uSunDir: { value: new THREE.Vector3(0, 0.5, 0.866) },
    uMoonDir: { value: new THREE.Vector3(0, -0.5, -0.866) },
    uSunGlowStrength: { value: 0.4 },
    uAlpenglowStrength: { value: 0.0 },
    uStarIntensity: { value: 0.0 },
    uMoonIntensity: { value: 0.0 },
    uMoonPhase: { value: 0.35 },
    uCloudCover: { value: 0.0 },
    uFogWash: { value: 0.0 },
    uTime: { value: 0.0 },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'SkyDome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  return {
    mesh,
    uniforms,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
