import { withOctober } from './october/engine.js'; // @october
import { octoberActions, updateOctober } from './october/runtime.js'; // @october
import { createOctoberChapter, previewText as octoberText } from './october/chapter.js'; // @october
import { withSeptember } from './september/engine.js'; // @september
import { activateYearControl, bellSeconds, createHallSpawn, septemberActions, septemberChapter, updateSeptember } from './september/runtime.js'; // @september
import { createYear, sameChapter } from './engine.js';
import { colleges, createChapter, halls, sunsetWindow } from './chapter/index.js';
import { computeSolarPosition } from '../atmosphere/solar.js';
import { GUIDE } from '../mmo/guide/switch.js';
import { atQuestEntrance } from '../mmo/guide/land.js';

const DEPT_TO_COLLEGE = Object.freeze({
  cse: 'engineering',
  math: 'science',
  geology: 'science',
  econ: 'business',
  english: 'liberal-arts',
  nres: 'agriculture',
  'ed-studies': 'education',
  nursing: 'nursing',
});

function todayIsoDate() {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function collegeForDepartment(deptId) {
  const mapped = typeof deptId === 'string' ? DEPT_TO_COLLEGE[deptId] : null;
  if (mapped && colleges.some((c) => c.id === mapped)) return mapped;
  return colleges.some((c) => c.id === 'unsure') ? 'unsure' : colleges[0].id;
}

function defaultHallId() {
  return halls.some((h) => h.id === 'argenta') ? 'argenta' : halls[0].id;
}

function writeStorageIfValid(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Use the atmosphere's Reno ephemeris so the button and the western sky agree in every season.
function sunsetHour(date) {
  let early = 14, late = 22;
  for (let i = 0; i < 12; i++) {
    const hour = (early + late) / 2;
    if (computeSolarPosition(date, hour).elevationDeg > 0) early = hour;
    else late = hour;
  }
  return (early + late) / 2;
}

export function installYearCore(engine, api, { mountDoors = null } = {}) {
  const year =
    withOctober( // @october
    withSeptember( // @september
      createYear({ relaxedArrival: GUIDE })
    ) // @september
    ) // @october
  ;
  api.yearEvents = year;
  const augustActive = () => !year.state || !year.state.month;
  engine._guideHandlesYearMarker = () => GUIDE && augustActive() && (!!api.questGuide?.handlesYearMarker || !!api.guideHandlesYear);
  const hallSpawn = createHallSpawn(engine, year); // @september
  api.activateYearControl = activateYearControl; // @september
  const saved = year.state;
  if (saved && (!halls.some(h => h.id === saved.hall) || !colleges.some(c => c.id === saved.college))) year.reset();
  let active = null, playing = null, screens = null, lastSample = -Infinity;
  // Install before the campus HUD and its keyboard shortcuts. // @october
  window.addEventListener('keydown', event => active?.onPaintKey?.(event), true); // @october
  let spawning = false;
  let suppressHallTeleport = false;
  let bellPendingMove = null;
  let minutesToSunset = 0, evening = null;
  function clear() {
    hallSpawn.clear(); // @september
    bellPendingMove = null;
    active?.dispose();
    active = null;
    minutesToSunset = 0;
  }
  function enter() {
    clear();
    if (year.state.month === 3) active = createOctoberChapter(engine, year.state); else // @october
    if (year.state.month === 2) active = septemberChapter(engine, year.state); else // @september
    active = createChapter(engine, year.state);
    playing = year.state;
    const target = active.target(year.state.ticks);
    const { x, z } = active.door;
    const heading = target ? Math.atan2(z - target.z, target.x - x) : engine.player.heading;
    if (suppressHallTeleport && engine.player && Number.isFinite(engine.player.x) && Number.isFinite(engine.player.z)) {
      const px = engine.player.x;
      const pz = engine.player.z;
      const needOutside = (year.state.month === 2 && year.state.ticks < 2) || (year.state.month === 3 && year.state.ticks < 2);
      const alreadyInside = needOutside && active.measure(year.state.ticks, px, pz).inside;
      if (!alreadyInside) {
        lastSample = -Infinity;
        if (year.state.month === 2 && year.state.ticks === 0 && target) {
          // Arm the bell on the player's first step so campus loading or reading UI never burns the countdown.
          bellPendingMove = { x: px, z: pz };
        }
        return;
      }
    }
    // Use the same spawn path as the rest of the game. Register this event as
    // a chapter spawn, not a search jump onto a target.
    if (year.state.month === 3) { lastSample = -Infinity; hallSpawn.start(active, heading); return; } // @october
    if (year.state.month === 2) { lastSample = -Infinity; hallSpawn.start(active, heading); return; } // @september
    spawning = true;
    try {
      engine.ctx.teleport(x, z, heading);
    } finally {
      spawning = false;
    }
    lastSample = -Infinity;
  }
  year.addEventListener('chapter', enter);
  // Another tab moved the year. The marker follows year.state; a chapter that is no longer the one this tab
  // plays (another month or run, or the year started over) stops here, as it would after a reload.
  year.addEventListener('sync', () => {
    if (active && !sameChapter(year.state, playing)) clear();
  });
  engine.events.addEventListener('teleport', () => {
    if (hallSpawn.attempting) return; // @september
    if (active && !spawning) year.jump();
  });
  let recoveringFromFlight = false;
  engine.events.addEventListener('modechange', ({ detail }) => {
    if (active && year.state?.month === 3 && (detail.mode === 'bike' || detail.mode === 'horse')) year.jump(); // @october
    if (active && year.state?.month === 2 && year.state.ticks === 0 && (detail.mode === 'bike' || detail.mode === 'horse')) year.jump(); // @september
    if (detail.mode === 'broom' && active) {
      recoveringFromFlight = true;
      if (year.state?.month === 2 && year.state.ticks === 2) return; // @september
      year.jump();
    }
  });
  function flying() {
    if (engine.player.mode === 'broom') return true;
    if (engine.player.grounded) recoveringFromFlight = false;
    return recoveringFromFlight;
  }
  function isYearChapterActive(chapterId = null) {
    if (!active || !year.state) return false;
    const st = year.state;
    const curId = st.month === 3 ? 'october' : st.month === 2 ? 'september' : 'august';
    const curDone = st.month === 3 ? st.ticks >= 3 : st.month === 2 ? st.ticks >= 3 : st.ticks >= 4;
    if (curDone) return false;
    return chapterId ? curId === chapterId : true;
  }
  function activateYearChapter(chapterId, opts = {}) {
    const { inPlace = true, department = null, doneQuests = [] } = opts || {};
    const doneSet = new Set(Array.isArray(doneQuests) ? doneQuests : []);
    if (isYearChapterActive(chapterId)) {
      if (!inPlace && chapterId === 'september' && year.state?.month === 2 && year.state.ticks === 0 && typeof year.retryBell === 'function') {
        year.retryBell();
      }
      return true;
    }
    year.takeIn?.(false);
    const hall = (year.state?.hall && halls.some((h) => h.id === year.state.hall)) ? year.state.hall : defaultHallId();
    const college = (year.state?.college && colleges.some((c) => c.id === year.state.college))
      ? year.state.college
      : collegeForDepartment(department);
    const run = (fn) => {
      suppressHallTeleport = !!inPlace;
      try {
        fn();
      } finally {
        suppressHallTeleport = false;
      }
      if (inPlace && active) screens?.dismissTitleCard?.();
      return isYearChapterActive(chapterId);
    };
    if (chapterId === 'august') {
      if (!year.state) return run(() => year.start(hall, college));
      if (!year.state.month && year.state.ticks < 4) return run(() => year.resume());
      return false;
    }
    if (chapterId === 'september') {
      if (typeof year.startSeptember !== 'function') return false;
      if (year.state?.month === 2 && year.state.ticks < 3) return run(() => year.resume());
      if (!year.state?.month && year.state?.ticks === 4) return run(() => year.startSeptember());
      if ((!year.state || (!year.state.month && year.state.ticks < 4)) && doneSet.has('year-august')) {
        if (writeStorageIfValid('unr.year.v1', { hall, college, ticks: 4, doneDate: todayIsoDate() })) {
          year.takeIn?.(false);
          if (!year.state?.month && year.state?.ticks === 4) return run(() => year.startSeptember());
        }
      }
      return false;
    }
    if (chapterId === 'october') {
      if (typeof year.startOctober !== 'function') return false;
      if (year.state?.month === 3 && year.state.ticks < 3) return run(() => year.resume());
      if (year.state?.month === 2 && year.state.ticks === 3) return run(() => year.startOctober());
      if (doneSet.has('year-september')) {
        const today = todayIsoDate();
        const augDate = !year.state?.month && year.state?.ticks === 4 ? year.state.doneDate : (year.state?.augustDate || today);
        if (!year.state || (!year.state.month && year.state.ticks < 4)) {
          writeStorageIfValid('unr.year.v1', { hall, college, ticks: 4, doneDate: augDate });
          year.takeIn?.(false);
        }
        if (year.state && year.state.month !== 3 && !(year.state.month === 2 && year.state.ticks === 3)) {
          writeStorageIfValid('unr.year.september.v1', { month: 2, hall, college, ticks: 3, doneDate: today, augustDate: augDate });
          year.takeIn?.(false);
        }
        if (year.state?.month === 2 && year.state.ticks === 3) return run(() => year.startOctober());
      }
      return false;
    }
    return false;
  }
  api.deferYearBanner = () => !!active;
  api.hasOctober = true; // @october
  api.isYearChapterActive = isYearChapterActive;
  api.activateYearChapter = activateYearChapter;
  api.activeYearStats = () => active?.stats?.() || null;
  api.retryYearBell = () => (active && year.state?.month === 2 && year.state.ticks === 0 && typeof year.retryBell === 'function' ? (year.retryBell(), true) : false); // @september
  api.yearBellMissed = () => !!(active && year.state?.month === 2 && year.state.ticks === 0 && !hallSpawn.pending && !bellPendingMove && typeof year.remainingBell === 'function' && year.remainingBell(performance.now()) <= 0); // @september
  api.mountCalmYearDoors = (panel, play) => screens?.moveDoorsTo(panel, play);
  api.mountYearDoors = (foot, start) => {
    const october = octoberActions(engine, year, () => active, () => hallSpawn.pending || flying(), start, octoberText); // @october
    api.octoberPaintAtTrailhead = () => active && year.state?.month === 3 && year.state.ticks === 2 ? october.paint : null; // @october
    if (typeof mountDoors !== 'function') return;
    screens = mountDoors(foot, {
      october, // @october
      september: septemberActions(engine, api, year, () => active, () => hallSpawn.pending || flying(), start), // @september
      year, chapter: () => active, start,
      unifiedGuide: () => GUIDE && augustActive() && (!!api.questGuide?.handlesYearHud || !!api.guideHandlesYear),
      begin(hall, college) {
        const before = active;
        if (hall === undefined) year.resume();
        else year.start(hall, college);
        if (active && active !== before) start();
      },
      skipSunset() {
        if (active && !flying() && year.state?.ticks === 3 && active.measure(3, engine.player.x, engine.player.z).inside) {
          api.setTimeOverride(sunsetHour(engine.ctx.renoNow()));
        }
      },
    });
  };
  const update = engine.ui.update.bind(engine.ui);
  engine.ui.update = (dt) => {
    update(dt);
    if (!active) return;
    if (!year.state) { clear(); return; }
    const { x, z, mode, speed } = engine.player;
    if (hallSpawn.pending && !hallSpawn.ready(performance.now())) return; // @september
    const airborne = flying();
    if (year.state.month === 3) { lastSample = updateOctober(engine, year, active, screens, airborne, lastSample, dt); return; } // @october
    if (year.state.month === 2) { // @september
      if (bellPendingMove) { // @september
        if (year.state.ticks !== 0) { // @september
          bellPendingMove = null; // @september
        } else if (Math.hypot(x - bellPendingMove.x, z - bellPendingMove.z) >= 1.5) { // @september
          const tgt0 = typeof active.target === 'function' ? active.target(0) : null; // @september
          bellPendingMove = null; // @september
          if (tgt0 && typeof year.beginBell === 'function') year.beginBell(bellSeconds({ x, z }, tgt0), performance.now()); // @september
        } // @september
      } // @september
      lastSample = updateSeptember(engine, api, year, active, screens, airborne, lastSample, dt, { bellPending: !!bellPendingMove }); // @september
      return; // @september
    } // @september
    let ticks = year.state.ticks;
    let geometry = ticks < 4 ? active.measure(ticks, x, z) : null;
    const nowMs = performance.now();
    if (geometry && !engine._visitorNoQuests?.() && nowMs - lastSample >= (ticks === 3 ? 1000 : 100)) {
      const sky = ticks === 3 ? api.getAtmosphere() : null;
      const sunset = !!sky && sky.sunDir.x < 0 && sky.sunElevationDeg <= sunsetWindow.max && sky.sunElevationDeg >= sunsetWindow.min;
      minutesToSunset = 0;
      if (sky && geometry.inside && !sunset) {
        const date = engine.ctx.renoNow();
        const key = date.toDateString();
        if (evening?.key !== key) evening = { key, hour: sunsetHour(date) };
        minutesToSunset = Math.ceil(((evening.hour - sky.hours + 24) % 24) * 60);
      }
      // A broom or horse never finishes the step. Building stops also require the entrance, not the roof or the far wall.
      const mounted = mode === 'broom' || mode === 'horse' || mode === 'bike';
      const tgt = typeof active.target === 'function' ? active.target(ticks) : null;
      const atDoor = ticks === 3 ? true : atQuestEntrance(tgt, x, z);
      year.sample({
        x, z, nowMs, sunset,
        airborne: airborne || mounted,
        lowBroom: false,
        onFoot: mode === 'walk' && !mounted,
        inside: geometry.inside && atDoor,
        outside: geometry.outside,
      });
      lastSample = nowMs;
      if (!active || !year.state) return;
      if (year.state.ticks !== ticks) {
        ticks = year.state.ticks;
        geometry = ticks < 4 ? active.measure(ticks, x, z) : null;
      }
    }
    active.draw(ticks);
    screens?.update({ distance: geometry?.distance ?? 0, atLake: !airborne && ticks === 3 && !!geometry?.inside, minutesToSunset, moving: speed > 0.2 });
  };
}
