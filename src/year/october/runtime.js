import { PAINT_N } from '../../config.js';
import { paintNOn } from '../../paintn/place.js';
import { sameChapter } from '../engine.js';
import { arrivalRadiusForTarget, atQuestEntrance } from '../../mmo/guide/land.js';

const OVERLAY = '.ui-hud.has-modal, .yr-has-modal, .yr-title-card-wrap:not([hidden]), .yr-done-wrap:not([hidden])';
const CHECKLIST = '.yr-list:not([hidden])';

function blocked(engine, allowChecklist = false) {
  const selector = allowChecklist ? OVERLAY : OVERLAY + ', ' + CHECKLIST;
  return !engine.playing || !!engine.follow?.fixed || !!globalThis.document?.querySelector(selector);
}

function observe(engine, year, chapter, airborne, nowMs) {
  if (engine._visitorNoQuests?.()) return;
  const { x, z, mode, grounded } = engine.player;
  const geometry = chapter.measure(year.state.ticks, x, z);
  const tgt = typeof chapter.target === 'function' ? chapter.target(year.state.ticks) : null;
  const atDoor = tgt?.kind === 'paint' ? true : atQuestEntrance(tgt, x, z);
  year.sample({ x, z, nowMs, ...geometry, inside: geometry.inside && atDoor, onFoot: mode === 'walk' && grounded === true,
    airborne, riding: mode !== 'walk' });
}

export function octoberActions(engine, year, currentChapter, unavailable, start, text) {
  let painting = null;
  function eligible(chapter) {
    if (!chapter || year.state?.month !== 3 || year.state.ticks !== 2 || blocked(engine) || unavailable()) return false;
    observe(engine, year, chapter, false, performance.now());
    return year.atN;
  }
  function canRide() {
    if (year.state?.month !== 3 || year.state.ticks !== 1 || unavailable() || blocked(engine)) return false;
    const {x, z, mode, grounded} = engine.player;
    return mode === 'walk' && grounded && !globalThis.document?.querySelector('.yr-say:not([hidden])') &&
      !!currentChapter()?.measure(0, x, z).inside;
  }
  function complete(chapter) {
    if (!year.finishAtN()) return false;
    chapter.faceN?.();
    return true;
  }
  const allowBrush = engine.params?.get('paintn') !== '0';
  return {
    text,
    allowBrush,
    canRide,
    ride() {
      if (!canRide()) return;
      // The normal teleport notifies the year engine and starts its 60 m walking requirement.
      const trail = currentChapter().target(1);
      const x = -1055, z = -1355;
      engine.ctx.teleport(x, z, Math.atan2(z - trail.z, trail.x - x));
    },
    // The approved route still ends at the overlook when group painting is off.
    visit: paintNOn(PAINT_N, engine.params) ? null : () => {
      const chapter = currentChapter();
      return !painting && eligible(chapter) && complete(chapter);
    },
    start() {
      if (year.state?.month === 3) {
        year.resume();
        if (year.state) start();
      } else {
        year.startOctober();
        if (year.state?.month === 3) start();
      }
    },
    async paint() {
      const chapter = currentChapter();
      if (!allowBrush || painting === chapter || !eligible(chapter)) return false;
      painting = chapter;
      try {
        const canStart = () => chapter === currentChapter() && eligible(chapter);
        if (!await chapter.paint({ canStart }) || !canStart()) return false;
        return complete(chapter);
      } catch (error) {
        console.error('[year/october] Paint round failed', error);
        return false;
      } finally {
        if (painting === chapter) painting = null;
      }
    },
  };
}

export function updateOctober(engine, year, chapter, screens, airborne, lastSample, dt) {
  const now = performance.now();
  // Draw the marker and climb animation every frame. HUD and movement sampling run at 10 Hz.
  if (now - lastSample < 100) {
    chapter.draw(year.state.ticks, dt);
    return lastSample;
  }
  // The final checklist has its own Paint button. Continue observing presence
  // while it is open. Its click handler closes the list before starting a round.
  const before = year.state;
  const canSample = before.ticks < 3 && !blocked(engine, before.ticks === 2);
  if (canSample) {
    observe(engine, year, chapter, airborne, now);
    if (!year.state || !sameChapter(year.state, before)) return now;
  }
  const { x, z, speed } = engine.player;
  const ticks = year.state.ticks;
  const geometry = ticks < 3 ? chapter.measure(ticks, x, z) : null;
  const curTgt = ticks < 3 && typeof chapter.target === 'function' ? chapter.target(ticks) : null;
  const doorDist = (curTgt?.building && Number.isFinite(curTgt.x) && Number.isFinite(curTgt.z))
    ? Math.max(0, Math.hypot(curTgt.x - x, curTgt.z - z) - arrivalRadiusForTarget(curTgt))
    : 0;
  chapter.draw(ticks, dt);
  screens?.update({ distance: geometry ? Math.max(geometry.distance, doorDist) : 0, moving: speed > 0.2,
    atN: canSample && year.atN && !!geometry?.inside });
  return now;
}
