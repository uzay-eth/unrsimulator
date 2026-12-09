// Bound quest items carried in the Bag for campus professor errands (docs/designs/professor-errands.md).
// Plain data and pure helpers; imports nothing from shared/econ.js so econ.js can import ERRAND_ITEMS cleanly.
// Every item is category 'quest', stack 1, tradeable false (bound; cannot be sold at the counter or listed on Market).

const QUEST_GOLD = 0xe6a832;
const QUEST_TEAL = 0x3da89c;
const QUEST_BLUE = 0x4e8fd8;
const QUEST_ROSE = 0xc95b72;
const QUEST_SAGE = 0x5ea352;

function questItem(id, name, color, desc) {
  return Object.freeze({
    id,
    name,
    category: 'quest',
    stack: 1,
    tradeable: false,
    errandItem: true,
    color,
    desc,
  });
}

const ERRAND_ITEM_SPECS = [
  // Prof. Ada (Engineering) deliveries
  ['quest.errand.midterms-noor', 'Graded Midterms for Prof. Noor', QUEST_GOLD,
    'Deliver to Prof. Noor outside William N. Pennington Health Sciences Building.'],
  ['quest.errand.budget-marisol', 'Lab Budget Sheet for Prof. Marisol', QUEST_BLUE,
    'Deliver to Prof. Marisol outside Ansari Business Building.'],
  ['quest.errand.circuit-whit', 'Circuit Feature Notes for Prof. Whit', QUEST_BLUE,
    'Deliver to Prof. Whit outside Reynolds School of Journalism.'],
  ['quest.errand.mineral-drive', 'Sensor Log for Mineral Engineering', QUEST_BLUE,
    'Carry to Paul Laxalt Mineral Engineering, then return to Prof. Ada.'],
  ['quest.errand.server-specs', 'Reserve Specs for Knowledge Center', QUEST_BLUE,
    'Carry to Mathewson-IGT Knowledge Center, then return to Prof. Ada.'],

  // Prof. Stellan (Science) deliveries
  ['quest.errand.stats-marisol', 'Forecast Table for Prof. Marisol', QUEST_TEAL,
    'Deliver to Prof. Marisol outside Ansari Business Building.'],
  ['quest.errand.essay-whit', 'Field Notes Draft for Prof. Whit', QUEST_TEAL,
    'Deliver to Prof. Whit outside Reynolds School of Journalism.'],
  ['quest.errand.samples-noor', 'Water Samples for Prof. Noor', QUEST_TEAL,
    'Deliver to Prof. Noor outside William N. Pennington Health Sciences Building.'],
  ['quest.errand.theorem-folio', 'Theorem Folio for Knowledge Center', QUEST_TEAL,
    'Carry to Mathewson-IGT Knowledge Center, then return to Prof. Stellan.'],
  ['quest.errand.star-chart', 'Star Chart for the Planetarium', QUEST_TEAL,
    'Carry to Fleischmann Planetarium, then return to Prof. Stellan.'],

  // Prof. Marisol (Business) deliveries
  ['quest.errand.proof-stellan', 'Proof Draft for Prof. Stellan', QUEST_GOLD,
    'Deliver to Prof. Stellan outside Davidson Mathematics and Science Center.'],
  ['quest.errand.grant-ada', 'Grant Ledger for Prof. Ada', QUEST_ROSE,
    'Deliver to Prof. Ada outside William N. Pennington Engineering Building.'],
  ['quest.errand.brief-whit', 'Market Brief for Prof. Whit', QUEST_ROSE,
    'Deliver to Prof. Whit outside Reynolds School of Journalism.'],
  ['quest.errand.clinic-noor', 'Clinic Forecast for Prof. Noor', QUEST_ROSE,
    'Deliver to Prof. Noor outside William N. Pennington Health Sciences Building.'],
  ['quest.errand.tulloch-cases', 'Case Packet for Tulloch Business', QUEST_ROSE,
    'Carry to John Tulloch Business Building, then return to Prof. Marisol.'],
  ['quest.errand.joe-ledger', 'Event Ledger for the Joe', QUEST_ROSE,
    'Carry to Joe Crowley Student Union, then return to Prof. Marisol.'],

  // Prof. Whit (Arts & Media) deliveries
  ['quest.errand.feature-ada', 'Campus Feature Draft for Prof. Ada', QUEST_GOLD,
    'Deliver to Prof. Ada outside William N. Pennington Engineering Building.'],
  ['quest.errand.review-stellan', 'Book Proof for Prof. Stellan', QUEST_GOLD,
    'Deliver to Prof. Stellan outside Davidson Mathematics and Science Center.'],
  ['quest.errand.press-marisol', 'Press Release for Prof. Marisol', QUEST_GOLD,
    'Deliver to Prof. Marisol outside Ansari Business Building.'],
  ['quest.errand.profile-noor', 'Health Profile Draft for Prof. Noor', QUEST_GOLD,
    'Deliver to Prof. Noor outside William N. Pennington Health Sciences Building.'],
  ['quest.errand.poetry-galley', 'Poetry Galley for Frandsen Humanities', QUEST_GOLD,
    'Carry to Frandsen Humanities, then return to Prof. Whit.'],
  ['quest.errand.chronicle-morrill', 'Campus Chronicle for Morrill Hall', QUEST_GOLD,
    'Carry to Morrill Hall, then return to Prof. Whit.'],

  // Prof. Noor (Health & Nature) deliveries
  ['quest.errand.geology-samples', 'Lab Samples for the Geology Lab', QUEST_SAGE,
    'Deliver to Prof. Stellan outside Davidson Mathematics and Science Center.'],
  ['quest.errand.sensor-ada', 'Air Sensor Kit for Prof. Ada', QUEST_SAGE,
    'Deliver to Prof. Ada outside William N. Pennington Engineering Building.'],
  ['quest.errand.grant-marisol', 'Field Grant Form for Prof. Marisol', QUEST_SAGE,
    'Deliver to Prof. Marisol outside Ansari Business Building.'],
  ['quest.errand.bulletin-whit', 'Wellness Bulletin for Prof. Whit', QUEST_SAGE,
    'Deliver to Prof. Whit outside Reynolds School of Journalism.'],
  ['quest.errand.savitt-roster', 'Clinical Roster for Savitt Medical', QUEST_SAGE,
    'Carry to Savitt Medical Science, then return to Prof. Noor.'],
  ['quest.errand.orvis-kit', 'Nursing Kit List for Orvis Building', QUEST_SAGE,
    'Carry to Orvis Building, then return to Prof. Noor.'],
];

/** Frozen list of every bound quest item used by professor errands. */
export const ERRAND_ITEMS = Object.freeze(ERRAND_ITEM_SPECS.map((spec) => questItem(...spec)));
export const ERRAND_ITEM_IDS = Object.freeze(ERRAND_ITEMS.map((it) => it.id));

const BY_ID = new Map(ERRAND_ITEMS.map((it) => [it.id, it]));

/** Look up one professor-errand quest item by id, or null. */
export function errandItemById(id) {
  return typeof id === 'string' ? BY_ID.get(id) || null : null;
}

/** True for any professor-errand quest item id (`quest.errand.*`). */
export function isErrandItem(id) {
  return typeof id === 'string' && BY_ID.has(id);
}
