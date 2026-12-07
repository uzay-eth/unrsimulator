import { listenForTabs, sameChapter, yearStorage } from '../engine.js';

const SAVE_KEY = 'unr.year.october.v1';
const WALK_AFTER_SHORTCUT = 60;
const MAX_METRES_PER_SECOND = 20;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0')).join('-');
}

// An October save on its own, before it is checked against the September it follows.
function parseState(raw) {
  try {
    const { month, ticks, hall, college, doneDate, augustDate, septemberDate } = JSON.parse(raw) ?? {};
    if (month !== 3 || typeof hall !== 'string' || typeof college !== 'string' ||
        typeof augustDate !== 'string' || typeof septemberDate !== 'string') return null;
    if (!Number.isInteger(ticks) || ticks < 0 || ticks > 3 || (ticks === 3 ? !validDate(doneDate) : doneDate !== null)) return null;
    return Object.freeze({ month, ticks, hall, college, doneDate, augustDate, septemberDate });
  } catch {
    return null;
  }
}

function fits(state, prior) {
  return prior?.month === 2 && prior.ticks === 3 && state.hall === prior.hall && state.college === prior.college &&
    state.augustDate === prior.augustDate && state.septemberDate === prior.doneDate;
}

function readState(raw, prior) {
  if (prior?.month !== 2 || prior.ticks !== 3) return null;
  const state = parseState(raw);
  return state && fits(state, prior) ? state : null;
}

export function withOctober(september, env) {
  const year = new EventTarget();
  let state = null, storage, persistent = false, active = false;
  let previous = null, outsideSeen = false, metresOwed = 0, paintReady = false;

  try {
    storage = yearStorage(env);
    if (storage) {
      state = readState(storage.getItem(SAVE_KEY), september.state);
      persistent = true;
    }
  } catch { /* A damaged save or unavailable storage still allows offline play. */ }

  function write() {
    if (!storage) return;
    try {
      if (state) storage.setItem(SAVE_KEY, JSON.stringify(state));
      else storage.removeItem(SAVE_KEY);
      persistent = true;
    } catch { persistent = false; }
  }
  function readRaw() {
    try { return storage ? storage.getItem(SAVE_KEY) : undefined; } catch { return undefined; }
  }

  // What this tab should hold after another tab's write (see src/year/engine.js). `undefined` keeps this tab's state.
  function merged(raw) {
    const prior = september.state;
    const stored = readState(raw, prior);
    if (stored) {
      if (!sameChapter(stored, state)) return stored;
      if (stored.ticks > state.ticks || (stored.ticks === state.ticks && stored.doneDate !== state.doneDate)) return stored;
      return undefined;
    }
    if (!state) return undefined;
    if (!fits(state, prior)) return null;
    if (raw === null && persistent) return null;
    return undefined;
  }
  function adopt(next) {
    const sameRun = sameChapter(state, next);
    state = next;
    persistent = true;
    outsideSeen = false;
    paintReady = false;
    if (!sameRun) {
      active = false;
      metresOwed = 0;
      clearVisit();
    }
  }
  function takeIn(announce = true, opts = null) {
    const raw = readRaw();
    if (opts?.removed && state && persistent) {
      const old = opts.cleared ? null : parseState(opts.oldValue);
      if (opts.cleared || !opts.oldValue || sameChapter(old, state)) {
        const stored = readState(raw, september.state);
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
      if (state && raw && sameChapter(parseState(raw), state) && parseState(raw).ticks < state.ticks) write();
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
        if (sameChapter(stored, state)) {
          if (stored.ticks >= state.ticks) {
            state = stored;
            persistent = true;
            return 'adopted';
          }
        } else if (kind === 'tick' && (stored || (raw === null && persistent))) {
          const mine = state;
          september.takeIn?.(false);
          takeIn(false);
          if (state !== mine) return 'replaced';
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
    september.addEventListener(type, ({ detail }) => { if (!state) emit(type, detail); });
  }
  september.addEventListener('sync', () => {
    if (takeIn(false) || !state) emit('sync', year.state);
  });
  listenForTabs(env, SAVE_KEY, takeIn);

  function clearVisit() {
    previous = null;
    outsideSeen = false;
    paintReady = false;
  }
  function resume() {
    september.takeIn?.();
    takeIn();
    if (!state) return september.resume();
    clearVisit();
    active = true;
    emit('chapter', state);
  }
  function jump() {
    if (!state) return september.jump();
    clearVisit();
    metresOwed = WALK_AFTER_SHORTCUT;
  }
  function advance() {
    const ticks = state.ticks + 1;
    state = Object.freeze({ ...state, ticks, doneDate: ticks === 3 ? localDate() : null });
    outsideSeen = false;
    paintReady = false;
    if (save('tick') === 'replaced' || state.ticks !== ticks) {
      emit('sync', year.state);
      return false;
    }
    const snapshot = state;
    emit('tick', snapshot);
    if (ticks === 3) emit('done', snapshot);
  }
  function sample(observation) {
    if (!state) return september.sample(observation);
    if (!active || state.ticks === 3) return;
    paintReady = false;
    const { x, z, nowMs, onFoot, airborne, riding, inside, outside } = observation;
    if (![x, z, nowMs].every(Number.isFinite) || (previous && previous.nowMs > nowMs)) return;
    if (airborne || riding) { jump(); return; }
    if (!onFoot) { clearVisit(); return; }
    if (previous) {
      const metres = Math.hypot(x - previous.x, z - previous.z);
      const elapsed = nowMs - previous.nowMs;
      // A click can resample within one 100 ms browser clock bucket. Keep the
      // previous point until time advances so repeated clicks cannot pay debt.
      const availableMs = elapsed || 100;
      if (metres > availableMs * MAX_METRES_PER_SECOND / 1000) jump();
      else if (elapsed > 0) metresOwed = Math.max(0, metresOwed - metres);
    }
    if (previous?.nowMs !== nowMs) previous = { x, z, nowMs };
    if (state.ticks === 2) {
      paintReady = !!inside && metresOwed === 0;
    } else if (inside) {
      if (outsideSeen && metresOwed === 0) advance();
      outsideSeen = false;
    } else if (outside) outsideSeen = true;
  }

  return Object.defineProperties(year, {
    state: { get: () => state ?? september.state },
    persistent: { get: () => september.persistent && (!state || persistent) },
    start: { value: september.start },
    startSeptember: { value: september.startSeptember },
    retryBell: { value: september.retryBell },
    beginBell: { value: september.beginBell },
    remainingBell: { value: september.remainingBell },
    resume: { value: resume },
    jump: { value: jump },
    sample: { value: sample },
    reset: { value() {
      state = null;
      active = false;
      metresOwed = 0;
      clearVisit();
      save('reset');
      september.reset();
    } },
    startOctober: { value() {
      if (state) return;
      // Begin on the September the store holds now, not on one another tab has since removed.
      september.takeIn?.();
      takeIn();
      if (state) { resume(); return; }
      const prior = september.state;
      if (prior?.month !== 2 || prior.ticks !== 3) return;
      state = Object.freeze({ month: 3, ticks: 0, hall: prior.hall, college: prior.college,
        augustDate: prior.augustDate, septemberDate: prior.doneDate, doneDate: null });
      save('start');
      resume();
    } },
    atN: { get: () => paintReady },
    finishAtN: { value() {
      if (!paintReady) return false;
      return advance() !== false;
    } },
    takeIn: { value: (announce = true) => {
      const s = september.takeIn?.(announce);
      const o = takeIn(announce);
      return !!(s || o);
    } },
  });
}
