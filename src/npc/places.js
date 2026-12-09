// A place given to a campus character by another module, by the character's id. The Quad market uses it for the
// academic advisor, whose body is mounted by her own module and may be mounted before or after the market: the
// module reads its place when it mounts and listens for a later one. One page, one map of places.
const places = new Map();
const subs = new Set();
const ok = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);

/**
 * Give the character `id` a place: { x, z, heading?, tag?: fields for its name tag, words?: texts that say where
 * the place is, read by the character's own module }. null takes it back.
 */
export function setNpcPlace(id, place) {
  if (typeof id !== 'string' || !id) return false;
  if (place == null) { if (!places.delete(id)) return false; }
  else if (!ok(place)) return false;
  else places.set(id, { x: place.x, z: place.z, heading: Number.isFinite(place.heading) ? place.heading : null, tag: place.tag && typeof place.tag === 'object' ? { ...place.tag } : null, words: place.words && typeof place.words === 'object' ? { ...place.words } : null });
  for (const fn of [...subs]) { try { fn(id, places.get(id) || null); } catch (err) { console.error('[npc] place listener', err); } }
  return true;
}

/** The place given to `id`, or null. */
export function npcPlace(id) { return places.get(id) || null; }

/** fn(id, place | null) on every change. -> a function that stops it. */
export function onNpcPlace(fn) {
  if (typeof fn !== 'function') return () => {};
  subs.add(fn);
  return () => { subs.delete(fn); };
}
