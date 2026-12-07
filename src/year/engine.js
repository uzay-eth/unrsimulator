const SAVE_KEY = 'unr.year.v1';
const AUGUST_TICKS = 4;
const MAX_METRES_PER_SECOND = 20;
const WALK_AFTER_JUMP = 60;
const LAKE_CHECK_MS = 1000;

function hasChoices(hall, college) {
  return typeof hall === 'string' && hall.length > 0 && typeof college === 'string' && college.length > 0;
}

function readState(saved) {
  try {
    const { hall, college, ticks, doneDate } = JSON.parse(saved) ?? {};
    if (!hasChoices(hall, college) || !Number.isInteger(ticks) || ticks < 0 || ticks > AUGUST_TICKS) return null;
    if (ticks < AUGUST_TICKS && doneDate !== null) return null;
    if (ticks === AUGUST_TICKS && (typeof doneDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doneDate))) return null;
    return Object.freeze({ hall, college, ticks, doneDate });
  } catch {
    return null;
  }
}

// Several tabs share one save per chapter. A tab reads the save before it writes and listens for the other tabs'
// writes (storage), and again when a page comes back from the back/forward cache (pageshow). Within one run the
// step count only grows, so the further state wins; a run another tab started, or a save another tab removed
// (the year started over), is taken over as it is. A state taken in this way reaches the screens as 'sync', never
// as 'tick' or 'done', so no step is celebrated twice. `env` lets tests give each tab its own storage and events.
export function yearStorage(env) {
  return env && 'storage' in env ? env.storage : globalThis.localStorage;
}

export function onYearEvent(env, type, listener) {
  try {
    if (env?.on) env.on(type, listener);
    else globalThis.addEventListener?.(type, listener);
  } catch { /* No events: this tab still merges when it saves. */ }
}

export function listenForTabs(env, key, takeIn) {
  onYearEvent(env, 'storage', (event) => {
    if (event?.key === key || event?.key === null) {
      const removed = event.key === null || event.newValue === null;
      takeIn(true, removed ? { removed: true, cleared: event.key === null, oldValue: event.oldValue ?? null } : undefined);
    }
  });
  onYearEvent(env, 'pageshow', (event) => {
    if (event?.persisted) takeIn();
  });
}

/** True when two states are the same chapter of the same run (the step count may differ). */
export function sameChapter(a, b) {
  return !!a && !!b && (a.month ?? 1) === (b.month ?? 1) && a.hall === b.hall && a.college === b.college &&
    a.augustDate === b.augustDate && a.septemberDate === b.septemberDate;
}

function localDate() {
  const date = new Date();
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createYear(env) {
  const relaxedArrival = !!env?.relaxedArrival;
  const year = new EventTarget();
  let storage;
  let state = null;
  let persistent = false;
  let active = false;
  let previous = null;
  let sawOutside = false;
  let walkRemaining = 0;
  let nextLakeCheck = -Infinity;

  try {
    storage = yearStorage(env);
    if (storage) {
      state = readState(storage.getItem(SAVE_KEY));
      persistent = true;
    }
  } catch {
    // The year can still be played in memory if the browser blocks storage.
  }

  function write() {
    try {
      if (state) storage.setItem(SAVE_KEY, JSON.stringify(state));
      else storage.removeItem(SAVE_KEY);
      persistent = true;
    } catch {
      persistent = false;
    }
  }

  // What another tab left in the store, as this tab should hold it. `undefined` keeps this tab's state.
  function merged(raw) {
    const stored = readState(raw);
    if (stored) {
      if (!sameChapter(stored, state)) return stored;
      if (stored.ticks > state.ticks || (stored.ticks === state.ticks && stored.doneDate !== state.doneDate)) return stored;
      return undefined;
    }
    // A removed save is the year started over in another tab. Keep a state this tab never managed to store.
    if (raw === null && state && persistent) return null;
    return undefined;
  }

  function adopt(next) {
    const sameRun = sameChapter(state, next);
    state = next;
    persistent = true;
    sawOutside = false;
    nextLakeCheck = -Infinity;
    if (!sameRun) {
      active = false;
      clearVisit();
      walkRemaining = 0;
    }
  }

  // Read the store and take in another tab's state. Returns true when this tab's state changed.
  function takeIn(announce = true, opts = null) {
    if (!storage) return false;
    let raw;
    try { raw = storage.getItem(SAVE_KEY); } catch { return false; }
    // A late-delivered removal/clear event after another tab restarted with the same hall & college:
    // drop the pre-removal run instead of writing its old step count back over the fresh run.
    if (opts?.removed && state && persistent) {
      const old = opts.cleared ? null : readState(opts.oldValue);
      if (opts.cleared || !opts.oldValue || sameChapter(old, state)) {
        const stored = readState(raw);
        adopt(null);
        if (announce) emit('sync');
        if (stored) {
          adopt(stored);
          if (announce) emit('sync');
        }
        return true;
      }
    }
    const next = merged(raw);
    if (next === undefined) {
      // The store holds less of this run than this tab: an older tab wrote it. Put this tab's state back.
      if (state && readState(raw)?.ticks < state.ticks) write();
      return false;
    }
    adopt(next);
    if (announce) emit('sync');
    return true;
  }

  // A start writes a new run unless the store already holds that run. A step merges with the store first:
  // the same run further on is taken over; another run, or a save removed since, is the other tab's deliberate act.
  function save(kind) {
    if (!storage) return 'written';
    if (kind !== 'reset') {
      let raw;
      try { raw = storage.getItem(SAVE_KEY); } catch { raw = undefined; }
      if (raw !== undefined) {
        const stored = readState(raw);
        if (sameChapter(stored, state)) {
          if (stored.ticks >= state.ticks) {
            state = stored;
            persistent = true;
            return 'adopted';
          }
        } else if (kind === 'tick' && (stored || (raw === null && persistent))) {
          takeIn(false);
          return 'replaced';
        }
      }
    }
    write();
    return 'written';
  }

  function emit(type, snapshot = state) {
    year.dispatchEvent(new CustomEvent(type, { detail: snapshot }));
  }

  function clearVisit() {
    previous = null;
    sawOutside = false;
    nextLakeCheck = -Infinity;
  }

  function jump() {
    clearVisit();
    walkRemaining = WALK_AFTER_JUMP;
  }

  function sample({ x, z, onFoot, airborne = false, lowBroom = false, nowMs, inside, outside, sunset }) {
    if (!active || state.ticks === AUGUST_TICKS) return;
    if (![x, z, nowMs].every(Number.isFinite) || (previous && nowMs < previous.nowMs)) return;

    if (relaxedArrival) {
      previous = { x, z, nowMs, onFoot };
      if (state.ticks === 2 && outside) sawOutside = true;
      // A broom (or any airborne pass, including a low one) never finishes the step. Land, then walk to the spot.
      if (airborne || lowBroom) return;
      if (state.ticks === 3) {
        if (nowMs < nextLakeCheck) return;
        nextLakeCheck = nowMs + LAKE_CHECK_MS;
        if (!inside || !sunset || !onFoot) return;
      } else if (!inside || !onFoot) {
        return;
      } else if (state.ticks === 2 && !sawOutside) {
        // Pack Place (Argenta Hall) door sits inside its arrival box: require an approach from outside so reloading never auto-completes.
        return;
      }
    } else {
      if (airborne) { jump(); return; }

      if (previous) {
        const metres = Math.hypot(x - previous.x, z - previous.z);
        const maxMetres = (nowMs - previous.nowMs) * MAX_METRES_PER_SECOND / 1000;
        if (metres > maxMetres) jump();
        else if (onFoot && previous.onFoot) walkRemaining = Math.max(0, walkRemaining - metres);
      }
      previous = { x, z, nowMs, onFoot };

      if (state.ticks === 3) {
        if (nowMs < nextLakeCheck) return;
        nextLakeCheck = nowMs + LAKE_CHECK_MS;
        if (walkRemaining > 0 || !inside || !sunset) return;
      } else {
        if (outside) sawOutside = true;
        if (!inside) return;

        // The statue and Pack Place require an entry. A missed entry needs another approach.
        const eligible = onFoot && walkRemaining === 0 && (state.ticks === 1 || sawOutside);
        sawOutside = false;
        if (!eligible) return;
      }
    }

    const ticks = state.ticks + 1;
    state = Object.freeze({ ...state, ticks, doneDate: ticks === AUGUST_TICKS ? localDate() : null });
    sawOutside = false;
    // Another tab may have walked this step (keep its date) or further ones (show them without a ceremony).
    if (save('tick') === 'replaced' || state.ticks !== ticks) {
      emit('sync');
      return;
    }
    const snapshot = state;
    emit('tick', snapshot);
    if (ticks === AUGUST_TICKS) emit('done', snapshot);
  }

  listenForTabs(env, SAVE_KEY, takeIn);

  return Object.defineProperties(year, {
    state: { get: () => state },
    persistent: { get: () => persistent },
    start: { value(hall, college) {
      if (state || !hasChoices(hall, college)) return;
      state = Object.freeze({ hall, college, ticks: 0, doneDate: null });
      active = true;
      save('start');
      emit('chapter');
    } },
    resume: { value() {
      takeIn();
      if (!state) return;
      clearVisit();
      active = true;
      emit('chapter');
    } },
    reset: { value() {
      state = null;
      active = false;
      clearVisit();
      walkRemaining = 0;
      save('reset');
    } },
    jump: { value: jump },
    sample: { value: sample },
    takeIn: { value: (announce = true) => takeIn(announce) },
  });
}
