// Chapter geometry, plain math on world.json data (no three.js, no DOM), so node tests can run it.
// Rules (docs/designs/first-year.md section 3, "Chapter one, exactly"):
//   circle: inside within `inside` m of a point, outside beyond `outside` m (the statue: 12 and 25)
//   box:    inside the footprint's axis-aligned box grown by `grow` m (the box src/progress uses for first visits)
//   water:  inside within `within` m of the water's edge, or on the water (the lake: 30)
// measure() returns { inside, outside, distance }: distance is how many metres remain until `inside` (0 once inside).

export function bbox(ring) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [x, z] of ring) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (z < minz) minz = z; if (z > maxz) maxz = z; }
  return { minx, maxx, minz, maxz };
}

export function grow(box, m) {
  return { minx: box.minx - m, maxx: box.maxx + m, minz: box.minz - m, maxz: box.maxz + m };
}

export function boxDistance(box, x, z) {
  const dx = Math.max(box.minx - x, 0, x - box.maxx), dz = Math.max(box.minz - z, 0, z - box.maxz);
  return Math.hypot(dx, dz);
}

export function pointInRing(ring, x, z) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

export function segmentDistance(ax, az, bx, bz, x, z) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
  return Math.hypot(ax + t * dx - x, az + t * dz - z);
}

export function edgeDistance(ring, x, z) {
  let m = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) m = Math.min(m, segmentDistance(ring[j][0], ring[j][1], ring[i][0], ring[i][1], x, z));
  return m;
}

// distance to an area with holes: 0 on it, else the distance to the nearest edge (outer ring or a hole's ring)
export function areaDistance(area, x, z) {
  const holes = area.holes || [];
  if (pointInRing(area.ring, x, z) && !holes.some((h) => pointInRing(h, x, z))) return 0;
  let m = edgeDistance(area.ring, x, z);
  for (const h of holes) m = Math.min(m, edgeDistance(h, x, z));
  return m;
}

export function centre(box) { return { x: (box.minx + box.maxx) / 2, z: (box.minz + box.maxz) / 2 }; }

/**
 * A rule's measure function. shape: { point:{x,z} } for circle, { box } for box, { areas:[{ring,holes}] } for water.
 * @returns {(x:number, z:number) => {inside:boolean, outside:boolean, distance:number}}
 */
export function makeMeasure(rule, shape) {
  if (rule.type === 'circle') {
    const { x: px, z: pz } = shape.point;
    return (x, z) => {
      const d = Math.hypot(x - px, z - pz);
      return { inside: d <= rule.inside, outside: d > rule.outside, distance: Math.max(0, d - rule.inside) };
    };
  }
  if (rule.type === 'box') {
    const box = grow(shape.box, rule.grow);
    return (x, z) => {
      const d = boxDistance(box, x, z);
      return { inside: d === 0, outside: d > 0, distance: d };
    };
  }
  if (rule.type === 'water') {
    const { areas } = shape;
    return (x, z) => {
      let d = Infinity;
      for (const a of areas) d = Math.min(d, areaDistance(a, x, z));
      const inside = d <= rule.within;
      return { inside, outside: !inside, distance: Math.max(0, d - rule.within) };
    };
  }
  throw new Error(`unknown rule ${rule.type}`);
}

/**
 * The hall door: the walkable point on the footprint's edge nearest to `from` (the world.json place point).
 * The edge is walked every `step` m; each sample is pushed `offset` m outward. `blocked(x, z)` says a spot is not
 * walkable (another building, water). Falls back to the plain nearest outward sample if every sample is blocked.
 * @returns {{x:number, z:number, heading:number}} heading points away from the building (radians, engine convention)
 */
export function doorPoint(fp, from, blocked, { offset = 1.5, step = 1 } = {}, preferredDoor) {
  const cands = [];
  const ring = fp[0][0] === fp[fp.length - 1][0] && fp[0][1] === fp[fp.length - 1][1] ? fp.slice(0, -1) : fp;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    // the outward side: the one whose probe at the segment's middle is outside the footprint
    let nx = uz, nz = -ux;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (pointInRing(ring, mx + nx * 0.25, mz + nz * 0.25)) { nx = -nx; nz = -nz; }
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k <= n; k++) {
      const t = Math.min(len, (k * len) / n);
      const ex = ax + ux * t, ez = az + uz * t;
      const x = ex + nx * offset, z = ez + nz * offset;
      if (pointInRing(ring, x, z)) continue; // a concave corner: the probe went back inside
      cands.push({ x, z, nx, nz, d: Math.hypot(ex - from.x, ez - from.z) });
    }
  }
  if (!cands.length) throw new Error('door: footprint has no outside edge');
  cands.sort((p, q) => p.d - q.d);
  const preferred = preferredDoor && cands.find(c => preferredDoor(c.x, c.z));
  const pick = preferred || cands.find((c) => !blocked(c.x, c.z)) || cands[0];
  // engine heading convention (src/engine/engine.js teleportToPlace): heading = atan2(-dz, dx) direction of travel
  return { x: round2(pick.x), z: round2(pick.z), heading: Math.atan2(-pick.nz, pick.nx) };
}

const round2 = (v) => Math.round(v * 100) / 100;

function inFootprint(ring, holes, x, z) {
  if (!pointInRing(ring, x, z)) return false;
  return !(holes || []).some((h) => Array.isArray(h) && h.length >= 3 && pointInRing(h, x, z));
}

/** Buildings and water, boxed so a door search does not test every footprint on campus. */
function groundIndex(world) {
  if (world && world._playGround) return world._playGround;
  const buildings = [];
  for (const b of world?.buildings || []) {
    if (!Array.isArray(b.fp) || b.fp.length < 3) continue;
    buildings.push({ id: b.id, fp: b.fp, holes: b.holes || [], box: bbox(b.fp) });
  }
  const waters = [];
  for (const a of world?.areas || []) {
    if (a.kind !== 'water' || !Array.isArray(a.ring) || a.ring.length < 3) continue;
    waters.push({ ring: a.ring, holes: a.holes || [], box: bbox(a.ring) });
  }
  const index = { buildings, waters };
  if (world) { try { Object.defineProperty(world, '_playGround', { value: index }); } catch { /* frozen world */ } }
  return index;
}

function boxHolds(box, x, z) {
  return x >= box.minx && x <= box.maxx && z >= box.minz && z <= box.maxz;
}

/** The water area that contains (x, z), or null. A hole (an island) does not count as water. */
export function waterAt(world, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  for (const w of groundIndex(world).waters) {
    if (!boxHolds(w.box, x, z)) continue;
    if (inFootprint(w.ring, w.holes, x, z)) return w;
  }
  return null;
}

/** Metres to the nearest water edge. 0 on the water. */
export function waterDistance(world, x, z) {
  let m = Infinity;
  for (const w of groundIndex(world).waters) m = Math.min(m, areaDistance(w, x, z));
  return m;
}

function closestOnRing(ring, x, z) {
  let best = null;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    const px = ax + t * dx, pz = az + t * dz, d = Math.hypot(px - x, pz - z);
    if (!best || d < best.d) best = { x: px, z: pz, d };
  }
  return best;
}

/**
 * Dry ground outside the water. A point that is already dry stays put.
 * `clear` is how far the spot stands off the edge, so a ring of that radius stays on land.
 */
export function dryGround(world, x, z, clear = 3.5) {
  if (!waterAt(world, x, z)) return { x, z };
  const w = waterAt(world, x, z);
  const edge = closestOnRing(w.ring, x, z);
  if (!edge) return { x, z };
  const len = edge.d || 1;
  const ux = (edge.x - x) / len, uz = (edge.z - z) / len;
  const need = Number.isFinite(clear) ? clear : 3.5;
  for (let dist = need; dist <= need + 40; dist += 0.5) {
    const px = edge.x + ux * dist, pz = edge.z + uz * dist;
    if (waterAt(world, px, pz) || buildingAt(world, px, pz)) continue;
    if (waterDistance(world, px, pz) + 1e-6 < need) continue;
    return { x: round2(px), z: round2(pz) };
  }
  return { x: round2(edge.x), z: round2(edge.z) };
}

/** The building footprint that contains (x, z), or null. Holes (courtyards) do not count. */
export function buildingAt(world, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  for (const b of groundIndex(world).buildings) {
    if (!boxHolds(b.box, x, z)) continue;
    if (inFootprint(b.fp, b.holes, x, z)) return b;
  }
  return null;
}

function blockedGround(index, x, z, ignoreId) {
  for (const w of index.waters) {
    if (!boxHolds(w.box, x, z)) continue;
    if (inFootprint(w.ring, w.holes, x, z)) return true;
  }
  for (const b of index.buildings) {
    if (b.id === ignoreId) continue;
    if (!boxHolds(b.box, x, z)) continue;
    if (inFootprint(b.fp, b.holes, x, z)) return true;
  }
  return false;
}

function ownInside(b, x, z) {
  return inFootprint(b.fp, b.holes, x, z);
}

/** Open ground: not in this building, not in another, not in water, and at least 1.5 m from this wall. */
function clearGround(index, b, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (ownInside(b, x, z)) return false;
  if (blockedGround(index, x, z, b.id)) return false;
  return edgeDistance(b.fp, x, z) >= 1.5;
}

/**
 * Nearest walkable point outside `b` to `from`. Rays leave the interior so a concave footprint
 * cannot leave the marker on a wall the way a single edge-normal can.
 */
function nearestExit(index, b, from) {
  const box = b.box || bbox(b.fp);
  const origin = ownInside(b, from.x, from.z) ? from : { x: (box.minx + box.maxx) / 2, z: (box.minz + box.maxz) / 2 };
  let best = null;
  const rays = 72;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    const dx = Math.cos(a), dz = Math.sin(a);
    for (let d = 1; d <= 90; d += 1) {
      const x = origin.x + dx * d, z = origin.z + dz * d;
      if (ownInside(b, x, z)) continue;
      if (blockedGround(index, x, z, b.id)) break;
      const x2 = round2(x + dx * 1.8), z2 = round2(z + dz * 1.8);
      if (!clearGround(index, b, x2, z2)) break;
      const dist = Math.hypot(x2 - from.x, z2 - from.z);
      if (!best || dist < best.dist) best = { x: x2, z: z2, dist };
      break;
    }
  }
  return best;
}

/**
 * Where a quest marker should stand for a named place.
 * A building place uses the door: the outside edge nearest the place point (the same doorPoint the hall door uses),
 * pushed onto walkable ground, never on the roof (`top` is null). A statue, park or trail keeps its own point
 * when that point is not inside a building. A point in the water moves onto the shore.
 * @returns {{x:number, z:number, top:null, ref:string|null}|null}
 */
export function groundSpot(world, placeName) {
  const p = (world?.places || []).find((x) => x.name === placeName) || null;
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return null;
  const index = groundIndex(world);
  let b = p.ref ? index.buildings.find((x) => x.id === p.ref) || null : null;
  if (!b) b = buildingAt(world, p.x, p.z);
  if (!b) {
    const dry = dryGround(world, p.x, p.z);
    return { x: dry.x, z: dry.z, top: null, ref: null };
  }
  if (clearGround(index, b, p.x, p.z)) return { x: p.x, z: p.z, top: null, ref: b.id };
  try {
    const door = doorPoint(b.fp, { x: p.x, z: p.z }, (x, z) => !clearGround(index, b, x, z), { offset: 2.5, step: 1.5 });
    if (clearGround(index, b, door.x, door.z)) return { x: door.x, z: door.z, top: null, ref: b.id };
  } catch { /* no outside edge: fall through to the ray search */ }
  const exit = nearestExit(index, b, p);
  if (exit) return { x: exit.x, z: exit.z, top: null, ref: b.id };
  return { x: p.x, z: p.z, top: null, ref: b.id };
}
