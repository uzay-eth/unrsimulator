// Interactive learn-by-doing tutorial state machine (v1 #8).
// Pure ES module (no DOM or Three.js dependencies) so every step, desktop/mobile control copy,
// broom on/off gating, skip, and non-repeating completion contract is unit-testable in Node.

export const STEP_IDS_BASE = Object.freeze(['walk', 'camera', 'run', 'jump']);
export const STEP_IDS_BROOM = Object.freeze(['broom-mount', 'broom-fly', 'broom-land']);
// PLAY_FIRST visitors (docs/designs/play-first.md): run and jump left out so the broom comes inside the first minute
export const STEP_IDS_COMPACT_BASE = Object.freeze(['walk', 'camera']);

const STEP_META = Object.freeze({
  walk: Object.freeze({
    id: 'walk',
    title: 'Walk around',
    desktopKeys: Object.freeze(['W', 'A', 'S', 'D']),
    desktopHint: 'Hold W, A, S or D to walk',
    mobileControl: 'Left stick',
    mobileHint: 'Drag the left stick to walk',
    mobileTarget: '.joy-base',
  }),
  camera: Object.freeze({
    id: 'camera',
    title: 'Turn the camera',
    desktopKeys: Object.freeze(['Right-drag']),
    desktopHint: 'Hold right mouse button and drag to look around',
    mobileControl: 'Drag screen',
    mobileHint: 'Drag anywhere on the screen to look around',
    mobileTarget: null,
  }),
  run: Object.freeze({
    id: 'run',
    title: 'Run faster',
    desktopKeys: Object.freeze(['Shift']),
    desktopHint: 'Hold Shift while moving',
    mobileControl: 'Run',
    mobileHint: 'Tap Run, then move with the left stick',
    mobileTarget: '.t-run',
  }),
  jump: Object.freeze({
    id: 'jump',
    title: 'Jump',
    desktopKeys: Object.freeze(['Space']),
    desktopHint: 'Press Space to jump',
    mobileControl: 'Jump',
    mobileHint: 'Tap Jump',
    mobileTarget: '.t-jump',
  }),
  'broom-mount': Object.freeze({
    id: 'broom-mount',
    title: 'Get on the broom',
    desktopKeys: Object.freeze(['T']),
    desktopHint: 'Press T to hop on your broom',
    mobileControl: 'Broom',
    mobileHint: 'Tap Broom to hop on',
    mobileTarget: '.t-broom',
  }),
  'broom-fly': Object.freeze({
    id: 'broom-fly',
    title: 'Fly over campus',
    desktopKeys: Object.freeze(['Space', 'W', 'A', 'S', 'D']),
    desktopHint: 'Hold Space to climb and W A S D to steer',
    mobileControl: 'Climb + Left stick',
    mobileHint: 'Hold Climb to rise and steer with the left stick',
    mobileTarget: '.t-climb',
  }),
  'broom-land': Object.freeze({
    id: 'broom-land',
    title: 'Land and get off',
    desktopKeys: Object.freeze(['T']),
    desktopHint: 'Press T to dismount your broom',
    mobileControl: 'Broom',
    mobileHint: 'Tap Broom to get off',
    mobileTarget: '.t-broom',
  }),
});

export function buildTutorialSteps({ broomEnabled = true, compact = false } = {}) {
  const base = compact ? STEP_IDS_COMPACT_BASE : STEP_IDS_BASE;
  const ids = broomEnabled ? [...base, ...STEP_IDS_BROOM] : [...base];
  return ids.map((id) => STEP_META[id]);
}

function angleDelta(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/**
 * Pure deterministic tutorial controller.
 * Call `step(dt, sample)` each frame with live engine state:
 *   sample = { x, y, z, speed, running, grounded, mode, yaw, pitch, agl, lastLookTime }
 * Emits callbacks: `onChange(view)`, `onFinish({ status: 'done'|'skipped', completedSteps })`.
 */
export function createTutorialMachine({
  broomEnabled = true,
  compact = false,
  isMobile = false,
  advanceDelayS = 0.45,
  onChange = null,
  onFinish = null,
} = {}) {
  const steps = buildTutorialSteps({ broomEnabled, compact });
  let idx = 0;
  let finished = false;
  let status = 'active'; // 'active' | 'done' | 'skipped'
  let celebrating = false;
  let celebrateLeft = 0;
  const completedSteps = [];

  // Per-step accumulators
  let prev = null;
  let walkDist = 0;
  let camTurn = 0;
  let startLookTime = null;
  let runDist = 0;
  let runTime = 0;
  let jumpedAir = false;
  let jumpAirTime = 0;
  let flyDist = 0;
  let flyMaxAgl = 0;
  let flyAirTime = 0;

  function resetAccumulators(sample = null) {
    walkDist = 0;
    camTurn = 0;
    startLookTime = sample && Number.isFinite(sample.lastLookTime) ? sample.lastLookTime : null;
    runDist = 0;
    runTime = 0;
    jumpedAir = false;
    jumpAirTime = 0;
    flyDist = 0;
    flyMaxAgl = 0;
    flyAirTime = 0;
  }

  function view() {
    const cur = !finished && idx < steps.length ? steps[idx] : null;
    return {
      active: !finished,
      status,
      isMobile: !!isMobile,
      index: idx,
      total: steps.length,
      step: cur,
      celebrating,
      completedSteps: [...completedSteps],
    };
  }

  function notify() {
    onChange?.(view());
  }

  function completeCurrent(sample) {
    const cur = steps[idx];
    if (!cur || celebrating || finished) return;
    if (!completedSteps.includes(cur.id)) completedSteps.push(cur.id);
    if (advanceDelayS <= 0) {
      advance(sample);
      return;
    }
    celebrating = true;
    celebrateLeft = advanceDelayS;
    notify();
  }

  function advance(sample) {
    celebrating = false;
    celebrateLeft = 0;
    idx++;
    if (idx >= steps.length) {
      finished = true;
      status = 'done';
      notify();
      onFinish?.({ status: 'done', completedSteps: [...completedSteps] });
      return;
    }
    resetAccumulators(sample);
    notify();
  }

  function skip() {
    if (finished) return;
    finished = true;
    celebrating = false;
    status = 'skipped';
    notify();
    onFinish?.({ status: 'skipped', completedSteps: [...completedSteps] });
  }

  function step(dt, sample) {
    if (finished || !sample) return view();
    const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));

    if (!prev) {
      prev = { ...sample };
      startLookTime = Number.isFinite(sample.lastLookTime) ? sample.lastLookTime : null;
      return view();
    }

    if (celebrating) {
      celebrateLeft -= safeDt;
      prev = { ...sample };
      if (celebrateLeft <= 0) advance(sample);
      return view();
    }

    const cur = steps[idx];
    if (!cur) return view();

    const rawMove = Math.hypot((sample.x || 0) - (prev.x || 0), (sample.z || 0) - (prev.z || 0));
    // Ignore instant teleports (> 8 m in a single tick)
    const move = rawMove < 8 ? rawMove : 0;
    const onBroom = sample.mode === 'broom';

    switch (cur.id) {
      case 'walk': {
        if (!onBroom && (sample.speed || 0) > 0.5) walkDist += move;
        if (walkDist >= 2.2) completeCurrent(sample);
        break;
      }
      case 'camera': {
        const dYaw = Number.isFinite(sample.yaw) && Number.isFinite(prev.yaw) ? angleDelta(sample.yaw, prev.yaw) : 0;
        const dPitch = Number.isFinite(sample.pitch) && Number.isFinite(prev.pitch) ? Math.abs(sample.pitch - prev.pitch) : 0;
        const lookActive = (Number.isFinite(sample.lastLookTime) && (startLookTime === null || sample.lastLookTime > startLookTime))
          || Math.abs(sample.camTurn || 0) > 0;
        // Count only deliberate camera drags or Q/E turn, never passive auto-follow behind the player
        if (lookActive) {
          camTurn += dYaw + dPitch * 0.7;
        }
        if (lookActive && camTurn >= 0.25) completeCurrent(sample);
        break;
      }
      case 'run': {
        if (!onBroom && sample.running && (sample.speed || 0) > 4.2) {
          runDist += move;
          runTime += safeDt;
        }
        if (runDist >= 2.6 || runTime >= 0.45) completeCurrent(sample);
        break;
      }
      case 'jump': {
        if (!onBroom) {
          if (!sample.grounded) {
            jumpedAir = true;
            jumpAirTime += safeDt;
          }
          if (jumpedAir && (sample.grounded || jumpAirTime >= 0.14)) completeCurrent(sample);
        }
        break;
      }
      case 'broom-mount': {
        if (onBroom) completeCurrent(sample);
        break;
      }
      case 'broom-fly': {
        if (!onBroom) {
          // If the player got off early before flying, gently step back to broom-mount so they are never stuck.
          idx = Math.max(0, idx - 1);
          resetAccumulators(sample);
          notify();
          break;
        }
        const agl = Number.isFinite(sample.agl) ? sample.agl : 0;
        if (agl > flyMaxAgl) flyMaxAgl = agl;
        if (!sample.grounded || agl > 0.8) {
          flyDist += move;
          flyAirTime += safeDt;
        }
        // Takeoff hovers at ~1.75 m automatically; require genuine climbing (> 4.5 m), steering (>= 8 m), or both.
        if (flyDist >= 8.0 || flyMaxAgl >= 4.5 || (flyMaxAgl >= 3.0 && flyDist >= 4.0)) {
          completeCurrent(sample);
        }
        break;
      }
      case 'broom-land': {
        if (!onBroom) completeCurrent(sample);
        break;
      }
    }

    prev = { ...sample };
    return view();
  }

  return {
    get active() { return !finished; },
    get status() { return status; },
    get steps() { return steps; },
    view,
    step,
    skip,
  };
}
