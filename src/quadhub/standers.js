// Body-versus-card controller for people standing on the Quad market.
// Decides every 0.25 s which nearby characters draw as full skinned bodies and which draw as flat instanced cards,
// with distance hysteresis so nobody flickers at the threshold.

export const STANDER_TIERS = Object.freeze({
  low: Object.freeze({ cap: 3, range: 9 }),
  medium: Object.freeze({ cap: 5, range: 14 }),
  high: Object.freeze({ cap: 8, range: 20 }),
});

export const HYSTERESIS_M = 1.5;
export const PICK_INTERVAL_S = 0.25;

function resolveTier(tier) {
  if (tier && typeof tier === 'object' && Number.isFinite(tier.cap) && Number.isFinite(tier.range)) {
    return tier;
  }
  return STANDER_TIERS[tier] || STANDER_TIERS.medium;
}

function cameraXZ(cam) {
  if (!cam) return [0, 0];
  if (cam.position) return [Number(cam.position.x) || 0, Number(cam.position.z) || 0];
  return [Number(cam.x) || 0, Number(cam.z) || 0];
}

function toSet(value) {
  if (!value) return null;
  if (value instanceof Set) return value;
  if (typeof value === 'string') return new Set([value]);
  if (typeof value[Symbol.iterator] === 'function') return new Set(value);
  return null;
}

/**
 * Pure decision: choose which people are drawn as full bodies (returns Set of ids).
 * - `busy` people and any id in `forced` are always bodies and do not count against the tier cap.
 * - Other people become bodies within `tier.range`, stay bodies up to `tier.range + 1.5 m` when already in
 *   `prevBodies`, and are capped to the nearest `tier.cap`.
 * - Ties prefer people who were already bodies, then sort deterministically by id.
 */
export function pickBodies(people, cam, tier = 'medium', prevBodies = null, forced = null) {
  const bodies = new Set();
  if (!Array.isArray(people) || !people.length) return bodies;

  const { cap, range } = resolveTier(tier);
  const [camX, camZ] = cameraXZ(cam);
  const prevSet = toSet(prevBodies);
  const forcedSet = toSet(forced);
  const inRangeSq = range * range;
  const outRange = range + HYSTERESIS_M;
  const outRangeSq = outRange * outRange;

  const eligible = [];
  for (let i = 0; i < people.length; i++) {
    const person = people[i];
    if (!person || person.id == null) continue;
    if (person.busy || (forcedSet && forcedSet.has(person.id))) {
      bodies.add(person.id);
      continue;
    }
    const dx = person.x - camX;
    const dz = person.z - camZ;
    const d2 = dx * dx + dz * dz;
    if (!Number.isFinite(d2)) continue;
    const wasBody = !!(prevSet && prevSet.has(person.id));
    if (d2 <= (wasBody ? outRangeSq : inRangeSq)) {
      eligible.push({ id: person.id, d2, wasBody });
    }
  }

  eligible.sort((a, b) => {
    if (a.d2 !== b.d2) return a.d2 - b.d2;
    if (a.wasBody !== b.wasBody) return a.wasBody ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const limit = Math.max(0, Math.min(cap, eligible.length));
  for (let i = 0; i < limit; i++) {
    bodies.add(eligible[i].id);
  }
  return bodies;
}

/**
 * Create the per-frame standers controller connecting TalkableManager (`npcs`) to the instanced `cards` layer.
 * -> { update(dt, camera, night), stats, setQuality(q), dispose() }
 */
export function createStanders({ npcs, cards, quality = 'medium', forcedBody = () => null } = {}) {
  let tier = STANDER_TIERS[quality] ? quality : 'medium';
  let bodies = new Set();
  const carded = new Map(); // id -> boolean last sent to npcs.setCarded (default false)
  let knownIds = new Set();
  let scratchIds = new Set(); // this frame's ids: swapped with knownIds when a pick keeps them, so no Set is made per frame
  let elapsed = 0;
  let needPick = true;
  let lastForced = null;
  let warnedFail = false;
  let wasFailed = false;
  let disposed = false;
  const lastStats = { people: 0, bodies: 0, cards: 0, baked: false };
  const note = (people, nBodies, nCards, isBaked) => { lastStats.people = people; lastStats.bodies = nBodies; lastStats.cards = nCards; lastStats.baked = isBaked; };
  const keepIds = (ids) => { scratchIds = knownIds; knownIds = ids; };

  function setCard(id, on) {
    const want = !!on;
    const prev = carded.get(id) ?? false;
    if (prev === want) return;
    carded.set(id, want);
    npcs?.setCarded?.(id, want);
  }

  return {
    get stats() {
      return {
        people: lastStats.people,
        bodies: lastStats.bodies,
        cards: lastStats.cards,
        baked: lastStats.baked, // as of the same frame as the counts, so bodies + cards === people whenever it is true
      };
    },
    setQuality(nextQuality) {
      const normalized = STANDER_TIERS[nextQuality] ? nextQuality : 'medium';
      if (normalized === tier) return;
      tier = normalized;
      needPick = true;
    },
    update(dt, camera, night) {
      if (disposed) return;
      const people = typeof npcs?.standers === 'function' ? npcs.standers() : [];
      const currentIds = scratchIds;
      currentIds.clear();
      let listChanged = people.length !== knownIds.size;
      let busyNeedsBody = false;
      for (let i = 0; i < people.length; i++) {
        const person = people[i];
        if (!person || person.id == null) continue;
        currentIds.add(person.id);
        if (!knownIds.has(person.id)) listChanged = true;
        if (person.busy && !bodies.has(person.id)) busyNeedsBody = true;
      }

      // Drop state for anyone removed from the square.
      for (const id of carded.keys()) {
        if (!currentIds.has(id)) {
          carded.delete(id);
          bodies.delete(id);
        }
      }

      if (cards?.failed) {
        if (!warnedFail) {
          warnedFail = true;
          console.warn('[quadhub/standers] card atlas bake failed; drawing all square people as bodies');
        }
        wasFailed = true;
        bodies.clear();
        for (const id of currentIds) bodies.add(id);
        keepIds(currentIds);
        for (let i = 0; i < people.length; i++) {
          const person = people[i];
          if (person && person.id != null) setCard(person.id, false);
        }
        cards?.begin?.();
        cards?.end?.(camera, night);
        note(people.length, people.length, 0, false);
        return;
      }

      if (wasFailed) {
        wasFailed = false;
        needPick = true;
      }

      const forced = typeof forcedBody === 'function' ? forcedBody() : null;
      const safeDt = Math.max(0, Number(dt) || 0);
      elapsed += safeDt;

      if (needPick || listChanged || busyNeedsBody || forced !== lastForced || elapsed >= PICK_INTERVAL_S) {
        bodies = pickBodies(people, camera, tier, bodies, forced);
        elapsed = 0;
        needPick = false;
        lastForced = forced;
        keepIds(currentIds);
      }

      const isBaked = !!cards?.baked;
      const checkSlot = isBaked && typeof cards?.has === 'function';
      cards?.begin?.();
      let bodyCount = 0;
      let cardCount = 0;
      for (let i = 0; i < people.length; i++) {
        const person = people[i];
        if (!person || person.id == null) continue;
        const asBody = bodies.has(person.id) || (checkSlot && !cards.has(person.id));
        if (asBody) {
          setCard(person.id, false);
          bodyCount++;
        } else {
          setCard(person.id, true);
          if (isBaked) {
            cards.push(person);
            cardCount++;
          }
        }
      }
      cards?.end?.(camera, night);
      note(people.length, bodyCount, cardCount, isBaked);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [id, isCard] of carded) {
        if (isCard) npcs?.setCarded?.(id, false);
      }
      carded.clear();
      bodies.clear();
      knownIds.clear();
      cards?.begin?.();
      cards?.end?.(null, 0);
      note(0, 0, 0, false);
    },
  };
}
