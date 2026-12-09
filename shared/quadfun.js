// Quad Attractions (docs/designs/quad-attractions.md): the Photo Booth, the Wolf Pack Claw, the Sierra Bites food truck
// and Juno the busker. Plain data and pure functions shared by the server (prices, caps, the claw roll, where each
// attraction stands), the client (what the panels and the 3D scenery show) and the tests.
//
// This file imports nothing from shared/econ.js: econ.js imports CLAW_ITEMS from here to put the claw keepsakes in the
// item catalogue (and econ-season.js imports CLAW_WEAR for the hats' accessory ids).
import { HUB_CENTRE_RESERVED_R, HUB_FREE_SPOTS, HUB_NORTH_EDGE, HUB_TREE } from './quad-hub.js';

export { HUB_CENTRE_RESERVED_R, HUB_NORTH_EDGE, HUB_TREE };

// ---- wire protocol (section 4) --------------------------------------------------------------------------------------
export const QF_PROTOCOL_V = 1;
/** Max bytes of one qf_* client frame (net.sendExt). */
export const QF_MAX_FRAME = 512;
/** A client request id may carry this prefix; the economy stores it as 'qf_' + the id (REQ_RE allows no ':'). */
export const QF_REQ_PREFIX = 'qf:';
export const QF_REQ_RE = /^[A-Za-z0-9_-]{8,28}$/;
/** True for a client request id (without its prefix): 8..28 of [A-Za-z0-9_-]. */
export function validQuadFunReq(req) {
  return typeof req === 'string' && QF_REQ_RE.test(req);
}

export const QF_MSG = Object.freeze({
  cfg: 'qf_cfg',
  hello: 'qf_hello',
  state: 'qf_state',
  claw: 'qf_claw',
  food: 'qf_food',
  tip: 'qf_tip',
  danceJoin: 'qf_dance_join',
  result: 'qf_result',
  board: 'qf_board',
  dance: 'qf_dance',
});
/** The client frames a server without the quadfun module answers { t: 'err', code: 'disabled', m: type }. */
export const QF_TYPES_FALLBACK = Object.freeze([QF_MSG.hello, QF_MSG.claw, QF_MSG.food, QF_MSG.tip, QF_MSG.danceJoin]);

// ---- reach and radii -------------------------------------------------------------------------------------------------
/** How close (horizontal metres, on foot) a player stands to open an attraction on the client. */
export const QUADFUN_REACH_M = 4.5;
/** The server's tolerance for a WB action at an attraction (lag, the spot's size, the primary/fallback choice). */
export const QUADFUN_SERVER_REACH_M = 16;
/** Players within this many metres of the Photo Booth centre are "in frame". */
export const PHOTO_FRAME_RADIUS_M = 5.5;
export const PHOTO_MAX_PLAYERS = 4;
/** Juno's music: audible within 16 m, full (gentle) volume within 4 m, quadratic roll-off between. */
export const BUSKER_MUSIC_RADIUS_M = 16;
export const BUSKER_MUSIC_FULL_M = 4;
/** A 'dance' within 10 m of Juno joins the group dance; moving beyond 12 m leaves it. */
export const BUSKER_DANCE_RADIUS_M = 10;
export const BUSKER_DANCE_LEAVE_M = 12;
/** The dance lawn in front of Juno starts at this lz (clear of the Fortunes tent's corner). */
export const BUSKER_DANCE_MIN_LZ = 52;
export const BUSKER_BPM = 108;
/** A dancer that has not danced (emote or qf_dance_join) for this long leaves the dance. */
export const BUSKER_DANCE_IDLE_MS = 35000;

export const QUADFUN_ATTRACTIONS = Object.freeze(['claw', 'photo', 'truck', 'busker']);
/** The two talkable characters (npcs.addHubPerson ids). */
export const QUADFUN_NPC_IDS = Object.freeze({ truck: 'qf-truck', busker: 'qf-busker' });
/** The two clickable 3D kiosks. */
export const QUADFUN_KIOSK_IDS = Object.freeze({ claw: 'qf-claw', photo: 'qf-photo' });

// ---- layout (section 2) ----------------------------------------------------------------------------------------------
// Quad local metres: lx east, lz south, the tree at (0, 38); faceDeg 0 south, 90 west, 180 north, 270 east.
// The claw machine and the photo booth take the two FACULTY ring spots (HUB_FREE_SPOTS) once Professor Errands has moved
// the professors out (profErrands: true), turned to face the tree; without errands those stalls still stand there, and
// the two kiosks stand on the clean south-flank fallback spots instead. The truck and the busker never move.
const FREE_WEST = HUB_FREE_SPOTS.find((s) => s.id === 'faculty-west');
const FREE_SOUTH = HUB_FREE_SPOTS.find((s) => s.id === 'faculty-south');

const place = (lx, lz, faceDeg, w, d) => Object.freeze({ lx, lz, faceDeg, w, d });

const SPOT_DEFS = Object.freeze({
  claw: {
    kind: 'kiosk', entity: QUADFUN_KIOSK_IDS.claw, name: 'Wolf Pack Claw', role: 'Claw Machine', marker: 'claw', color: 0xf2a33a,
    primary: place(FREE_WEST.lx, FREE_WEST.lz, FREE_WEST.faceDeg, 3.6, 2.0),
    fallback: place(-13.2, 61.5, 270, 3.6, 2.0),
  },
  photo: {
    kind: 'kiosk', entity: QUADFUN_KIOSK_IDS.photo, name: 'Photo Booth', role: 'Photo Booth', marker: 'cam', color: 0x4fa3e0,
    primary: place(FREE_SOUTH.lx, FREE_SOUTH.lz, FREE_SOUTH.faceDeg, 4.6, 2.0),
    fallback: place(13.2, 63.2, 90, 4.6, 2.0),
  },
  truck: {
    kind: 'npc', entity: QUADFUN_NPC_IDS.truck, name: 'Sierra Bites', role: 'Food Truck Chef', npcName: 'Mateo', marker: 'food', color: 0xe0563a,
    primary: place(12.2, 55.2, 120, 5.0, 2.4),
    fallback: null,
  },
  busker: {
    kind: 'npc', entity: QUADFUN_NPC_IDS.busker, name: 'Juno', role: 'Quad Busker', npcName: 'Juno', marker: 'music', color: 0x9b6ad6,
    primary: place(-9.8, 55.0, 220, 3.0, 2.0),
    fallback: null,
  },
});

const DEG = Math.PI / 180;
const r2 = (v) => Math.round(v * 100) / 100;
// where the character of an npc spot stands: the truck's chef at the serving window (the front half), Juno mid-rug
function personAt(id, p) {
  const v = id === 'truck' ? p.d / 2 - 0.6 : 0;
  const a = p.faceDeg * DEG;
  return Object.freeze({ lx: r2(p.lx - v * Math.sin(a)), lz: r2(p.lz + v * Math.cos(a)), faceDeg: p.faceDeg });
}

function spotOf(id, which) {
  const def = SPOT_DEFS[id];
  const p = which === 'fallback' && def.fallback ? def.fallback : def.primary;
  const out = {
    id, kind: def.kind, entity: def.entity, name: def.name, role: def.role,
    lx: p.lx, lz: p.lz, faceDeg: p.faceDeg, w: p.w, d: p.d,
    fallback: which === 'fallback' && !!def.fallback,
    marker: def.marker, color: def.color,
  };
  if (def.kind === 'npc') { out.npcName = def.npcName; out.person = personAt(id, p); }
  return Object.freeze(out);
}

const SPOTS_PRIMARY = Object.freeze(QUADFUN_ATTRACTIONS.map((id) => spotOf(id, 'primary')));
const SPOTS_FALLBACK = Object.freeze(QUADFUN_ATTRACTIONS.map((id) => spotOf(id, 'fallback')));

/**
 * The four attractions where a client of this setting draws them: { id, kind, entity, name, role, lx, lz, faceDeg, w,
 * d, fallback, marker, color } (npc spots also carry npcName and person { lx, lz, faceDeg }). `fallback` is true for the
 * claw and the photo booth on their south-flank spots (profErrands off: the FACULTY stalls still stand on the ring).
 */
export function quadFunSpots({ profErrands = false } = {}) {
  return profErrands === true ? SPOTS_PRIMARY : SPOTS_FALLBACK;
}

/** The spot of one attraction for that setting, or null for an unknown id. */
export function quadFunSpotById(id, opts) {
  return quadFunSpots(opts).find((s) => s.id === id) || null;
}

/** Every spot the server accepts for an attraction (its primary and, when it has one, its fallback); [] when unknown. */
export function quadFunAllSpotsFor(id) {
  if (typeof id !== 'string' || !Object.hasOwn(SPOT_DEFS, id)) return [];
  const a = SPOTS_PRIMARY.find((s) => s.id === id);
  const b = SPOTS_FALLBACK.find((s) => s.id === id);
  return a.lx === b.lx && a.lz === b.lz ? [a] : [a, b];
}

// ---- 3.1 photo booth -------------------------------------------------------------------------------------------------
export const PHOTO_FRAMES = Object.freeze([
  Object.freeze({
    id: 'reno-arch', name: 'Reno Arch', header: 'THE BIGGEST LITTLE CITY', footer: 'unrsimulator.com · The Quad, Reno NV',
    border: '#141d3a', accent: '#f2c14e', text: '#fff4d6',
  }),
  Object.freeze({
    id: 'unr-pride', name: 'UNR Blue & Silver', header: 'NEVADA · THE QUAD', footer: 'unrsimulator.com',
    border: '#003366', accent: '#c9ced6', text: '#ffffff',
  }),
  Object.freeze({
    id: 'winter', name: 'Sierra Winter', header: 'WINTER ON THE QUAD', footer: 'unrsimulator.com',
    border: '#cfe8f7', accent: '#ffffff', text: '#1d4e74',
  }),
]);
/** The booth's one-tap pose bar, in bar order (every id is one of the hub's EMOTES). */
export const PHOTO_EMOTES = Object.freeze(['wave', 'cheer', 'dance', 'clap', 'laugh', 'point', 'shrug', 'sit']);

// ---- 3.2 claw machine ------------------------------------------------------------------------------------------------
export const CLAW_COST = 15;
export const CLAW_DAILY_CAP = 10;
export const CLAW_TOTAL_WEIGHT = 10000;
export const CLAW_RARITY = 'keepsake';

/** The claw machine's words: a campus arcade that always drops a keepsake. */
export const CLAW_COPY = Object.freeze({
  title: 'Wolf Pack Claw',
  play: 'Drop the Claw',
  cost: `${CLAW_COST} WB per play`,
  oddsTitle: 'Souvenir Odds',
  promise: 'Every play drops a bound campus keepsake — no Wolf Bucks prizes, not tradeable',
  collection: 'Collection',
  capReached: 'That is all the plays for today. The machine restocks tomorrow.',
});
/** "Plays left today: 7 / 10". */
export function clawPlaysLeftText(left) {
  const n = Number.isInteger(left) ? Math.max(0, Math.min(CLAW_DAILY_CAP, left)) : 0;
  return `Plays left today: ${n} / ${CLAW_DAILY_CAP}`;
}

function clawHat(id, name, color, acc) {
  return Object.freeze({
    id, name, category: 'wear', stack: 1, tradeable: false, wearSlot: 'hat', color, rarity: CLAW_RARITY, acc, claw: true,
  });
}
function keepsake(id, name, subkind, stack, color) {
  return Object.freeze({ id, name, category: 'keepsake', subkind, stack, tradeable: false, rarity: CLAW_RARITY, color, claw: true });
}

// Colours: none is a creator colour or another wear piece's colour (shared/econ-season.test.mjs, shared/quadfun.test.mjs).
/** The three bound claw hats (wear, hat slot), drawn through look.acc. */
export const CLAW_WEAR = Object.freeze([
  clawHat('wear.hat.claw-crown', 'Tiny Paper Crown', 0xe9c46a, 'claw-crown'),
  clawHat('wear.hat.claw-propeller', 'Quad Propeller Cap', 0x2a9d8f, 'claw-propeller'),
  clawHat('wear.hat.claw-beret', 'Reno Artist Beret', 0x7b2d5b, 'claw-beret'),
]);

/** The nine bound keepsakes: six pet plushies and three keychains. */
export const CLAW_KEEPSAKES = Object.freeze([
  keepsake('plush.wolf-pup', 'Wolf Pup Plushie', 'plushie', 10, 0x8fa3bf),
  keepsake('plush.jackrabbit', 'Desert Jackrabbit Plushie', 'plushie', 10, 0xd2b48c),
  keepsake('plush.sage-grouse', 'Sage Grouse Plushie', 'plushie', 10, 0x9aa883),
  keepsake('plush.tahoe-trout', 'Tahoe Trout Plushie', 'plushie', 10, 0x5bb8d0),
  keepsake('plush.raven', 'Campus Raven Plushie', 'plushie', 10, 0x4a4466),
  keepsake('plush.bighorn-lamb', 'Bighorn Lamb Plushie', 'plushie', 10, 0xe6c88a),
  keepsake('keychain.arch', 'Reno Arch Keychain', 'keychain', 20, 0xf0b429),
  keepsake('keychain.morrill', 'Morrill Bell Keychain', 'keychain', 20, 0xb87333),
  keepsake('keychain.wolf-paw', 'Silver Paw Keychain', 'keychain', 20, 0xc0c6cc),
]);

/** Every claw item for the economy's catalogue (shared/econ.js spreads these into ITEMS). */
export const CLAW_ITEMS = Object.freeze([...CLAW_WEAR, ...CLAW_KEEPSAKES]);
/** The accessory ids of the claw hats (look.acc). */
export const CLAW_ACC_IDS = Object.freeze(CLAW_WEAR.map((it) => it.acc));

const CLAW_WEIGHTS = Object.freeze({
  'wear.hat.claw-crown': 600,
  'wear.hat.claw-propeller': 600,
  'wear.hat.claw-beret': 600,
  'plush.wolf-pup': 800,
  'plush.jackrabbit': 800,
  'plush.sage-grouse': 800,
  'plush.tahoe-trout': 800,
  'plush.raven': 800,
  'plush.bighorn-lamb': 800,
  'keychain.arch': 1200,
  'keychain.morrill': 1100,
  'keychain.wolf-paw': 1100,
});
const groupOf = (it) => (it.category === 'wear' ? 'hat' : it.subkind);

/** The prize table, in machine order: { id, name, group: 'hat'|'plushie'|'keychain', weight } (weights sum to 10000). */
export const CLAW_PRIZES = Object.freeze(CLAW_ITEMS.map((it) => Object.freeze({ id: it.id, name: it.name, group: groupOf(it), weight: CLAW_WEIGHTS[it.id] })));

const CLAW_ITEM_BY_ID = new Map(CLAW_ITEMS.map((it) => [it.id, it]));
const CLAW_PRIZE_BY_ID = new Map(CLAW_PRIZES.map((p) => [p.id, p]));
const CLAW_WEAR_IDS = new Set(CLAW_WEAR.map((it) => it.id));

/** True for any of the twelve claw item ids. */
export function isClawItem(kind) {
  return typeof kind === 'string' && CLAW_ITEM_BY_ID.has(kind);
}

/** True for any of the three claw hats. */
export function isClawWear(kind) {
  return typeof kind === 'string' && CLAW_WEAR_IDS.has(kind);
}

/** The prize table entry of a claw item id, or null. */
export function clawPrizeById(kind) {
  return typeof kind === 'string' ? CLAW_PRIZE_BY_ID.get(kind) || null : null;
}

/** A prize's chance in percent (6 for 600 / 10000); a prize entry or its id; 0 for anything else. */
export function clawOddsPct(prize) {
  const p = typeof prize === 'string' ? clawPrizeById(prize) : prize && clawPrizeById(prize.id);
  return p ? (p.weight * 100) / CLAW_TOTAL_WEIGHT : 0;
}

/**
 * One play's prize: rng(10000) -> an integer in [0, 10000) picks along the cumulative weights. Every play gets one
 * prize. Pure: the server passes crypto.randomInt, a test a script. Throws on an rng answer out of range.
 */
export function rollClawPrize(rng) {
  const r = rng(CLAW_TOTAL_WEIGHT);
  if (!Number.isInteger(r) || r < 0 || r >= CLAW_TOTAL_WEIGHT) throw new Error(`claw: rng answered ${r}`);
  let acc = 0;
  for (const p of CLAW_PRIZES) {
    acc += p.weight;
    if (r < acc) return p;
  }
  throw new Error('claw: weights do not cover the roll');
}

// ---- 3.3 food truck --------------------------------------------------------------------------------------------------
export const FOOD_SPEED_MULT = 1.1;
export const FOOD_STUDY_XP_PCT = 5;
const MIN = 60000;

/** The Sierra Bites menu. A buff never mints Wolf Bucks; one of each buff at a time, a re-buy refreshes its timer. */
export const FOOD_MENU = Object.freeze([
  Object.freeze({
    id: 'hot-cocoa', name: 'Sierra Hot Cocoa', price: 12, buffId: 'warm_hands', durationMs: 10 * MIN,
    label: 'Warm Hands', effect: 'Cozy warm hands in the snow.',
  }),
  Object.freeze({
    id: 'street-tacos', name: 'Reno Street Tacos', price: 18, buffId: 'run_speed', durationMs: 5 * MIN,
    label: '+10% Run Speed', effect: '+10% on-foot speed (not in duels or class games).', speedMult: FOOD_SPEED_MULT,
  }),
  Object.freeze({
    id: 'churro', name: 'Cinnamon Churro', price: 20, buffId: 'study_xp', durationMs: 15 * MIN,
    label: '+5% Study XP', effect: '+5% XP from paid study tasks and counted lessons.', xpBonusPct: FOOD_STUDY_XP_PCT,
  }),
  Object.freeze({
    id: 'apple-cider', name: 'Truckee Apple Cider', price: 10, buffId: 'cider_glow', durationMs: 8 * MIN,
    label: 'Cider Sparkle', effect: 'A golden sparkle trail behind your steps.',
  }),
]);
export const FOOD_BUFF_IDS = Object.freeze(FOOD_MENU.map((f) => f.buffId));

const FOOD_BY_ID = new Map(FOOD_MENU.map((f) => [f.id, f]));
const FOOD_BY_BUFF = new Map(FOOD_MENU.map((f) => [f.buffId, f]));

/** The menu item of this id, or null. */
export function foodById(id) {
  return typeof id === 'string' ? FOOD_BY_ID.get(id) || null : null;
}

/** The menu item that gives this buff, or null. */
export function foodByBuffId(buffId) {
  return typeof buffId === 'string' ? FOOD_BY_BUFF.get(buffId) || null : null;
}

/** The churro's bonus XP on top of a study grant of baseXp: 5%, rounded up, at least 1 (0 for no base XP). */
export function foodStudyXpBonus(baseXp) {
  const b = Number(baseXp);
  if (!Number.isFinite(b) || b <= 0) return 0;
  return Math.max(1, Math.ceil((Math.floor(b) * FOOD_STUDY_XP_PCT) / 100));
}

// ---- 3.4 busker ------------------------------------------------------------------------------------------------------
export const BUSKER_TIP_PRESETS = Object.freeze([5, 15, 50, 100]);
export const BUSKER_TIP_MIN = 1;
export const BUSKER_TIP_MAX = 500;
export const BUSKER_TIP_DAILY_CAP = 2000;
export const BUSKER_BOARD_LIMIT = 5;
/** What a viewer sees for a tipper it has blocked (or one whose name cannot be told). */
export const BUSKER_MASKED_NAME = 'A generous student';

/** A tip the server takes: a whole number of Wolf Bucks, 1..500. */
export function validTipAmount(n) {
  return Number.isInteger(n) && n >= BUSKER_TIP_MIN && n <= BUSKER_TIP_MAX;
}

/**
 * Where the shared beat is at nowMs: { beatSec, loopSec, t, beat, beatIndex, beatFrac } (t: seconds into the loop,
 * beat: beats into the loop, fractional). Times before epochMs wrap like any other.
 */
export function buskerBeatPhase(nowMs, epochMs = 0, bpm = BUSKER_BPM, loopBeats = 16) {
  const bp = Number.isFinite(bpm) && bpm > 0 ? bpm : BUSKER_BPM;
  const lb = Number.isInteger(loopBeats) && loopBeats > 0 ? loopBeats : 16;
  const beatSec = 60 / bp;
  const loopSec = beatSec * lb;
  const el = ((Number(nowMs) || 0) - (Number(epochMs) || 0)) / 1000;
  const t = ((el % loopSec) + loopSec) % loopSec;
  const beat = t / beatSec;
  const beatIndex = Math.min(lb - 1, Math.floor(beat));
  return { beatSec, loopSec, t, beat, beatIndex, beatFrac: beat - Math.floor(beat) };
}
