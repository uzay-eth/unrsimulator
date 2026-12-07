// Private-only September (month 2, "Up at dawn") UI copy and pure helpers.
// Consumes checked chapter preview strings from opts.september.text (TEXT-NEW.md),
// opts.september.fact, and chapter().lines; avoids duplicating chapter narrative here.
// Every new UI-only string is inventoried in docs/year/september/UI-COPY.md.
import {
  MONTHS,
  CHAPTER_ONE_MONTH,
  FALLBACK_COLLEGES,
  fmt,
  isUnsureCollege,
  labelFor,
} from './text.js';

export const CHAPTER_TWO_MONTH = 'September';
export const CHAPTER_TWO_SHORT = 'Sep';
export const SEPTEMBER_TICKS = 3;

// New UI-only chrome strings not supplied by chapter previewText or August first-year-TEXT.md.
export const SEPT_TEXT = Object.freeze({
  'sept.start': 'Start September',
  'sept.mon': 'Sep',
  'ch2.chip.advising': 'Advising Center',
  'ch2.chip.kc': 'Knowledge Center',
  'ch2.chip.park': 'Rancho San Rafael',
  'ch2.chip.ride': 'Broom allowed. Get off to finish.',
  'ch2.chip.groundRide': 'Get off to finish.',
  'ch2.bell.wait': 'Bell in {time}',
  'ch2.bell.missed': 'Missed the bell.',
  'ch2.bell.retry': 'Retry',
  'next.oct.soon': 'October opens soon.',
  'year.row.ready': '{month}: {title}',
});

// Minimal structural fallbacks used only when opts.september.text / chapter().lines are omitted.
export const SEPT_FALLBACK_TEXT = Object.freeze({
  'ch2.kicker': 'September · 2 of 10',
  'ch2.title': 'Up at dawn',
  'ch2.done': "That's September.",
  'ch2.t1': 'Walk to {building}',
  'ch2.t1.unsure': 'Walk to the Advising Center in the Pennington Student Achievement Center',
  'ch2.t2': 'Find the Mathewson-IGT Knowledge Center',
  'ch2.t3': 'Be in Rancho San Rafael Regional Park at dawn',
  'ch2.t3.skip': 'Skip to dawn',
});

export function sfmt(septDict, id, vars) {
  const raw = (septDict && typeof septDict[id] === 'string' && septDict[id])
    || SEPT_TEXT[id]
    || SEPT_FALLBACK_TEXT[id]
    || '';
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

export function isSeptState(state) {
  return !!(state && state.month === 2);
}

export function isAugustDone(state) {
  return !!(state && !isSeptState(state) && (state.doneDate || state.ticks >= 4));
}

export function isSeptDone(state) {
  return !!(isSeptState(state) && (state.doneDate || state.ticks >= SEPTEMBER_TICKS));
}

export function isChapterDone(state) {
  return isSeptState(state) ? isSeptDone(state) : isAugustDone(state);
}

export function septSayIdForTick(ticks, collegeId, colleges = FALLBACK_COLLEGES) {
  if (ticks === 1) return isUnsureCollege(collegeId, colleges) ? 'ch2.say.advising' : 'ch2.say.building';
  if (ticks === 2) return 'ch2.say.kc';
  if (ticks === 3) return 'ch2.say.park';
  return null;
}

export function formatBellSeconds(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  if (seconds <= 0) return 0;
  return Math.max(1, Math.ceil(seconds));
}

export function formatBellClock(wholeSeconds) {
  if (typeof wholeSeconds !== 'number' || !Number.isFinite(wholeSeconds)) return '';
  const whole = Math.max(0, Math.ceil(wholeSeconds));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function septDoorState(dict, septDict, state) {
  if (!state) return null;
  if (isAugustDone(state)) {
    return {
      mode: 'start-september',
      title: sfmt(septDict, 'sept.start'),
      sub: fmt(dict, 'chip.done', { month: CHAPTER_ONE_MONTH }),
    };
  }
  if (!isSeptState(state)) return null;
  if (isSeptDone(state)) {
    return {
      mode: 'done',
      title: fmt(dict, 'chip.done', { month: CHAPTER_TWO_MONTH }),
      sub: sfmt(septDict, 'next.oct.soon'),
    };
  }
  return {
    mode: 'continue',
    title: fmt(dict, 'door.year.continue', { month: CHAPTER_TWO_MONTH }),
    sub: fmt(dict, 'door.year.sub'),
  };
}

export function septChecklistItems(septDict, state, { building = '', colleges = FALLBACK_COLLEGES, lines = null } = {}) {
  const ticks = state && Number.isInteger(state.ticks) ? state.ticks : 0;
  const unsure = isUnsureCollege(state?.college, colleges);
  const fallback = [
    unsure
      ? sfmt(septDict, 'ch2.t1.unsure')
      : sfmt(septDict, 'ch2.t1', { building: building || labelFor(colleges, state?.college) }),
    sfmt(septDict, 'ch2.t2'),
    sfmt(septDict, 'ch2.t3'),
  ];
  const src = Array.isArray(lines) && lines.length >= SEPTEMBER_TICKS ? lines : fallback;
  return [0, 1, 2].map((i) => ({
    tick: i + 1,
    text: String(src[i] || fallback[i]),
    state: ticks >= i + 1 ? 'done' : ticks === i ? 'now' : 'next',
  }));
}

export function septYearPageRows(dict, septDict, state) {
  const ch1Title = fmt(dict, 'ch1.title');
  const ch2Title = sfmt(septDict, 'ch2.title');
  const inSept = isSeptState(state);
  const augDone = isAugustDone(state);
  const septDone = isSeptDone(state);

  return MONTHS.map((month, idx) => {
    if (idx === 0) {
      if (inSept) {
        return {
          month,
          status: 'done',
          text: state.augustDate
            ? fmt(dict, 'year.row.done', { month, title: ch1Title, date: state.augustDate })
            : fmt(dict, 'chip.done', { month }),
        };
      }
      if (state?.doneDate) {
        return { month, status: 'done', text: fmt(dict, 'year.row.done', { month, title: ch1Title, date: state.doneDate }) };
      }
      if (augDone) {
        return { month, status: 'done', text: fmt(dict, 'chip.done', { month }) };
      }
      return { month, status: 'now', text: fmt(dict, 'year.row.now', { month, title: ch1Title }) };
    }
    if (idx === 1) {
      if (inSept) {
        if (septDone) {
          return {
            month,
            status: 'done',
            text: state.doneDate
              ? fmt(dict, 'year.row.done', { month, title: ch2Title, date: state.doneDate })
              : fmt(dict, 'chip.done', { month }),
          };
        }
        return { month, status: 'now', text: fmt(dict, 'year.row.now', { month, title: ch2Title }) };
      }
      if (augDone) {
        return { month, status: 'ready', text: sfmt(septDict, 'year.row.ready', { month, title: ch2Title }) };
      }
      return { month, status: 'soon', text: fmt(dict, 'year.row.soon', { month }) };
    }
    return { month, status: 'soon', text: fmt(dict, 'year.row.soon', { month }) };
  });
}

export function septChipPlaceName(septDict, state, { building = '', colleges = FALLBACK_COLLEGES } = {}) {
  if (state.ticks === 0) {
    return isUnsureCollege(state.college, colleges)
      ? sfmt(septDict, 'ch2.chip.advising')
      : building || labelFor(colleges, state.college);
  }
  if (state.ticks === 1) return sfmt(septDict, 'ch2.chip.kc');
  if (state.ticks === 2) return sfmt(septDict, 'ch2.chip.park');
  return '';
}
