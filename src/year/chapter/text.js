// Every line a player reads in cut one, keyed by the IDs approved in docs/designs/first-year-TEXT.md, word for word.
// chapter.test.mjs compares this table with that file, so the two cannot drift apart. `off.edge` has no text (it is an
// arrow), so it has no entry. Placeholders: {hall} {building} {month} {mon} {place} {title} {date} {m} {n}.
export const text = Object.freeze({
  // start screen
  'door.year': 'Start your year',
  'door.year.continue': 'Continue: {month}',
  'door.walk': 'Just walk around',
  'door.year.sub': 'August to May, one month at a time.',
  'door.walk.sub': 'The whole campus, no plan.',
  disclaimer: 'Independent fan project. Not affiliated with or endorsed by the University of Nevada, Reno.',
  // who are you?
  'who.title': 'Who are you?',
  'who.hall': 'Where do you live?',
  'who.hall.note': "First-year halls, from the university's housing page.",
  'who.hall.chips': 'Argenta · Great Basin · Juniper · Manzanita · Nevada LLC · Nye · Peavine · Sierra',
  'who.college': 'What did you come to study?',
  'who.college.chips': 'Agriculture, Biotechnology and Natural Resources · Business · Education and Human Development · Engineering · Liberal Arts · Science · Nursing · Not sure yet',
  'who.look': 'How do you look?',
  'who.go': 'Move in',
  'who.back': 'Back',
  'who.later': 'To change these later, start the year over.',
  // the chapter title card
  'ch1.kicker': 'August · 1 of 10',
  'ch1.title': 'Move-in',
  'ch1.body': 'Your boxes are in {hall}. NevadaFIT starts in the morning, and classes start a week after it. Learn the way first.',
  // chapter one's checklist
  'ch1.t1': 'Find the Quad and the John Mackay statue',
  'ch1.t2': 'Find {building}',
  'ch1.t2.unsure': 'Find the Advising Center in the Pennington Student Achievement Center',
  'ch1.t3': 'Eat at Pack Place, inside Argenta Hall',
  'ch1.t4': 'Watch the sun go down at Manzanita Lake',
  'ch1.t4.wait': 'Sunset is in {m} min.',
  'ch1.t4.skip': 'Skip to sunset',
  // what the game says along the way
  'ch1.say.statue': "John Mackay's statue was unveiled here in 1908, the day the mining school beside it was dedicated.",
  'ch1.say.building': "Your college's offices are here. Remember the way back.",
  'ch1.say.advising': 'The Advising Center is in here, for when you start choosing.',
  'ch1.say.pack': 'Pack Place is all-you-care-to-eat. You take a tray.',
  'ch1.say.lake': 'The lake was an irrigation ditch until it was dammed in 1911.',
  'ch1.done': "That's August.",
  // the chip and the year page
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
  // after August, in cut one
  'next.soon': 'September opens soon. Until then, the campus is yours.',
  'next.walk': 'Keep walking',
  // off and missing
  'off.storage': "This browser won't keep your year after you close it.",
});

/** The line for `id` with its {placeholders} filled from `vars`. An unknown id throws; a missing value stays visible. */
export function fill(id, vars = {}) {
  const s = text[id];
  if (s === undefined) throw new Error(`year text: no line "${id}"`);
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}
