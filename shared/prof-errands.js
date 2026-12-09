// Campus professor placements, daily errand catalogue, reward rules, and wire protocol validators
// (docs/designs/professor-errands.md). Pure data & functions (no DOM, no three.js, no SQLite).
// Shared by server/errands/** and src/errands/** so both use identical spots, routes, caps, and frame shapes.
import { renoDayKey } from './academics.js';
import { isErrandItem } from './econ-errands.js';

// ---- wire protocol & caps -----------------------------------------------------------------------------------------
export const ERRAND_PROTOCOL_V = 1;
export const ERRAND_MAX_FRAME = 256;
/** Stored in econ_requests as ERRAND_REQ_PREFIX + req (total <= 31 chars <= 32-char ECON cap). */
export const ERRAND_REQ_PREFIX = 'pe:';
export const ERRAND_REQ_RE = /^[A-Za-z0-9_-]{8,28}$/;
export const ERRAND_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const ERRAND_MSG = Object.freeze({
  cfg: 'errand_cfg',
  hello: 'errand_hello',
  state: 'errand_state',
  accept: 'errand_accept',
  handin: 'errand_handin',
  abandon: 'errand_abandon',
  result: 'errand_result',
  event: 'errand_event',
});

/** Answered `{ t: 'err', code: 'disabled', m: type }` by server/core/hub.js when PROF_ERRANDS=0 (zero violations). */
export const ERRAND_TYPES_FALLBACK = Object.freeze([
  ERRAND_MSG.hello,
  ERRAND_MSG.accept,
  ERRAND_MSG.handin,
  ERRAND_MSG.abandon,
]);

export const ERRAND_SLOTS_PER_PROF = 3;
export const ERRAND_MAX_ACTIVE = 3;
export const ERRAND_WB_PER_ERRAND = 5;
/** First 3 completed errands per Reno day across all five professors pay WB (+15 WB/day max). */
export const ERRAND_PAID_WB_PER_DAY = 3;
/** 25% chance (per 10,000) of 1 bound course Skill Book from the giving professor's department(s). */
export const ERRAND_BOOK_CHANCE_BPS = 2500;
export const ERRAND_XP_SHORT = 30;
export const ERRAND_XP_MEDIUM = 40;
export const ERRAND_XP_LONG = 50;
export const ERRAND_MIN_ROUTE_M = 150;
export const ERRAND_TALK_REACH_M = 16;
export const ERRAND_PLACE_PAD_M = 22;
export const ERRAND_DWELL_MS = 2000;
export const ERRAND_BRING_QTY = 2;
export const ERRAND_RETENTION_DAYS = 60;

export const ERRAND_FIND_NAMES = Object.freeze({
  leaf: 'Autumn Leaf',
  pebble: 'Lake Pebble',
  cone: 'Pine Cone',
  crane: 'Paper Crane',
});

/** FNV-1a unsigned 32-bit hash (local copy keeps this module independent of shared/econ.js). */
export function errandHash32(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** XP tier from straight-line route distance (metres) and errand kind. */
export function xpForDistance(distanceM, kind) {
  if (kind === 'bring') return ERRAND_XP_SHORT;
  const d = Number(distanceM) || 0;
  if (d >= 700) return ERRAND_XP_LONG;
  if (d >= 350) return ERRAND_XP_MEDIUM;
  return ERRAND_XP_SHORT;
}

// ---- the five campus professors (verified spots in public/data/world.json) ----------------------------------------
const freezeSpot = (s) => Object.freeze({
  ...s,
  depts: Object.freeze([...s.depts]),
  look: Object.freeze({ ...s.look }),
  lines: Object.freeze([...s.lines]),
});

export const PROF_CAMPUS_SPOTS = Object.freeze([
  freezeSpot({
    id: 'hub-prof-eng',
    name: 'Prof. Ada',
    role: 'Professor · Engineering',
    level: 45,
    depts: ['cse'],
    buildingRef: 'w960774288',
    buildingName: 'William N. Pennington Engineering Building',
    placeName: 'William Pennington Engineering Building',
    x: 340.55,
    z: 345.33,
    heading: 1.30,
    look: { skin: 0x8d5a3b, hair: 0x1e1815, hairStyle: 'bun', top: 0x26487a, bottom: 0x2c3038, shoes: 0x242830, hat: 'none' },
    greeting: 'Glad you found the Engineering courtyard. My labs run all day, and something always needs carrying across campus.',
    allDoneLine: 'My courier queue is clear for today. Check back after midnight in Reno, or see what my colleagues need.',
    lines: [
      'People think a university is its buildings. Half the real thinking happens on the walk between them.',
      'We keep our benches warm inside Pennington Engineering, even when the Sierra wind bites across the walkway.',
    ],
  }),
  freezeSpot({
    id: 'hub-prof-sci',
    name: 'Prof. Stellan',
    role: 'Professor · Science',
    level: 48,
    depts: ['math', 'geology'],
    buildingRef: 'w354410048',
    buildingName: 'Davidson Mathematics and Science Center',
    placeName: 'Davidson Mathematics and Science Center',
    x: 254.11,
    z: 447.11,
    heading: 3.00,
    look: { skin: 0xebc29e, hair: 0xc8cdd4, hairStyle: 'short', top: 0x36604d, bottom: 0x4a4038, shoes: 0x3a2c20, hat: 'beanie' },
    greeting: 'Ah, good timing outside Davidson. Chalk dust never travels on its own, and I have notes that must cross campus.',
    allDoneLine: 'All three of my campus dispatches are settled for today. Bring a fresh notebook tomorrow.',
    lines: [
      'Between pure mathematics and Nevada geology, you learn to read both numbers and stone.',
      'Bring a notebook when you head to class; the clearest proofs start as quick sketches outside Davidson.',
    ],
  }),
  freezeSpot({
    id: 'hub-prof-biz',
    name: 'Prof. Marisol',
    role: 'Professor · Business',
    level: 44,
    depts: ['econ'],
    buildingRef: 'w354410021',
    buildingName: 'Ansari Business Building',
    placeName: 'Ansari Business Building',
    x: 118.92,
    z: 308.00,
    heading: 1.01,
    look: { skin: 0xd49c6e, hair: 0x452d1e, hairStyle: 'long', top: 0x6e2844, bottom: 0x2c3038, shoes: 0x242830, hat: 'none' },
    greeting: 'Welcome to Ansari. Deadlines do not wait for slow couriers—if you have legs or a broom, I have campus errands.',
    allDoneLine: 'You cleared my entire dispatch list for today. Efficient work—check back tomorrow.',
    lines: [
      'A busy campus walkway is the best live lecture on time and logistics you will ever see.',
      'Economics classes meet down at Tulloch Business Building, and plenty of packets still move between there and Ansari.',
    ],
  }),
  freezeSpot({
    id: 'hub-prof-arts',
    name: 'Prof. Whit',
    role: 'Professor · Arts & Media',
    level: 46,
    depts: ['english', 'journalism'],
    buildingRef: 'w354410184',
    buildingName: 'Donald W. Reynolds School of Journalism',
    placeName: 'Reynolds School of Journalism',
    x: 30.36,
    z: 167.16,
    heading: 2.97,
    look: { skin: 0xf0d0b0, hair: 0x7b5233, hairStyle: 'curly', top: 0x946b32, bottom: 0x3b4252, shoes: 0x3a2c20, hat: 'none' },
    greeting: 'Step right up to Reynolds. Press deadline is always an hour closer than it looks, and I need sharp eyes across campus.',
    allDoneLine: 'The edition is locked for today. Thank you for the legwork—stop by Reynolds again tomorrow.',
    lines: [
      'Every bench and doorway on campus has a story if you slow down long enough to listen.',
      'Clear sentences and verified facts never go out of style, whether you write essays or news.',
    ],
  }),
  freezeSpot({
    id: 'hub-prof-life',
    name: 'Prof. Noor',
    role: 'Professor · Health & Nature',
    level: 47,
    depts: ['nursing', 'ed-studies', 'nres'],
    buildingRef: 'w354410239',
    buildingName: 'William N. Pennington Health Sciences Building',
    placeName: 'William N. Pennington Heath Sciences Education',
    x: 163.29,
    z: -633.10,
    heading: -2.34,
    look: { skin: 0xb67b4d, hair: 0x1e1815, hairStyle: 'ponytail', top: 0x256d78, bottom: 0x2c3038, shoes: 0xebe8e0, hat: 'beanie' },
    greeting: 'Good to see you up on the north health campus. We sit a fair walk from the Quad, so a reliable courier helps everyone.',
    allDoneLine: 'Everything on my board is taken care of today. Enjoy the crisp Sierra air on the walk back.',
    lines: [
      'Caring for people, guiding learners, and tending the land all begin with paying close attention.',
      'Up here by Health Sciences the north ridge breeze wakes the mind right up.',
    ],
  }),
]);

export const PROF_IDS = Object.freeze(PROF_CAMPUS_SPOTS.map((p) => p.id));
const PROF_BY_ID = new Map(PROF_CAMPUS_SPOTS.map((p) => [p.id, p]));

export function profSpotById(id) {
  return typeof id === 'string' ? PROF_BY_ID.get(id) || null : null;
}

export function isProfessorId(id) {
  return typeof id === 'string' && PROF_BY_ID.has(id);
}

// ---- verified non-professor destinations in public/data/world.json ------------------------------------------------
const dest = (id, label, place, buildingRef, x, z, radius = ERRAND_PLACE_PAD_M) => Object.freeze({
  id, label, place, buildingRef, x, z, radius,
});

export const ERRAND_DESTINATIONS = Object.freeze([
  dest('laxalt', 'Paul Laxalt Mineral Engineering', 'Paul Laxalt Mineral Engineering', 'w354410164', 181.9, 457.5),
  dest('harry-reid', 'Harry Reid Engineering Laboratory', 'Harry Reid Engineering Laboratory', 'w354410074', 235.2, 278.1),
  dest('kc', 'Mathewson-IGT Knowledge Center', 'Mathewson-IGT Knowledge Center', 'w354410128', 59.5, -63.5),
  dest('cfa', 'Church Fine Arts', 'Church Fine Arts', 'r5295041', -53.9, 177.8),
  dest('fleischmann-ag', 'Fleischmann Agriculture', 'Fleischmann Agriculture', 'w354410065', 348.2, 562.5),
  dest('orvis', 'Orvis Building', 'Orvis Building', 'w354410161', 246.4, 538.1),
  dest('mackay-mines', 'Mackay Mines', 'Mackay Mines', 'w354410110', 115.5, 391.5),
  dest('manzanita-lake', 'Manzanita Lake', 'Manzanita Lake', null, 11.4, 581.5, 34),
  dest('morrill', 'Morrill Hall', 'Morrill Hall', 'w354410145', 158.0, 594.0),
  dest('tulloch', 'John Tulloch Business Building', 'John Tulloch Business Building', 'w1424521873', 56.4, 796.1),
  dest('jcsu', 'Joe Crowley Student Union', 'Joe Crowley Student Union', 'w354410080', 3.4, -177.0),
  dest('planetarium', 'Fleischmann Planetarium', 'Fleischmann Planetarium', 'w354410066', -281.8, -329.2),
  dest('frandsen', 'Frandsen Humanities', 'Frandsen Humanities', 'w354410067', 39.1, 523.2),
  dest('wiegand', 'E. L. Wiegand Fitness Center', 'E. L. Wiegand Fitness Center', 'w499407239', -121.4, -64.0),
  dest('savitt', 'Savitt Medical Science', 'Savitt Medical Science', 'w354410188', -27.9, -658.7),
]);

const DEST_BY_ID = new Map(ERRAND_DESTINATIONS.map((d) => [d.id, d]));

export function errandDestById(id) {
  return typeof id === 'string' ? DEST_BY_ID.get(id) || null : null;
}

// ---- errand builders & catalogue ----------------------------------------------------------------------------------
function distBetween(ax, az, bx, bz) {
  return Math.round(Math.hypot(bx - ax, bz - az));
}

function deliverProf({ id, profId, targetProfId, itemKind, title, prompt, handinLine }) {
  const from = PROF_BY_ID.get(profId);
  const to = PROF_BY_ID.get(targetProfId);
  const distanceM = distBetween(from.x, from.z, to.x, to.z);
  return Object.freeze({
    id,
    profId,
    kind: 'deliver_prof',
    title,
    prompt,
    handinLine,
    targetProfId,
    destLabel: `${to.name} (${to.buildingName})`,
    destPlace: to.placeName,
    destX: to.x,
    destZ: to.z,
    destRadius: ERRAND_TALK_REACH_M,
    itemKind,
    findKind: null,
    findNeed: 0,
    distanceM,
    xp: xpForDistance(distanceM, 'deliver_prof'),
  });
}

function deliverPlace({ id, profId, destId, itemKind, title, prompt, handinLine }) {
  const from = PROF_BY_ID.get(profId);
  const to = DEST_BY_ID.get(destId);
  const distanceM = distBetween(from.x, from.z, to.x, to.z);
  return Object.freeze({
    id,
    profId,
    kind: 'deliver_place',
    title,
    prompt,
    handinLine,
    targetProfId: null,
    destLabel: to.label,
    destPlace: to.place,
    destX: to.x,
    destZ: to.z,
    destRadius: to.radius,
    itemKind,
    findKind: null,
    findNeed: 0,
    distanceM,
    xp: xpForDistance(distanceM, 'deliver_place'),
  });
}

function checkPlace({ id, profId, destId, title, prompt, handinLine }) {
  const from = PROF_BY_ID.get(profId);
  const to = DEST_BY_ID.get(destId);
  const distanceM = distBetween(from.x, from.z, to.x, to.z);
  return Object.freeze({
    id,
    profId,
    kind: 'check',
    title,
    prompt,
    handinLine,
    targetProfId: null,
    destLabel: to.label,
    destPlace: to.place,
    destX: to.x,
    destZ: to.z,
    destRadius: to.radius,
    itemKind: null,
    findKind: null,
    findNeed: 0,
    distanceM,
    xp: xpForDistance(distanceM, 'check'),
  });
}

function bringFinds({ id, profId, findKind, title, prompt, handinLine }) {
  const from = PROF_BY_ID.get(profId);
  return Object.freeze({
    id,
    profId,
    kind: 'bring',
    title,
    prompt,
    handinLine,
    targetProfId: null,
    destLabel: from.name,
    destPlace: from.placeName,
    destX: from.x,
    destZ: from.z,
    destRadius: ERRAND_TALK_REACH_M,
    itemKind: null,
    findKind,
    findNeed: ERRAND_BRING_QTY,
    distanceM: 0,
    xp: xpForDistance(0, 'bring'),
  });
}

export const PROF_ERRAND_POOL = Object.freeze({
  'hub-prof-eng': Object.freeze({
    deliver_prof: Object.freeze([
      deliverProf({
        id: 'eng-dp-noor', profId: 'hub-prof-eng', targetProfId: 'hub-prof-life',
        itemKind: 'quest.errand.midterms-noor',
        title: 'Graded midterms for Prof. Noor',
        prompt: 'Take these graded cross-listed midterms north to Prof. Noor outside the Health Sciences Building.',
        handinLine: 'Graded right on time—thank you for making the trip north with Prof. Ada\'s packet.',
      }),
      deliverProf({
        id: 'eng-dp-marisol', profId: 'hub-prof-eng', targetProfId: 'hub-prof-biz',
        itemKind: 'quest.errand.budget-marisol',
        title: 'Lab budget sheet for Prof. Marisol',
        prompt: 'Carry our server-lab budget sheet over to Prof. Marisol outside Ansari Business Building.',
        handinLine: 'Every line item balanced, just as I expect from Ada. Thanks for running this over.',
      }),
      deliverProf({
        id: 'eng-dp-whit', profId: 'hub-prof-eng', targetProfId: 'hub-prof-arts',
        itemKind: 'quest.errand.circuit-whit',
        title: 'Circuit feature notes for Prof. Whit',
        prompt: 'Prof. Whit asked for specs on our robotics demo. Drop these notes off at Reynolds School of Journalism.',
        handinLine: 'Clean schematics and readable jargon—Ada knows how to brief an editor. Much obliged.',
      }),
    ]),
    deliver_place: Object.freeze([
      deliverPlace({
        id: 'eng-dl-laxalt', profId: 'hub-prof-eng', destId: 'laxalt',
        itemKind: 'quest.errand.mineral-drive',
        title: 'Sensor log to Mineral Engineering',
        prompt: 'Bring this sensor log to the entrance of Paul Laxalt Mineral Engineering, then come back to confirm.',
        handinLine: 'Logged and received on their side. Good work across the east lawn.',
      }),
      deliverPlace({
        id: 'eng-dl-kc', profId: 'hub-prof-eng', destId: 'kc',
        itemKind: 'quest.errand.server-specs',
        title: 'Reserve specs to Knowledge Center',
        prompt: 'Carry these hardware reserve specs up to the Mathewson-IGT Knowledge Center, then check back with me.',
        handinLine: 'Perfect—the reserve desk has what it needs for tomorrow\'s lab section.',
      }),
    ]),
    check: Object.freeze([
      checkPlace({
        id: 'eng-ck-mines', profId: 'hub-prof-eng', destId: 'mackay-mines',
        title: 'Check survey marker at Mackay Mines',
        prompt: 'Swing by Mackay Mines on foot to check our outdoor survey benchmark, then report back here.',
        handinLine: 'Still level after the frost. That saves my lab crew a morning walk.',
      }),
      checkPlace({
        id: 'eng-ck-planetarium', profId: 'hub-prof-eng', destId: 'planetarium',
        title: 'Check roof dish at Planetarium',
        prompt: 'Head up to Fleischmann Planetarium and inspect the exterior weather dish on foot, then let me know.',
        handinLine: 'Good to hear the mount held steady in the wind. Thanks for the hike.',
      }),
    ]),
    bring: Object.freeze([
      bringFinds({
        id: 'eng-br-cone', profId: 'hub-prof-eng', findKind: 'cone',
        title: 'Two pine cones for spiral demo',
        prompt: 'Bring me 2 Pine Cones from under the campus pines—we are measuring Fibonacci spirals in lab.',
        handinLine: 'Crisp scales on both cones. My algorithms class will love these.',
      }),
      bringFinds({
        id: 'eng-br-crane', profId: 'hub-prof-eng', findKind: 'crane',
        title: 'Two paper cranes for folding test',
        prompt: 'Bring me 2 Paper Cranes from campus courtyards—great examples of crease-pattern geometry.',
        handinLine: 'Clean creases, zero tears. Appreciate the quick gather.',
      }),
    ]),
  }),

  'hub-prof-sci': Object.freeze({
    deliver_prof: Object.freeze([
      deliverProf({
        id: 'sci-dp-marisol', profId: 'hub-prof-sci', targetProfId: 'hub-prof-biz',
        itemKind: 'quest.errand.stats-marisol',
        title: 'Forecast table for Prof. Marisol',
        prompt: 'Carry this regression table across campus to Prof. Marisol outside Ansari Business Building.',
        handinLine: 'Stellan\'s numbers never waste a decimal place. Thank you for bringing these over.',
      }),
      deliverProf({
        id: 'sci-dp-whit', profId: 'hub-prof-sci', targetProfId: 'hub-prof-arts',
        itemKind: 'quest.errand.essay-whit',
        title: 'Field notes draft for Prof. Whit',
        prompt: 'Take my Nevada geology field notes north to Prof. Whit at Reynolds School of Journalism.',
        handinLine: 'Half poetry, half stratigraphy—Stellan still writes better prose than he admits. Thank you.',
      }),
      deliverProf({
        id: 'sci-dp-noor', profId: 'hub-prof-sci', targetProfId: 'hub-prof-life',
        itemKind: 'quest.errand.samples-noor',
        title: 'Water samples for Prof. Noor',
        prompt: 'Deliver these sealed basin water samples to Prof. Noor outside the Health Sciences Building.',
        handinLine: 'Sealed and labelled to the millimetre—tell Stellan the NRES lab owes him one.',
      }),
    ]),
    deliver_place: Object.freeze([
      deliverPlace({
        id: 'sci-dl-kc', profId: 'hub-prof-sci', destId: 'kc',
        itemKind: 'quest.errand.theorem-folio',
        title: 'Theorem folio to Knowledge Center',
        prompt: 'Carry this bound theorem folio to Mathewson-IGT Knowledge Center, then return to confirm drop-off.',
        handinLine: 'Safe on the archive cart. Thank you for keeping it out of the snow.',
      }),
      deliverPlace({
        id: 'sci-dl-planetarium', profId: 'hub-prof-sci', destId: 'planetarium',
        itemKind: 'quest.errand.star-chart',
        title: 'Star chart to the Planetarium',
        prompt: 'Take this folded star chart up to Fleischmann Planetarium on foot, then report back to Davidson.',
        handinLine: 'Excellent—the dome team can calibrate tonight\'s projection.',
      }),
    ]),
    check: Object.freeze([
      checkPlace({
        id: 'sci-ck-lake', profId: 'hub-prof-sci', destId: 'manzanita-lake',
        title: 'Check staff gauge at Manzanita Lake',
        prompt: 'Walk over to Manzanita Lake and check the water gauge by the shore, then report back to me.',
        handinLine: 'Steady winter level—just what the hydrology curve predicted.',
      }),
      checkPlace({
        id: 'sci-ck-reid', profId: 'hub-prof-sci', destId: 'harry-reid',
        title: 'Check seismic log at Harry Reid Lab',
        prompt: 'Stop by Harry Reid Engineering Laboratory on foot to verify the outdoor sensor box, then report back.',
        handinLine: 'All quiet on the Basin faults today. Good legwork.',
      }),
    ]),
    bring: Object.freeze([
      bringFinds({
        id: 'sci-br-pebble', profId: 'hub-prof-sci', findKind: 'pebble',
        title: 'Two lake pebbles for grain study',
        prompt: 'Bring me 2 Lake Pebbles from the shore of Manzanita Lake for this week\'s geology hand-lens lab.',
        handinLine: 'Smooth granite and basalt—fine specimens for the afternoon tray.',
      }),
      bringFinds({
        id: 'sci-br-cone', profId: 'hub-prof-sci', findKind: 'cone',
        title: 'Two pine cones for lab count',
        prompt: 'Gather 2 Pine Cones from the campus pines and bring them back to Davidson.',
        handinLine: 'Both well formed. Thank you for saving me a walk.',
      }),
    ]),
  }),

  'hub-prof-biz': Object.freeze({
    deliver_prof: Object.freeze([
      deliverProf({
        id: 'biz-dp-stellan', profId: 'hub-prof-biz', targetProfId: 'hub-prof-sci',
        itemKind: 'quest.errand.proof-stellan',
        title: 'Proof draft for Prof. Stellan',
        prompt: 'Take this pricing-model proof draft over to Prof. Stellan outside Davidson Mathematics and Science Center.',
        handinLine: 'Ah, Marisol\'s proof draft. Let us see whether her assumptions hold up—thank you for delivering it.',
      }),
      deliverProf({
        id: 'biz-dp-ada', profId: 'hub-prof-biz', targetProfId: 'hub-prof-eng',
        itemKind: 'quest.errand.grant-ada',
        title: 'Grant ledger for Prof. Ada',
        prompt: 'Deliver this signed equipment grant ledger east to Prof. Ada outside Pennington Engineering.',
        handinLine: 'Marisol got the signature cleared ahead of schedule. Thanks for bringing it straight over.',
      }),
      deliverProf({
        id: 'biz-dp-whit', profId: 'hub-prof-biz', targetProfId: 'hub-prof-arts',
        itemKind: 'quest.errand.brief-whit',
        title: 'Market brief for Prof. Whit',
        prompt: 'Drop this campus market brief off with Prof. Whit at Reynolds School of Journalism.',
        handinLine: 'Hard numbers before deadline—Marisol always delivers, and so did you.',
      }),
      deliverProf({
        id: 'biz-dp-noor', profId: 'hub-prof-biz', targetProfId: 'hub-prof-life',
        itemKind: 'quest.errand.clinic-noor',
        title: 'Clinic forecast for Prof. Noor',
        prompt: 'Carry this clinic supply forecast north to Prof. Noor outside the Health Sciences Building.',
        handinLine: 'This helps us plan the whole spring rotation. Thank you for the long run up here.',
      }),
    ]),
    deliver_place: Object.freeze([
      deliverPlace({
        id: 'biz-dl-tulloch', profId: 'hub-prof-biz', destId: 'tulloch',
        itemKind: 'quest.errand.tulloch-cases',
        title: 'Case packet to Tulloch Business',
        prompt: 'Carry this seminar case packet south to John Tulloch Business Building, then report back to Ansari.',
        handinLine: 'Right on schedule—the afternoon section will have every case in hand.',
      }),
      deliverPlace({
        id: 'biz-dl-jcsu', profId: 'hub-prof-biz', destId: 'jcsu',
        itemKind: 'quest.errand.joe-ledger',
        title: 'Event ledger to the Joe',
        prompt: 'Bring this student-fair ledger north to Joe Crowley Student Union, then come back to confirm.',
        handinLine: 'Cleared with the union desk. Sharp turnaround.',
      }),
    ]),
    check: Object.freeze([
      checkPlace({
        id: 'biz-ck-morrill', profId: 'hub-prof-biz', destId: 'morrill',
        title: 'Check schedule board at Morrill Hall',
        prompt: 'Walk down to Morrill Hall and check the posted colloquium schedule on foot, then report back.',
        handinLine: 'Still booked for Thursday—good to have eyes on the board.',
      }),
      checkPlace({
        id: 'biz-ck-ag', profId: 'hub-prof-biz', destId: 'fleischmann-ag',
        title: 'Check produce tally at Fleischmann Ag',
        prompt: 'Head east to Fleischmann Agriculture on foot and verify the seasonal supply sheet, then come back.',
        handinLine: 'Clean numbers—thank you for checking in person.',
      }),
    ]),
    bring: Object.freeze([
      bringFinds({
        id: 'biz-br-crane', profId: 'hub-prof-biz', findKind: 'crane',
        title: 'Two paper cranes for auction demo',
        prompt: 'Bring me 2 Paper Cranes from campus courtyards—we use them as tokens in my market auction exercise.',
        handinLine: 'Two crisp tokens for tomorrow\'s bidding game. Well done.',
      }),
      bringFinds({
        id: 'biz-br-leaf', profId: 'hub-prof-biz', findKind: 'leaf',
        title: 'Two autumn leaves for campus survey',
        prompt: 'Pick up 2 Autumn Leaves from the campus lawns and bring them back to Ansari.',
        handinLine: 'Fast work—exactly what I needed for our sampling demonstration.',
      }),
    ]),
  }),

  'hub-prof-arts': Object.freeze({
    deliver_prof: Object.freeze([
      deliverProf({
        id: 'arts-dp-ada', profId: 'hub-prof-arts', targetProfId: 'hub-prof-eng',
        itemKind: 'quest.errand.feature-ada',
        title: 'Campus feature draft for Prof. Ada',
        prompt: 'Carry this Robotics Week feature draft over to Prof. Ada outside Pennington Engineering for a fact check.',
        handinLine: 'I will mark the voltage figures in red and send it right back—thanks for carrying this over.',
      }),
      deliverProf({
        id: 'arts-dp-stellan', profId: 'hub-prof-arts', targetProfId: 'hub-prof-sci',
        itemKind: 'quest.errand.review-stellan',
        title: 'Book proof for Prof. Stellan',
        prompt: 'Take these galley proofs south to Prof. Stellan outside Davidson Mathematics and Science Center.',
        handinLine: 'Whit actually caught a sign error in chapter four. Thank you for bringing the proof.',
      }),
      deliverProf({
        id: 'arts-dp-marisol', profId: 'hub-prof-arts', targetProfId: 'hub-prof-biz',
        itemKind: 'quest.errand.press-marisol',
        title: 'Press release for Prof. Marisol',
        prompt: 'Drop this symposium press release off with Prof. Marisol outside Ansari Business Building.',
        handinLine: 'Short, punchy, and accurate—Whit earned his ink. Thank you for running it over.',
      }),
      deliverProf({
        id: 'arts-dp-noor', profId: 'hub-prof-arts', targetProfId: 'hub-prof-life',
        itemKind: 'quest.errand.profile-noor',
        title: 'Health profile draft for Prof. Noor',
        prompt: 'Carry this student-clinic profile north to Prof. Noor outside the Health Sciences Building.',
        handinLine: 'Thoughtful reporting, as always from Whit. Thank you for bringing it up the hill.',
      }),
    ]),
    deliver_place: Object.freeze([
      deliverPlace({
        id: 'arts-dl-frandsen', profId: 'hub-prof-arts', destId: 'frandsen',
        itemKind: 'quest.errand.poetry-galley',
        title: 'Poetry galley to Frandsen Humanities',
        prompt: 'Carry this poetry anthology galley south to Frandsen Humanities, then return to Reynolds.',
        handinLine: 'Delivered dry and uncreased—the English department will be thrilled.',
      }),
      deliverPlace({
        id: 'arts-dl-morrill', profId: 'hub-prof-arts', destId: 'morrill',
        itemKind: 'quest.errand.chronicle-morrill',
        title: 'Campus Chronicle to Morrill Hall',
        prompt: 'Take this advance copy of the Campus Chronicle to Morrill Hall, then come back to let me know.',
        handinLine: 'Front steps to front desk, right on deadline. Much appreciated.',
      }),
    ]),
    check: Object.freeze([
      checkPlace({
        id: 'arts-ck-kc', profId: 'hub-prof-arts', destId: 'kc',
        title: 'Check archive desk at Knowledge Center',
        prompt: 'Walk north to Mathewson-IGT Knowledge Center on foot to confirm the newspaper archive hours, then report back.',
        handinLine: 'Open through Friday evening—that keeps our fact-checkers happy.',
      }),
      checkPlace({
        id: 'arts-ck-mines', profId: 'hub-prof-arts', destId: 'mackay-mines',
        title: 'Check exhibit placard at Mackay Mines',
        prompt: 'Stroll south to Mackay Mines on foot to verify the Keck exhibit dates, then report back to Reynolds.',
        handinLine: 'Verified straight from the door—nothing beats primary-source legwork.',
      }),
    ]),
    bring: Object.freeze([
      bringFinds({
        id: 'arts-br-crane', profId: 'hub-prof-arts', findKind: 'crane',
        title: 'Two paper cranes for photo desk',
        prompt: 'Bring me 2 Paper Cranes from campus courtyards—our photojournalism class is shooting a campus feature.',
        handinLine: 'Great light on these folds. You just saved our layout editor.',
      }),
      bringFinds({
        id: 'arts-br-leaf', profId: 'hub-prof-arts', findKind: 'leaf',
        title: 'Two autumn leaves for sketch class',
        prompt: 'Gather 2 Autumn Leaves from the campus lawns and bring them back to Reynolds.',
        handinLine: 'Rich colour on both—thank you for bringing them in.',
      }),
    ]),
  }),

  'hub-prof-life': Object.freeze({
    deliver_prof: Object.freeze([
      deliverProf({
        id: 'life-dp-stellan', profId: 'hub-prof-life', targetProfId: 'hub-prof-sci',
        itemKind: 'quest.errand.geology-samples',
        title: 'Lab samples for the geology lab',
        prompt: 'Carry these Sierra soil and core samples south to Prof. Stellan outside Davidson Mathematics and Science Center.',
        handinLine: 'Noor\'s field samples—labelled by elevation and everything. Thank you for carrying them down.',
      }),
      deliverProf({
        id: 'life-dp-ada', profId: 'hub-prof-life', targetProfId: 'hub-prof-eng',
        itemKind: 'quest.errand.sensor-ada',
        title: 'Air sensor kit for Prof. Ada',
        prompt: 'Take this calibrated air-quality sensor south to Prof. Ada outside Pennington Engineering.',
        handinLine: 'Noor keeps these probes cleaner than half my own bench gear. Thanks for the delivery.',
      }),
      deliverProf({
        id: 'life-dp-marisol', profId: 'hub-prof-life', targetProfId: 'hub-prof-biz',
        itemKind: 'quest.errand.grant-marisol',
        title: 'Field grant form for Prof. Marisol',
        prompt: 'Deliver this watershed grant form south to Prof. Marisol outside Ansari Business Building.',
        handinLine: 'Signed and dated before the Friday cutoff—tell Noor we are all set.',
      }),
      deliverProf({
        id: 'life-dp-whit', profId: 'hub-prof-life', targetProfId: 'hub-prof-arts',
        itemKind: 'quest.errand.bulletin-whit',
        title: 'Wellness bulletin for Prof. Whit',
        prompt: 'Bring this winter campus wellness bulletin south to Prof. Whit at Reynolds School of Journalism.',
        handinLine: 'Clear, helpful copy from Noor—we will run it in the morning sheet. Thanks.',
      }),
    ]),
    deliver_place: Object.freeze([
      deliverPlace({
        id: 'life-dl-savitt', profId: 'hub-prof-life', destId: 'savitt',
        itemKind: 'quest.errand.savitt-roster',
        title: 'Clinical roster to Savitt Medical',
        prompt: 'Carry this rotation roster west to Savitt Medical Science on foot, then return to confirm.',
        handinLine: 'Everyone is placed for the week. Thank you for running that across the courtyard.',
      }),
      deliverPlace({
        id: 'life-dl-orvis', profId: 'hub-prof-life', destId: 'orvis',
        itemKind: 'quest.errand.orvis-kit',
        title: 'Nursing kit list to Orvis Building',
        prompt: 'Carry this supply checklist south to Orvis Building on foot, then check back up here.',
        handinLine: 'That keeps both nursing halls in sync. Appreciate the long trip.',
      }),
    ]),
    check: Object.freeze([
      checkPlace({
        id: 'life-ck-wiegand', profId: 'hub-prof-life', destId: 'wiegand',
        title: 'Check wellness board at Wiegand',
        prompt: 'Head south to E. L. Wiegand Fitness Center on foot to check the clinic flyer board, then report back.',
        handinLine: 'Good to know the winter hours are up. Thank you for checking.',
      }),
      checkPlace({
        id: 'life-ck-ag', profId: 'hub-prof-life', destId: 'fleischmann-ag',
        title: 'Check plot markers at Fleischmann Ag',
        prompt: 'Visit Fleischmann Agriculture on foot to verify the outdoor plant-plot markers, then report back.',
        handinLine: 'Still standing straight after the freeze—thank you for the field check.',
      }),
    ]),
    bring: Object.freeze([
      bringFinds({
        id: 'life-br-leaf', profId: 'hub-prof-life', findKind: 'leaf',
        title: 'Two autumn leaves for botany press',
        prompt: 'Bring me 2 Autumn Leaves from the campus lawns for our NRES leaf-press demonstration.',
        handinLine: 'Clean veins and bright pigment—wonderful specimens.',
      }),
      bringFinds({
        id: 'life-br-pebble', profId: 'hub-prof-life', findKind: 'pebble',
        title: 'Two lake pebbles for watershed lab',
        prompt: 'Bring me 2 Lake Pebbles from Manzanita Lake shore so students can compare mineral coatings.',
        handinLine: 'Just right for the watershed tray. Thank you for bringing them up.',
      }),
    ]),
  }),
});

export const ALL_ERRANDS = Object.freeze(
  PROF_IDS.flatMap((pid) => {
    const p = PROF_ERRAND_POOL[pid];
    return [...p.deliver_prof, ...p.deliver_place, ...p.check, ...p.bring];
  }),
);

const ERRAND_BY_ID = new Map(ALL_ERRANDS.map((e) => [e.id, e]));

export function errandById(id) {
  return typeof id === 'string' ? ERRAND_BY_ID.get(id) || null : null;
}

/**
 * Deterministic daily rotation of 3 errands for one professor on `dayKey` ('YYYY-MM-DD', Reno time).
 * Slot 0: deliver_prof (>= 150 m).
 * Slot 1: alternates daily between deliver_place and check (>= 150 m).
 * Slot 2: bring (2 of one common find); if huntEnabled is false, falls back to a distinct deliver_prof.
 */
export function dailyErrandsFor(profId, dayKey, { huntEnabled = true } = {}) {
  const pool = Object.hasOwn(PROF_ERRAND_POOL, profId) ? PROF_ERRAND_POOL[profId] : null;
  if (!pool || typeof dayKey !== 'string' || !ERRAND_DAY_RE.test(dayKey)) return Object.freeze([]);
  const dp = pool.deliver_prof;
  const dl = pool.deliver_place;
  const ck = pool.check;
  const br = pool.bring;

  const i0 = errandHash32(`${profId}|${dayKey}|s0`) % dp.length;
  const e0 = dp[i0];

  const useDeliverPlace = (errandHash32(`${profId}|${dayKey}|s1k`) % 2) === 0;
  const s1List = useDeliverPlace ? dl : ck;
  const i1 = errandHash32(`${profId}|${dayKey}|s1`) % s1List.length;
  const e1 = s1List[i1];

  let e2;
  if (huntEnabled) {
    const i2 = errandHash32(`${profId}|${dayKey}|s2`) % br.length;
    e2 = br[i2];
  } else {
    const alt = dp.filter((x) => x.id !== e0.id);
    const i2 = errandHash32(`${profId}|${dayKey}|s2f`) % alt.length;
    e2 = alt[i2];
  }

  return Object.freeze([
    Object.freeze({ ...e0, slot: 0 }),
    Object.freeze({ ...e1, slot: 1 }),
    Object.freeze({ ...e2, slot: 2 }),
  ]);
}

/** Today's Reno calendar day key ('YYYY-MM-DD') for a server timestamp in ms. */
export function errandDayKey(nowMs = Date.now()) {
  return renoDayKey(nowMs);
}

/** True when `req` matches the errand request-id grammar (before ERRAND_REQ_PREFIX is added). */
export function validErrandReq(req) {
  return typeof req === 'string' && ERRAND_REQ_RE.test(req);
}

function exactKeys(obj, allowed) {
  const keys = Object.keys(obj);
  if (keys.length !== allowed.length) return false;
  for (const k of allowed) if (!Object.hasOwn(obj, k)) return false;
  return true;
}

/**
 * Validate and normalize one client -> server errand_* frame, or return null on any malformed shape/extra key.
 */
export function validErrandFrame(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') return null;
  switch (msg.t) {
    case ERRAND_MSG.hello:
      return exactKeys(msg, ['t']) ? { t: ERRAND_MSG.hello } : null;
    case ERRAND_MSG.accept: {
      if (!exactKeys(msg, ['t', 'req', 'profId', 'slot', 'day', 'errandId'])) return null;
      if (!validErrandReq(msg.req) || !isProfessorId(msg.profId)) return null;
      if (!Number.isInteger(msg.slot) || msg.slot < 0 || msg.slot >= ERRAND_SLOTS_PER_PROF) return null;
      if (typeof msg.day !== 'string' || !ERRAND_DAY_RE.test(msg.day)) return null;
      if (typeof msg.errandId !== 'string' || !errandById(msg.errandId)) return null;
      return {
        t: ERRAND_MSG.accept,
        req: msg.req,
        profId: msg.profId,
        slot: msg.slot,
        day: msg.day,
        errandId: msg.errandId,
      };
    }
    case ERRAND_MSG.handin: {
      if (!exactKeys(msg, ['t', 'req', 'profId', 'giverId', 'errandId'])) return null;
      if (!validErrandReq(msg.req) || !isProfessorId(msg.profId) || !isProfessorId(msg.giverId)) return null;
      if (typeof msg.errandId !== 'string' || msg.errandId.length < 1 || msg.errandId.length > 48) return null;
      return {
        t: ERRAND_MSG.handin,
        req: msg.req,
        profId: msg.profId,
        giverId: msg.giverId,
        errandId: msg.errandId,
      };
    }
    case ERRAND_MSG.abandon: {
      if (!exactKeys(msg, ['t', 'req', 'profId'])) return null;
      if (!validErrandReq(msg.req) || !isProfessorId(msg.profId)) return null;
      return { t: ERRAND_MSG.abandon, req: msg.req, profId: msg.profId };
    }
    default:
      return null;
  }
}

export { isErrandItem };
