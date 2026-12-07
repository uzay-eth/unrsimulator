// Approved copy and pure formatting helpers for A First Year at Nevada (cut one).
// Verbatim source: docs/designs/first-year-TEXT.md. Chapter module supplies the live dictionary;
// these fallbacks match it word-for-word if a key is omitted.

export const MONTHS = [
  'August', 'September', 'October', 'November', 'December',
  'January', 'February', 'March', 'April', 'May',
];

export const CHAPTER_ONE_MONTH = 'August';
export const CHAPTER_ONE_SHORT = 'Aug';

export const FALLBACK_HALLS = [
  { id: 'argenta', label: 'Argenta' },
  { id: 'great-basin', label: 'Great Basin' },
  { id: 'juniper', label: 'Juniper' },
  { id: 'manzanita', label: 'Manzanita' },
  { id: 'nevada-llc', label: 'Nevada LLC' },
  { id: 'nye', label: 'Nye' },
  { id: 'peavine', label: 'Peavine' },
  { id: 'sierra', label: 'Sierra' },
];

export const FALLBACK_COLLEGES = [
  { id: 'cabnr', label: 'Agriculture, Biotechnology and Natural Resources' },
  { id: 'business', label: 'Business' },
  { id: 'education', label: 'Education and Human Development' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'liberal-arts', label: 'Liberal Arts' },
  { id: 'science', label: 'Science' },
  { id: 'nursing', label: 'Nursing' },
  { id: 'unsure', label: 'Not sure yet' },
];

export const FALLBACK_TEXT = Object.freeze({
  'door.year': 'Start your year',
  'door.year.continue': 'Continue: {month}',
  'door.walk': 'Just walk around',
  'door.year.sub': 'August to May, one month at a time.',
  'door.walk.sub': 'The whole campus, no plan.',
  disclaimer: 'Independent fan project. Not affiliated with or endorsed by the University of Nevada, Reno.',

  'who.title': 'Who are you?',
  'who.hall': 'Where do you live?',
  'who.hall.note': "First-year halls, from the university's housing page.",
  'who.college': 'What did you come to study?',
  'who.look': 'How do you look?',
  'who.go': 'Move in',
  'who.back': 'Back',
  'who.later': 'To change these later, start the year over.',

  'ch1.kicker': 'August · 1 of 10',
  'ch1.title': 'Move-in',
  'ch1.body': 'Your boxes are in {hall}. NevadaFIT starts in the morning, and classes start a week after it. Learn the way first.',

  'ch1.t1': 'Find the Quad and the John Mackay statue',
  'ch1.t2': 'Find {building}',
  'ch1.t2.unsure': 'Find the Advising Center in the Pennington Student Achievement Center',
  'ch1.t3': 'Eat at Pack Place, inside Argenta Hall',
  'ch1.t4': 'Watch the sun go down at Manzanita Lake',
  'ch1.t4.wait': 'Sunset is in {m} min.',
  'ch1.t4.skip': 'Skip to sunset',

  'ch1.say.statue': "John Mackay's statue was unveiled here in 1908, the day the mining school beside it was dedicated.",
  'ch1.say.building': "Your college's offices are here. Remember the way back.",
  'ch1.say.advising': 'The Advising Center is in here, for when you start choosing.',
  'ch1.say.pack': 'Pack Place is all-you-care-to-eat. You take a tray.',
  'ch1.say.lake': 'The lake was an irrigation ditch until it was dammed in 1911.',
  'ch1.done': "That's August.",

  chip: '{mon} · {place} · {n} m',
  'chip.done': '{month} · done',
  'chip.open': 'Tap for the list',
  'year.title': 'Your year',
  'year.row.done': '{month}: {title}, done on {date}',
  'year.row.now': '{month}: {title}, now',
  'year.row.soon': '{month}: opens soon',
  'year.reset': 'Start over',
  'year.reset.ask': 'Start the year again from August? Your look and the things in your bag stay.',
  'year.reset.yes': 'Start over',
  'year.reset.no': 'Keep going',
  'year.saved': 'Saved on this device only.',

  'next.soon': 'September opens soon. Until then, the campus is yours.',
  'next.walk': 'Keep walking',

  'off.storage': "This browser won't keep your year after you close it.",
});

export function fmt(dict, id, vars) {
  const raw = (dict && typeof dict[id] === 'string' && dict[id]) || FALLBACK_TEXT[id] || '';
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

export function isUnsureCollege(collegeId, colleges = FALLBACK_COLLEGES) {
  const entry = Array.isArray(colleges) ? colleges.find((c) => c.id === collegeId) : null;
  if (entry && /not\s*sure/i.test(String(entry.label || ''))) return true;
  return /^(unsure|not[_-]?sure|not[_-]?sure[_-]?yet|undecided|none)$/i.test(String(collegeId || ''));
}

export function defaultCollegeId(colleges = FALLBACK_COLLEGES) {
  const list = Array.isArray(colleges) && colleges.length ? colleges : FALLBACK_COLLEGES;
  const unsure = list.find((c) => isUnsureCollege(c.id, list));
  return unsure ? unsure.id : list[list.length - 1].id;
}

export function pickRandomHallId(halls = FALLBACK_HALLS, rng = Math.random) {
  const list = Array.isArray(halls) && halls.length ? halls : FALLBACK_HALLS;
  const i = Math.floor(Math.max(0, Math.min(0.999999, rng())) * list.length);
  return list[i].id;
}

export function labelFor(list, id) {
  if (!id) return '';
  const hit = Array.isArray(list) ? list.find((item) => item.id === id) : null;
  return hit ? hit.label : String(id);
}

export function sayIdForTick(ticks, collegeId, colleges = FALLBACK_COLLEGES) {
  if (ticks === 1) return 'ch1.say.statue';
  if (ticks === 2) return isUnsureCollege(collegeId, colleges) ? 'ch1.say.advising' : 'ch1.say.building';
  if (ticks === 3) return 'ch1.say.pack';
  if (ticks === 4) return 'ch1.say.lake';
  return null;
}

export function doorState(dict, state) {
  if (!state) {
    return {
      mode: 'start',
      title: fmt(dict, 'door.year'),
      sub: fmt(dict, 'door.year.sub'),
    };
  }
  if (state.doneDate || state.ticks >= 4) {
    return {
      mode: 'done',
      title: fmt(dict, 'chip.done', { month: CHAPTER_ONE_MONTH }),
      sub: fmt(dict, 'next.soon'),
    };
  }
  return {
    mode: 'continue',
    title: fmt(dict, 'door.year.continue', { month: CHAPTER_ONE_MONTH }),
    sub: fmt(dict, 'door.year.sub'),
  };
}

export function checklistItems(dict, state, { building = '', colleges = FALLBACK_COLLEGES } = {}) {
  const ticks = state && Number.isInteger(state.ticks) ? state.ticks : 0;
  const unsure = isUnsureCollege(state?.college, colleges);
  const t2Text = unsure ? fmt(dict, 'ch1.t2.unsure') : fmt(dict, 'ch1.t2', { building: building || labelFor(colleges, state?.college) });
  return [
    { tick: 1, text: fmt(dict, 'ch1.t1'), state: ticks >= 1 ? 'done' : ticks === 0 ? 'now' : 'next' },
    { tick: 2, text: t2Text, state: ticks >= 2 ? 'done' : ticks === 1 ? 'now' : 'next' },
    { tick: 3, text: fmt(dict, 'ch1.t3'), state: ticks >= 3 ? 'done' : ticks === 2 ? 'now' : 'next' },
    { tick: 4, text: fmt(dict, 'ch1.t4'), state: ticks >= 4 ? 'done' : ticks === 3 ? 'now' : 'next' },
  ];
}

export function yearPageRows(dict, state) {
  const title = fmt(dict, 'ch1.title');
  const doneDate = state?.doneDate || null;
  return MONTHS.map((month, idx) => {
    if (idx === 0) {
      if (doneDate) {
        return { month, status: 'done', text: fmt(dict, 'year.row.done', { month, title, date: doneDate }) };
      }
      return { month, status: 'now', text: fmt(dict, 'year.row.now', { month, title }) };
    }
    return { month, status: 'soon', text: fmt(dict, 'year.row.soon', { month }) };
  });
}

export function fallbackPlaceName(ticks, collegeId, { building = '', colleges = FALLBACK_COLLEGES } = {}) {
  if (ticks === 0) return 'John Mackay statue';
  if (ticks === 1) return isUnsureCollege(collegeId, colleges) ? 'Advising Center' : (building || labelFor(colleges, collegeId));
  if (ticks === 2) return 'Pack Place';
  if (ticks === 3) return 'Manzanita Lake';
  return '';
}

export function formatDistanceMetres(distance) {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) return null;
  return Math.max(0, Math.round(distance));
}

export function formatMinutesToSunset(minutesToSunset) {
  if (typeof minutesToSunset !== 'number' || !Number.isFinite(minutesToSunset)) return null;
  if (minutesToSunset <= 0) return 0;
  return Math.max(1, Math.round(minutesToSunset));
}
