// Read-only First Year chapter state and live current-target resolver (zero edits to src/year/**).
// Reads src/year's own saved keys (unr.year.v1, unr.year.september.v1, unr.year.october.v1) and
// resolves each chapter's current stop against world.json using the same rules as src/year/chapter/*.
import august from '../../year/chapter/august.json' with { type: 'json' };
import { groundSpot } from '../../year/chapter/geometry.js';
import { yearQuest } from '../quests.js';
import { NEVADAFIT_QUEST, nevadafitAsk, shortPlaceName } from './nevadafit.js';

export const YEAR_KEYS = Object.freeze({
  august: 'unr.year.v1',
  september: 'unr.year.september.v1',
  october: 'unr.year.october.v1',
});

// Exact coordinates matching src/year/september/chapter.js & src/year/october/chapter.js (no build-switch leakage).
const SEPTEMBER_PARK = Object.freeze({ x: -1088, z: -522, label: 'Rancho San Rafael Regional Park' });
const OCTOBER_TRAILHEAD = Object.freeze({ x: -1138, z: -1496, label: 'The N trailhead' });

const SEPTEMBER_SPEC = Object.freeze({
  id: 'september',
  month: 'September',
  title: 'Up at dawn',
  ticks: Object.freeze([
    Object.freeze({ id: 'college', place: '{college}', label: 'Your college' }),
    Object.freeze({ id: 'kc', place: 'Mathewson-IGT Knowledge Center', label: 'Mathewson-IGT Knowledge Center' }),
    Object.freeze({ id: 'park', place: 'Rancho San Rafael Regional Park', label: 'Rancho San Rafael Regional Park' }),
  ]),
});

const OCTOBER_SPEC = Object.freeze({
  id: 'october',
  month: 'October',
  title: 'The N',
  ticks: Object.freeze([
    Object.freeze({ id: 'cfa', place: 'Church Fine Arts', label: 'Church Fine Arts' }),
    Object.freeze({ id: 'trailhead', place: 'Trail to the N', label: 'The N trailhead' }),
    Object.freeze({ id: 'n', place: 'The N', label: 'The N' }),
  ]),
});

function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function safeGet(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function getStorage(input) {
  if (input !== undefined) return input;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** Validate and read all three First Year saves without touching src/year/**. */
export function readYearSaves(storageInput) {
  const storage = getStorage(storageInput);
  const rawAug = safeGet(storage, YEAR_KEYS.august);
  let aug = null;
  if (rawAug && typeof rawAug.hall === 'string' && rawAug.hall && typeof rawAug.college === 'string' && rawAug.college
      && Number.isInteger(rawAug.ticks) && rawAug.ticks >= 0 && rawAug.ticks <= 4
      && (rawAug.ticks === 4 ? isIsoDate(rawAug.doneDate) : rawAug.doneDate === null)) {
    aug = rawAug;
  }

  let sept = null;
  if (aug && aug.ticks === 4) {
    const rawSept = safeGet(storage, YEAR_KEYS.september);
    if (rawSept && rawSept.month === 2 && rawSept.hall === aug.hall && rawSept.college === aug.college
        && rawSept.augustDate === aug.doneDate && Number.isInteger(rawSept.ticks) && rawSept.ticks >= 0 && rawSept.ticks <= 3
        && (rawSept.ticks === 3 ? isIsoDate(rawSept.doneDate) : rawSept.doneDate === null)) {
      sept = rawSept;
    }
  }

  let oct = null;
  if (sept && sept.ticks === 3) {
    const rawOct = safeGet(storage, YEAR_KEYS.october);
    if (rawOct && rawOct.month === 3 && rawOct.hall === sept.hall && rawOct.college === sept.college
        && rawOct.augustDate === sept.augustDate && rawOct.septemberDate === sept.doneDate
        && Number.isInteger(rawOct.ticks) && rawOct.ticks >= 0 && rawOct.ticks <= 3
        && (rawOct.ticks === 3 ? isIsoDate(rawOct.doneDate) : rawOct.doneDate === null)) {
      oct = rawOct;
    }
  }
  return { aug, sept, oct };
}

function buildingEntrance(world, placeName) {
  return groundSpot(world, placeName);
}

function placePoint(world, placeName) {
  const p = (world?.places || []).find((x) => x.name === placeName) || null;
  return p ? { x: p.x, z: p.z, top: null } : null;
}

function collegeInfo(collegeId) {
  return august.colleges.find((c) => c.id === collegeId) || august.colleges.find((c) => c.id === 'unsure') || august.colleges[0];
}

/** Resolve the exact current target { x, z, top, id, building, label, place } for a First Year chapter at its current tick. */
export function resolveYearTarget(chapterId, saved, world) {
  const ticks = Number.isInteger(saved?.ticks) ? saved.ticks : 0;
  if (chapterId === 'august') {
    if (ticks >= 4) return null;
    if (ticks === 0) {
      const pt = placePoint(world, 'John Mackay');
      return pt ? { ...pt, id: 'statue', building: null, label: 'John Mackay statue', place: 'John Mackay' } : null;
    }
    if (ticks === 1) {
      const col = collegeInfo(saved?.college);
      const pt = buildingEntrance(world, col.place);
      return pt ? { ...pt, id: 'college', building: col.building, label: col.building, place: col.place } : null;
    }
    if (ticks === 2) {
      const pt = buildingEntrance(world, 'Argenta Hall');
      return pt ? { ...pt, id: 'pack-place', building: 'Argenta Hall', label: 'Argenta Hall', place: 'Argenta Hall' } : null;
    }
    const pt = buildingEntrance(world, 'Manzanita Lake');
    return pt ? { ...pt, id: 'lake', building: null, label: 'Manzanita Lake', place: 'Manzanita Lake' } : null;
  }
  if (chapterId === 'september') {
    if (ticks >= 3) return null;
    if (ticks === 0) {
      const col = collegeInfo(saved?.college);
      const pt = buildingEntrance(world, col.place);
      return pt ? { ...pt, id: 'college', building: col.building, label: col.building, place: col.place } : null;
    }
    if (ticks === 1) {
      const pt = buildingEntrance(world, 'Mathewson-IGT Knowledge Center');
      return pt ? { ...pt, id: 'kc', building: 'Mathewson-IGT Knowledge Center', label: 'Mathewson-IGT Knowledge Center', place: 'Mathewson-IGT Knowledge Center' } : null;
    }
    return { x: SEPTEMBER_PARK.x, z: SEPTEMBER_PARK.z, top: null, id: 'park', building: null, label: SEPTEMBER_PARK.label, place: SEPTEMBER_PARK.label };
  }
  if (chapterId === 'october') {
    if (ticks >= 3) return null;
    if (ticks === 0) {
      const pt = buildingEntrance(world, 'Church Fine Arts');
      return pt ? { ...pt, id: 'cfa', building: 'Church Fine Arts', label: 'Church Fine Arts', place: 'Church Fine Arts' } : null;
    }
    if (ticks === 1) {
      return { x: OCTOBER_TRAILHEAD.x, z: OCTOBER_TRAILHEAD.z, top: null, id: 'trailhead', building: null, label: OCTOBER_TRAILHEAD.label, place: 'Trail to the N' };
    }
    return { x: OCTOBER_TRAILHEAD.x, z: OCTOBER_TRAILHEAD.z, top: null, id: 'n', building: null, label: 'The N', place: 'Trail to the N' };
  }
  return null;
}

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

function hallNameFor(hallId) {
  return august.halls.find((h) => h.id === hallId)?.name || null;
}

function enrichYearQuest(spec, saved, world, {
  guideMode = false,
  nevadafitDone = false,
  fallbackCollege = null,
  canActivate = false,
  running = false,
  bellMissed = false,
} = {}) {
  const q = yearQuest(spec, saved);
  if (!q) return null;
  const effectiveCollege = saved?.college || fallbackCollege || null;
  const col = effectiveCollege ? collegeInfo(effectiveCollege) : null;
  if (col) {
    q.steps = spec.ticks.map((t, i) => ({
      label: t.id === 'college' ? col.building : (t.label || t.place),
      done: i < q.ticks,
    }));
  }
  const targetSeed = saved || (effectiveCollege ? { college: effectiveCollege, ticks: 0 } : null);
  const target = !q.done ? resolveYearTarget(spec.id, targetSeed, world) : null;
  q.target = target;
  q.place = target?.label || '';
  q.chapterId = spec.id;
  q.month = spec.month;
  q.canActivateInGame = !!canActivate;
  q.running = !!running;
  q.bellMissed = !!(spec.id === 'september' && bellMissed);
  if (guideMode && spec.id === 'august' && saved) {
    const hallName = hallNameFor(saved?.hall);
    if (!q.done && q.ticks === 0 && !nevadafitDone) {
      q.title = NEVADAFIT_QUEST.title;
      q.giver = NEVADAFIT_QUEST.giver;
      q.role = 'August · Move-in';
      q.action = NEVADAFIT_QUEST.action;
      q.ask = nevadafitAsk(hallName);
      q.fact = NEVADAFIT_QUEST.fact;
      q.xp = NEVADAFIT_QUEST.xp;
      q.unifiedFirst = true;
    } else {
      q.title = 'August: Move-in';
      q.ask = q.done
        ? 'You finished August: Move-in and NevadaFIT.'
        : (q.ticks === 0
          ? nevadafitAsk(hallName)
          : (hallName ? `Your boxes are in ${hallName}. Follow your remaining August: Move-in stops across campus.` : 'Follow your remaining August: Move-in stops across campus.'));
      if (!q.done) {
        const shortLabel = target?.label ? shortPlaceName(target.label) : '';
        if (target && shortLabel) target.label = shortLabel;
        if (shortLabel) q.place = shortLabel;
        q.action = q.ticks === 0
          ? NEVADAFIT_QUEST.action
          : (q.ticks === 3 ? 'Watch sunset at Manzanita Lake' : (shortLabel ? `Go to ${shortLabel}` : q.title));
      }
    }
  } else if (!q.done) {
    const shortLabel = target?.label ? shortPlaceName(target.label) : '';
    if (guideMode && (saved || canActivate) && target && shortLabel) {
      target.label = shortLabel;
      q.place = shortLabel;
    }
    if (spec.id === 'september' && (saved || canActivate)) {
      if (q.bellMissed) q.action = 'Retry from your hall (bell rang)';
      else if (q.ticks === 2) q.action = 'Visit Rancho San Rafael Park at dawn';
      else if (shortLabel) q.action = `Go to ${shortLabel}`;
    } else if (spec.id === 'october' && (saved || canActivate)) {
      if (q.ticks === 1) q.action = 'Go to The N trailhead';
      else if (q.ticks === 2) q.action = 'Paint the N at the trailhead';
      else if (shortLabel) q.action = `Go to ${shortLabel}`;
    } else if (guideMode && saved && shortLabel) {
      q.action = `Go to ${shortLabel}`;
    }
    if (canActivate) {
      if (spec.id === 'august' && !saved) {
        q.ask = 'Start August: Move-in right here on campus—follow the beacon and map guide across your four orientation stops.';
      } else if (spec.id === 'september') {
        if (!q.running) {
          q.ask = saved
            ? 'Continue September: Up at dawn right from campus. Follow the beacon and map guide on foot.'
            : 'Start September: Up at dawn right from campus—no start screen needed.';
        } else if (q.bellMissed) {
          q.ask = 'The first bell rang before you reached class. Retry from your hall to start a fresh run on foot.';
        } else if (q.ticks === 0) {
          q.ask = `Make the first bell: walk on foot to ${shortLabel || 'your college'} before the bell rings.`;
        } else if (q.ticks === 1) {
          q.ask = `Walk on foot to ${shortLabel || 'the Knowledge Center'} to continue September: Up at dawn.`;
        } else {
          q.ask = 'Visit Rancho San Rafael Park on foot at dawn (use Skip to dawn once you arrive on the lawn).';
        }
      } else if (spec.id === 'october') {
        if (!q.running) {
          q.ask = saved
            ? 'Continue October: The N right from campus.'
            : 'Start October: The N right from campus—no start screen needed.';
        } else if (q.ticks === 0) {
          q.ask = 'Walk on foot to Church Fine Arts to begin October: The N.';
        } else if (q.ticks === 1) {
          q.ask = 'Follow the path on foot to The N trailhead (or take the ride from Church Fine Arts).';
        } else {
          q.ask = 'Step into the trailhead zone and paint the hillside N.';
        }
      }
    }
  }
  return q;
}

function overlayLiveState(saves, api, storage, guideMode) {
  if (!guideMode || storage !== undefined) return saves;
  const mem = api?.yearEvents?.state || null;
  if (!mem || !Number.isInteger(mem.ticks)) return saves;
  const next = { ...saves };
  if (mem.month === 3) next.oct = mem;
  else if (mem.month === 2) next.sept = mem;
  else next.aug = mem;
  return next;
}

/** Detect which First Year chapters are enabled in this build and build their read-only quest entries. */
export function readYearChapters({ api, world, storage, guideMode = false, nevadafitDone = false } = {}) {
  const yearOn = typeof api?.mountYearDoors === 'function' || typeof api?.deferYearBanner === 'function';
  if (!yearOn) return [];
  const { aug, sept, oct } = overlayLiveState(readYearSaves(storage), api, storage, guideMode);
  const septOn = typeof api?.activateYearControl === 'function' || !!sept;
  const hasTrail = Array.isArray(api?.places) && api.places.some((p) => p.name === 'Trail to the N');
  const canActivate = typeof api?.activateYearChapter === 'function';
  const octOn = typeof api?.octoberPaintAtTrailhead === 'function' || !!api?.hasOctober || !!oct || (!canActivate && septOn && hasTrail);
  const runningFor = (id) => (typeof api?.isYearChapterActive === 'function' ? !!api.isYearChapterActive(id) : false);
  const bellMissed = typeof api?.yearBellMissed === 'function' ? !!api.yearBellMissed() : false;
  const dept = api?.academics?.getState?.()?.department || null;
  const fallbackCollege = aug?.college || (dept && DEPT_TO_COLLEGE[dept]) || null;

  const list = [enrichYearQuest(august, aug, world, {
    guideMode, nevadafitDone, fallbackCollege, canActivate, running: runningFor('august'),
  })];
  if (septOn) {
    list.push(enrichYearQuest(SEPTEMBER_SPEC, sept, world, {
      guideMode, nevadafitDone, fallbackCollege, canActivate, running: runningFor('september'), bellMissed,
    }));
  }
  if (octOn) {
    list.push(enrichYearQuest(OCTOBER_SPEC, oct, world, {
      guideMode, nevadafitDone, fallbackCollege, canActivate, running: runningFor('october'),
    }));
  }
  return list.filter(Boolean);
}

/**
 * If a First Year chapter is actively running right now (`api.deferYearBanner() === true`) and still unfinished,
 * return that chapter quest with its live target; otherwise null.
 */
export function activeRunningYearChapter({ api, world, storage, guideMode = false, nevadafitDone = false } = {}) {
  if (!api?.deferYearBanner?.()) return null;
  const canActivate = typeof api?.activateYearChapter === 'function';
  const bellMissed = typeof api?.yearBellMissed === 'function' ? !!api.yearBellMissed() : false;
  // Under guideMode without explicit storage, prefer live in-memory year state so quota/private-mode write failures never freeze guidance.
  if (guideMode && storage === undefined) {
    const mem = api?.yearEvents?.state || null;
    if (mem && Number.isInteger(mem.ticks)) {
      if (mem.month === 3) return mem.ticks < 3 ? enrichYearQuest(OCTOBER_SPEC, mem, world, { guideMode, nevadafitDone, canActivate, running: true }) : null;
      if (mem.month === 2) return mem.ticks < 3 ? enrichYearQuest(SEPTEMBER_SPEC, mem, world, { guideMode, nevadafitDone, canActivate, running: true, bellMissed }) : null;
      return mem.ticks < 4 ? enrichYearQuest(august, mem, world, { guideMode, nevadafitDone, canActivate, running: true }) : null;
    }
  }
  const { aug, sept, oct } = readYearSaves(storage);
  if (oct) return oct.ticks < 3 ? enrichYearQuest(OCTOBER_SPEC, oct, world, { guideMode, nevadafitDone, canActivate, running: true }) : null;
  if (sept) return sept.ticks < 3 ? enrichYearQuest(SEPTEMBER_SPEC, sept, world, { guideMode, nevadafitDone, canActivate, running: true, bellMissed }) : null;
  if (aug) return aug.ticks < 4 ? enrichYearQuest(august, aug, world, { guideMode, nevadafitDone, canActivate, running: true }) : null;
  // Fallback when storage is blocked in private mode: read the visible First Year HUD chip if present.
  if (typeof document !== 'undefined') {
    const mon = document.querySelector('.yr-hud:not([hidden]) .yr-month')?.textContent?.trim();
    const chipPlace = document.querySelector('.yr-hud:not([hidden]) .yr-chip-place')?.textContent?.trim();
    const spec = mon === 'October' ? OCTOBER_SPEC : mon === 'September' ? SEPTEMBER_SPEC : mon === 'August' ? august : null;
    if (spec && chipPlace && !/^Finished/i.test(chipPlace)) {
      const q = enrichYearQuest(spec, { ticks: 0, hall: 'argenta', college: 'unsure', doneDate: null }, world, { guideMode, nevadafitDone, canActivate, running: true, bellMissed });
      const match = (world?.places || []).find((p) => p.name === chipPlace || chipPlace.includes(p.name));
      if (match) {
        q.target = { x: match.x, z: match.z, top: null, label: chipPlace, place: match.name };
        q.place = chipPlace;
      }
      return q;
    }
  }
  return null;
}
