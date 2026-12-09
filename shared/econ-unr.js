// Exclusive UNR Verification Chest and bound UNR Varsity wear items (hat, top, bottom, shoes).
// Plain data and pure functions; imports nothing from shared/econ.js so econ.js and econ-season.js can both read it.
//
// Colours match src/avatar/index.js (PALETTE.unrBlue 0x003366, deep navy 0x192536, silver-white 0xe8edf2).
// Rarity is 'exclusive', so no Clothing Box, Book Chest, weekly rack, or seasonal stall draws from these items.

export const UNR_CHEST_ID = 'chest.unr';
export const UNR_RARITY = 'exclusive';

export const UNR_COLORS = Object.freeze({
  blue: 0x003366,   // PALETTE.unrBlue
  navy: 0x192536,   // deep varsity navy (src/avatar/index.js outfit === 'unr' bottom)
  white: 0xe8edf2,  // silver-white (src/avatar/index.js outfit === 'unr' shoes)
});

export const UNR_CHEST = Object.freeze({
  id: UNR_CHEST_ID,
  name: 'UNR Verification Chest',
  category: 'chest',
  stack: 1,
  tradeable: false,
  unrOnly: true,
});

function unrWearPiece(id, name, wearSlot, color, acc) {
  return Object.freeze({
    id,
    name,
    category: 'wear',
    stack: 1,
    tradeable: false,
    wearSlot,
    color,
    rarity: UNR_RARITY,
    acc,
    unrOnly: true,
  });
}

const UNR_WEAR_SPECS = [
  ['wear.hat.unr-cap', 'UNR Cap', 'hat', UNR_COLORS.blue, 'unr-cap'],
  ['wear.top.unr-varsity', 'UNR Varsity Jacket', 'top', UNR_COLORS.blue, 'unr-top'],
  ['wear.bottom.unr-trousers', 'UNR Varsity Trousers', 'bottom', UNR_COLORS.navy, 'unr-bottom'],
  ['wear.shoes.unr-shoes', 'UNR Court Shoes', 'shoes', UNR_COLORS.white, 'unr-shoes'],
];

/** The 4 bound UNR outfit pieces dropped when opening chest.unr (hat, top, bottom, shoes). */
export const UNR_WEAR = Object.freeze(UNR_WEAR_SPECS.map((spec) => unrWearPiece(...spec)));

/** Accessory ids drawn for UNR wear items (look.acc; server-clamped to UNR-verified accounts). */
export const UNR_ACC_IDS = Object.freeze(UNR_WEAR.map((it) => it.acc));

const UNR_WEAR_ID_SET = new Set(UNR_WEAR.map((it) => it.id));
const UNR_ACC_SET = new Set(UNR_ACC_IDS);

/** Short, Metin2-like chest tooltip line. */
export const UNR_CHEST_TOOLTIP = 'Open: full UNR Varsity outfit (4 bound pieces)';
/** Short follow-up line shown after opening chest.unr. */
export const UNR_CHEST_OPEN_HINT = 'Equip from your Bag.';

/** True for any of the 4 exclusive UNR wear item ids. */
export function isUnrWear(kind) {
  return typeof kind === 'string' && UNR_WEAR_ID_SET.has(kind);
}

/** True for chest.unr or any of the 4 exclusive UNR wear item ids. */
export function isUnrItem(kind) {
  return kind === UNR_CHEST_ID || isUnrWear(kind);
}

/** True for any UNR exclusive accessory id carried in look.acc. */
export function isUnrAcc(accId) {
  return typeof accId === 'string' && UNR_ACC_SET.has(accId);
}

/** Deterministic drops of opening one UNR Verification Chest: all 4 bound wear pieces. */
export function rollUnrChest() {
  return UNR_WEAR.map((it) => ({ id: it.id, qty: 1 }));
}
