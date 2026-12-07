// Direction C ("Sierra Timber & Stone") atmosphere wrapper around Milestone 2's
// full atmosphere system. Preserves real Reno solar/lunar geometry, live weather,
// rain/snow particles, smooth dusk/night shadow crossfade, and exposure while
// grading daylight, dusk, night, and rain so Sierra timber/stone, avatars, horses,
// bikes, and NPCs all sit naturally in one cohesive lighting world.

import * as THREE from 'three';
import { createAtmosphere } from '../../atmosphere/index.js';
import { describeWmoCode } from '../../atmosphere/weather.js';
import { REALM_WET } from './materials.js';

const _warmSun = new THREE.Color(0xffdfa6);
const _warmHorizon = new THREE.Color(0xe8cfa4);
const _warmHemiGround = new THREE.Color(0x9e815b);
const _duskHorizon = new THREE.Color(0xeb844c);
const _duskZenith = new THREE.Color(0x142554);
const _nightZenith = new THREE.Color(0x07122a);
const _nightHemiSky = new THREE.Color(0x6382b8);
const _nightHemiGround = new THREE.Color(0x4a3d30);

export function createRealmAtmosphereP2(ctx) {
  const base = createAtmosphere(ctx);

  // Locate lights & sky mesh added by createAtmosphere so we can grade gently without duplicating draw calls
  const sun = base.sun;
  let hemi = null;
  let fill = null;
  let skyMesh = null;
  for (const child of ctx.scene.children) {
    if (child.name === 'AtmosphereHemi') hemi = child;
    else if (child.name === 'AtmosphereFill') fill = child;
    else if (child.isMesh && child.material?.uniforms?.uHorizonColor) skyMesh = child;
  }

  let wetCur = 0;

  function applySierraGrade(dt) {
    const st = base.getState();
    const el = st.sunElevationDeg ?? 24;
    const w = st.weather || { code: 0, cloud: 0 };
    const meta = describeWmoCode(w.code);
    const cloud = Math.max(0, Math.min(1, Number(w.cloud) || 0));
    const isRain = meta.precip === 'rain';
    const isSnow = meta.precip === 'snow';
    const clear = Math.max(0, 1 - cloud * 0.85 - meta.fog * 0.85);

    // Smooth rain wetness uniform for damp stone, timber, slate, and flagstones
    const wetTarget = isRain ? Math.min(1, 0.45 + (meta.intensity || 0.5) * 0.55) : 0;
    wetCur = dt > 0 ? wetCur + (wetTarget - wetCur) * Math.min(1, dt * 3.5) : wetTarget;
    REALM_WET.value = wetCur;

    // Weight curves across solar elevation: daylight (> +5 deg), dusk (-7..+7 deg), deep night (< -8 deg)
    const dayW = THREE.MathUtils.smoothstep(el, 4, 20) * clear;
    const duskW = Math.exp(-Math.pow((el + 1.5) / 6.5, 2)) * (1 - cloud * 0.55);
    const nightW = THREE.MathUtils.smoothstep(-el, 6, 15);

    // 1. Subtle golden Sierra daylight warmth (keeps students, adventurers & horses natural, never orange-washed)
    if (sun && dayW > 0.01) {
      sun.color.lerp(_warmSun, dayW * 0.34);
      sun.intensity *= 1.0 + dayW * 0.04;
    }
    if (hemi) {
      if (dayW > 0.01) {
        hemi.groundColor.lerp(_warmHemiGround, dayW * 0.32);
        hemi.intensity *= 1.0 + dayW * 0.09;
      } else if (isRain) {
        hemi.intensity *= 1.14;
      }
      if (nightW > 0.01) {
        // Keep moonlit night sculpted & readable for avatars/horses while lamp pools & windows glow richly
        hemi.color.lerp(_nightHemiSky, nightW * 0.25);
        hemi.groundColor.lerp(_nightHemiGround, nightW * 0.30);
        hemi.intensity *= 1.0 + nightW * 0.08;
      }
    }
    if (fill && dayW > 0.01) {
      fill.intensity *= 1.0 + dayW * 0.42;
    }

    // 2. Sky & horizon fog cohesion with Direction C Sierra Timber & Stone palette
    const u = skyMesh?.material?.uniforms;
    if (u) {
      if (dayW > 0.01) {
        u.uHorizonColor.value.lerp(_warmHorizon, dayW * 0.32);
        u.uSunGlowStrength.value = Math.max(u.uSunGlowStrength.value, 0.52 * dayW);
      }
      if (duskW > 0.01) {
        u.uZenithColor.value.lerp(_duskZenith, duskW * 0.22);
        u.uHorizonColor.value.lerp(_duskHorizon, duskW * 0.28);
        u.uAlpenglowStrength.value = Math.min(1.0, u.uAlpenglowStrength.value + duskW * 0.14);
      }
      if (nightW > 0.01 && !isRain && !isSnow) {
        u.uZenithColor.value.lerp(_nightZenith, nightW * 0.25);
      }
      if (ctx.scene.fog && meta.fog < 0.5) {
        ctx.scene.fog.color.copy(u.uHorizonColor.value);
        if (ctx.scene.background?.isColor) ctx.scene.background.copy(u.uHorizonColor.value);
        // Gentle Sierra golden atmospheric depth in clear daylight; preserve M2 rain/fog density cleanly
        if (!isRain && !isSnow) {
          ctx.scene.fog.density = Math.max(ctx.scene.fog.density, 0.00016 + duskW * 0.00022);
        }
      }
    }

    // Slight exposure poise for richer shadow contrast in daylight & warm dusk glow
    if (ctx.renderer) {
      ctx.renderer.toneMappingExposure += dayW * 0.02 + duskW * 0.03;
    }
  }

  applySierraGrade(0);

  return {
    sun: base.sun,
    update(dt, focus) {
      base.update(dt, focus);
      applySierraGrade(dt);
    },
    setTimeOverride(h) {
      base.setTimeOverride(h);
      applySierraGrade(0);
    },
    setWeatherOverride(w) {
      base.setWeatherOverride(w);
      applySierraGrade(0);
    },
    setLiveWeather(reading) {
      base.setLiveWeather?.(reading);
      applySierraGrade(0);
    },
    getState() {
      return base.getState();
    },
    dispose() {
      REALM_WET.value = 0;
      base.dispose();
    },
  };
}
