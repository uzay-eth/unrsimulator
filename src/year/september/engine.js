import { listenForTabs, sameChapter, yearStorage } from '../engine.js';

const SAVE_KEY = 'unr.year.september.v1';
const AUGUST_TICKS = 4;
const SEPTEMBER_TICKS = 3;
const MAX_METRES_PER_SECOND = 20;
const WALK_AFTER_JUMP = 60;

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function localDate() {
  const date = new Date();
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// A September save on its own, before it is checked against the August it follows.
function parseState(saved) {
  try {
    const { month, hall, college, ticks, doneDate, augustDate } = JSON.parse(saved) ?? {};
    if (month !== 2 || typeof hall !== 'string' || typeof college !== 'string' || typeof augustDate !== 'string') return null;
    if (!Number.isInteger(ticks) || ticks < 0 || ticks > SEPTEMBER_TICKS) return null;
    if (ticks === SEPTEMBER_TICKS ? !isDate(doneDate) : doneDate !== null) return null;
    return Object.freeze({ month, hall, college, ticks, doneDate, augustDate });
  } catch {
    return null;
  }
}

function fits(september, august) {
  return august?.ticks === AUGUST_TICKS && september.hall === august.hall && september.college === august.college &&
    september.augustDate === august.doneDate;
}

function readState(saved, august) {
  if (august?.ticks !== AUGUST_TICKS) return null;
  const state = parseState(saved);
  return state && fits(state, august) ? state : null;
}

export function withSeptember(august, env) {
  const year = new EventTarget();
  let storage;
  let september = null;
  let persistent = false;
  let active = false;
  let bellDeadline = null;
  let previous = null;
  let sawOutside = false;
  let walkRemaining = 0;

  try {
    storage = yearStorage(env);
    if (storage) {
      const saved = storage.getItem(SAVE_KEY);
      persistent = true;
      september = readState(saved, august.state);
    }
  } catch {
    // September can be played in memory when storage is blocked or the save is damaged.
  }

  function write() {
    if (!storage) return;
    try {
      if (september) storage.setItem(SAVE_KEY, JSON.stringify(september));
      else storage.removeItem(SAVE_KEY);
      persistent = true;
    } catch {
      persistent = false;
    }
  }

  function readRaw() {
    try { return storage ? storage.getItem(SAVE_KEY) : undefined; } catch { return undefined; }
  }

  // What this tab should hold after another tab's write (see src/year/engine.js). `undefined` keeps this tab's state.
  function merged(raw) {
    const prior = august.state;
    const stored = readState(raw, prior);
    if (stored) {
      if (!sameChapter(stored, september)) return stored;
      if (stored.ticks > september.ticks || (stored.ticks === september.ticks && stored.doneDate !== september.doneDate)) return stored;
      return undefined;
    }
    if (!september) return undefined;
    // The August under this September changed (another run, or the year started over in another tab).
    if (!fits(september, prior)) return null;
    if (raw === null && persistent) return null;
    return undefined;
  }

  function adopt(next) {
    const sameRun = sameChapter(september, next);
    if (next?.ticks !== september?.ticks) bellDeadline = null;
    september = next;
    persistent = true;
    sawOutside = false;
    if (!sameRun) {
      active = false;
      bellDeadline = null;
      clearVisit();
      walkRemaining = 0;
    }
  }

  function takeIn(announce = true, opts = null) {
    const raw = readRaw();
    if (opts?.removed && september && persistent) {
      const old = opts.cleared ? null : parseState(opts.oldValue);
      if (opts.cleared || !opts.oldValue || sameChapter(old, september)) {
        const stored = readState(raw, august.state);
        adopt(null);
        if (announce) emit('sync', year.state);
        if (stored) {
          adopt(stored);
          if (announce) emit('sync', year.state);
        }
        return true;
      }
    }
    const next = merged(raw);
    if (next === undefined) {
      if (september && raw && sameChapter(parseState(raw), september) && parseState(raw).ticks < september.ticks) write();
      return false;
    }
    adopt(next);
    if (announce) emit('sync', year.state);
    return true;
  }

  // As in August: a start takes over the same run if the store holds it; a step merges with the store first.
  function save(kind) {
    if (!storage) return 'written';
    if (kind !== 'reset') {
      const raw = readRaw();
      if (raw !== undefined) {
        const stored = parseState(raw);
        if (sameChapter(stored, september)) {
          if (stored.ticks >= september.ticks) {
            september = stored;
            persistent = true;
            return 'adopted';
          }
        } else if (kind === 'tick' && (stored || (raw === null && persistent))) {
          const mine = september;
          august.takeIn?.(false);
          takeIn(false);
          if (september !== mine) return 'replaced';
        }
      }
    }
    write();
    return 'written';
  }

  function emit(type, detail) {
    year.dispatchEvent(new CustomEvent(type, { detail }));
  }

  for (const type of ['chapter', 'tick', 'done']) {
    august.addEventListener(type, ({ detail }) => {
      if (!september) emit(type, detail);
    });
  }
  august.addEventListener('sync', () => {
    if (takeIn(false) || !september) emit('sync', year.state);
  });
  listenForTabs(env, SAVE_KEY, takeIn);

  function clearVisit() {
    previous = null;
    sawOutside = false;
  }

  function restartAtHall() {
    clearVisit();
    walkRemaining = 0;
    // The chapter listener spawns at the hall and can arm a fresh bell for tick zero.
    bellDeadline = null;
    active = true;
    emit('chapter', september);
  }

  function jump() {
    if (!september) return august.jump();
    // Retry waits for the actual hall teleport before the next attempt exists.
    if (september.ticks === 0 && bellDeadline === null) return;
    clearVisit();
    walkRemaining = WALK_AFTER_JUMP;
    if (september.ticks === 0) bellDeadline = 0;
  }

  function remainingBell(nowMs) {
    if (bellDeadline === null || !Number.isFinite(nowMs)) return 0;
    return Math.max(0, (bellDeadline - nowMs) / 1000);
  }

  function sample(observation) {
    if (!september) return august.sample(observation);
    if (!active || september.ticks === SEPTEMBER_TICKS) return;

    const { x, z, onFoot, airborne = false, nowMs, inside, outside, dawn } = observation;
    if (![x, z, nowMs].every(Number.isFinite) || (previous && nowMs < previous.nowMs)) return;
    // Flying to the park is allowed. Keep any search-jump debt, but measure
    // walking again only after landing. An airborne sample can never finish.
    if (airborne && september.ticks === 2) {
      clearVisit();
      return;
    }
    if (airborne || (september.ticks === 0 && observation.riding)) {
      jump();
      return;
    }

    if (previous) {
      const metres = Math.hypot(x - previous.x, z - previous.z);
      const maxMetres = (nowMs - previous.nowMs) * MAX_METRES_PER_SECOND / 1000;
      if (metres > maxMetres) jump();
      else if (onFoot && previous.onFoot) walkRemaining = Math.max(0, walkRemaining - metres);
    }
    previous = { x, z, nowMs, onFoot };

    if (!onFoot) {
      sawOutside = false;
      return;
    }

    if (september.ticks === 2) {
      if (walkRemaining > 0 || !inside || !dawn) return;
    } else {
      if (!inside) {
        if (outside) sawOutside = true;
        return;
      }
      const eligible = sawOutside && walkRemaining === 0;
      sawOutside = false;
      if (!eligible || (september.ticks === 0 && remainingBell(nowMs) === 0)) return;
    }

    const ticks = september.ticks + 1;
    const done = ticks === SEPTEMBER_TICKS;
    september = Object.freeze({
      ...september,
      ticks,
      doneDate: done ? localDate() : null,
    });
    sawOutside = false;
    bellDeadline = null;
    if (save('tick') === 'replaced' || september.ticks !== ticks) {
      emit('sync', year.state);
      return;
    }
    const snapshot = september;
    emit('tick', snapshot);
    if (done) emit('done', snapshot);
  }

  return Object.defineProperties(year, {
    state: { get: () => september ?? august.state },
    persistent: { get: () => august.persistent && (!september || persistent) },
    start: { value: august.start },
    resume: { value() {
      august.takeIn?.();
      takeIn();
      if (!september) return august.resume();
      restartAtHall();
    } },
    reset: { value() {
      september = null;
      active = false;
      bellDeadline = null;
      clearVisit();
      walkRemaining = 0;
      save('reset');
      august.reset();
    } },
    jump: { value: jump },
    sample: { value: sample },
    startSeptember: { value() {
      if (september) return;
      // Begin on the August the store holds now, not on one another tab has since removed.
      august.takeIn?.();
      takeIn();
      if (september) { restartAtHall(); return; }
      const completed = august.state;
      if (completed?.ticks !== AUGUST_TICKS) return;
      september = Object.freeze({
        month: 2,
        hall: completed.hall,
        college: completed.college,
        ticks: 0,
        doneDate: null,
        augustDate: completed.doneDate,
      });
      save('start');
      restartAtHall();
    } },
    retryBell: { value() {
      if (active && september?.ticks === 0) restartAtHall();
    } },
    beginBell: { value(parSeconds, nowMs) {
      if (!active || september?.ticks !== 0 || bellDeadline !== null) return;
      if (!Number.isFinite(parSeconds) || parSeconds <= 0 || !Number.isFinite(nowMs)) return;
      const deadline = nowMs + parSeconds * 1000;
      if (Number.isFinite(deadline)) bellDeadline = deadline;
    } },
    remainingBell: { value: remainingBell },
    takeIn: { value: (announce = true) => {
      const a = august.takeIn?.(announce);
      const s = takeIn(announce);
      return !!(a || s);
    } },
  });
}
