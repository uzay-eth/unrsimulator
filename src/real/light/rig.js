// Light and sky of the `real` look (lane T6). Entry: createRealLight(ctx) returns the object the engine already uses for
// its atmosphere (sun, update, getState, setTimeOverride, setWeatherOverride, setLiveWeather, dispose), plus
//   render(scene, camera)   the frame, through the post chain on high / medium (straight to the screen on low)
//   setLamps([{x,y,z}])     lamp head positions for the night lighting (optional; it finds the world lamps by itself)
//   stats                   what this tier costs
// The game's clock (ctx.renoNow / renoHours, ?time=) and weather (live reading via the presence server, ?weather=) drive it.
import * as THREE from 'three';
import { computeSolarPosition, RENO_LAT, RENO_LON } from '../../atmosphere/solar.js';
import { createWeatherController, createPrecipParticles, describeWmoCode } from '../../atmosphere/weather.js';
import { updateCharLight, registerCharLightAtmosphere, unregisterCharLightAtmosphere } from '../../atmosphere/charLight.js';
import { skyRadianceJS, sunTransmittanceJS, mieFor } from './skymodel.js';
import { createSky } from './sky.js';
import { createCascades, CASCADE_TIERS } from './cascades.js';
import { patchHazeChunks } from './haze.js';
import { createPost, POST_TIERS } from './post.js';
import { createNightLights, NIGHT_TIERS } from './night.js';
import { createGroundAO, GROUND_AO_TIERS } from './groundao.js';

// Scene radiance of a sun of irradiance 1 at the top of the atmosphere. With Khronos Neutral tone mapping and
// exposure 1 a sunlit sandstone wall (albedo ~0.55) lands just under the shoulder of the curve.
export const SUN_SCALE = 6.6;
const D2R = Math.PI / 180;

// white balance of a daylight camera: sunlight at 70 degrees renders as neutral white, so a lower (winter) sun is warm
const WB = (() => {
  const t = sunTransmittanceJS([Math.cos(70 * D2R), Math.sin(70 * D2R), 0], mieFor(0, 0));
  const y = 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
  return [t[0] / y, t[1] / y, t[2] / y];
})();

const LUT_GAIN = (up) => 1.55 + 1.35 * Math.sqrt(Math.max(0, up)); // must match LUT_FS

export function createRealLight(ctx) {
  const { scene, renderer } = ctx;
  const quality = ctx.quality || 'high';
  patchHazeChunks();
  registerCharLightAtmosphere();

  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const sky = createSky(renderer, quality);
  scene.add(sky.dome);
  const cascades = createCascades(scene, quality);
  const sun = cascades.near;
  const post = createPost(renderer, quality);
  const night = createNightLights(ctx, quality);
  const groundAO = ctx.world ? createGroundAO(ctx, quality) : null;
  const precip = createPrecipParticles(quality);
  scene.add(precip.points);

  const fog = new THREE.FogExp2(0xbfd2e6, 4.5e-5);
  scene.fog = fog;
  scene.background = null;

  // a whisper of hemisphere light for materials that do not take the environment map (Lambert/Phong/Toon avatars)
  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x8a7a66, 0.0);
  hemi.name = 'RealHemiForNonPBR';
  scene.add(hemi);

  let timeOverride = null;
  let elapsed = 0;
  let lastMoonIntensity = 0;
  let lastLut = { x: 9, y: 9, z: 9, mie: -1 };
  let envDirty = true, envAge = 0;
  let sunT = [1, 1, 1];
  let horizonRad = [0.3, 0.35, 0.4];
  let skyAvg = [0.2, 0.25, 0.35];
  const solar = {
    sunDir: new THREE.Vector3(0, 0.5, 0.866), moonDir: new THREE.Vector3(0, -0.5, -0.866),
    elevation: 0.5, elevationDeg: 28, azimuth: Math.PI, isEvening: false, hours: 12, moonPhase: 0.35,
  };
  const latLon = () => {
    const o = ctx.world && ctx.world.meta && ctx.world.meta.origin;
    return [(o && o.lat) || RENO_LAT, (o && o.lon) || RENO_LON];
  };
  function currentHours() {
    if (timeOverride !== null) return timeOverride;
    if (typeof ctx.renoHours === 'function') { const h = Number(ctx.renoHours()); if (Number.isFinite(h)) return ((h % 24) + 24) % 24; }
    return 13.5;
  }
  function currentDate() {
    if (typeof ctx.renoNow === 'function') { const d = ctx.renoNow(); if (d instanceof Date && !Number.isNaN(d.getTime())) return d; }
    return new Date();
  }
  const nightFactorOf = () => Math.min(1, Math.max(0, (0.06 - solar.sunDir.y) / 0.16));
  function syncSolar() {
    const [lat, lon] = latLon();
    computeSolarPosition(currentDate(), currentHours(), lat, lon, solar);
    updateCharLight(nightFactorOf(), solar.moonDir);
  }

  function snapshot(w) {
    const nf = nightFactorOf();
    return {
      hours: solar.hours, sunDir: solar.sunDir.clone(), moonDir: solar.moonDir.clone(), isNight: solar.sunDir.y < -0.06,
      nightFactor: nf, moonIntensity: lastMoonIntensity, moonPhase: solar.moonPhase, sunElevationDeg: solar.elevationDeg,
      weather: { ...w }, skin: 'real',
    };
  }
  function dispatchWeather(w) {
    if (!ctx.events || typeof ctx.events.dispatchEvent !== 'function') return;
    try { ctx.events.dispatchEvent(new CustomEvent('weather', { detail: { state: snapshot(w) } })); } catch { /* no CustomEvent */ }
  }
  const weatherCtrl = createWeatherController((w) => { envDirty = true; dispatchWeather(w); }, { live: ctx.weatherLive !== false });
  function onTimeOverride(ev) {
    const h = ev && ev.detail ? ev.detail.hours : null;
    timeOverride = h === null || h === undefined || Number.isNaN(Number(h)) ? null : ((Number(h) % 24) + 24) % 24;
    syncSolar();
  }
  ctx.events?.addEventListener?.('timeoverride', onTimeOverride);

  let curQuality = quality;
  function onQuality(e) {
    const q = e?.detail?.quality || ctx.quality;
    if (!q || q === curQuality) { cascades.applyTier(q || curQuality); return; }
    curQuality = q;
    cascades.applyTier(q);
    post.setTier(q);
    night.setTier(q);
    groundAO?.setTier(q);
  }
  ctx.events?.addEventListener?.('quality', onQuality);

  const _c = new THREE.Color();
  const _dir = new THREE.Vector3();
  const _fallback = new THREE.Vector3();
  const _v = new THREE.Vector3();
  const _hz = new THREE.Vector3();
  const cloudDrift = { x: 0.37, y: 0.61 };

  function refreshLUT(mie) {
    const L = solar.sunDir;
    sky.renderLUT(L, mie);
    lastLut = { x: L.x, y: L.y, z: L.z, mie };
    const Ls = [L.x, L.y, L.z];
    sunT = sunTransmittanceJS(Ls, mie);
    // horizon (fog) colour: mean over azimuth at 1.5 degrees up; and a mean sky radiance for the clouds
    const h = [0, 0, 0], a = [0, 0, 0];
    const el = 1.5 * D2R;
    for (let i = 0; i < 8; i++) {
      const az = (i / 8) * Math.PI * 2;
      const r = skyRadianceJS([Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)], Ls, mie);
      // the haze between us and a far ridge is a horizontal path of air: bluer than the sky right at the horizon, so
      // take the mean of 1.5 and 10 degrees up
      const e1 = 10 * D2R;
      const r1 = skyRadianceJS([Math.cos(az) * Math.cos(e1), Math.sin(e1), Math.sin(az) * Math.cos(e1)], Ls, mie);
      for (let k = 0; k < 3; k++) h[k] += (r[k] * LUT_GAIN(Math.sin(el)) + r1[k] * LUT_GAIN(Math.sin(e1))) / 16;
      const e2 = 35 * D2R;
      const r2 = skyRadianceJS([Math.cos(az) * Math.cos(e2), Math.sin(e2), Math.sin(az) * Math.cos(e2)], Ls, mie);
      for (let k = 0; k < 3; k++) a[k] += r2[k] * LUT_GAIN(Math.sin(e2)) / 8;
    }
    horizonRad = h; skyAvg = a;
    envDirty = true;
  }

  function update(dt, focus) {
    const sdt = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    elapsed += sdt; envAge += sdt;
    const f = focus && Number.isFinite(focus.x) ? focus : _fallback;
    const [lat, lon] = latLon();
    computeSolarPosition(currentDate(), currentHours(), lat, lon, solar);
    const nf = nightFactorOf();
    updateCharLight(nf, solar.moonDir);

    const w = weatherCtrl.getWeather();
    const wm = describeWmoCode(w.code);
    const cloud = Math.max(0, Math.min(1, Number(w.cloud) || 0));
    const fogW = wm.fog || 0;
    const isSnow = wm.precip === 'snow', isRain = wm.precip === 'rain', isStorm = w.code >= 95;
    const mie = mieFor(cloud, fogW);

    const L = solar.sunDir;
    const moved = Math.abs(L.x - lastLut.x) + Math.abs(L.y - lastLut.y) + Math.abs(L.z - lastLut.z);
    if (moved > 0.0025 || Math.abs(mie - lastLut.mie) > 1e-8) refreshLUT(mie);

    // direct sun at the ground, white balanced, dimmed by the cloud deck (statistically: a partly cloudy sky still
    // leaves the sun out most of the time; overcast blocks it)
    const overcast = THREE.MathUtils.smoothstep(cloud, 0.55, 0.95);
    const sunBlock = Math.min(0.94, overcast * 0.92 + fogW * 0.6 + (isRain || isSnow ? 0.2 : 0));
    const sunR = sunT[0] / WB[0] * SUN_SCALE, sunG = sunT[1] / WB[1] * SUN_SCALE, sunB = sunT[2] / WB[2] * SUN_SCALE;

    // ---- sky uniforms ----
    const u = sky.uniforms;
    u.uSunDir.value.copy(L);
    u.uMoonDir.value.copy(solar.moonDir);
    u.uSkyScale.value = SUN_SCALE;
    u.uSunColor.value.set(sunR, sunG, sunB);
    const sinEl = Math.max(0, L.y);
    // cloud base radiance: sky light + sunlight diffused through the deck
    const diffuseThrough = (0.10 + 0.25 * (1 - overcast)) * sinEl / Math.PI;
    u.uAmbient.value.set(
      SUN_SCALE * skyAvg[0] + sunR * diffuseThrough,
      SUN_SCALE * skyAvg[1] + sunG * diffuseThrough,
      SUN_SCALE * skyAvg[2] + sunB * diffuseThrough,
    );
    u.uCloudCover.value = cloud;
    u.uCirrus.value = 0.42 * (1 - fogW);
    const windMs = (w.windKmh ?? 10) / 3.6;
    const drift = 0.0012 + Math.min(windMs, 20) * 0.00018;
    u.uCloudOffset.value.x += sdt * drift;
    u.uCloudOffset.value.y += sdt * drift * 0.37;
    u.uTime.value = elapsed;
    const starVis = THREE.MathUtils.smoothstep(nf, 0.35, 0.95) * (1 - cloud * 0.9) * (1 - fogW);
    u.uStars.value = starVis;
    u.uMoonPhase.value = solar.moonPhase;
    const phaseLight = Math.sin(Math.PI * Math.min(1, Math.max(0, solar.moonPhase))); // 0 new, 1 full
    const moonUp = THREE.MathUtils.smoothstep(solar.moonDir.y, -0.03, 0.2);
    const moonVis = (0.25 + 0.75 * phaseLight) * moonUp;
    u.uMoonColor.value.set(0.55, 0.6, 0.7).multiplyScalar(0.35 * nf * (1 - cloud * 0.8) + 0.02);
    // the dark sky: deep blue, a touch lifted by the moon; Reno's sodium/LED glow on the horizon (the city is right there)
    const nightBase = 0.013 + 0.024 * moonVis;
    u.uNightSky.value.set(nightBase * 0.55, nightBase * 0.75, nightBase * 1.45).multiplyScalar(nf * (1 - 0.5 * cloud));
    u.uCityGlow.value.set(0.075, 0.05, 0.035).multiplyScalar(nf * (1 + 1.5 * cloud));

    // ---- haze ----
    const daylight = THREE.MathUtils.smoothstep(solar.elevationDeg, -8, 8);
    _c.setRGB(SUN_SCALE * horizonRad[0], SUN_SCALE * horizonRad[1], SUN_SCALE * horizonRad[2]);
    _c.r += u.uNightSky.value.x * 1.1 + u.uCityGlow.value.x * 0.6;
    _c.g += u.uNightSky.value.y * 1.1 + u.uCityGlow.value.y * 0.6;
    _c.b += u.uNightSky.value.z * 1.1 + u.uCityGlow.value.z * 0.6;
    // overcast / rain / snow / fog: the haze turns to the grey of the cloud deck
    const greyAmt = Math.min(1, overcast * 0.85 + fogW * 0.9);
    const amb = u.uAmbient.value;
    const grey = (amb.x + amb.y + amb.z) / 3 * (isSnow ? 1.05 : isStorm ? 0.55 : 0.85);
    const greyCol = _v.set(grey * 0.96, grey * 0.99, grey * 1.04);
    if (nf > 0.5) greyCol.set(_c.r * 0.9 + 0.02, _c.g * 0.9 + 0.018, _c.b * 0.9 + 0.016);
    _c.r += (greyCol.x - _c.r) * greyAmt; _c.g += (greyCol.y - _c.g) * greyAmt; _c.b += (greyCol.z - _c.b) * greyAmt;
    fog.color.copy(_c);
    u.uHazeColor.value.set(_c.r, _c.g, _c.b);
    // the ground seen by the image-based light: campus albedo lit by sun and sky
    const skyIrr = Math.PI * (SUN_SCALE * (skyAvg[0] + skyAvg[1] + skyAvg[2]) / 3);
    const gb = (sunI0) => [0.24, 0.21, 0.17].map((a, k) => a * (sunI0[k] * sinEl * (1 - sunBlock) + skyIrr) / Math.PI);
    const g3 = gb([sunR, sunG, sunB]);
    u.uGroundBounce.value.set(g3[0], g3[1], g3[2]);
    u.uHazeAmt.value = Math.min(1, fogW * 0.9 + (isRain ? 0.25 : 0) + (isSnow ? 0.3 : 0));
    let dens = 6.0e-5 + cloud * 3.0e-5; // ~60 km visibility: the far campus softens, the Sierra goes blue
    if (isRain) dens = Math.max(dens, 3.5e-4 + wm.intensity * 4e-4);
    if (isSnow) dens = Math.max(dens, 6e-4 + wm.intensity * 7e-4);
    if (fogW >= 0.9) dens = 4.5e-3;
    fog.density = dens;

    // ---- key light: sun by day, moon by night, crossfaded through twilight ----
    const sunI = (1 - sunBlock) * THREE.MathUtils.smoothstep(solar.elevationDeg, -1.0, 2.0);
    const moonI = nf * moonVis * (1 - cloud * 0.6) * (1 - fogW * 0.6);
    lastMoonIntensity = Math.min(1, moonI);
    const sunLum = 0.2126 * sunR + 0.7152 * sunG + 0.0722 * sunB;
    const moonLight = 0.95; // scene units: a readable full-moon key, not physical (physical is 1/400000 of the sun)
    const wMoon = moonI * moonLight / Math.max(1e-6, moonI * moonLight + sunI * sunLum);
    const sd = _dir.copy(L);
    if (sd.y < 0.08) { sd.y = 0.08; sd.normalize(); }
    const md = _hz.copy(solar.moonDir);
    if (md.y < 0.35) { md.y = 0.35; md.normalize(); }
    const kd = sd.multiplyScalar(1 - wMoon).addScaledVector(md, wMoon);
    const klen = kd.length();
    if (klen < 1e-4) kd.set(0, 1, 0); else kd.multiplyScalar(1 / klen);
    const kSun = sunI * (1 - wMoon) * Math.min(1, 0.4 + 0.6 * klen);
    sun.color.setRGB(sunR, sunG, sunB).multiplyScalar(kSun / Math.max(sunLum, 1e-6));
    const moonCol = _v.set(0.62, 0.74, 1.0).multiplyScalar(moonI * moonLight * wMoon);
    sun.color.r += moonCol.x; sun.color.g += moonCol.y; sun.color.b += moonCol.z;
    sun.intensity = sunLum; // color carries the rest; intensity keeps getState() style numbers sensible
    // moving cloud shadows on the ground for broken cloud (overcast is handled by sunBlock: no direct sun at all)
    const shadowCover = cloud > 0.08 && overcast < 0.9 ? cloud : 0;
    cloudDrift.x += sdt * windMs * 0.5 / 380 / 64; cloudDrift.y += sdt * windMs * 0.2 / 380 / 64;
    cascades.setClouds(cloudDrift.x, cloudDrift.y, shadowCover);
    // the far cascade carries no light; the near one is the light
    cascades.update(kd, f, ctx.camera);

    // ---- image-based light ----
    const envEvery = quality === 'low' ? 4 : 1;
    if (envDirty || (cloud > 0.04 && envAge > envEvery)) {
      scene.environment = sky.renderEnv();
      envDirty = false; envAge = 0;
    }
    // overcast decks are brighter underneath than the clear-sky LUT says; the env already contains the cloud deck.
    scene.environmentIntensity = 1.6;
    // night: the sky env is near black; lift it with a moonlit/citylit floor so faces and walls read
    hemi.color.setRGB(0.55, 0.65, 0.95);
    hemi.groundColor.setRGB(0.45, 0.38, 0.3);
    hemi.intensity = nf * (0.30 + 0.2 * moonVis) * (1 - 0.25 * cloud) + 0.02;

    // ---- exposure: a camera that adapts, but not fully (dusk should look like dusk) ----
    const dayExp = 1.12 + 0.25 * (1 - THREE.MathUtils.smoothstep(solar.elevationDeg, 4, 25)) + overcast * 0.35 + (isStorm ? 0.15 : 0);
    const nightExp = 4.1;
    renderer.toneMappingExposure = dayExp + (nightExp - dayExp) * THREE.MathUtils.smoothstep(nf, 0.0, 1.0) * (1 - daylight * 0.5);

    // ---- lamps ----
    const lampOn = THREE.MathUtils.smoothstep(nf, 0.12, 0.55);
    const cam = ctx.camera ? ctx.camera.position : f;
    night.update(elapsed, lampOn, cam);
    groundAO?.update(cam.x, cam.z, daylight);

    // ---- precipitation ----
    const pu = precip.uniforms;
    if ((isRain || isSnow) && wm.intensity > 0.01) {
      precip.points.visible = true;
      pu.uFocus.value.copy(f);
      pu.uTime.value = elapsed;
      pu.uKind.value = isSnow ? 2.0 : 1.0;
      pu.uIntensity.value = wm.intensity;
      const ws = Math.max(1.2, Math.min(windMs, 16));
      pu.uWind.value.set(ws * 0.75, ws * 0.35);
      pu.uPixelRatio.value = renderer.getPixelRatio();
      if (isSnow) { pu.uColor.value.setHex(0x88a0c2).lerp(_c.setHex(0xf4f8ff), daylight); pu.uOpacity.value = 0.85; }
      else { pu.uColor.value.setHex(0x6c84a8).lerp(_c.setHex(0xd4e2f0), daylight); pu.uOpacity.value = 0.5; }
    } else precip.points.visible = false;
  }

  // the frame: post chain when the tier has one
  let renderFn = null;
  // render(scene, camera) or render(renderer, scene, camera) (the engine's hook, docs/real/CONTRACT.md)
  function render(a, b, c) {
    const scn = a && a.isWebGLRenderer ? b : a;
    const camera = a && a.isWebGLRenderer ? c : b;
    const orig = renderFn || renderer.render;
    if (post.enabled) post.render(scn, camera, orig);
    else orig.call(renderer, scn, camera);
  }
  // if the engine has no render hook, wrap renderer.render for the main scene only (the `real` skin only)
  function installRenderWrap() {
    if (renderFn) return;
    renderFn = renderer.render;
    renderer.render = function wrapped(scn, camera) {
      if (scn === scene && renderer.getRenderTarget() === null && camera && camera.isPerspectiveCamera && post.enabled) {
        post.render(scn, camera, renderFn);
      } else renderFn.call(renderer, scn, camera);
    };
  }

  // tooling: ?t6ao=0 turns the screen-space AO off, ?t6ao=debug shows it alone
  try { const v = new URLSearchParams(location.search).get('t6ao'); if (v === '0') post.setAO(false); else if (v === 'debug') post.setAO('debug'); } catch { /* no location */ }
    // photo mode (src/photo) and any other direct renderer.render(scene, camera) of the main view get the same frame
  installRenderWrap();
  syncSolar();
  update(0, _fallback);
  dispatchWeather(weatherCtrl.getWeather());

  const stats = {
    quality,
    cascades: CASCADE_TIERS[quality],
    post: POST_TIERS[quality],
    night: NIGHT_TIERS[quality],
    groundAO: GROUND_AO_TIERS[quality],
    envMap: quality === 'low' ? '128x64 equirect -> PMREM, every 4 s with clouds' : '256x128 equirect -> PMREM, every 1 s with clouds',
    bytesDownloaded: 0,
  };
  if (typeof window !== 'undefined') window.__realLight = { stats, solar, get exposure() { return renderer.toneMappingExposure; } };

  return {
    sun,
    update,
    render,
    installRenderWrap,
    setLamps: (list) => night.setLamps(list),
    setAO: (on) => post.setAO(on),
    stats,
    parts: { sky, cascades, post, night, groundAO, hemi }, // for tools (cost breakdown), not for game code
    setTimeOverride(h) {
      timeOverride = h === null || h === undefined || Number.isNaN(Number(h)) ? null : ((Number(h) % 24) + 24) % 24;
      syncSolar();
    },
    setWeatherOverride(w) { weatherCtrl.setOverride(w); envDirty = true; },
    setLiveWeather(r) { weatherCtrl.setLive(r); envDirty = true; },
    getState() { return snapshot(weatherCtrl.getWeather()); },
    dispose() {
      unregisterCharLightAtmosphere();
      ctx.events?.removeEventListener?.('timeoverride', onTimeOverride);
      ctx.events?.removeEventListener?.('quality', onQuality);
      if (renderFn) { renderer.render = renderFn; renderFn = null; }
      weatherCtrl.dispose();
      scene.remove(sky.dome, hemi, precip.points);
      sky.dispose(); cascades.dispose(); groundAO?.dispose(); post.dispose(); night.dispose(); precip.dispose();
      if (scene.fog === fog) scene.fog = null;
      scene.environment = null;
    },
  };
}
