// The player's look, shared by the title customiser, the banner picker and the character sheet.
// Migrates legacy Adventurer / Hat / Broom scarf saves cleanly to the normal student look without errors.
import { STYLES, CLASSES, COLORWAYS, ALL_COLORWAYS, SADDLES, TRIMS, BANNERS, NO_BANNER, BODIES, OUTFITS } from '../../shared/protocol.js';
import { storageGet, storageSet } from './util.js';
import { bagOf, isUnlocked } from './huntutil.js';

export const LOOK_KEY = 'unr-sim-look-v1';
const BANNER_KEY = 'unr-sim-banner-v1';
export { STYLES, CLASSES, COLORWAYS, ALL_COLORWAYS, SADDLES, TRIMS, BANNERS, NO_BANNER, BODIES, OUTFITS };

const same = (a, b) => a === b;
let current = null;
const subs = new Set();

/** True when the signed-in player has a UNR-verified account (unlocks the exclusive Nevada navy & silver outfit). */
export function hasUnrOutfit(api) {
  const acct = api?.net?.auth?.account;
  return !!(acct && (acct.unr === true || acct.unrVerified === true || acct.verified === true));
}

/**
 * Pure migration/normalisation of any saved look object (including pre-v2 saves with style:'adventurer',
 * hat:'cap'|'beanie', saddle:0..2, or colorway:1..5). Never throws; always returns a clean everyday look.
 */
export function migrateLook(saved, { lookOptions = {}, defaultLook = {} } = {}) {
  const look = {
    ...(defaultLook || {}),
    style: 'student',
    cls: CLASSES[0].id,
    colorway: 0,
    banner: NO_BANNER,
    saddle: -1,
    trim: 0,
    hat: 'none',
  };
  let migrated = false;
  if (saved && typeof saved === 'object') {
    for (const k of Object.keys(lookOptions || {})) {
      if (k === 'hat') continue; // hats (cap/beanie) are dropped
      if ((lookOptions[k] || []).some((v) => same(v, saved[k]))) look[k] = saved[k];
    }
    if (saved.style === 'adventurer' || (saved.hat && saved.hat !== 'none') || (Number.isInteger(saved.saddle) && saved.saddle >= 0) || (Number.isInteger(saved.colorway) && saved.colorway > 0)) {
      migrated = true;
    }
    if (saved.trim === 1) look.trim = 1;
    if (Number.isInteger(saved.banner) && saved.banner >= 0 && saved.banner < BANNERS.length) look.banner = saved.banner;
    if (typeof saved.body === 'string' && BODIES.includes(saved.body)) look.body = saved.body;
    if (saved.outfit === 'unr') look.outfit = 'unr';
  }
  // Always strip removed fields so nothing removed can survive from saved data
  look.style = 'student';
  look.cls = CLASSES[0].id;
  look.colorway = 0;
  look.hat = 'none';
  look.saddle = -1;
  return { look, migrated };
}

function load(api) {
  let saved = null;
  try {
    saved = JSON.parse(storageGet(LOOK_KEY) || 'null');
  } catch { /* corrupt entry: defaults */ }
  const { look, migrated } = migrateLook(saved, {
    lookOptions: api.lookOptions || {},
    defaultLook: api.defaultLook || {},
  });
  // Persist migrated look back to localStorage cleanly so legacy Adventurer/hat/scarf fields are retired on disk too.
  if (migrated) {
    try { storageSet(LOOK_KEY, JSON.stringify(look)); } catch { /* private mode */ }
  }
  // ?look=student or legacy ?look=adventurer:<class>:<cw>:<banner> (banner only; Adventurer style is retired)
  try {
    const q = new URLSearchParams(location.search).get('look');
    if (q) {
      const [, , , bn] = q.split(':');
      look.style = 'student';
      look.cls = CLASSES[0].id;
      look.colorway = 0;
      look.hat = 'none';
      look.saddle = -1;
      if (bn !== undefined && bn !== '' && Number.isInteger(Number(bn)) && Number(bn) >= -1 && Number(bn) < BANNERS.length) look.banner = Number(bn);
    }
  } catch { /* no location */ }
  return look;
}

/** The one shared look object (mutate it, then commit). */
export function getLook(api) { return current || (current = load(api)); }
/** Test-only reset for isolated unit tests. */
export function _resetLookForTests() { current = null; }
/** Adventurer class split is retired: always false so no Adventurer UI tone or controls ever activate. */
export const isAdventurer = () => false;

/** Save, tell the subscribers (interface tone) and the engine (live preview, avatar, net). */
export function commitLook(api, { syncNet = true } = {}) {
  if (!current) return;
  // Guarantee removed fields can never sneak back in before saving or sending
  current.style = 'student';
  current.cls = CLASSES[0].id;
  current.colorway = 0;
  current.hat = 'none';
  current.saddle = -1;
  if (current.outfit !== 'unr') delete current.outfit;
  storageSet(LOOK_KEY, JSON.stringify(current));
  for (const f of subs) { try { f({ ...current }); } catch { /* ignore */ } }
  if (typeof api.onLookChange === 'function') api.onLookChange({ ...current }, { syncNet });
}

/**
 * Put back anything the holder has not unlocked (the server does the same, so a look it did not earn is never shown to others).
 * Returns true when something changed.
 */
export function clampToUnlocks(api) {
  if (!current) return false;
  try { if (new URLSearchParams(location.search).get('look')) return false; } catch { /* no location */ }
  let changed = false;
  if (current.style !== 'student') { current.style = 'student'; changed = true; }
  if (current.hat !== 'none') { current.hat = 'none'; changed = true; }
  if (current.saddle !== -1) { current.saddle = -1; changed = true; }
  if (current.colorway !== 0) { current.colorway = 0; changed = true; }
  if (bagOf(api) && current.trim === 1 && !isUnlocked(api, 'trim:1')) { current.trim = 0; changed = true; }
  // Clamp exclusive UNR outfit if online and the current player is not a UNR-verified account
  if (current.outfit === 'unr' && api?.net?.state === 'online' && !hasUnrOutfit(api)) {
    delete current.outfit;
    changed = true;
  }
  if (changed) commitLook(api);
  return changed;
}
export function subscribeLook(fn) { subs.add(fn); return () => subs.delete(fn); }

/** Banner pick happens once, on first entry. Dismissing counts as "no banner"; the sheet can change it later. */
export function bannerChosen() { return storageGet(BANNER_KEY) === '1'; }
export function markBannerChosen() { storageSet(BANNER_KEY, '1'); }
