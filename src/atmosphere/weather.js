// Live Open-Meteo weather fetcher (Reno, NV) + GPU-wrapped precipitation particles
// (single THREE.Points draw call for rain streaks & drifting snow).

import * as THREE from 'three';

const OPEN_METEO_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=39.54&longitude=-119.82&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m,is_day&timezone=America%2FLos_Angeles';

const FETCH_TIMEOUT_MS = 4000;
const REFRESH_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Decode WMO weather interpretation code into human label, precipitation type,
 * intensity, fog level, and default cloud fraction (used when overridden without cloud).
 */
export function describeWmoCode(code) {
  const c = Number(code) || 0;
  if (c === 0) return { label: 'Clear', precip: 'none', intensity: 0, fog: 0, defaultCloud: 0.0 };
  if (c === 1) return { label: 'Mainly Clear', precip: 'none', intensity: 0, fog: 0, defaultCloud: 0.22 };
  if (c === 2) return { label: 'Partly Cloudy', precip: 'none', intensity: 0, fog: 0, defaultCloud: 0.50 };
  if (c === 3) return { label: 'Overcast', precip: 'none', intensity: 0, fog: 0.12, defaultCloud: 0.92 };
  if (c === 45 || c === 48) {
    return {
      label: c === 48 ? 'Freezing Fog' : 'Fog',
      precip: 'none',
      intensity: 0,
      fog: 1.0,
      defaultCloud: 0.85,
    };
  }
  if (c >= 51 && c <= 57) {
    const heavy = c === 55 || c === 57 ? 0.55 : c === 53 ? 0.40 : 0.28;
    return { label: 'Drizzle', precip: 'rain', intensity: heavy, fog: 0.28, defaultCloud: 0.88 };
  }
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) {
    let intensity = 0.65;
    let label = 'Rain';
    if (c === 61 || c === 80) { intensity = 0.55; label = 'Light Rain'; }
    else if (c === 65 || c === 67 || c === 82) { intensity = 1.0; label = 'Heavy Rain'; }
    else if (c === 66) { intensity = 0.6; label = 'Freezing Rain'; }
    return { label, precip: 'rain', intensity, fog: 0.35 + intensity * 0.2, defaultCloud: 0.92 };
  }
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) {
    let intensity = 0.65;
    let label = 'Snow';
    if (c === 71 || c === 77 || c === 85) { intensity = 0.55; label = 'Light Snow'; }
    else if (c === 75 || c === 86) { intensity = 1.0; label = 'Heavy Snow'; }
    return { label, precip: 'snow', intensity, fog: 0.42 + intensity * 0.25, defaultCloud: 0.88 };
  }
  if (c >= 95 && c <= 99) {
    return { label: 'Thunderstorm', precip: 'rain', intensity: 1.0, fog: 0.50, defaultCloud: 0.98 };
  }
  return { label: 'Clear', precip: 'none', intensity: 0, fog: 0, defaultCloud: 0.0 };
}

export function createWeatherController(onUpdate, options = {}) {
  const live = options?.live !== false;
  let disposed = false;
  let activeAbort = null;

  let liveData = {
    code: 0,
    label: 'Clear',
    tempC: null,
    windKmh: null,
    cloud: 0,
    source: 'fallback',
  };

  let overrideData = null;

  function getActiveWeather() {
    const src = overrideData || liveData;
    return {
      code: src.code,
      label: src.label,
      tempC: src.tempC,
      windKmh: src.windKmh,
      cloud: src.cloud,
      source: src.source,
    };
  }

  function notify() {
    if (!disposed && onUpdate) onUpdate(getActiveWeather());
  }

  async function fetchLive() {
    if (disposed || typeof fetch !== 'function') return;
    if (activeAbort) {
      try { activeAbort.abort(); } catch { /* ignore */ }
    }
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    activeAbort = ctrl;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;

    try {
      const res = await fetch(OPEN_METEO_URL, {
        signal: ctrl ? ctrl.signal : undefined,
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const cur = json && json.current;
      if (!cur || disposed) return;

      const code = Number.isFinite(Number(cur.weather_code)) ? Number(cur.weather_code) : 0;
      const meta = describeWmoCode(code);
      const rawCloud = Number(cur.cloud_cover);
      const cloud = Number.isFinite(rawCloud)
        ? Math.max(0, Math.min(1, rawCloud / 100))
        : meta.defaultCloud;
      const tempC = Number.isFinite(Number(cur.temperature_2m)) ? Number(cur.temperature_2m) : null;
      const windKmh = Number.isFinite(Number(cur.wind_speed_10m)) ? Number(cur.wind_speed_10m) : null;

      liveData = {
        code,
        label: meta.label,
        tempC,
        windKmh,
        cloud,
        source: 'live',
      };
      if (!overrideData) notify();
    } catch {
      // Offline, timed out, or blocked: stay quietly on fallback / previous live reading
    } finally {
      if (timer) clearTimeout(timer);
      if (activeAbort === ctrl) activeAbort = null;
    }
  }

  function setOverride(w) {
    if (w === null || w === undefined) {
      overrideData = null;
      notify();
      return;
    }
    const code = typeof w === 'number' ? w : Number(w.code ?? 0);
    const meta = describeWmoCode(code);
    const hasCloud = typeof w === 'object' && w.cloud !== undefined && w.cloud !== null;
    const cloudVal = hasCloud
      ? Math.max(0, Math.min(1, Number(w.cloud) > 1 ? Number(w.cloud) / 100 : Number(w.cloud)))
      : meta.defaultCloud;

    overrideData = {
      code,
      label: (typeof w === 'object' && w.label) || meta.label,
      tempC: typeof w === 'object' && w.tempC !== undefined ? w.tempC : liveData.tempC,
      windKmh: typeof w === 'object' && w.windKmh !== undefined ? w.windKmh : (liveData.windKmh ?? 12),
      cloud: cloudVal,
      source: 'override',
    };
    notify();
  }

  function setLive(reading) {
    if (reading === null || reading === undefined || typeof reading !== 'object') {
      return;
    }
    const code = Number.isFinite(Number(reading.code)) ? Number(reading.code) : 0;
    const meta = describeWmoCode(code);
    const hasCloud = reading.cloud !== undefined && reading.cloud !== null;
    const rawCloud = hasCloud ? Number(reading.cloud) : NaN;
    const cloud = Number.isFinite(rawCloud)
      ? Math.max(0, Math.min(1, rawCloud > 1 ? rawCloud / 100 : rawCloud))
      : meta.defaultCloud;
    const tempC =
      reading.tempC !== undefined && reading.tempC !== null && Number.isFinite(Number(reading.tempC))
        ? Number(reading.tempC)
        : null;
    const windKmh =
      reading.windKmh !== undefined && reading.windKmh !== null && Number.isFinite(Number(reading.windKmh))
        ? Number(reading.windKmh)
        : null;

    liveData = {
      code,
      label: meta.label,
      tempC,
      windKmh,
      cloud,
      source: 'server',
    };
    if (!overrideData) notify();
  }

  let intervalId = null;
  if (live) {
    // Kick off async live fetch without ever blocking initial frame
    fetchLive();
    intervalId = setInterval(fetchLive, REFRESH_INTERVAL_MS);
  }

  return {
    getWeather: getActiveWeather,
    setOverride,
    setLive,
    dispose() {
      disposed = true;
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
      if (activeAbort) {
        try { activeAbort.abort(); } catch { /* ignore */ }
      }
    },
  };
}

// ============================================================================
// Single-draw-call GPU-wrapped precipitation system (rain streaks & snowflakes)
// ============================================================================

const PRECIP_VERT = /* glsl */ `
  attribute vec3 aSeed;
  attribute float aPhase;

  uniform vec3 uFocus;
  uniform vec3 uBoxSize;
  uniform float uTime;
  uniform float uKind;      // 1.0 = rain, 2.0 = snow
  uniform float uIntensity; // 0..1
  uniform vec2 uWind;       // m/s in x, z
  uniform float uPixelRatio;

  varying float vAlpha;
  varying float vKind;
  varying float vPhase;

  void main() {
    vKind = uKind;
    vPhase = aPhase;

    // Cull excess particles smoothly by intensity without reallocating buffers
    if (aPhase > uIntensity) {
      vAlpha = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float fallSpeed = uKind > 1.5 ? (1.35 + fract(aPhase * 17.3) * 0.75) : (14.5 + fract(aPhase * 13.7) * 5.0);
    vec2 windDrift = uWind * (uKind > 1.5 ? 0.35 : 0.25);

    // Seamless modular wrapping around uFocus (zero popping while running or biking)
    vec3 vel = vec3(windDrift.x, -fallSpeed, windDrift.y);
    vec3 wrapped = fract(aSeed + (vel * uTime - uFocus) / uBoxSize) - 0.5;
    vec3 worldPos = uFocus + wrapped * uBoxSize;
    worldPos.y += uBoxSize.y * 0.15;

    // Gentle flutter for snowflakes
    if (uKind > 1.5) {
      float swayT = uTime * 1.45 + aPhase * 31.4;
      worldPos.x += sin(swayT) * 0.42;
      worldPos.z += cos(swayT * 0.83 + 1.2) * 0.42;
    }

    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    float dist = max(-mvPos.z, 0.1);

    // Fade near box boundaries & very close to lens
    vec3 boxEdge = (1.0 - smoothstep(0.34, 0.50, abs(wrapped)));
    float nearFade = smoothstep(0.9, 2.6, dist);
    float farFade = (1.0 - smoothstep(uBoxSize.x * 0.24, uBoxSize.x * 0.58, dist));
    vAlpha = boxEdge.x * boxEdge.y * boxEdge.z * nearFade * farFade;

    float baseSize = uKind > 1.5 ? mix(5.8, 10.0, fract(aPhase * 37.1)) : mix(14.0, 21.0, fract(aPhase * 29.3));
    gl_PointSize = clamp((baseSize * uPixelRatio * 14.0) / dist, 1.5, uKind > 1.5 ? 15.0 : 34.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PRECIP_FRAG = /* glsl */ `
  precision mediump float;

  uniform vec3 uColor;
  uniform float uOpacity;

  varying float vAlpha;
  varying float vKind;
  varying float vPhase;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 uv = gl_PointCoord - 0.5;

    float shape = 0.0;
    if (vKind > 1.5) {
      // Soft glowing snowflake
      float r = length(uv) * 2.0;
      shape = (1.0 - smoothstep(0.15, 1.0, r));
      shape *= shape;
    } else {
      // Crisp slightly slanted rain streak
      float sx = abs(uv.x + uv.y * 0.14);
      float sy = abs(uv.y);
      float streakX = exp(-pow(sx * 14.0, 2.0));
      float streakY = (1.0 - smoothstep(0.06, 0.5, sy));
      shape = streakX * streakY;
    }

    float a = shape * vAlpha * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createPrecipParticles(quality = 'high') {
  const count = quality === 'low' ? 1100 : 2600;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  const phases = new Float32Array(count);

  // Deterministic pseudo-random distribution so screenshots are repeatable
  let s = 133791;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    seeds[i * 3] = rand();
    seeds[i * 3 + 1] = rand();
    seeds[i * 3 + 2] = rand();
    phases[i] = i / count; // uniform strata so uIntensity scales count smoothly
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const uniforms = {
    uFocus: { value: new THREE.Vector3() },
    uBoxSize: { value: new THREE.Vector3(38, 22, 38) },
    uTime: { value: 0 },
    uKind: { value: 0 },
    uIntensity: { value: 0 },
    uWind: { value: new THREE.Vector2(2.0, 1.0) },
    uColor: { value: new THREE.Color(0xdbe8f5) },
    uOpacity: { value: 0.65 },
    uPixelRatio: { value: 1.0 },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: PRECIP_VERT,
    fragmentShader: PRECIP_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'WeatherParticles';
  points.frustumCulled = false;
  points.visible = false;
  points.renderOrder = 20;

  return {
    points,
    uniforms,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
