// Pure metadata for all 16 shipped Rocketbox bodies (public/real/people/people.json), 8 women and 8 men.
// Plain ES module with zero Three.js or DOM imports so UI/onboarding and server/tests share one catalog
// without pulling the lazy `real` skin bundle into the eager entry (tools/real/budgets.mjs).
// Each entry's defaultLook uses valid LOOK_OPTIONS hexes matching both the rendered Step 1 portrait tile
// (public/real/people/portraits.webp) and the initial 3D preview on select.
export const BODY_CATALOG = Object.freeze([
  Object.freeze({ id: 'f01', g: 'f', hairStyle: 'ponytail', label: 'Shirt · Ponytail', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0xb8864b, top: 0xa63a2b, bottom: 0x465a73, shoes: 0x242830 }) }),
  Object.freeze({ id: 'f03', g: 'f', hairStyle: 'short', label: 'Top · Short', defaultLook: Object.freeze({ skin: 0xd49c6e, hair: 0x1e1815, top: 0x5d4777, bottom: 0x2c2e33, shoes: 0x242830 }) }),
  Object.freeze({ id: 'f04', g: 'f', hairStyle: 'bun', label: 'Hoodie · Bun', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0xd9b878, top: 0xd99b38, bottom: 0x4a5543, shoes: 0x242830 }) }),
  Object.freeze({ id: 'f07', g: 'f', hairStyle: 'long', label: 'Jacket · Updo', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0x452d1e, top: 0x003366, bottom: 0x2b394a, shoes: 0x242830 }) }),
  Object.freeze({ id: 'f08', g: 'f', hairStyle: 'long', label: 'Tee · Long', defaultLook: Object.freeze({ skin: 0xd49c6e, hair: 0x452d1e, top: 0xa8aeb5, bottom: 0x2b394a, shoes: 0x242830 }) }),
  Object.freeze({ id: 'f12', g: 'f', hairStyle: 'ponytail', label: 'Zip · Ponytail', defaultLook: Object.freeze({ skin: 0xd49c6e, hair: 0x452d1e, top: 0x262b33, bottom: 0x2c2e33, shoes: 0xebe8e0 }) }),
  Object.freeze({ id: 'f13', g: 'f', hairStyle: 'short', label: 'Vest · Pixie', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0xb8864b, top: 0x1e5288, bottom: 0x2b394a, shoes: 0x242830 }) }),
  Object.freeze({ id: 'f17', g: 'f', hairStyle: 'bun', label: 'Tee · Bun', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0xb8864b, top: 0x2f684e, bottom: 0x465a73, shoes: 0x7a5c40 }) }),
  Object.freeze({ id: 'm04', g: 'm', hairStyle: 'curly', label: 'Jacket · Curly', defaultLook: Object.freeze({ skin: 0x8a5430, hair: 0x1e1815, top: 0x2f684e, bottom: 0x4a5543, shoes: 0xebe8e0 }) }),
  Object.freeze({ id: 'm09', g: 'm', hairStyle: 'ponytail', label: 'Tee · Ponytail', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0x1e1815, top: 0x003366, bottom: 0x465a73, shoes: 0x7a5c40 }) }),
  Object.freeze({ id: 'm10', g: 'm', hairStyle: 'short', label: 'Track · Short', defaultLook: Object.freeze({ skin: 0xb67b4d, hair: 0x1e1815, top: 0xa63a2b, bottom: 0x2c2e33, shoes: 0xebe8e0 }) }),
  Object.freeze({ id: 'm12', g: 'm', hairStyle: 'short', label: 'Denim · Short', defaultLook: Object.freeze({ skin: 0x5c3720, hair: 0x1e1815, top: 0x1e5288, bottom: 0x465a73, shoes: 0xebe8e0 }) }),
  Object.freeze({ id: 'm16', g: 'm', hairStyle: 'none', label: 'Tee · Buzz', defaultLook: Object.freeze({ skin: 0xebc29e, hair: 0x1e1815, top: 0x003366, bottom: 0x465a73, shoes: 0x7a5c40 }) }),
  Object.freeze({ id: 'm17', g: 'm', hairStyle: 'short', label: 'Zip · Beanie', defaultLook: Object.freeze({ skin: 0x8a5430, hair: 0x1e1815, top: 0x1e5288, bottom: 0x2c2e33, shoes: 0xebe8e0 }) }),
  Object.freeze({ id: 'm18', g: 'm', hairStyle: 'none', label: 'Hoodie · Hood', defaultLook: Object.freeze({ skin: 0x5c3720, hair: 0x1e1815, top: 0xa8aeb5, bottom: 0x2c2e33, shoes: 0x242830 }) }),
  Object.freeze({ id: 'm20', g: 'm', hairStyle: 'short', label: 'Hoodie · Short', defaultLook: Object.freeze({ skin: 0xd49c6e, hair: 0x1e1815, top: 0x262b33, bottom: 0x2c2e33, shoes: 0xebe8e0 }) }),
]);

export const BODY_BY_ID = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(BODY_CATALOG.map((b) => [b.id, b]))));
export const WOMEN_BODIES = Object.freeze(BODY_CATALOG.filter((b) => b.g === 'f'));
export const MEN_BODIES = Object.freeze(BODY_CATALOG.filter((b) => b.g === 'm'));

// Fallback hairStyle -> default body gender matching src/real/people/avatar.js HAIR_GROUPS & server/ambient/sim/looks.js.
const HAIR_STYLE_GENDER = Object.freeze(Object.assign(Object.create(null), {
  long: 'f', bun: 'f', ponytail: 'f',
  short: 'm', curly: 'm', none: 'm',
}));

/** Resolve a look's body gender ('f' | 'm' | null) from `look.body`, falling back to `look.hairStyle`. */
export function bodyGender(look) {
  if (!look || typeof look !== 'object') return null;
  if (typeof look.body === 'string' && BODY_BY_ID[look.body]) return BODY_BY_ID[look.body].g;
  if (typeof look.hairStyle === 'string' && HAIR_STYLE_GENDER[look.hairStyle]) return HAIR_STYLE_GENDER[look.hairStyle];
  return null;
}

const BODY_LOOK_KEYS = Object.freeze(['skin', 'hair', 'top', 'bottom', 'shoes']);

/** Apply a body's signature portrait colours onto `look` (respecting `lookOptions` when provided). */
export function applyBodyDefaultLook(look, bodyOrId, lookOptions = null) {
  if (!look || typeof look !== 'object') return false;
  const meta = typeof bodyOrId === 'string' ? BODY_BY_ID[bodyOrId] : bodyOrId;
  const def = meta?.defaultLook;
  if (!def) return false;
  let changed = false;
  for (const k of BODY_LOOK_KEYS) {
    const v = def[k];
    if (v === undefined) continue;
    const opts = lookOptions?.[k];
    if (Array.isArray(opts) && opts.length && !opts.includes(v)) continue;
    if (look[k] !== v) {
      look[k] = v;
      changed = true;
    }
  }
  return changed;
}
