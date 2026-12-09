// Seasonal clothing: the pieces a season's stall sells for Wolf Bucks, the sale window and where the stall stands.
// Plain data and pure functions (docs/designs/wardrobe-christmas.md). This file imports nothing from shared/econ.js:
// econ.js imports the pieces from here to put them in the item catalogue.
//
// A seasonal piece is an ordinary wear item (category 'wear', stack 1, tradeable, its own market band) with three more
// fields: `acc` (how it is drawn: the accessory id sent in a look's `acc` list), `season` and `seasonPrice`. Its rarity
// is 'seasonal', which no Clothing Box, Book Chest or weekly rack draws from.

import { UNR_WEAR } from './econ-unr.js';
import { CLAW_WEAR } from './quadfun.js'; // QUAD_FUN: the three bound claw hats are drawn through look.acc too
import { GOLEM_WEAR } from './golem.js'; // SNOW GOLEM: event-only drops, drawn as accessories too

/** Every slot a piece can be worn on, in the order the wear panel shows them. */
export const WEAR_SLOT_IDS = Object.freeze(['hat', 'top', 'hands', 'bottom', 'shoes']);
export const WEAR_SLOT_LABEL = Object.freeze({ hat: 'Hat', top: 'Top', hands: 'Hands', bottom: 'Bottom', shoes: 'Shoes' });

export const SEASON_RARITY = 'seasonal';
/** Market price band of every seasonal piece (unit price, Wolf Bucks). */
export const SEASON_BAND = Object.freeze({ min: 100, max: 20000 });

export const XMAS_2026 = 'xmas-2026';

function piece(id, name, wearSlot, color, acc, seasonPrice, season) {
  return Object.freeze({
    id,
    name,
    category: 'wear',
    stack: 1,
    tradeable: true,
    wearSlot,
    color,
    rarity: SEASON_RARITY,
    band: SEASON_BAND,
    acc,
    season,
    seasonPrice,
  });
}

// Colours are the piece's main colour (its icon, and the colour field of the top and shoes pieces). None is a creator
// colour or another piece's colour (shared/econ-season.test.mjs).
const XMAS_2026_SPECS = [
  ['wear.hands.red-wool-gloves', 'Red Wool Gloves', 'hands', 0xc8202c, 'gloves-red', 350],
  ['wear.hat.snowflake-beanie', 'Snowflake Beanie', 'hat', 0x2f6fb0, 'snow-beanie', 380],
  ['wear.shoes.elf-shoes', 'Elf Shoes', 'shoes', 0x2e8b3d, 'elf-shoes', 450],
  ['wear.hat.santa-hat', 'Santa Hat', 'hat', 0xd42a2a, 'santa-hat', 500],
  ['wear.hat.reindeer-antlers', 'Reindeer Antlers', 'hat', 0x8a5a2b, 'antlers', 550],
  ['wear.top.nordic-sweater', 'Nordic Sweater', 'top', 0x1c2f55, 'sweater-nordic', 600],
  ['wear.top.ugly-sweater', 'Ugly Christmas Sweater', 'top', 0xb5121b, 'sweater-ugly', 650],
];

/** Every seasonal piece of every season, in stall order (cheapest first). */
export const SEASON_WEAR = Object.freeze(XMAS_2026_SPECS.map((spec) => piece(...spec, XMAS_2026)));

const PIECE_BY_ID = new Map(SEASON_WEAR.map((it) => [it.id, it]));
const ACC_WEAR = [...SEASON_WEAR, ...UNR_WEAR, ...CLAW_WEAR, ...GOLEM_WEAR];
const ACC_BY_KIND = new Map(ACC_WEAR.map((it) => [it.id, it.acc]));
/** Every accessory id a client of this build can draw. */
export const ACC_IDS = Object.freeze(ACC_WEAR.map((it) => it.acc));

/**
 * The season on sale. `endsAt` is the first instant the stall no longer sells: 2026-12-27 08:00:00 UTC, the instant
 * after 2026-12-26 23:59:59.999 in Reno (America/Los_Angeles is UTC-8 in December). `places` are where a buy is
 * accepted: `place` is a campus place name the server's on-foot test knows, `r` its radius in metres; `label` is what
 * the stall window calls it and `pin` where its "Show me" points.
 */
export const SEASON_SHOP = Object.freeze({
  id: XMAS_2026,
  name: 'Christmas stall',
  endsAt: Date.UTC(2026, 11, 27, 8, 0, 0, 0),
  places: Object.freeze([
    Object.freeze({ place: 'Joe Crowley Student Union', r: 40, label: 'the Joe bookstore counter', pin: 'Bookstore counter' }),
  ]),
});

/** The seasonal piece of this id, or null. */
export function seasonPiece(kind) {
  return typeof kind === 'string' ? PIECE_BY_ID.get(kind) || null : null;
}

/** The pieces the stall of the season on sale lists, cheapest first. */
export function seasonRack() {
  return SEASON_WEAR.filter((it) => it.season === SEASON_SHOP.id);
}

/** True while the season's sale window is open at `nowMs` (the caller's clock: the server's, for any decision). */
export function seasonSaleOpen(nowMs) {
  return Number.isFinite(nowMs) && nowMs < SEASON_SHOP.endsAt;
}

/** The piece's price at the stall while it is on sale there, or null. */
export function seasonPriceOf(kind) {
  const it = seasonPiece(kind);
  return it && it.season === SEASON_SHOP.id && Number.isInteger(it.seasonPrice) && it.seasonPrice > 0 ? it.seasonPrice : null;
}

/**
 * The accessory ids of a set of worn item kinds: distinct, sorted, as a look's `acc` carries them. Kinds that are not
 * seasonal pieces (the plain colour pieces, anything unknown) add nothing.
 */
export function accOf(kinds) {
  const out = [];
  for (const kind of Array.isArray(kinds) ? kinds : []) {
    const acc = typeof kind === 'string' ? ACC_BY_KIND.get(kind) : null;
    if (acc && !out.includes(acc)) out.push(acc);
  }
  return out.sort();
}

/** "3 d 4 h", "5 h 12 min", "42 min", "under a minute"; '' once the sale is over. */
export function saleLeftText(nowMs, endsAt = SEASON_SHOP.endsAt) {
  const left = endsAt - nowMs;
  if (!Number.isFinite(left) || left <= 0) return '';
  const min = Math.floor(left / 60000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${min % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}
