// Interest management: a uniform spatial grid and per-recipient selection of snapshot entries.
import { NEAR_RADIUS, NEAR_MAX } from '../../shared/protocol.js';

export class SpatialGrid {
  constructor(cell = 75) { this.cell = cell; this.cells = new Map(); }
  key(ix, iz) { return ix * 65536 + iz; }
  clear() { this.cells.clear(); }
  insert(item) { // item.pos = {x, z}
    const ix = Math.floor(item.pos.x / this.cell), iz = Math.floor(item.pos.z / this.cell);
    const k = this.key(ix, iz);
    let a = this.cells.get(k);
    if (!a) { a = []; this.cells.set(k, a); }
    a.push(item);
  }
  // items within r of (x, z), as [item, d2] pairs pushed into out
  query(x, z, r, out = [], skip = null) {
    const c = this.cell, r2 = r * r;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
      const a = this.cells.get(this.key(ix, iz));
      if (!a) continue;
      for (const it of a) {
        if (it === skip) continue;
        const dx = it.pos.x - x, dz = it.pos.z - z, d2 = dx * dx + dz * dz;
        if (d2 <= r2) out.push([it, d2]);
      }
    }
    return out;
  }
}

let stampSeq = 0;
// Entries for one recipient: the nearest `nearMax` within `radius` every tick, plus everyone else when includeFar.
// `self` may have no position yet (no state sent): then it only gets the far set.
export function selectInterest(self, grid, all, includeFar, { radius = NEAR_RADIUS, nearMax = NEAR_MAX } = {}) {
  const stamp = ++stampSeq;
  const out = [];
  if (self.pos && self.ready) {
    const cand = grid.query(self.pos.x, self.pos.z, radius, [], self);
    if (cand.length > nearMax) { cand.sort((a, b) => a[1] - b[1]); cand.length = nearMax; }
    for (const [it] of cand) { it._stamp = stamp; out.push(it); }
    // grid cells are visited in spatial order and the cut sorts by distance: shuffle the near set so entry order
    // says nothing about cells, distance or who is a bot (launch review, Neon H1). `all` is shuffled per tick by the hub.
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const x = out[i]; out[i] = out[j]; out[j] = x; }
  }
  if (includeFar) for (const it of all) if (it !== self && it._stamp !== stamp) out.push(it);
  return out;
}
