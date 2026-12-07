// Atmosphere system for UNR Simulator (owner: Neon A; contract: docs/ENGINE-API.md).
// Owns: gradient sky dome (sun, moon, stars, clouds, Sierra dusk alpenglow),
// real solar geometry for Reno, shadow-casting DirectionalLight with texel snapping,
// HemisphereLight + non-shadow atmospheric fill light, horizon-matched FogExp2,
// AgX tone mapping & exposure, Open-Meteo live weather & GPU rain/snow particles.

import * as THREE from 'three';
import { computeSolarPosition, RENO_LAT, RENO_LON } from './solar.js';
import { createSkyDome } from './sky.js';
import { createWeatherController, createPrecipParticles, describeWmoCode } from './weather.js';
import {
  updateCharLight,
  registerCharLightAtmosphere,
  unregisterCharLightAtmosphere,
} from './charLight.js';

// High-desert Reno sky & light keyframes indexed by solar elevation (degrees).
// Noon in Reno is ~28.7 deg in December and ~74 deg in June, so +26 deg already
// delivers full vibrant crisp Nevada daylight.
const KEYFRAMES = [
  {
    el: -16,
    // Sculpted, lamp-friendly high-desert moonlit night:
    // rich indigo sky, crisp silver directional moonlight (readable ground & roofs with clear
    // shadow form, not flat grey and not black), and a subtle warm earthy bounce so W's amber
    // streetlamp pools & residence windows glow vividly.
    zenith: 0x061024,
    midSky: 0x102142,
    horizon: 0x1d2d4a,
    ground: 0x141d2e,
    sunGlow: 0x20314f,
    antiSolar: 0x1a2842,
    cloudLit: 0x384b6e,
    cloudShade: 0x121b30,
    sunColor: 0xb8cef2,
    sunInt: 0.0,
    moonInt: 1.0,
    hemiSky: 0x5a7aac,
    hemiGround: 0x40372e,
    hemiInt: 0.66, // lead tune after the M2 night review: readable moonlit ground and avatars
    fillColor: 0xd9a268,
    fillInt: 0.19,
    sunGlowStr: 0.0,
    alpenglowStr: 0.0,
    stars: 1.0,
    moonVis: 1.0,
    exposure: 1.22,
  },
  {
    el: -7,
    zenith: 0x0f1d45,
    midSky: 0x33326e,
    horizon: 0x8f556d,
    ground: 0x2b2538,
    sunGlow: 0xf27646,
    antiSolar: 0x6e4c85,
    cloudLit: 0xc27a8c,
    cloudShade: 0x302d54,
    sunColor: 0xff8152,
    sunInt: 0.08,
    moonInt: 0.62,
    hemiSky: 0x6b6ea8,
    hemiGround: 0x453940,
    hemiInt: 0.78,
    fillColor: 0xb88692,
    fillInt: 0.24,
    sunGlowStr: 0.82,
    alpenglowStr: 0.48,
    stars: 0.80,
    moonVis: 0.94,
    exposure: 1.08,
  },
  {
    el: -2.5,
    // Peak Sierra blue-violet dusk: luminous cobalt-violet zenith melting into fiery apricot-rose horizon
    zenith: 0x1a327a,
    midSky: 0x5c4f9e,
    horizon: 0xf08b65,
    ground: 0x5e4446,
    sunGlow: 0xff9b45,
    antiSolar: 0xd987b4,
    cloudLit: 0xffb37d,
    cloudShade: 0x564b80,
    sunColor: 0xff8c52,
    sunInt: 0.54,
    moonInt: 0.0,
    hemiSky: 0x968ec9,
    hemiGround: 0x634843,
    hemiInt: 1.04,
    fillColor: 0xad8ec4,
    fillInt: 0.28,
    sunGlowStr: 1.38,
    alpenglowStr: 0.85,
    stars: 0.26,
    moonVis: 0.75,
    exposure: 1.10,
  },
  {
    el: 1.8,
    // Horizon sunset / sunrise: vivid high-desert gold & lavender
    zenith: 0x204f9c,
    midSky: 0x757eb8,
    horizon: 0xfcb06a,
    ground: 0x85654e,
    sunGlow: 0xffbe5c,
    antiSolar: 0xde96ba,
    cloudLit: 0xffcf91,
    cloudShade: 0x736f96,
    sunColor: 0xffa459,
    sunInt: 1.62,
    moonInt: 0.0,
    hemiSky: 0xa8bce3,
    hemiGround: 0x7d5d48,
    hemiInt: 1.00,
    fillColor: 0x949ace,
    fillInt: 0.26,
    sunGlowStr: 1.25,
    alpenglowStr: 0.62,
    stars: 0.0,
    moonVis: 0.34,
    exposure: 1.06,
  },
  {
    el: 8.5,
    // Golden hour: crisp cobalt zenith, warm sunlit clouds, glowing Nevada brick & long amber shadows
    zenith: 0x1c62bd,
    midSky: 0x6ca6db,
    horizon: 0xf7d29c,
    ground: 0xa38a66,
    sunGlow: 0xffd782,
    antiSolar: 0xdcb8c7,
    cloudLit: 0xfff3d9,
    cloudShade: 0x8d9cb8,
    sunColor: 0xffcf8f,
    sunInt: 2.42,
    moonInt: 0.0,
    hemiSky: 0xafd5f7,
    hemiGround: 0x91775c,
    hemiInt: 0.98,
    fillColor: 0x87b0e0,
    fillInt: 0.24,
    sunGlowStr: 0.92,
    alpenglowStr: 0.24,
    stars: 0.0,
    moonVis: 0.0,
    exposure: 1.04,
  },
  {
    el: 26,
    // Crisp high-desert Reno daylight: vibrant cobalt zenith, airy cerulean mid-sky, dry pale horizon
    zenith: 0x1b66c7,
    midSky: 0x6cb0eb,
    horizon: 0xdcedf5,
    ground: 0xab997d,
    sunGlow: 0xfff5db,
    antiSolar: 0xd4e5f0,
    cloudLit: 0xffffff,
    cloudShade: 0x9eb5cf,
    sunColor: 0xfff6e5,
    sunInt: 2.68,
    moonInt: 0.0,
    hemiSky: 0xbfe0ff,
    hemiGround: 0x9e8b70,
    hemiInt: 0.98,
    fillColor: 0x92bee8,
    fillInt: 0.22,
    sunGlowStr: 0.34,
    alpenglowStr: 0.0,
    stars: 0.0,
    moonVis: 0.0,
    exposure: 1.01,
  },
  {
    el: 68,
    // High summer Sierra noon: deep crisp cobalt zenith
    zenith: 0x1659b8,
    midSky: 0x63a8e6,
    horizon: 0xd6e8f2,
    ground: 0xb09d7f,
    sunGlow: 0xfff8e8,
    antiSolar: 0xcce0ec,
    cloudLit: 0xffffff,
    cloudShade: 0x9bb3cc,
    sunColor: 0xfff8ec,
    sunInt: 2.75,
    moonInt: 0.0,
    hemiSky: 0xc2e2ff,
    hemiGround: 0xa39075,
    hemiInt: 1.00,
    fillColor: 0x8fbbe8,
    fillInt: 0.20,
    sunGlowStr: 0.26,
    alpenglowStr: 0.0,
    stars: 0.0,
    moonVis: 0.0,
    exposure: 1.00,
  },
];

// Reusable temporaries (zero per-frame GC churn)
const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _overcastZenith = new THREE.Color();
const _overcastHorizon = new THREE.Color();
const _snowTint = new THREE.Color(0xcbd7e6);
const _stormTint = new THREE.Color(0x525d6e);
const _fogTint = new THREE.Color();

const _lightDir = new THREE.Vector3(), _cB_dir = new THREE.Vector3(), _cC_dir = new THREE.Vector3();
const _fillDir = new THREE.Vector3();
const _upRef = new THREE.Vector3(0, 1, 0);
const _altUpRef = new THREE.Vector3(0, 0, 1);
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _snappedFocus = new THREE.Vector3();
const _focusFallback = new THREE.Vector3(0, 0, 0);

function lerpHex(out, hexA, hexB, t) {
  _cA.setHex(hexA);
  _cB.setHex(hexB);
  return out.copy(_cA).lerp(_cB, t);
}

function lerpNum(a, b, t) {
  return a + (b - a) * t;
}

// Idempotent patch to Three.js shadow lookup: smoothly fade directional shadows to 1.0
// across the outer 14% of the shadow frustum & near/far bounds so overview and hillside
// views never exhibit a hard rectangular shadow cutoff edge.
let shadowFadePatched = false;
function patchShadowFrustumFade() {
  if (shadowFadePatched) return;
  const chunk = THREE.ShaderChunk && THREE.ShaderChunk.shadowmap_pars_fragment;
  const needle = 'return mix( 1.0, shadow, shadowIntensity );';
  if (typeof chunk === 'string' && chunk.includes(needle) && !chunk.includes('_unrEdgeFade')) {
    THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(
      needle,
      `vec2 _unrEdgeD = min( shadowCoord.xy, 1.0 - shadowCoord.xy );
      float _unrEdgeFade = smoothstep( 0.0, 0.14, min( _unrEdgeD.x, _unrEdgeD.y ) )
        * smoothstep( 0.0, 0.04, shadowCoord.z )
        * ( 1.0 - smoothstep( 0.92, 1.0, shadowCoord.z ) );
      return mix( 1.0, shadow, shadowIntensity * _unrEdgeFade );`,
    );
    shadowFadePatched = true;
  }
}

export function createAtmosphere(ctx) {
  const { scene, renderer } = ctx;
  const isLow = ctx.quality === 'low';

  patchShadowFrustumFade();
  registerCharLightAtmosphere();

  // Configure renderer tone mapping & shadows
  if (renderer) {
    renderer.toneMapping =
      THREE.AgXToneMapping !== undefined ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    if (renderer.shadowMap) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
  }

  // Sky dome (1 draw call)
  const sky = createSkyDome();
  scene.add(sky.mesh);

  // Horizon-matched exponential fog & background color fallback
  const fogColor = new THREE.Color(0xd4e4ed);
  const bgColor = new THREE.Color(0xd4e4ed);
  const fog = new THREE.FogExp2(fogColor.getHex(), 0.00012);
  scene.fog = fog;
  scene.background = bgColor;

  // Primary shadow-casting DirectionalLight (acts as sun by day, moon by night)
  // Balanced near/far span (1225 m) keeps Peavine/campus hillsides cleanly inside the frustum
  // while keeping shadow depth precision tight so bike wheels & feet anchor directly to their shadow.
  const shadowMapSize = isLow ? 1024 : 2048;
  const shadowHalfExtent = isLow ? 78 : 120;
  const shadowLightDist = 520;

  const sun = new THREE.DirectionalLight(0xfff5e3, 2.5);
  sun.name = 'AtmosphereSun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sun.shadow.camera.left = -shadowHalfExtent;
  sun.shadow.camera.right = shadowHalfExtent;
  sun.shadow.camera.top = shadowHalfExtent;
  sun.shadow.camera.bottom = -shadowHalfExtent;
  sun.shadow.camera.near = 25;
  sun.shadow.camera.far = 1250;
  sun.shadow.bias = -0.00006;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  scene.add(sun.target);

  // Sky/ground hemisphere ambient light
  const hemi = new THREE.HemisphereLight(0xb8dafb, 0x99866c, 0.98);
  hemi.name = 'AtmosphereHemi';
  scene.add(hemi);

  // Subtle non-shadow skylight / bounce fill from opposite azimuth (sculpts shaded brick faces)
  const fill = new THREE.DirectionalLight(0x8eb8e6, 0.22);
  fill.name = 'AtmosphereFill';
  fill.castShadow = false;
  scene.add(fill);
  scene.add(fill.target);

  // Weather precipitation particles (0 draw calls when clear, 1 Points draw call in rain/snow)
  const precip = createPrecipParticles(ctx.quality);
  scene.add(precip.points);

  // State tracking
  let timeOverride = null;
  let elapsed = 0;
  let lastMoonIntensity = 0;
  const solar = {
    sunDir: new THREE.Vector3(0, 0.5, 0.866),
    moonDir: new THREE.Vector3(0, -0.5, -0.866),
    elevation: 0.5,
    elevationDeg: 28,
    azimuth: Math.PI,
    isEvening: false,
    hours: 12,
    moonPhase: 0.35,
  };

  function syncSolarNow() {
    const lat = (ctx.world && ctx.world.meta && ctx.world.meta.origin && ctx.world.meta.origin.lat) || RENO_LAT;
    const lon = (ctx.world && ctx.world.meta && ctx.world.meta.origin && ctx.world.meta.origin.lon) || RENO_LON;
    computeSolarPosition(currentDate(), currentHours(), lat, lon, solar);
    const nf = Math.min(1, Math.max(0, (0.06 - solar.sunDir.y) / 0.16));
    updateCharLight(nf, solar.moonDir);
  }

  // Listen to engine timeoverride events if dispatched externally
  function onTimeOverrideEvent(ev) {
    const h = ev && ev.detail ? ev.detail.hours : null;
    if (h === null || h === undefined || Number.isNaN(Number(h))) {
      timeOverride = null;
    } else {
      timeOverride = ((Number(h) % 24) + 24) % 24;
    }
    syncSolarNow();
  }
  if (ctx.events && typeof ctx.events.addEventListener === 'function') {
    ctx.events.addEventListener('timeoverride', onTimeOverrideEvent);
  }

  function currentHours() {
    if (timeOverride !== null) return timeOverride;
    if (typeof ctx.renoHours === 'function') {
      const h = Number(ctx.renoHours());
      if (Number.isFinite(h)) return ((h % 24) + 24) % 24;
    }
    return 12;
  }

  function currentDate() {
    if (typeof ctx.renoNow === 'function') {
      const d = ctx.renoNow();
      if (d instanceof Date && !Number.isNaN(d.getTime())) return d;
    }
    return new Date();
  }

  function buildStateSnapshot(weatherObj) {
    const nightFactor = Math.min(1, Math.max(0, (0.06 - solar.sunDir.y) / 0.16));
    return {
      hours: solar.hours,
      sunDir: solar.sunDir.clone(),
      moonDir: solar.moonDir.clone(),
      isNight: solar.sunDir.y < -0.06,
      nightFactor,
      moonIntensity: lastMoonIntensity,
      moonPhase: solar.moonPhase,
      sunElevationDeg: solar.elevationDeg,
      weather: { ...weatherObj },
    };
  }

  function dispatchWeatherEvent(weatherObj) {
    if (!ctx.events || typeof ctx.events.dispatchEvent !== 'function') return;
    try {
      ctx.events.dispatchEvent(
        new CustomEvent('weather', {
          detail: { state: buildStateSnapshot(weatherObj) },
        }),
      );
    } catch {
      // Ignore if environment lacks CustomEvent
    }
  }

  const weatherCtrl = createWeatherController(
    (w) => {
      dispatchWeatherEvent(w);
    },
    { live: ctx.weatherLive !== false },
  );

  // Evaluate atmosphere colors, lighting, shadows, fog, and particles for a frame
  function update(dt, focus) {
    const safeDt = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    elapsed += safeDt;

    const f = focus && Number.isFinite(focus.x) ? focus : _focusFallback;
    const hours = currentHours();
    const date = currentDate();
    const lat = (ctx.world && ctx.world.meta && ctx.world.meta.origin && ctx.world.meta.origin.lat) || RENO_LAT;
    const lon = (ctx.world && ctx.world.meta && ctx.world.meta.origin && ctx.world.meta.origin.lon) || RENO_LON;
    computeSolarPosition(date, hours, lat, lon, solar);
    const nightFactor = Math.min(1, Math.max(0, (0.06 - solar.sunDir.y) / 0.16));
    updateCharLight(nightFactor, solar.moonDir);

    // Find surrounding keyframes by solar elevation (degrees)
    const elDeg = solar.elevationDeg;
    let k0 = KEYFRAMES[0];
    let k1 = KEYFRAMES[KEYFRAMES.length - 1];
    let kt = 0;

    if (elDeg <= KEYFRAMES[0].el) {
      k0 = k1 = KEYFRAMES[0];
      kt = 0;
    } else if (elDeg >= KEYFRAMES[KEYFRAMES.length - 1].el) {
      k0 = k1 = KEYFRAMES[KEYFRAMES.length - 1];
      kt = 0;
    } else {
      for (let i = 0; i < KEYFRAMES.length - 1; i++) {
        if (elDeg >= KEYFRAMES[i].el && elDeg <= KEYFRAMES[i + 1].el) {
          k0 = KEYFRAMES[i];
          k1 = KEYFRAMES[i + 1];
          const span = Math.max(k1.el - k0.el, 1e-4);
          const raw = (elDeg - k0.el) / span;
          // Smoothstep easing prevents harsh inflection bands across twilight
          kt = raw * raw * (3 - 2 * raw);
          break;
        }
      }
    }

    // Weather properties
    const w = weatherCtrl.getWeather();
    const wMeta = describeWmoCode(w.code);
    const cloud = Math.max(0, Math.min(1, Number(w.cloud) || 0));
    const fogFactor = wMeta.fog;
    const isSnow = wMeta.precip === 'snow';
    const isRain = wMeta.precip === 'rain';
    const isStorm = w.code >= 95;

    // 1. Interpolate base sky colors
    const u = sky.uniforms;
    lerpHex(u.uZenithColor.value, k0.zenith, k1.zenith, kt);
    lerpHex(u.uMidSkyColor.value, k0.midSky, k1.midSky, kt);
    lerpHex(u.uHorizonColor.value, k0.horizon, k1.horizon, kt);
    lerpHex(u.uGroundColor.value, k0.ground, k1.ground, kt);
    lerpHex(u.uSunGlowColor.value, k0.sunGlow, k1.sunGlow, kt);
    lerpHex(u.uAntiSolarColor.value, k0.antiSolar, k1.antiSolar, kt);
    lerpHex(u.uCloudLitColor.value, k0.cloudLit, k1.cloudLit, kt);
    lerpHex(u.uCloudShadeColor.value, k0.cloudShade, k1.cloudShade, kt);

    // Slight evening warmth vs crisp morning coolness around twilight/golden hour
    const twilightWeight = Math.exp(-Math.pow((elDeg - 1.5) / 8.0, 2));
    if (solar.isEvening && twilightWeight > 0.01) {
      _cA.setHex(0xf27d52);
      u.uSunGlowColor.value.lerp(_cA, twilightWeight * 0.22);
      _cA.setHex(0xc97ca8);
      u.uAntiSolarColor.value.lerp(_cA, twilightWeight * 0.25);
    }

    // Apply cloud / rain / snow / fog desaturation to sky & clouds
    const daylightFrac = THREE.MathUtils.smoothstep(elDeg, -10, 10);
    _overcastZenith.setHex(0x1b2436).lerp(_cA.setHex(0x6e7b8a), daylightFrac);
    _overcastHorizon.setHex(0x283347).lerp(_cA.setHex(0xa8b3bf), daylightFrac);
    if (isSnow) {
      _overcastZenith.lerp(_snowTint, 0.35 * daylightFrac);
      _overcastHorizon.lerp(_snowTint, 0.50 * daylightFrac);
    } else if (isStorm) {
      _overcastZenith.lerp(_stormTint, 0.55);
      _overcastHorizon.lerp(_stormTint, 0.45);
    }

    const skyMute = Math.max(cloud * 0.72, fogFactor * 0.85);
    u.uZenithColor.value.lerp(_overcastZenith, skyMute * 0.85);
    u.uMidSkyColor.value.lerp(_overcastZenith, skyMute * 0.78);
    u.uHorizonColor.value.lerp(_overcastHorizon, skyMute * 0.82);
    u.uGroundColor.value.lerp(_overcastHorizon, skyMute * 0.70);
    u.uCloudLitColor.value.lerp(_overcastHorizon, cloud * 0.55);
    u.uCloudShadeColor.value.lerp(_overcastZenith, cloud * 0.50);

    // Update sky shader uniforms
    u.uSunDir.value.copy(solar.sunDir);
    u.uMoonDir.value.copy(solar.moonDir);
    u.uSunGlowStrength.value = lerpNum(k0.sunGlowStr, k1.sunGlowStr, kt) * (1 - cloud * 0.65);
    u.uAlpenglowStrength.value = lerpNum(k0.alpenglowStr, k1.alpenglowStr, kt);
    u.uStarIntensity.value = lerpNum(k0.stars, k1.stars, kt);
    u.uMoonIntensity.value = lerpNum(k0.moonVis, k1.moonVis, kt);
    u.uMoonPhase.value = solar.moonPhase;
    u.uCloudCover.value = cloud;
    u.uFogWash.value = fogFactor;
    u.uTime.value = elapsed;

    // Wind-driven cloud drift
    const windMs = ((w.windKmh ?? 10) / 3.6);
    const driftSpeed = 0.0035 + Math.min(windMs, 20) * 0.00055;
    u.uCloudOffset.value.x += safeDt * driftSpeed;
    u.uCloudOffset.value.y += safeDt * driftSpeed * 0.38;

    // 2. Sync fog, horizon sky & background color seamlessly
    _fogTint.copy(u.uHorizonColor.value);
    if (fogFactor > 0.5) {
      _cA.setHex(0x28364d).lerp(_cB.setHex(0xc9d1da), daylightFrac);
      _fogTint.lerp(_cA, 0.45);
      // Match sky horizon to fog tint so hills melt seamlessly into the mist
      u.uHorizonColor.value.copy(_fogTint);
      u.uGroundColor.value.copy(_fogTint);
    }
    fog.color.copy(_fogTint);
    bgColor.copy(_fogTint);

    // Fog density: crisp clear high-desert Reno air -> moody overcast -> dense rain/snow/fog
    let targetDensity = 0.000082 + cloud * 0.00024;
    if (isRain) targetDensity = Math.max(targetDensity, 0.00072 + wMeta.intensity * 0.00068);
    if (isSnow) targetDensity = Math.max(targetDensity, 0.00125 + wMeta.intensity * 0.00095);
    if (fogFactor >= 0.9) targetDensity = 0.0082;
    fog.density = targetDensity;

    // 3. Directional shadow light (smooth crossfade at horizon between Sun and Moon)
    const baseSunInt = lerpNum(k0.sunInt, k1.sunInt, kt);
    const baseMoonInt = lerpNum(k0.moonInt, k1.moonInt, kt);
    // Lead fix after review: blend sun and moon key lights instead of switching (the hard switch swung shadows
    // ~150 degrees in one frame at dusk/dawn). The moon light also fades with the moon's real elevation.
    const sunD = _cB_dir.copy(solar.sunDir);
    if (sunD.y < 0.12) { sunD.y = 0.12; sunD.normalize(); }
    const moonD = _cC_dir.copy(solar.moonDir);
    const moonUp = 0.35 + 0.65 * Math.min(1, Math.max(0, (solar.moonDir.y + 0.05) / 0.2));
    if (moonD.y < 0.40) { moonD.y = 0.40; moonD.normalize(); }
    const weatherAttenSun = (1 - cloud * 0.68) * (1 - fogFactor * 0.65);
    const sunI = baseSunInt * weatherAttenSun;
    const moonI = baseMoonInt * moonUp * (1 - cloud * 0.55) * (1 - fogFactor * 0.55);
    lastMoonIntensity = Math.min(1, Math.max(0, moonI / 0.88));
    const wMoon = moonI + sunI > 1e-6 ? moonI / (moonI + sunI) : 1;
    _lightDir.copy(sunD).multiplyScalar(1 - wMoon).addScaledVector(moonD, wMoon);
    const blendLen = _lightDir.length();
    if (blendLen < 1e-4) _lightDir.set(0, 1, 0); else _lightDir.multiplyScalar(1 / blendLen);
    lerpHex(sun.color, k0.sunColor, k1.sunColor, kt);
    if (cloud > 0.25) sun.color.lerp(_cA.setHex(0xdbe3ed), cloud * 0.45);
    sun.color.lerp(_cA.setHex(0xb4caf0), wMoon);
    // dim through the crossover, where the blended direction is a compromise of two opposite lights
    sun.intensity = (sunI * (1 - wMoon) + moonI * wMoon) * Math.min(1, 0.35 + blendLen * 0.65);

    // Texel-snapped shadow camera frustum following focus (reads live mapSize after quality changes)
    const refUp = Math.abs(_lightDir.y) > 0.96 ? _altUpRef : _upRef;
    _right.crossVectors(refUp, _lightDir).normalize();
    _up.crossVectors(_lightDir, _right).normalize();

    const activeMapSize = (sun.shadow && sun.shadow.mapSize && sun.shadow.mapSize.x) || shadowMapSize;
    const texelWorld = (shadowHalfExtent * 2) / activeMapSize;
    const projX = Math.round(f.dot(_right) / texelWorld) * texelWorld;
    const projY = Math.round(f.dot(_up) / texelWorld) * texelWorld;
    const projZ = f.dot(_lightDir);

    _snappedFocus
      .set(0, 0, 0)
      .addScaledVector(_right, projX)
      .addScaledVector(_up, projY)
      .addScaledVector(_lightDir, projZ);

    sun.target.position.copy(_snappedFocus);
    sun.position.copy(_snappedFocus).addScaledVector(_lightDir, shadowLightDist);
    sun.target.updateMatrixWorld();

    // 4. Hemisphere & opposite-azimuth sky fill light
    lerpHex(hemi.color, k0.hemiSky, k1.hemiSky, kt);
    lerpHex(hemi.groundColor, k0.hemiGround, k1.hemiGround, kt);
    if (cloud > 0.1) {
      hemi.color.lerp(_overcastHorizon, cloud * 0.55);
      hemi.groundColor.lerp(_overcastZenith, cloud * 0.25);
    }
    const baseHemiInt = lerpNum(k0.hemiInt, k1.hemiInt, kt);
    // Boost ambient slightly under clouds/fog so shadows soften gracefully instead of going muddy
    hemi.intensity = baseHemiInt * (1 + cloud * 0.14 + (isSnow ? 0.12 : 0));

    lerpHex(fill.color, k0.fillColor, k1.fillColor, kt);
    fill.intensity = lerpNum(k0.fillInt, k1.fillInt, kt) * (1 - cloud * 0.45);
    _fillDir.set(-_lightDir.x, Math.max(0.32, _lightDir.y * 0.7), -_lightDir.z).normalize();
    fill.target.position.copy(f);
    fill.position.copy(f).addScaledVector(_fillDir, 80);
    fill.target.updateMatrixWorld();

    // 5. Tone mapping exposure
    if (renderer) {
      const baseExp = lerpNum(k0.exposure, k1.exposure, kt);
      const overcastLift = cloud * 0.08 + (isStorm ? 0.04 : 0);
      renderer.toneMappingExposure = baseExp + overcastLift;
    }

    // 6. Precipitation particles (hidden & 0 draw calls when clear/overcast/fog)
    const pu = precip.uniforms;
    if ((isRain || isSnow) && wMeta.intensity > 0.01) {
      precip.points.visible = true;
      pu.uFocus.value.copy(f);
      pu.uTime.value = elapsed;
      pu.uKind.value = isSnow ? 2.0 : 1.0;
      pu.uIntensity.value = wMeta.intensity;
      const windSpeed = Math.max(1.2, Math.min(windMs, 16));
      pu.uWind.value.set(windSpeed * 0.75, windSpeed * 0.35);
      pu.uPixelRatio.value = renderer ? renderer.getPixelRatio() : 1.0;
      if (isSnow) {
        pu.uColor.value.setHex(0x88a0c2).lerp(_cA.setHex(0xf4f8ff), daylightFrac);
        pu.uOpacity.value = 0.85;
      } else {
        pu.uColor.value.setHex(0x6c84a8).lerp(_cA.setHex(0xd4e2f0), daylightFrac);
        pu.uOpacity.value = 0.58;
      }
    } else {
      precip.points.visible = false;
    }
  }

  // Initialize state immediately so getState() and first render are accurate before update()
  update(0, _focusFallback);
  dispatchWeatherEvent(weatherCtrl.getWeather());

  return {
    sun,
    update,
    setTimeOverride(hours) {
      if (hours === null || hours === undefined || Number.isNaN(Number(hours))) {
        timeOverride = null;
      } else {
        timeOverride = ((Number(hours) % 24) + 24) % 24;
      }
      syncSolarNow();
    },
    setWeatherOverride(w) {
      weatherCtrl.setOverride(w);
    },
    setLiveWeather(reading) {
      weatherCtrl.setLive(reading);
    },
    getState() {
      return buildStateSnapshot(weatherCtrl.getWeather());
    },
    dispose() {
      unregisterCharLightAtmosphere();
      if (ctx.events && typeof ctx.events.removeEventListener === 'function') {
        ctx.events.removeEventListener('timeoverride', onTimeOverrideEvent);
      }
      weatherCtrl.dispose();
      scene.remove(sky.mesh, sun, sun.target, hemi, fill, fill.target, precip.points);
      sky.dispose();
      precip.dispose();
      if (sun.shadow && sun.shadow.map) sun.shadow.map.dispose();
    },
  };
}
