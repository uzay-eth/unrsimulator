// Which elevated spans carry guard rails, and where a raised deck edge has none (issue #139).
// guards.mjs proves that grade-seated spans carry no rail. This is the other half: if a later change removed the
// rails from every raised span, guards.mjs would still pass. Run: node tools/map-audit/guard-retention.mjs [--json]
//
// Two independent readings of the same build:
//   1. the builder's own count per span (the inspectSpan hook of createBridgeStructures);
//   2. the geometry it built, span by span: along both edges of each raised span's OWN deck, every half metre, is the
//      deck 0.5 m or more above the ground beside it, and if so, does one of that span's OWN rail beams run 0.8 to
//      1.3 m above the edge there?
// The second reading does not look into the merged mesh from above: there a wide deck's top face sits in the rail
// window above its own soffit, a deck below is taken for the deck above it, and a neighbour's rail is credited to the
// span beside it. It takes each span's deck and beams as the builder hands them to three.js.
import fs from 'node:fs';
import * as THREE from 'three';
import { Grid, makeHeightAt } from '../../src/world/data.js';
import { createBridgeStructures, isDeck } from '../../src/world/bridges.js';

export const GUARD_DROP = 0.5; // the builder's own threshold (guardDrop in src/world/bridges.js)
const STEP = 0.5; // metres between two samples along a deck edge
const RAIL = [0.8, 1.3]; // a rail's centre line above the deck edge (built at 1.04 m)
const REACH = 0.15; // how far beside the edge line a rail may run and still guard it

// Build the bridges and keep, per span, the geometry made for it. The builder makes a span's posts, rails and
// bearings (boxes), then calls inspectSpan, then makes that span's deck. Throws if that order ever changes.
function build(ctx) {
  const rows = new Map();
  let boxes = [], awaiting = null;
  const original = THREE.BufferGeometry.prototype.setAttribute;
  THREE.BufferGeometry.prototype.setAttribute = function (name, attribute) {
    if (name === 'position') {
      if (this.type === 'BoxGeometry') boxes.push(attribute);
      else if (awaiting) { awaiting.deck = attribute; awaiting = null; }
    }
    return original.call(this, name, attribute);
  };
  let mesh;
  try {
    mesh = createBridgeStructures(ctx, row => {
      if (awaiting) throw new Error(`bridge builder changed: no deck was made for ${awaiting.id}`);
      rows.set(row.id, awaiting = { ...row, boxes });
      boxes = [];
    });
  } finally {
    THREE.BufferGeometry.prototype.setAttribute = original;
  }
  if (awaiting || boxes.length) throw new Error('bridge builder changed: geometry made outside a span');
  let vertices = 0;
  for (const row of rows.values()) {
    const perStation = row.seated ? 2 : 4;
    if (row.deck.count < perStation * row.stations || (!row.seated && row.deck.count !== 4 * row.stations)) {
      throw new Error(`bridge builder changed: ${row.id} deck has ${row.deck.count} vertices for ${row.stations} stations`);
    }
    vertices += row.deck.count + row.boxes.reduce((n, b) => n + b.count, 0);
  }
  // every vertex of the drawn mesh is one of the vertices read here
  if (vertices !== mesh.geometry.attributes.position.count) {
    throw new Error(`bridge builder changed: read ${vertices} vertices, the mesh has ${mesh.geometry.attributes.position.count}`);
  }
  return rows;
}

// A box made by the builder's beam(): local Z follows the beam, and BoxGeometry writes its +Z face as vertices
// 16 to 19 and its -Z face as 20 to 23. The two face centres are the ends of the beam's centre line.
function centreLine(box) {
  const end = first => {
    const p = [0, 0, 0];
    for (let v = first; v < first + 4; v++) for (let k = 0; k < 3; k++) p[k] += box.array[v * 3 + k] / 4;
    return p;
  };
  return [end(20), end(16)];
}

export function inspectGuards(dataUrl = new URL('../../public/data/', import.meta.url)) {
  const world = JSON.parse(fs.readFileSync(new URL('world.json', dataUrl)));
  const grid = key => new Grid(world.meta[key], Uint8Array.from(fs.readFileSync(new URL(world.meta[key].file, dataUrl))).buffer);
  const heightAt = makeHeightAt(grid('terrain'), grid('far'));
  const rows = build({ world, scene: new THREE.Scene(), heightAt });
  for (const road of world.roads.filter(isDeck)) {
    const row = rows.get(road.id);
    if (!row) continue;
    const { deck, boxes } = row;
    delete row.deck;
    delete row.boxes;
    Object.assign(row, { kind: road.kind, width: road.w, length: 0, raised: 0, railed: 0, bare: 0, bareRun: 0, drop: 0, bareAt: null });
    for (let i = 1; i < road.pts.length; i++) row.length += Math.hypot(road.pts[i][0] - road.pts[i - 1][0], road.pts[i][1] - road.pts[i - 1][1]);
    row.length = +row.length.toFixed(2);
    if (row.seated) continue; // draped on the ground: no edge of it is raised
    // posts stand upright; rails (and the two bearings, far below the rail window) lie along or across the deck
    const beams = boxes.map(centreLine).filter(([a, b]) => Math.hypot(b[0] - a[0], b[2] - a[2]) > 0.05);
    const railAbove = (x, y, z) => beams.some(([a, b]) => {
      const dx = b[0] - a[0], dz = b[2] - a[2], len2 = dx * dx + dz * dz;
      const t = ((x - a[0]) * dx + (z - a[2]) * dz) / len2;
      if (t < -0.02 || t > 1.02) return false;
      if (Math.hypot(a[0] + dx * t - x, a[2] + dz * t - z) > REACH) return false;
      const above = a[1] + (b[1] - a[1]) * t - y;
      return above >= RAIL[0] && above <= RAIL[1];
    });
    // the deck has four vertices per station: side -1 top, side -1 soffit, side +1 top, side +1 soffit
    for (const side of [0, 2]) {
      let run = 0;
      for (let i = 1; i < row.stations; i++) {
        const a = (4 * (i - 1) + side) * 3, b = (4 * i + side) * 3, p = deck.array;
        const len = Math.hypot(p[b] - p[a], p[b + 2] - p[a + 2]);
        if (len < 1e-6) continue;
        const n = Math.max(1, Math.round(len / STEP)), step = len / n;
        for (let j = 0; j < n; j++) {
          const t = (j + 0.5) / n;
          const x = p[a] + (p[b] - p[a]) * t, y = p[a + 1] + (p[b + 1] - p[a + 1]) * t, z = p[a + 2] + (p[b + 2] - p[a + 2]) * t;
          const drop = y - heightAt(x, z);
          if (drop < GUARD_DROP) { run = 0; continue; }
          row.raised += step;
          row.drop = Math.max(row.drop, drop);
          if (railAbove(x, y, z)) { row.railed += step; run = 0; continue; }
          row.bare += step;
          run += step;
          if (run > row.bareRun) { row.bareRun = run; row.bareAt = [+x.toFixed(1), +z.toFixed(1)]; }
        }
      }
    }
    for (const key of ['raised', 'railed', 'bare', 'bareRun', 'drop']) row[key] = +row[key].toFixed(2);
  }
  return [...rows.values()];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = inspectGuards();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows));
  else {
    const raised = rows.filter(r => !r.seated);
    console.table(raised.map(({ id, kind, stations, posts, rails, length, raised, railed, bare, bareRun, drop }) =>
      ({ id, kind, stations, posts, rails, length, raisedEdge: raised, railedEdge: railed, bareEdge: bare, longestBare: bareRun, maxDrop: drop })));
    const sum = key => +raised.reduce((n, r) => n + r[key], 0).toFixed(1);
    console.log(JSON.stringify({
      spans: rows.length, seated: rows.length - raised.length, raised: raised.length,
      withRails: raised.filter(r => r.rails).length, posts: sum('posts'), rails: sum('rails'),
      raisedEdgeMetres: sum('raised'), railedEdgeMetres: sum('railed'), bareEdgeMetres: sum('bare'),
    }));
  }
}
