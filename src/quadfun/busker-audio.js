// Spatial ambient busker music for Juno on the Quad (docs/designs/quad-attractions.md §3.4).
// 100% WebAudio synthesized acoustic folk guitar fingerpicking loop (G major, 108 BPM):
// - Zero audio files fetched.
// - AudioContext created/resumed ONLY inside trusted user gestures (pointerdown/keydown/touchend).
// - Audible ONLY near the busker (full within 4 m, smooth quadratic falloff to silence at 16 m).
// - Respects global MMO sound pref (unr.mmo.prefs.v1), engine.settings.sound, and persisted busker
//   mute/volume preference (unr.quadfun.audio.v1, safely falling back to in-memory on storage errors).
// - Immediately silences on visibilitychange (hidden), pagehide, mute, leaving range, or dispose().

export const BUSKER_AUDIO_PREF_KEY = 'unr.quadfun.audio.v1';
export const MMO_PREFS_KEY = 'unr.mmo.prefs.v1';
export const DEFAULT_BUSKER_VOLUME = 0.7;

const BPM = 108;
const STEP_S = 60 / BPM / 2; // eighth-note step (~0.2778 s)
const LOOKAHEAD_S = 0.04;
const ATTACK_S = 0.008;
const RAMP_OUT_S = 0.025;
const BASE_PEAK_GAIN = 0.052;

// 8-bar (64 eighth-note steps) warm campus folk fingerpicking progression:
// G -> D -> Em -> C -> G -> D -> C -> G
// Each entry: [bassHz | 0, pluckHz | 0, chimeHz | 0]
const N = Object.freeze({
  G2: 98.00, A2: 110.00, B2: 123.47, C3: 130.81, D3: 146.83, E3: 164.81,
  G3: 196.00, A3: 220.00, B3: 246.94, C4: 261.63, D4: 293.66, E4: 329.63,
  Fs4: 369.99, G4: 392.00, A4: 440.00, B4: 493.88, D5: 587.33,
});

function bar(bass, a, b, c, d, top = 0) {
  return [
    [bass, a, top],
    [0, b, 0],
    [0, c, 0],
    [0, d, 0],
    [bass, b, 0],
    [0, c, 0],
    [0, d, top ? top * 0.5 : 0],
    [0, b, 0],
  ];
}

const PATTERN = Object.freeze([
  ...bar(N.G2, N.G3, N.B3, N.D4, N.G4, N.B4),
  ...bar(N.D3, N.A3, N.D4, N.Fs4, N.A4, 0),
  ...bar(N.E3, N.G3, N.B3, N.E4, N.G4, N.B4),
  ...bar(N.C3, N.G3, N.C4, N.E4, N.G4, 0),
  ...bar(N.G2, N.G3, N.B3, N.D4, N.G4, N.D5),
  ...bar(N.D3, N.A3, N.D4, N.Fs4, N.A4, 0),
  ...bar(N.C3, N.G3, N.C4, N.E4, N.G4, N.B4),
  ...bar(N.G2, N.G3, N.B3, N.D4, N.G4, 0),
]);

const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_BUSKER_VOLUME);

function safeStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function readJson(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(key);
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(storage, key, val) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}

function isDocVisible(doc) {
  if (!doc) return false;
  try { return doc.visibilityState === 'visible'; } catch { return false; }
}

function safeCurrentTime(ctx) {
  if (!ctx) return 0;
  try { const t = ctx.currentTime; return Number.isFinite(t) ? t : 0; } catch { return 0; }
}

/**
 * Pure spatial distance gain in [0, 1]: full inside fullM (4 m), smooth quadratic rolloff to 0 at maxM (16 m).
 */
export function buskerDistanceGain(distanceM, { fullM = 4, maxM = 16 } = {}) {
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM >= maxM) return 0;
  if (distanceM <= fullM) return 1;
  const t = 1 - (distanceM - fullM) / Math.max(1e-6, maxM - fullM);
  return t * t;
}

/**
 * Create Juno's spatial busker audio controller.
 * -> { update(distanceM), stop(), dispose(), isMuted(), setMuted(on), getVolume(), setVolume(v), onChange(fn) }
 */
export function createBuskerAudio({
  engine = null,
  doc = globalThis.document,
  win = globalThis.window,
  storage = undefined,
  fullM = 4,
  maxM = 16,
  AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
} = {}) {
  const store = safeStorage(storage);
  const saved = readJson(store, BUSKER_AUDIO_PREF_KEY);
  let localMuted = saved?.muted === true;
  let localVolume = clamp01(typeof saved?.volume === 'number' ? saved.volume : DEFAULT_BUSKER_VOLUME);
  let ctx = null;
  let masterGain = null;
  let disposed = false;
  let pageHidden = !isDocVisible(doc);
  let stepIndex = 0;
  let nextStepAt = -Infinity;
  let lastDistGain = 0;
  const activeNodes = []; // { osc, gain, endAt }
  const listeners = new Set();

  function emitChange() {
    for (const fn of listeners) {
      try { fn({ muted: isMuted(), localMuted, volume: localVolume }); } catch { /* ignore */ }
    }
  }

  function persist() {
    writeJson(store, BUSKER_AUDIO_PREF_KEY, { muted: localMuted, volume: localVolume });
  }

  let mmoMutedCache = null;
  let mmoMutedAt = -Infinity;
  function mmoSoundMuted(cached = false) {
    const t = Date.now();
    if (cached && mmoMutedCache !== null && t - mmoMutedAt < 500) return mmoMutedCache;
    const mmo = readJson(store, MMO_PREFS_KEY);
    mmoMutedCache = mmo?.sound === false;
    mmoMutedAt = t;
    return mmoMutedCache;
  }

  function engineMuted() {
    try {
      if (engine?.settings?.sound === false) return true;
      if (engine?.settings?.muted === true) return true;
      return false;
    } catch {
      return true;
    }
  }

  function engineVolume() {
    try {
      const v = engine?.settings?.volume;
      return typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : 1;
    } catch {
      return 1;
    }
  }

  function isMuted(cached = false) {
    return localMuted || engineMuted() || mmoSoundMuted(cached) || localVolume <= 0.001;
  }

  function pruneFinished(now) {
    for (let i = activeNodes.length - 1; i >= 0; i--) {
      if (activeNodes[i].endAt <= now) activeNodes.splice(i, 1);
    }
  }

  function silenceNow() {
    nextStepAt = -Infinity;
    const now = safeCurrentTime(ctx);
    if (masterGain && masterGain.gain) {
      try {
        masterGain.gain.cancelScheduledValues?.(now);
        const cur = Number.isFinite(masterGain.gain.value) ? Math.max(0, Math.min(1, masterGain.gain.value)) : 0;
        masterGain.gain.setValueAtTime?.(cur, now);
        masterGain.gain.linearRampToValueAtTime?.(0, now + RAMP_OUT_S);
      } catch { /* ignore */ }
    }
    for (let i = 0; i < activeNodes.length; i++) {
      const { osc, gain } = activeNodes[i];
      if (gain?.gain) {
        try {
          gain.gain.cancelScheduledValues?.(now);
          const cur = Number.isFinite(gain.gain.value) ? Math.max(0, Math.min(BASE_PEAK_GAIN, gain.gain.value)) : 0;
          gain.gain.setValueAtTime?.(cur, now);
          gain.gain.linearRampToValueAtTime?.(0, now + RAMP_OUT_S);
        } catch { /* ignore */ }
      }
      if (osc && typeof osc.stop === 'function') {
        try { osc.stop(now + RAMP_OUT_S + 0.005); } catch { /* ignore */ }
      }
    }
    activeNodes.length = 0;
  }

  // Sole place AudioContext is constructed or resumed: trusted user gesture only.
  function onGesture(e) {
    if (disposed || !e || e.isTrusted !== true) return;
    if (pageHidden || !isDocVisible(doc)) return;
    if (!ctx) {
      if (typeof AudioCtor !== 'function') return;
      try {
        ctx = new AudioCtor();
        masterGain = ctx.createGain();
        masterGain.gain.value = 0;
        masterGain.connect(ctx.destination);
      } catch {
        ctx = null;
        masterGain = null;
        return;
      }
    }
    if (!ctx) return;
    try {
      if (ctx.state !== 'running' && ctx.state !== 'closed' && typeof ctx.resume === 'function') {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch { /* stay silent */ }
  }

  function onVisibilityChange(e) {
    if (disposed) return;
    if (!isDocVisible(doc)) {
      pageHidden = true;
      silenceNow();
      return;
    }
    if (e && e.isTrusted === true) pageHidden = false;
  }

  function onPageHide() {
    if (disposed) return;
    pageHidden = true;
    silenceNow();
  }

  function onPageShow(e) {
    if (disposed || !e || e.isTrusted !== true) return;
    if (isDocVisible(doc)) pageHidden = false;
  }

  try {
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('pointerdown', onGesture, true);
      win.addEventListener('keydown', onGesture, true);
      win.addEventListener('touchend', onGesture, true);
      win.addEventListener('pagehide', onPageHide);
      win.addEventListener('pageshow', onPageShow);
    }
  } catch { /* ignore */ }
  try {
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }
  } catch { /* ignore */ }

  function pluck(freq, startAt, dur, relPeak, type = 'triangle') {
    if (!ctx || !masterGain || !(freq > 0)) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    if (osc.frequency) osc.frequency.value = freq;
    const peak = BASE_PEAK_GAIN * relPeak;
    const stopAt = startAt + dur + 0.015;
    gain.gain.value = 0;
    gain.gain.setValueAtTime?.(0, startAt);
    gain.gain.linearRampToValueAtTime?.(peak, startAt + ATTACK_S);
    gain.gain.linearRampToValueAtTime?.(peak * 0.34, startAt + dur * 0.42);
    gain.gain.linearRampToValueAtTime?.(0, startAt + dur);
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(startAt);
    osc.stop(stopAt);
    activeNodes.push({ osc, gain, endAt: stopAt });
  }

  function scheduleStep(startAt) {
    const [bass, melody, chime] = PATTERN[stepIndex % PATTERN.length];
    stepIndex = (stepIndex + 1) % PATTERN.length;
    try {
      if (bass) pluck(bass, startAt, STEP_S * 1.9, 0.72, 'sine');
      if (melody) pluck(melody, startAt, STEP_S * 1.45, 0.9, 'triangle');
      if (chime) pluck(chime, startAt + 0.012, STEP_S * 1.2, 0.32, 'sine');
      nextStepAt = startAt + STEP_S;
    } catch {
      silenceNow();
    }
  }

  function update(distanceM) {
    if (disposed) return;
    if (pageHidden || !isDocVisible(doc)) {
      if (activeNodes.length || lastDistGain > 0) { lastDistGain = 0; silenceNow(); }
      return;
    }
    if (isMuted(true)) {
      if (activeNodes.length || lastDistGain > 0) { lastDistGain = 0; silenceNow(); }
      return;
    }
    const distGain = buskerDistanceGain(distanceM, { fullM, maxM });
    if (!(distGain > 0)) {
      if (activeNodes.length || lastDistGain > 0) { lastDistGain = 0; silenceNow(); }
      return;
    }
    if (!ctx || !masterGain) return;
    let state;
    try { state = ctx.state; } catch { silenceNow(); return; }
    if (state !== 'running') {
      if (activeNodes.length) silenceNow();
      return;
    }

    const now = safeCurrentTime(ctx);
    pruneFinished(now);
    const targetMaster = distGain * localVolume * engineVolume();
    lastDistGain = targetMaster;
    try {
      masterGain.gain.setTargetAtTime?.(targetMaster, now, 0.05) ?? (masterGain.gain.value = targetMaster);
    } catch { /* ignore */ }

    if (now + LOOKAHEAD_S + 1e-9 < nextStepAt) return;
    const startAt = nextStepAt > now + LOOKAHEAD_S ? nextStepAt : now + LOOKAHEAD_S;
    scheduleStep(startAt);
  }

  function setMuted(on) {
    const next = !!on;
    if (localMuted === next) return;
    localMuted = next;
    persist();
    if (localMuted) silenceNow();
    emitChange();
  }

  function setVolume(v) {
    const next = clamp01(Number(v));
    if (Math.abs(next - localVolume) < 0.005) return;
    localVolume = next;
    if (localVolume > 0.01 && localMuted) localMuted = false;
    persist();
    if (localVolume <= 0.001) silenceNow();
    emitChange();
  }

  function stop() {
    if (disposed) return;
    lastDistGain = 0;
    silenceNow();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    lastDistGain = 0;
    silenceNow();
    listeners.clear();
    try {
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('pointerdown', onGesture, true);
        win.removeEventListener('keydown', onGesture, true);
        win.removeEventListener('touchend', onGesture, true);
        win.removeEventListener('pagehide', onPageHide);
        win.removeEventListener('pageshow', onPageShow);
      }
    } catch { /* ignore */ }
    try {
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
    } catch { /* ignore */ }
    const c = ctx;
    ctx = null;
    masterGain = null;
    if (c && typeof c.close === 'function') {
      try {
        const res = c.close();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch { /* ignore */ }
    }
  }

  return {
    update,
    stop,
    dispose,
    isMuted,
    isLocallyMuted: () => localMuted,
    setMuted,
    getVolume: () => localVolume,
    setVolume,
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
