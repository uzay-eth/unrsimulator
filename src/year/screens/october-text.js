// Private-only October (month 3, "The N") UI copy and pure helpers.
// Chapter prose, checklist lines and captions come from opts.october.text (chapter previewText)
// and chapter().lines; this file holds only UI chrome and minimal structural fallbacks.
// Every new UI-only string is inventoried in docs/year/october/UI-COPY.md.
import { MONTHS, CHAPTER_ONE_MONTH, fmt } from './text.js';
import { CHAPTER_TWO_MONTH, SEPTEMBER_TICKS, sfmt, isSeptState, isAugustDone } from './september-text.js';

export const CHAPTER_THREE_MONTH = 'October';
export const CHAPTER_THREE_SHORT = 'Oct';
export const OCTOBER_TICKS = 3;

// New UI-only chrome strings.
export const OCT_TEXT = Object.freeze({
  'oct.start': 'Start October',
  'oct.mon': 'Oct',
  'ch3.chip.cfa': 'Church Fine Arts',
  'ch3.chip.trail': 'N trailhead',
  'ch3.chip.n': 'The N',
  'ch3.chip.foot': 'Paint on foot.',
  'oct.ride': 'Ride to the foothills',
  'ch3.paint': 'Paint the N',
  'ch3.view': 'View the hillside N',
  'ch3.local': 'Group painting is off. You can still visit the N.',
  'next.nov.soon': 'November opens soon.',
});

// Minimal structural fallbacks used only when opts.october.text / chapter().lines are omitted.
export const OCT_FALLBACK_TEXT = Object.freeze({
  'ch3.kicker': 'October · 3 of 10',
  'ch3.title': 'The N',
  'ch3.done': "That's October.",
  'ch3.t1': 'Walk to Church Fine Arts',
  'ch3.t2': 'Walk to the N trailhead',
  'ch3.t3': 'Paint the N',
});

export function ofmt(octDict, id, vars) {
  const raw = (octDict && typeof octDict[id] === 'string' && octDict[id])
    || OCT_TEXT[id]
    || OCT_FALLBACK_TEXT[id]
    || '';
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

export function isOctState(state) {
  return !!(state && state.month === 3);
}

export function isSeptDoneState(state) {
  return !!(isSeptState(state) && (state.doneDate || state.ticks >= SEPTEMBER_TICKS));
}

export function isOctDone(state) {
  return !!(isOctState(state) && (state.doneDate || state.ticks >= OCTOBER_TICKS));
}

export function octSayIdForTick(ticks) {
  if (ticks === 1) return 'ch3.say.cfa';
  if (ticks === 2) return 'ch3.say.trail';
  if (ticks === 3) return 'ch3.say.n';
  return null;
}

// Title Door 1 for September-done and October states; null defers to September.
export function octDoorState(dict, octDict, state) {
  if (isSeptDoneState(state)) {
    return {
      mode: 'start-october',
      title: ofmt(octDict, 'oct.start'),
      sub: fmt(dict, 'chip.done', { month: CHAPTER_TWO_MONTH }),
    };
  }
  if (!isOctState(state)) return null;
  if (isOctDone(state)) {
    return {
      mode: 'done',
      title: fmt(dict, 'chip.done', { month: CHAPTER_THREE_MONTH }),
      sub: ofmt(octDict, 'next.nov.soon'),
    };
  }
  return {
    mode: 'continue',
    title: fmt(dict, 'door.year.continue', { month: CHAPTER_THREE_MONTH }),
    sub: fmt(dict, 'door.year.sub'),
  };
}

export function octChecklistItems(octDict, state, { lines = null } = {}) {
  const ticks = state && Number.isInteger(state.ticks) ? state.ticks : 0;
  const fallback = [ofmt(octDict, 'ch3.t1'), ofmt(octDict, 'ch3.t2'), ofmt(octDict, 'ch3.t3')];
  const src = Array.isArray(lines) && lines.length >= OCTOBER_TICKS ? lines : fallback;
  return [0, 1, 2].map((i) => ({
    tick: i + 1,
    text: String(src[i] || fallback[i]),
    state: ticks >= i + 1 ? 'done' : ticks === i ? 'now' : 'next',
  }));
}

export function octChipPlaceName(octDict, state) {
  if (state.ticks === 0) return ofmt(octDict, 'ch3.chip.cfa');
  if (state.ticks === 1) return ofmt(octDict, 'ch3.chip.trail');
  if (state.ticks === 2) return ofmt(octDict, 'ch3.chip.n');
  return '';
}

function doneRow(dict, month, title, date) {
  return date
    ? { month, status: 'done', text: fmt(dict, 'year.row.done', { month, title, date }) }
    : { month, status: 'done', text: fmt(dict, 'chip.done', { month }) };
}

// Year page rows when September is done or October has begun.
// Returns null for every other state so September keeps its own page.
export function octYearPageRows(dict, septDict, octDict, state) {
  const inOct = isOctState(state);
  if (!inOct && !isSeptDoneState(state)) return null;
  const ch1Title = fmt(dict, 'ch1.title');
  const ch2Title = sfmt(septDict, 'ch2.title');
  const ch3Title = ofmt(octDict, 'ch3.title');
  const augDate = state.augustDate || null;
  const septDate = inOct ? state.septemberDate || null : state.doneDate || null;
  return MONTHS.map((month, idx) => {
    if (idx === 0) return doneRow(dict, month, ch1Title, augDate);
    if (idx === 1) return doneRow(dict, month, ch2Title, septDate);
    if (idx === 2) {
      if (!inOct) return { month, status: 'ready', text: sfmt(septDict, 'year.row.ready', { month, title: ch3Title }) };
      if (isOctDone(state)) return doneRow(dict, month, ch3Title, state.doneDate || null);
      return { month, status: 'now', text: fmt(dict, 'year.row.now', { month, title: ch3Title }) };
    }
    return { month, status: 'soon', text: fmt(dict, 'year.row.soon', { month }) };
  });
}

export { CHAPTER_ONE_MONTH, CHAPTER_TWO_MONTH, isAugustDone };
