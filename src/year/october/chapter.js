// Chapter three (October, "The N") for src/year: Church Fine Arts -> N trailhead -> hillside N on Peavine Peak.
// Facts: docs/year/october/FACTS.md. Preview text: docs/year/october/TEXT-NEW.md (preview only, not approved).
//
// Three ordered stops (docs/designs/first-year.md section 3, chapter 3):
//   0 cfa       Church Fine Arts (footprint r5295041, box grown by 8 m)
//   1 trailhead The N trailhead at Moraine Way (-1138, -1496; arrival circle 10 m / outside 22 m)
//   2 n         Paint the N from the trailhead launch zone (-1138, -1496; circle 18 m / outside 30 m),
//               representing the authentic hillside N (-2262.64, -1813.78, outside the walkable world box)
//               via the climb and real 12-patch Paint the N interaction (src/paintn/game.js, server/paintn/rules.js).
//
// Integrates with live multiplayer Paint the N (window.__paintn.state) when enabled, and works fully offline
// via one cached local/net paint state per engine (zero listener accumulation across resumes/restarts).
import { createChapter, resolveChapter } from '../chapter/index.js';
import { bbox, groundSpot, makeMeasure } from '../chapter/geometry.js';
import { createMarker } from '../chapter/marker.js';
import { GRID_W, GRID_H, PATCHES, GOAL, COAT, TRAILHEAD } from '../../../server/paintn/rules.js';
import { createPaintState } from '../../paintn/state.js';
import { openGame } from '../../paintn/game.js';
import { createOctoberPayoff, HILLSIDE_N_FALLBACK, LETTER_DIMS } from './payoff.js';

export { TRAILHEAD };
export const HILLSIDE_N = HILLSIDE_N_FALLBACK;

const CLIMB_S = 3.5;
const MIN_CONTRIBUTION_CELLS = 8; // genuine brush stroke on the letter; opening/closing alone cannot pass
/**
 * Checked on 2026-12-03 (docs/year/october/FACTS.md, rows N1, N1b, N2). Preview only, not approved.
 */
export const nFact = 'Students built the hillside N on Peavine Peak in 1913 by placing and whitewashing thousands of rocks, '
  + 'and first-year students were required to take part. Students still refresh it.';

/**
 * Every chapter preview line for October, keyed like docs/designs/first-year-TEXT.md.
 * PREVIEW ONLY (not approved): chapter.test.mjs verifies this matches docs/year/october/TEXT-NEW.md word for word.
 */
export const previewText = Object.freeze({
  'ch3.kicker': 'October · 3 of 10',
  'ch3.title': 'The N',
  'ch3.brush.keys': 'You can also paint with the arrow keys.',
  'ch3.body': 'Homecoming brings campus together in October. Stop by Church Fine Arts, follow the path to the N trailhead, and climb up to put fresh white paint on the hillside N.',
  'ch3.t1': 'Find Church Fine Arts',
  'ch3.t2': 'Reach the N trailhead',
  'ch3.t3': 'Paint the N with whoever is on the hill',
  'ch3.say.cfa': 'Church Fine Arts opened in 1962 and houses music, art, dance and theatre. UNR chose this building for the finish of its 2026 Homecoming parade.',
  'ch3.say.trail': 'The white block N overlooks campus from Peavine Peak. Step into the trailhead to climb up and paint.',
  'ch3.say.n': nFact,
  'ch3.done': "That's October.",
});

/** The line for `id` with its {placeholders} filled. Unknown id throws; missing values stay visible. */
export function fillPreview(id, vars = {}) {
  const s = previewText[id];
  if (s === undefined) throw new Error(`october text: no line "${id}"`);
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

export const octoberData = Object.freeze({
  id: 'october',
  chapter: 3,
  month: 'October',
  mon: 'Oct',
  title: 'The N',
  facts: 'docs/year/october/FACTS.md',
  text: 'docs/year/october/TEXT-NEW.md',
  ticks: Object.freeze([
    Object.freeze({
      id: 'cfa',
      kind: 'arrival',
      place: 'Church Fine Arts',
      ref: 'r5295041',
      label: 'Church Fine Arts',
      building: 'Church Fine Arts',
      line: 'ch3.t1',
      say: 'ch3.say.cfa',
      rule: Object.freeze({ type: 'box', grow: 8 }),
      source: 'C1, C2, H2',
    }),
    Object.freeze({
      id: 'trailhead',
      kind: 'arrival',
      place: 'Trail to the N',
      ref: null,
      label: 'The N trailhead',
      building: null,
      line: 'ch3.t2',
      say: 'ch3.say.trail',
      x: TRAILHEAD.x,
      z: TRAILHEAD.z,
      rule: Object.freeze({ type: 'circle', inside: 10, outside: 22 }),
      source: 'N1, T1',
    }),
    Object.freeze({
      id: 'n',
      kind: 'paint',
      place: 'The N',
      ref: 'n6263140784',
      label: 'The N',
      building: null,
      line: 'ch3.t3',
      say: 'ch3.say.n',
      x: TRAILHEAD.x,
      z: TRAILHEAD.z,
      hillside: HILLSIDE_N,
      rule: Object.freeze({ type: 'circle', inside: 18, outside: 30 }),
      source: 'N1, N1b, N2, T1',
    }),
  ]),
  done: 'ch3.done',
});

const findPlace = (world, name) => world.places.find((p) => p.name === name) || null;

/** The three stops for October from world.json. Throws if Church Fine Arts is missing. */
export function octoberTargets(world) {
  const [tc, tt, tn] = octoberData.ticks;
  const p = findPlace(world, tc.place);
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const cfa = p?.ref ? byId.get(p.ref) : null;
  if (!cfa) throw new Error(`october: no building for place "${tc.place}"`);
  if (cfa.id !== tc.ref) throw new Error(`october: Church Fine Arts is ${cfa.id}, expected ${tc.ref}`);
  const box = bbox(cfa.fp);
  const spot = groundSpot(world, tc.place);
  const backdropN = (world.meta?.backdrop || []).find((b) => b.kind === 'hillside-letter') || tn.hillside;
  const hillside = Object.freeze({ x: backdropN.x, z: backdropN.z });

  return [
    {
      id: tc.id,
      kind: tc.kind,
      x: spot.x,
      z: spot.z,
      top: null,
      ref: cfa.id,
      label: tc.label,
      building: tc.building,
      line: tc.line,
      say: tc.say,
      measure: makeMeasure(tc.rule, { box }),
    },
    {
      id: tt.id,
      kind: tt.kind,
      x: tt.x,
      z: tt.z,
      top: null,
      ref: null,
      label: tt.label,
      building: null,
      line: tt.line,
      say: tt.say,
      measure: makeMeasure(tt.rule, { point: { x: tt.x, z: tt.z } }),
    },
    {
      id: tn.id,
      kind: tn.kind,
      x: tn.x,
      z: tn.z,
      top: null,
      ref: backdropN.ref || tn.ref,
      label: tn.label,
      building: null,
      line: tn.line,
      say: tn.say,
      hillside,
      measure: makeMeasure(tn.rule, { point: { x: tn.x, z: tn.z } }),
    },
  ];
}

/** Everything chapter three needs from world.json, without three.js or the DOM. Hall, college and door are August's. */
export function resolveOctober(world, state, blocked) {
  const { hall, college, door } = resolveChapter(world, state, blocked);
  return { hall, college, door, targets: octoberTargets(world) };
}

/** The three checklist lines for October, in tick order. */
export function octoberChecklist() {
  return [fillPreview('ch3.t1'), fillPreview('ch3.t2'), fillPreview('ch3.t3')];
}

// Cache one fallback Paint the N state per engine so repeated resumes/restarts never accumulate net.on() listeners.
const fallbackPaintStateByEngine = new WeakMap();

function resolvePaintState(engine, opts = {}) {
  if (opts.paintState) return opts.paintState;
  const live = globalThis.window?.__paintn?.state;
  if (live) return live;
  let cached = fallbackPaintStateByEngine.get(engine);
  if (!cached) {
    // Device-local fallback when standalone PAINT_N is off: never subscribes to engine.net or sends /paintn/* requests.
    cached = createPaintState(null, { pageOrigin: null });
    fallbackPaintStateByEngine.set(engine, cached);
  }
  return cached;
}

/**
 * The October chapter adapter, matching August & September's createChapter shape plus async paint() and faceN().
 * @param engine the game Engine: ctx, scene, camera, player, follow, collision, net
 * @param state  the year state { hall, college, ticks, ... }
 * @param opts   optional overrides for tests ({ paintState, openGame, skipClimb })
 */
export function createOctoberChapter(engine, state, opts = {}) {
  const world = engine.ctx?.world || engine.world;
  const THREE = engine.ctx?.THREE;
  // August's adapter supplies the live collision-checked hall door and validates hall/college.
  const base = createChapter(engine, state);
  const door = { x: base.door.x, z: base.door.z, heading: base.door.heading };
  const hall = { ...base.hall };
  const college = { ...base.college };
  base.dispose();

  const targets = octoberTargets(world);
  let paintState = resolvePaintState(engine, opts);
  const openPaintGame = opts.openGame || openGame;
  let marker = null;
  let payoff = null;
  let disposed = false;
  let painting = false;
  let framed = false;
  let framedPortrait = null;
  let lastGains = null;
  let lastStroke = null;

  // Completion-card Peavine overlook state (active ONLY during the bottom completion-card moment;
  // immediately released on card dismiss, walking, orbit/rotation, zoom, modal/menu, reset, or dispose).
  let overlookFixed = null;
  let overlookCleanups = [];
  let overlookSawCard = false;
  let overlookReleased = false;
  let overlookStartLookTime = null;
  let overlookStartPos = null;
  let overlookFollowYaw = null;
  let overlookFollowPitch = null;

  const OVERLOOK_RELEASE_KEYS = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'KeyQ', 'KeyE', 'Space', 'KeyB', 'KeyR', 'KeyF', 'KeyM', 'KeyH', 'KeyI', 'Escape',
  ]);
  const OVERLOOK_MODAL_SEL = '.ui-hud.has-modal, .yr-has-modal, .fullmap:not([hidden]), .modal:not([hidden]), .yr-list:not([hidden])';

  // Active paint session handles for clean cancellation on dispose()
  let activeClimb = null;
  let activeGame = null;
  let paintKeyHandler = null;
  let cancelSession = null;

  const at = (ticks) => (Number.isInteger(ticks) && ticks >= 0 && ticks < targets.length ? targets[ticks] : null);

  function ensurePayoff() {
    if (disposed || payoff || !THREE || !(engine.scene || engine.ctx?.scene) || typeof engine.ctx?.heightAt !== 'function') {
      return payoff;
    }
    payoff = createOctoberPayoff(engine, { hillside: targets[2].hillside, trailhead: TRAILHEAD });
    payoff.setPatches(paintState.patches, lastGains, lastStroke);
    return payoff;
  }

  function syncPaint() {
    if (disposed) return;
    payoff?.setPatches(paintState.patches, lastGains, lastStroke);
    const live = globalThis.window?.__paintn;
    if (live?.state === paintState) live.hill?.setPatches?.(paintState.patches);
  }
  let unsubPaint = paintState.on?.(syncPaint);
  function useSharedCoat() {
    const shared = globalThis.window?.__paintn?.state;
    if (disposed || opts.paintState || !shared || shared === paintState) return;
    unsubPaint?.();
    paintState = shared;
    lastGains = null;
    lastStroke = null;
    unsubPaint = shared.on?.(syncPaint);
    payoff?.hideSharedHill();
    syncPaint();
  }
  engine.paintNReady?.then(useSharedCoat);

  function queryEl(sel) {
    const el = typeof document !== 'undefined' ? document.querySelector?.(sel) : null;
    return el && typeof el === 'object' ? el : null;
  }

  function releaseOverlook() {
    const active = overlookFixed;
    overlookFixed = null;
    overlookSawCard = false;
    overlookStartLookTime = null;
    overlookStartPos = null;
    overlookFollowYaw = null;
    overlookFollowPitch = null;
    for (const fn of overlookCleanups.splice(0)) {
      try { fn(); } catch { /* already torn down */ }
    }
    if (active && engine.follow && engine.follow.fixed === active) {
      engine.follow.fixed = null;
      engine.follow.inited = false;
    }
    overlookReleased = true;
  }

  function engageOverlook(pose, doneWrap) {
    if (overlookFixed) releaseOverlook();
    overlookReleased = false;
    const fixed = { pos: pose.pos.clone(), look: pose.look.clone() };
    overlookFixed = fixed;
    engine.follow.fixed = fixed;
    if (engine.camera?.position && typeof engine.camera.lookAt === 'function') {
      engine.camera.position.copy(fixed.pos);
      engine.camera.lookAt(fixed.look);
      engine.camera.updateMatrixWorld?.();
    }
    overlookSawCard = Boolean(doneWrap && !doneWrap.hidden);
    overlookStartLookTime = Number.isFinite(engine.input?.lastLookTime) ? engine.input.lastLookTime : null;
    overlookStartPos = Number.isFinite(engine.player?.x) && Number.isFinite(engine.player?.z)
      ? { x: engine.player.x, z: engine.player.z }
      : null;
    overlookFollowYaw = engine.follow.yaw;
    overlookFollowPitch = engine.follow.pitch;

    // Arm interactive release listeners after the current event finishes dispatching so a synchronous
    // trigger click (e.g. optional group-off "View the hillside N") never self-dismisses the overlook.
    let armed = false;
    queueMicrotask(() => { armed = true; });

    const inDoneCard = (target) => Boolean(target && typeof target.closest === 'function' && target.closest('.yr-done-card'));
    const isTyping = () => {
      const a = typeof document !== 'undefined' ? document.activeElement : null;
      return Boolean(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable));
    };

    if (doneWrap) {
      if (typeof MutationObserver === 'function') {
        try {
          const obs = new MutationObserver(() => {
            if (overlookFixed && doneWrap.hidden) releaseOverlook();
          });
          obs.observe(doneWrap, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
          overlookCleanups.push(() => obs.disconnect());
        } catch { /* non-Node stub DOM in tests */ }
      }
      if (typeof doneWrap.addEventListener === 'function') {
        const onCardClick = (e) => {
          if (!overlookFixed) return;
          const btn = e.target?.closest?.('button');
          if (btn) {
            queueMicrotask(() => {
              if (overlookFixed && doneWrap.hidden) releaseOverlook();
            });
          }
        };
        doneWrap.addEventListener('click', onCardClick);
        overlookCleanups.push(() => doneWrap.removeEventListener?.('click', onCardClick));
      }
    }

    if (typeof addEventListener === 'function') {
      const onKey = (e) => {
        if (!overlookFixed || isTyping()) return;
        if (e.code === 'Space' && inDoneCard(e.target)) return;
        if (OVERLOOK_RELEASE_KEYS.has(e.code) || e.key === 'Escape') releaseOverlook();
      };
      let dragPtr = null;
      const onPtrDown = (e) => {
        if (!overlookFixed || !armed) return;
        if (inDoneCard(e.target)) return;
        if (e.target?.closest?.('button, a, [role="button"], .joy-zone, .touch-btns')) {
          releaseOverlook();
          return;
        }
        dragPtr = { id: e.pointerId, x: e.clientX, y: e.clientY };
      };
      const onPtrMove = (e) => {
        if (!overlookFixed || !dragPtr || e.pointerId !== dragPtr.id) return;
        if (Math.hypot((e.clientX ?? 0) - dragPtr.x, (e.clientY ?? 0) - dragPtr.y) >= 5) {
          dragPtr = null;
          releaseOverlook();
        }
      };
      const onPtrEnd = (e) => {
        if (dragPtr && e.pointerId === dragPtr.id) dragPtr = null;
      };
      const onWheel = (e) => {
        if (!overlookFixed || !armed || inDoneCard(e.target)) return;
        releaseOverlook();
      };
      const wheelOpts = { capture: true, passive: true };
      addEventListener('keydown', onKey, true);
      addEventListener('pointerdown', onPtrDown, true);
      addEventListener('pointermove', onPtrMove, true);
      addEventListener('pointerup', onPtrEnd, true);
      addEventListener('pointercancel', onPtrEnd, true);
      addEventListener('wheel', onWheel, wheelOpts);
      overlookCleanups.push(() => {
        removeEventListener('keydown', onKey, true);
        removeEventListener('pointerdown', onPtrDown, true);
        removeEventListener('pointermove', onPtrMove, true);
        removeEventListener('pointerup', onPtrEnd, true);
        removeEventListener('pointercancel', onPtrEnd, true);
        removeEventListener('wheel', onWheel, wheelOpts);
      });
    }

    if (typeof engine.events?.addEventListener === 'function') {
      const onEngineEvent = () => { if (overlookFixed) releaseOverlook(); };
      engine.events.addEventListener('teleport', onEngineEvent);
      engine.events.addEventListener('modechange', onEngineEvent);
      overlookCleanups.push(() => {
        engine.events.removeEventListener?.('teleport', onEngineEvent);
        engine.events.removeEventListener?.('modechange', onEngineEvent);
      });
    }
  }

  function pollOverlookRelease(ticks) {
    if (!overlookFixed) return;
    if (ticks < targets.length || engine.playing === false) {
      releaseOverlook();
      return;
    }
    if (engine.follow?.fixed !== overlookFixed) {
      // Another system already released or replaced fixed camera; tear down our listeners cleanly.
      overlookFixed = null;
      overlookSawCard = false;
      overlookReleased = true;
      for (const fn of overlookCleanups.splice(0)) {
        try { fn(); } catch { /* already torn down */ }
      }
      return;
    }
    const doneWrap = queryEl('.yr-done-wrap');
    if (doneWrap && !doneWrap.hidden) overlookSawCard = true;
    else if (overlookSawCard) {
      releaseOverlook();
      return;
    }
    if (queryEl(OVERLOOK_MODAL_SEL)) {
      releaseOverlook();
      return;
    }
    const inp = engine.input;
    if (inp) {
      if (inp.keys && typeof inp.keys.has === 'function') {
        for (const k of OVERLOOK_RELEASE_KEYS) {
          if (inp.keys.has(k)) { releaseOverlook(); return; }
        }
      }
      if (inp.joy && Math.hypot(inp.joy.x || 0, inp.joy.y || 0) > 0.05) { releaseOverlook(); return; }
      if (overlookStartLookTime !== null && Number.isFinite(inp.lastLookTime) && inp.lastLookTime !== overlookStartLookTime) {
        releaseOverlook();
        return;
      }
      if ((Number.isFinite(inp.zoom) && Math.abs(inp.zoom) > 0)
        || inp.jumpQueued || inp.bikeQueued || inp.horseQueued || inp.clickQueued || inp.talkQueued) {
        releaseOverlook();
        return;
      }
    }
    if (overlookStartPos && engine.player
      && Math.hypot((engine.player.x ?? overlookStartPos.x) - overlookStartPos.x, (engine.player.z ?? overlookStartPos.z) - overlookStartPos.z) > 0.25) {
      releaseOverlook();
      return;
    }
    if ((overlookFollowYaw !== null && engine.follow.yaw !== overlookFollowYaw)
      || (overlookFollowPitch !== null && engine.follow.pitch !== overlookFollowPitch)) {
      releaseOverlook();
    }
  }

  // Frame the freshly painted hillside N on Peavine Peak above the bottom completion card.
  // Aims the follow camera from the trailhead AND holds a natural close Peavine overlook while
  // the completion card is open, releasing immediately on dismiss, movement, orbit, or any action.
  function faceN() {
    if (disposed || !engine.follow) return;
    if (engine.follow.fixed && engine.follow.fixed !== overlookFixed) return;
    ensurePayoff();
    const nPos = payoff?.letterCentre || targets[2].hillside;
    const px = Number.isFinite(engine.player?.x) ? engine.player.x : TRAILHEAD.x;
    const pz = Number.isFinite(engine.player?.z) ? engine.player.z : TRAILHEAD.z;
    const portrait = (engine.camera?.aspect ?? 1) < 1;
    const baseYaw = Math.atan2(-(nPos.z - pz), nPos.x - px);
    const yaw = baseYaw + (portrait ? 0.01 : 0.055);
    engine.follow.yaw = yaw;
    engine.follow.pitch = portrait ? 0.025 : 0.02;
    if (engine.player) engine.player.heading = yaw;
    framed = true;
    framedPortrait = portrait;

    const doneWrap = queryEl('.yr-done-wrap');
    const cardHidden = Boolean(doneWrap && doneWrap.hidden);
    if (payoff?.overlookPose && !overlookReleased && !cardHidden && !painting) {
      const pose = payoff.overlookPose(portrait);
      if (overlookFixed && engine.follow.fixed === overlookFixed) {
        overlookFixed.pos.copy(pose.pos);
        overlookFixed.look.copy(pose.look);
        if (engine.camera?.position && typeof engine.camera.lookAt === 'function') {
          engine.camera.position.copy(overlookFixed.pos);
          engine.camera.lookAt(overlookFixed.look);
          engine.camera.updateMatrixWorld?.();
        }
        overlookFollowYaw = engine.follow.yaw;
        overlookFollowPitch = engine.follow.pitch;
      } else {
        engageOverlook(pose, doneWrap);
      }
    }
  }

  // Run the trailhead climb + authentic 12-patch Paint the N interaction.
  // Resolves true ONLY after a genuine brush paint contribution on the N AND full UI/HUD/camera restoration.
  // Resolves false on cancel, zero contribution, re-entrant call, error, or dispose().
  function paint(callOpts = {}) {
    if (disposed || painting || engine.follow?.fixed || globalThis.window?.__paintn?.busy) {
      return Promise.resolve(false);
    }
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
      return Promise.resolve(false);
    }

    ensurePayoff();
    painting = true;
    marker?.hide();

    const hiddenHud = [];
    const hideHud = (on) => {
      if (on) {
        for (const id of ['ui', 'labels', 'net-overlay']) {
          const e = document.getElementById?.(id);
          if (e && e.style && e.style.visibility !== 'hidden') {
            hiddenHud.push([e, e.style.visibility]);
            e.style.visibility = 'hidden';
          }
        }
      } else {
        for (const [e, v] of hiddenHud.splice(0)) e.style.visibility = v;
      }
    };

    const climbUi = document.createElement('div');
    climbUi.className = 'paintn-ui';
    const climbBar = document.createElement('div');
    climbBar.className = 'paintn-climb';
    const climbLabel = document.createElement('span');
    climbLabel.textContent = 'Climbing to the N\u2026';
    const skipBtn = document.createElement('button');
    skipBtn.className = 'paintn-btn';
    skipBtn.type = 'button';
    skipBtn.textContent = 'Skip';
    climbBar.append(climbLabel, skipBtn);
    climbUi.append(climbBar);

    let paintWithArrows = null;
    let settling = false;
    let sessionFixed = null;
    const onKeyDown = (e) => {
      if (!painting) return;
      e.stopImmediatePropagation?.();
      if (e.key === 'Tab') {
        const panel = activeGame?.root ?? climbUi;
        const controls = Array.from(panel.querySelectorAll?.('button') || []).filter(b => !b.disabled && b.getClientRects().length);
        if (controls.length) {
          e.preventDefault();
          const index = controls.indexOf(document.activeElement);
          const next = index < 0 ? (e.shiftKey ? controls.length - 1 : 0) : (index + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
          controls[next].focus();
        }
      } else if (activeGame?.phase === 'play' && paintWithArrows?.(e.key)) {
        e.preventDefault();
      } else if (e.key === 'Escape' && !settling) {
        if (activeClimb) activeClimb.skip = true;
        else if (!activeGame) cancelSession?.();
        else if (activeGame.phase !== 'play') activeGame.close();
      }
    };

    let finished = false;
    let contributed = false;
    let climbRaf = 0;

    return new Promise((resolve) => {
      const done = (result) => {
        if (finished) return;
        finished = true;
        cancelSession = null;
        if (climbRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(climbRaf);
        climbRaf = 0;
        activeClimb = null;
        activeGame = null;
        paintKeyHandler = null;
        try { climbUi.remove(); } catch { /* already gone */ }
        engine.input?.keys?.clear?.();
        if (sessionFixed && engine.follow?.fixed === sessionFixed) {
          engine.follow.fixed = null;
          engine.follow.inited = false;
        }
        hideHud(false);
        painting = false;
        payoff?.setPatches(paintState.patches, lastGains, lastStroke);
        resolve(Boolean(result));
      };

      cancelSession = () => {
        const g = activeGame;
        activeGame = null;
        if (activeClimb) {
          activeClimb.cancelled = true;
          activeClimb.finish?.();
        }
        done(false);
        try { g?.close?.(); } catch { /* already closed */ }
      };

      const startSession = async () => {
        paintKeyHandler = onKeyDown;
        engine.input?.keys?.clear?.();
        if (engine.paintNReady) await engine.paintNReady;
        if (disposed || finished) return;
        if (engine.follow?.fixed || globalThis.window?.__paintn?.busy || queryEl(OVERLOOK_MODAL_SEL)
          || (callOpts.canStart && !callOpts.canStart())) {
          done(false);
          return;
        }
        useSharedCoat();
        const roundPromise = Promise.resolve(paintState.start());
        hideHud(true);

        const skipClimb = Boolean(callOpts.skipClimb ?? opts.skipClimb);
        const canClimb = !skipClimb && THREE && engine.camera && engine.follow && payoff;

        if (canClimb) {
          const from = engine.camera.position.clone();
          const dir = new THREE.Vector3();
          engine.camera.getWorldDirection(dir);
          const fromLook = from.clone().add(dir.multiplyScalar(60));
          const fixed = { pos: from.clone(), look: fromLook.clone() };
          sessionFixed = fixed;
          engine.follow.fixed = fixed;

          const top = payoff.front(LETTER_DIMS.L * 1.15);
          const a = new THREE.Vector3(TRAILHEAD.x, 0, TRAILHEAD.z);
          const b = top.clone();
          const end = new THREE.Vector3();
          const look = payoff.letterCentre.clone();

          const climbPose = (t) => {
            const e = t * t * (3 - 2 * t);
            end.lerpVectors(a, b, e);
            let gnd = -1e9;
            for (const d of [-80, -40, 0, 40, 80]) {
              const k = Math.min(1, Math.max(0, e + d / 1000));
              gnd = Math.max(gnd, engine.ctx.heightAt(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k));
            }
            end.y = gnd + 6 + LETTER_DIMS.L * 0.56 * e * e + Math.sin(e * 34) * 0.4 * (1 - e);
          };

          document.body.appendChild(climbUi);
          skipBtn.addEventListener('click', () => {
            if (activeClimb) activeClimb.skip = true;
          });

          await new Promise((res) => {
            let lastNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
            let lastStepAt = -Infinity;
            const step = (dt, fromRaf = false) => {
              if (!activeClimb) return;
              const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
              if (fromRaf && now - lastStepAt < 32) return;
              lastStepAt = now;
              activeClimb.t = activeClimb.skip ? 1 : Math.min(1, activeClimb.t + dt / CLIMB_S);
              climbPose(activeClimb.t);
              const k = Math.min(1, activeClimb.t / 0.16);
              fixed.pos.lerpVectors(from, end, k * k * (3 - 2 * k));
              if (k >= 1) fixed.pos.copy(end);
              fixed.look.lerpVectors(fromLook, look, Math.min(1, activeClimb.t / 0.22));
              if (activeClimb.t >= 1) {
                activeClimb = null;
                res();
              }
            };
            activeClimb = { t: 0, skip: false, cancelled: false, step, finish: res };
            const rafTick = (now) => {
              if (!activeClimb || finished) return;
              const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
              lastNow = now;
              step(dt, true);
              if (activeClimb && !finished && typeof requestAnimationFrame === 'function') {
                climbRaf = requestAnimationFrame(rafTick);
              }
            };
            if (typeof requestAnimationFrame === 'function') {
              climbRaf = requestAnimationFrame(rafTick);
            } else {
              activeClimb.skip = true;
              step(CLIMB_S);
            }
          });
          try { climbUi.remove(); } catch { /* already removed */ }
          if (finished || disposed) return;
        } else if (engine.follow && THREE && payoff) {
          // Instant overlook pose behind the 2D painting overlay when climb is skipped
          const end = payoff.front(LETTER_DIMS.L * 1.15);
          end.y = Math.max(end.y, engine.ctx.heightAt(end.x, end.z)) + 6 + LETTER_DIMS.L * 0.56;
          sessionFixed = { pos: end, look: payoff.letterCentre.clone() };
          engine.follow.fixed = sessionFixed;
        }

        const r = await roundPromise;
        if (finished || disposed) return;
        if (engine.follow?.fixed !== sessionFixed && engine.follow?.fixed) {
          done(false);
          return;
        }

        // If today's N is already 100% fresh (shared or repeat local visit), open in touch-up mode so
        // genuine brush strokes on the N still register without soft-locking the chapter.
        const rawPatches = Array.isArray(r?.patches) ? r.patches.slice(0, PATCHES) : new Array(PATCHES).fill(0);
        const alreadyFresh = rawPatches.every((v) => v >= GOAL);
        const canvasPatches = alreadyFresh ? rawPatches.map(() => Math.max(0, GOAL - COAT)) : rawPatches;

        let gameRef = null;
        gameRef = openPaintGame({
          dockPhoneResult: true,
          patches: canvasPatches,
          keyboardHint: previewText['ch3.brush.keys'],
          bindKeyboardBrush(model, display, pointerDown) {
            let x = 6, y = 5;
            const directions = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] };
            paintWithArrows = key => {
              const step = directions[key];
              if (!step || pointerDown()) return false;
              model.down(x, y);
              x = Math.max(0, Math.min(GRID_W - 1, x + step[0]));
              y = Math.max(0, Math.min(GRID_H - 1, y + step[1]));
              model.move(x, y, 0.1);
              model.up();
              display(x, y);
              return true;
            };
          },
          mode: r?.mode || 'local',
          counts: r?.counts ?? true,
          why: r?.why,
          palette: engine.ctx?.palette || {},
          onFinish: async (gains) => {
            const hasCover = typeof gameRef?.model?.cover === 'function';
            const coverSum = hasCover ? gameRef.model.cover().reduce((a, b) => a + b, 0) : null;
            const gainSum = Array.isArray(gains) ? gains.reduce((a, b) => a + b, 0) : 0;
            const genuine = gainSum > 0 && (hasCover ? coverSum >= MIN_CONTRIBUTION_CELLS : gainSum >= 1);
            settling = true;
            let res;
            try {
              res = await paintState.finish(r, gains);
            } finally {
              settling = false;
            }
            if (!disposed && !finished) {
              // A depleted daily allowance still permits the announced practice round.
              const practice = r.counts === false && r.why === 'cap' && res?.why === 'cap';
              contributed = genuine && (res?.counted === true || practice);
              if (genuine && res?.counted === true) {
                lastGains = gains.slice(0, PATCHES);
                lastStroke = gameRef?.model?.coat
                  ? { coat: Float32Array.from(gameRef.model.coat), spill: gameRef.model.spill ? Float32Array.from(gameRef.model.spill) : null }
                  : null;
              }
              syncPaint();
            }
            return res;
          },
          today: () => ({
            percent: paintState.percent,
            painters: paintState.painters,
            fresh: paintState.fresh,
          }),
          onClose: () => {
            done(contributed);
          },
        });
        activeGame = gameRef;
      };

      startSession().catch((err) => {
        console.error('[october paint]', err);
        try { activeGame?.close?.(); } catch { /* ignore */ }
        done(false);
      });
    });
  }

  return {
    door,
    /** {x, z, label, building, id, kind, line, say, hillside?} for the next stop, or null when finished. */
    target(ticks) {
      const t = at(ticks);
      if (!t) return null;
      const out = {
        x: t.x,
        z: t.z,
        label: t.label,
        building: t.building,
        id: t.id,
        kind: t.kind,
        line: t.line,
        say: t.say,
      };
      if (t.hillside) out.hillside = t.hillside;
      return out;
    },
    /** {inside, outside, distance} in metres for the target `ticks` points at; distance is 0 once inside. */
    measure(ticks, x, z) {
      const t = at(ticks);
      return t ? t.measure(x, z) : { inside: false, outside: true, distance: 0 };
    },
    /** Updates the 3D Peavine N + trailhead payoff and the shared marker; call every frame. */
    draw(ticks, dt = 0) {
      if (disposed) return;
      ensurePayoff();
      if (activeClimb && Number.isFinite(dt) && dt > 0) activeClimb.step(Math.min(0.1, dt));
      if (payoff) {
        payoff.setCompleted(ticks >= targets.length);
        payoff.update(dt);
      }
      pollOverlookRelease(ticks);
      // Reframe on orientation flips ONLY while the completion-card overlook is still active;
      // once dismissed, moved, or orbited, manual camera and walking controls stay completely free.
      if (ticks >= targets.length && framed && overlookFixed && !painting) {
        const portrait = (engine.camera?.aspect ?? 1) < 1;
        if (portrait !== framedPortrait) faceN();
      }
      const t = at(ticks);
      const hideAtTrailhead = ticks === 2 && engine.player && t?.measure(engine.player.x, engine.player.z).inside;
      if (!t || painting || hideAtTrailhead) {
        marker?.hide();
        return;
      }
      marker ||= createMarker(engine);
      marker.draw({ x: t.x, z: t.z, top: t.top, id: t.id, building: t.building });
    },
    faceN,
    onPaintKey(event) { paintKeyHandler?.(event); },
    paint,
    dispose() {
      if (disposed) return;
      disposed = true;
      releaseOverlook();
      cancelSession?.();
      unsubPaint?.();
      marker?.dispose();
      marker = null;
      payoff?.dispose();
      payoff = null;
    },
    lines: octoberChecklist(),
    hall,
    college,
    nFact,
    stats: () => ({
      ...(marker?.stats() || { visible: false, drawCalls: 0 }),
      payoffDrawCalls: payoff?.stats().drawCalls ?? 0,
      painting,
      percent: paintState.percent,
      mode: paintState.mode,
    }),
  };
}
