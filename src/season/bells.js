// Synthesised sleigh bells for Santa's sleigh (docs/designs/santa-sleigh.md, section 10).
// No sound files, no fetch, no browser storage, no globals. AudioContext creation and resume()
// happen only inside trusted user gestures, and sound plays only while the page is visible,
// the context state is 'running', and engine.settings.sound is not false.
import { SANTA_BELLS_R } from '../../shared/season.js';

const JINGLE_PERIOD_S = 1.1;
const LOOKAHEAD_S = 0.02;
const ATTACK_S = 0.006;
const DECAY_MID_S = 0.038;
const RAMP_OUT_S = 0.015;
const PEAK_GAIN = 0.035;

// Three short, bright bell notes (D7, F#7, A7): [frequencyHz, startOffsetSec, durationSec, relativePeak].
// Total span is ~0.265 s, well inside JINGLE_PERIOD_S so consecutive jingles never overlap.
const JINGLE_NOTES = Object.freeze([
  Object.freeze([2349.32, 0.0, 0.11, 1.0]),
  Object.freeze([2959.96, 0.065, 0.11, 0.85]),
  Object.freeze([3520.0, 0.13, 0.125, 0.72]),
]);
const NOTE_COUNT = JINGLE_NOTES.length;

function isDocVisible(doc) {
  if (!doc) return false;
  try {
    return doc.visibilityState === 'visible';
  } catch {
    return false;
  }
}

function safeCurrentTime(ctx) {
  if (!ctx) return 0;
  try {
    const t = ctx.currentTime;
    return Number.isFinite(t) ? t : 0;
  } catch {
    return 0;
  }
}

/**
 * Create the sleigh-bell audio controller.
 * Call update(distanceM) each frame with the 3D distance in metres to the sleigh (Infinity when absent).
 */
export function createBells({
  engine,
  doc = globalThis.document,
  win = globalThis.window,
  AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext,
} = {}) {
  let ctx = null;
  let disposed = false;
  // Require doc.visibilityState === 'visible'; a missing doc or missing visibilityState stays silent.
  let pageHidden = !isDocVisible(doc);
  let nextJingleAt = -Infinity;
  let activeEndAt = -Infinity;
  let hasActive = false;

  // Fixed-size slots for the single currently scheduled jingle (at most one jingle ahead).
  const activeOscs = new Array(NOTE_COUNT).fill(null);
  const activeGains = new Array(NOTE_COUNT).fill(null);

  function clearActiveRefs() {
    for (let i = 0; i < NOTE_COUNT; i++) {
      activeOscs[i] = null;
      activeGains[i] = null;
    }
    hasActive = false;
    activeEndAt = -Infinity;
  }

  // Cancel any scheduled notes and ramp active gains smoothly to silence.
  function silenceNow() {
    nextJingleAt = -Infinity;
    if (!hasActive) {
      activeEndAt = -Infinity;
      return;
    }
    const now = safeCurrentTime(ctx);
    for (let i = 0; i < NOTE_COUNT; i++) {
      const g = activeGains[i];
      const o = activeOscs[i];
      activeGains[i] = null;
      activeOscs[i] = null;
      if (g && g.gain) {
        try {
          if (typeof g.gain.cancelScheduledValues === 'function') {
            g.gain.cancelScheduledValues(now);
          }
          const rawVal = g.gain.value;
          const cur = Number.isFinite(rawVal) && rawVal > 0
            ? (rawVal < PEAK_GAIN ? rawVal : PEAK_GAIN)
            : 0;
          if (typeof g.gain.setValueAtTime === 'function') {
            g.gain.setValueAtTime(cur, now);
          }
          if (typeof g.gain.linearRampToValueAtTime === 'function') {
            g.gain.linearRampToValueAtTime(0, now + RAMP_OUT_S);
          }
        } catch {
          // Ignore errors from closed or stand-in nodes.
        }
      }
      if (o && typeof o.stop === 'function') {
        try {
          o.stop(now + RAMP_OUT_S + 0.005);
        } catch {
          // Ignore already-stopped or closed oscillators.
        }
      }
    }
    hasActive = false;
    activeEndAt = -Infinity;
  }

  // Gesture handler: the sole place AudioContext is constructed or resumed.
  function onGesture(e) {
    if (disposed || !e || e.isTrusted !== true) return;
    if (pageHidden || !isDocVisible(doc)) return;

    if (!ctx) {
      if (typeof AudioCtor !== 'function') return;
      try {
        ctx = new AudioCtor();
      } catch {
        ctx = null;
        return;
      }
    }
    if (!ctx) return;

    try {
      const state = ctx.state;
      if (state !== 'running' && state !== 'closed' && typeof ctx.resume === 'function') {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // Remain silent if resume() throws synchronously.
    }
  }

  function onVisibilityChange(e) {
    if (disposed) return;
    if (!isDocVisible(doc)) {
      // Untrusted events may always hide and silence.
      pageHidden = true;
      silenceNow();
      return;
    }
    // Only a trusted event may un-hide.
    if (e && e.isTrusted === true) {
      pageHidden = false;
    }
  }

  function onPageHide() {
    if (disposed) return;
    pageHidden = true;
    silenceNow();
  }

  function onPageShow(e) {
    if (disposed) return;
    if (!e || e.isTrusted !== true) return;
    if (isDocVisible(doc)) {
      pageHidden = false;
    }
  }

  // Attach listeners safely so malformed stand-ins cannot throw.
  try {
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('pointerdown', onGesture, true);
      win.addEventListener('keydown', onGesture, true);
      win.addEventListener('touchend', onGesture, true);
      win.addEventListener('pagehide', onPageHide);
      win.addEventListener('pageshow', onPageShow);
    }
  } catch {
    // Silent if listeners cannot be registered.
  }
  try {
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }
  } catch {
    // Silent if visibility listener cannot be registered.
  }

  function isMuted() {
    try {
      return engine?.settings?.sound === false;
    } catch {
      return true;
    }
  }

  function scheduleJingle(startAt, peak) {
    let lastStop = startAt;
    try {
      for (let i = 0; i < NOTE_COUNT; i++) {
        const note = JINGLE_NOTES[i];
        const freq = note[0];
        const offset = note[1];
        const dur = note[2];
        const notePeak = peak * note[3];
        const noteStart = startAt + offset;
        const noteEnd = noteStart + dur;
        const stopAt = noteEnd + 0.01;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        if (osc.frequency) osc.frequency.value = freq;

        // Start silent at creation so the gain node never sits at WebAudio's default 1.0 before noteStart.
        gain.gain.value = 0;
        gain.gain.setValueAtTime(0, noteStart);
        gain.gain.linearRampToValueAtTime(notePeak, noteStart + ATTACK_S);
        gain.gain.linearRampToValueAtTime(notePeak * 0.22, noteStart + DECAY_MID_S);
        gain.gain.linearRampToValueAtTime(0, noteEnd);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(noteStart);
        osc.stop(stopAt);

        activeOscs[i] = osc;
        activeGains[i] = gain;
        if (stopAt > lastStop) lastStop = stopAt;
      }
      hasActive = true;
      activeEndAt = lastStop;
      nextJingleAt = startAt + JINGLE_PERIOD_S;
    } catch {
      silenceNow();
    }
  }

  // Per-frame entry point: allocates nothing while silent, out of range, or waiting for the next jingle.
  function update(distanceM) {
    if (disposed) return;

    if (pageHidden || !isDocVisible(doc)) {
      if (hasActive) silenceNow();
      return;
    }

    if (isMuted()) {
      if (hasActive) silenceNow();
      return;
    }

    if (!ctx) return;

    let state;
    try {
      state = ctx.state;
    } catch {
      if (hasActive) silenceNow();
      return;
    }
    if (state !== 'running') {
      if (hasActive) silenceNow();
      return;
    }

    const now = safeCurrentTime(ctx);
    if (hasActive && now >= activeEndAt) {
      clearActiveRefs();
    }

    if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM >= SANTA_BELLS_R) {
      return;
    }

    // Schedule at most one jingle ahead (within LOOKAHEAD_S of the next jingle time).
    if (now + LOOKAHEAD_S + 1e-9 < nextJingleAt) {
      return;
    }

    const d = distanceM < 0 ? 0 : distanceM;
    const falloff = 1 - d / SANTA_BELLS_R;
    const peak = PEAK_GAIN * falloff * falloff;
    if (!(peak > 0)) return;

    const startAt = nextJingleAt > now + LOOKAHEAD_S ? nextJingleAt : now + LOOKAHEAD_S;
    scheduleJingle(startAt, peak);
  }

  function stop() {
    if (disposed) return;
    silenceNow();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    silenceNow();
    try {
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('pointerdown', onGesture, true);
        win.removeEventListener('keydown', onGesture, true);
        win.removeEventListener('touchend', onGesture, true);
        win.removeEventListener('pagehide', onPageHide);
        win.removeEventListener('pageshow', onPageShow);
      }
    } catch {
      // Ignore cleanup errors.
    }
    try {
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
    } catch {
      // Ignore cleanup errors.
    }
    const c = ctx;
    ctx = null;
    if (c && typeof c.close === 'function') {
      try {
        const res = c.close();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore close errors.
      }
    }
  }

  return { update, stop, dispose };
}
