// Companion Pet System: the species catalogue, level curve, bonus math, stall & drop constants and wire protocol
// (docs/designs/pets.md). Pure data and pure functions, shared by the server (prices, odds, the roll, level math),
// the client (what the panel shows) and the tests. This file imports nothing from shared/econ.js: econ.js imports
// PET_ITEMS from here to put the pet seals in the item catalogue.
import { checkNameShape, normalizeNameInput, nameCodePointLength } from './names.js';

// ---- wire protocol (docs/designs/pets.md section 5) ---------------------------------------------------------------
export const PET_PROTOCOL_V = 1;
/** Max bytes of one pet_* client frame (net.sendExt). */
export const PET_MAX_FRAME = 512;
/** The econ request table stores a pet request id as PET_REQ_PREFIX + req and takes at most 32 characters. */
export const PET_REQ_PREFIX = 'pet:';
export const PET_REQ_RE = /^[A-Za-z0-9_-]{8,28}$/;
export const PET_MSG = Object.freeze({
  cfg: 'pet_cfg',
  hello: 'pet_hello',
  state: 'pet_state',
  buy: 'pet_buy',
  summon: 'pet_summon',
  dismiss: 'pet_dismiss',
  rename: 'pet_rename',
  result: 'pet_result',
  levelup: 'pet_levelup',
  near: 'pet_near',
});

// ---- level curve and daily caps (section 3.3, 3.4) ----------------------------------------------------------------
export const PET_MAX_LEVEL = 10;
/** Cumulative XP at each level: PET_XP_TABLE[level] is the XP a pet needs to BE that level (index 1..10). */
export const PET_XP_TABLE = Object.freeze([0, 0, 60, 160, 310, 520, 800, 1160, 1620, 2200, 2920]);
export const PET_MAX_XP = 2920;
/** Pet XP a holder can earn per Reno day across all sources. */
export const PET_DAILY_XP_CAP = 300;
/** On-foot exploration minutes that earn pet XP per Reno day (4 XP each). */
export const PET_DAILY_WALK_MAX_MIN = 30;
/** Book Chests per Reno day whose open rolls a pet drop. */
export const PET_DAILY_CHEST_ROLLS = 3;
/** Pet drops a holder can receive per Reno day, across chests and course passes. */
export const PET_DAILY_DROPS_MAX = 1;
/** Paid study tasks per Reno day that pay the pet's Wolf Bucks bonus. */
export const PET_MAX_TASK_WB = 4;

/** Pet XP per activity while a pet is summoned (section 3.4). */
export const PET_XP_SOURCES = Object.freeze({ walkMin: 4, task: 25, lesson: 35, book: 10, course: 60 });

// ---- naming (section 2.3) ------------------------------------------------------------------------------------------
export const PET_NAME_MIN = 2;
export const PET_NAME_MAX = 16;

// ---- rare drop rates, in per-10000 rolls on the dedicated pet RNG stream (section 3.2) ------------------------------
export const PET_DROPS = Object.freeze({
  chest: Object.freeze({ bighornLambPer10000: 50, ravenPer10000: 200 }),
  course: Object.freeze({ bighornLambPer10000: 300, ravenPer10000: 800 }),
});

// ---- the six companion species (section 3.1) ------------------------------------------------------------------------
function species(id, sp, name, rarity, color, stallPrice, tradeable, band, gait, blurb) {
  return Object.freeze({
    id,
    species: sp,
    name,
    category: 'pet',
    stack: 1,
    rarity,
    color,
    stallPrice,
    tradeable,
    band: band ? Object.freeze(band) : null,
    gait,
    blurb,
  });
}

/**
 * Every companion species, in catalogue order. Stall species have a `stallPrice` (WB); drop-only species have
 * `stallPrice: null`. Starter species arrive bound and are not tradeable; the others arrive sealed and tradeable
 * while sealed, with a Player Market `band`.
 */
export const PET_SPECIES = Object.freeze([
  species('pet.wolf-pup', 'wolf-pup', 'Wolf Pup', 'common', 0x7b93b0, 250, false, null, 'trot',
    'A silver-grey Nevada Wolf Pack cub that trots happily at your heel.'),
  species('pet.jackrabbit', 'jackrabbit', 'Desert Jackrabbit', 'common', 0xc9a87a, 320, false, null, 'hop',
    'A nimble Great Basin hare with tall black-tipped ears and bouncy hops.'),
  species('pet.sage-grouse', 'sage-grouse', 'Sage Grouse', 'common', 0x8b9d77, 400, false, null, 'waddle',
    'A proud high-desert sage grouse with a bright ruff and fanned tail.'),
  species('pet.tahoe-trout', 'tahoe-trout', 'Lake Tahoe Trout', 'uncommon', 0x3da8c4, 750, true, { min: 200, max: 20000 }, 'float',
    'A Sierra cutthroat trout swimming inside a bobbing crystal water bowl.'),
  species('pet.raven', 'raven', 'Campus Raven', 'uncommon', 0x5e5285, null, true, { min: 200, max: 20000 }, 'fly',
    'A clever obsidian raven that glides beside your shoulder across the Quad.'),
  species('pet.bighorn-lamb', 'bighorn-lamb', 'Bighorn Lamb', 'rare', 0xdfb968, null, true, { min: 500, max: 20000 }, 'prance',
    'A rare Nevada desert bighorn lamb with curved golden horns.'),
]);

/** The pet seals in the economy's item catalogue (shared/econ.js spreads these into ITEMS). */
export const PET_ITEMS = PET_SPECIES;

/** The species the Pet Stall sells, cheapest first. */
export const PET_STALL_ITEMS = Object.freeze(
  PET_SPECIES.filter((p) => Number.isInteger(p.stallPrice) && p.stallPrice > 0)
    .slice()
    .sort((a, b) => a.stallPrice - b.stallPrice),
);
/** The drop-only species (Book Chest / course-pass rolls). */
export const PET_DROP_ITEMS = Object.freeze(PET_SPECIES.filter((p) => p.stallPrice == null));
/** Every pet item id (kind), in catalogue order. */
export const PET_SPECIES_IDS = Object.freeze(PET_SPECIES.map((p) => p.id));

const PET_BY_KIND = new Map(PET_SPECIES.map((p) => [p.id, p]));
const PET_BY_SPECIES = new Map(PET_SPECIES.map((p) => [p.species, p]));

/**
 * Where the Pet Stall stands and how close an on-foot holder must be: `place` is a campus place name the server's
 * on-foot test knows, `r` its radius in metres, `label` what the stall window calls it, `pin` where "Show the way"
 * points.
 */
export const PET_SHOP = Object.freeze({
  name: 'Pet Stall',
  places: Object.freeze([
    Object.freeze({ id: 'quad', place: 'The Quad', r: 14, label: 'the Quad Market' }),
    Object.freeze({ id: 'joe', place: 'Joe Crowley Student Union', r: 40, label: 'the Joe bookstore counter', pin: 'Bookstore counter' }),
  ]),
});

// ---- lookups --------------------------------------------------------------------------------------------------------
/** The pet record of an item kind ('pet.wolf-pup'), or null. */
export function petByKind(kind) {
  return typeof kind === 'string' ? PET_BY_KIND.get(kind) || null : null;
}
/** The pet record of a species id ('wolf-pup'), or null. */
export function petBySpecies(sp) {
  return typeof sp === 'string' ? PET_BY_SPECIES.get(sp) || null : null;
}
export const isPetKind = (kind) => petByKind(kind) !== null;
export const isPetSpecies = (sp) => petBySpecies(sp) !== null;
/** The Pet Stall price (WB) of a kind, or null when it is not sold there. */
export function petShopPriceOf(kind) {
  const p = petByKind(kind);
  return p && Number.isInteger(p.stallPrice) && p.stallPrice > 0 ? p.stallPrice : null;
}

// ---- level and bonuses (section 3.3) --------------------------------------------------------------------------------
/**
 * The level a pet with `xp` is at, derived only from xp. Non-finite and negative xp clamp to 0, xp above
 * PET_MAX_XP clamps to PET_MAX_XP.
 * -> { level, xp, curLevelXp, nextLevelXp, intoLevel, needForNext, max }
 *    curLevelXp: cumulative XP at the start of the level; nextLevelXp: cumulative XP of the next level
 *    (PET_MAX_XP at Lv 10); intoLevel / needForNext: progress inside the level (both 0 at Lv 10).
 */
export function petLevelOfXp(xp) {
  let x = Number.isFinite(xp) ? xp : 0;
  if (x < 0) x = 0;
  if (x > PET_MAX_XP) x = PET_MAX_XP;
  let level = 1;
  for (let lv = PET_MAX_LEVEL; lv >= 1; lv--) {
    if (PET_XP_TABLE[lv] <= x) { level = lv; break; }
  }
  const curLevelXp = PET_XP_TABLE[level];
  const max = level >= PET_MAX_LEVEL;
  const nextLevelXp = max ? PET_MAX_XP : PET_XP_TABLE[level + 1];
  return {
    level,
    xp: x,
    curLevelXp,
    nextLevelXp,
    intoLevel: x - curLevelXp,
    needForNext: max ? 0 : nextLevelXp - curLevelXp,
    max,
  };
}

/** Wolf Bucks a paid study task adds at this pet level (first PET_MAX_TASK_WB paid tasks per Reno day). */
export function petTaskSilverBonus(level) {
  if (!(level >= 1)) return 0;
  if (level >= 10) return 4;
  if (level >= 8) return 3;
  if (level >= 5) return 2;
  return 1;
}

/** Study XP bonus percent at this pet level (+L%, capped at +10%). */
export function petStudyXpBonusPct(level) {
  if (!(level >= 1)) return 0;
  return Math.min(PET_MAX_LEVEL, Math.floor(level));
}

/** The study XP bonus added to `baseXp` at this pet level: +L% of base, at least +1 XP; 0 below Lv 1 or empty base. */
export function petStudyXpBonus(level, baseXp) {
  if (!(level >= 1) || !(baseXp > 0)) return 0;
  return Math.max(1, Math.ceil((Math.floor(baseXp) * petStudyXpBonusPct(level)) / 100));
}

/** The one-line bonus text the UI shows for a pet level; '' below Lv 1. */
export function petBonusText(level) {
  if (!(level >= 1)) return '';
  const wb = petTaskSilverBonus(level);
  const pct = petStudyXpBonusPct(level);
  return `+${wb} WB on daily study tasks · +${pct}% study XP (min +1)`;
}

/** What to call a pet: its custom name when set, else the species display name. */
export function petDisplayName(kind, customName) {
  if (typeof customName === 'string') {
    const t = customName.trim();
    if (t) return t;
  }
  return petByKind(kind)?.name || petBySpecies(kind)?.name || 'Companion Pet';
}

// ---- rare drops (section 3.2) ---------------------------------------------------------------------------------------
/**
 * The one roll of a drop source ('chest' | 'course'): a single rng(10000) decides between Bighorn Lamb
 * (roll < lamb rate), Campus Raven (roll < lamb + raven rate) and nothing. Unknown source or a non-function
 * rng rolls nothing and returns null.
 */
export function rollPetDrop(rng, source) {
  if (typeof rng !== 'function') return null;
  const rates = PET_DROPS[source];
  if (!rates) return null;
  const roll = rng(10000);
  const lamb = rates.bighornLambPer10000;
  const raven = rates.ravenPer10000;
  if (roll < lamb) return 'pet.bighorn-lamb';
  if (roll < lamb + raven) return 'pet.raven';
  return null;
}

// ---- naming shape ----------------------------------------------------------------------------------------------------
/**
 * Shape check for a pet's custom name: same rules as a player name (shared/names.js checkNameShape) but at most
 * PET_NAME_MAX code points, reported as code 'long'. Every other shape code passes through unchanged.
 */
export function checkPetNameShape(raw) {
  if (typeof raw !== 'string') return { ok: false, code: 'invalid' };
  if (nameCodePointLength(normalizeNameInput(raw)) > PET_NAME_MAX) return { ok: false, code: 'long' };
  return checkNameShape(raw);
}

/** A client request id for a pet_* frame. */
export const validPetReq = (req) => typeof req === 'string' && PET_REQ_RE.test(req);
