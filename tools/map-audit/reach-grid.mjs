// Find grounded routes on a two-metre grid. Match the walking controller's body
// and step height, sampling along each edge to catch thin walls and stair treads.
const RADIUS = 0.34;
const HEIGHT = 1.75;
const STEP = 0.55;
const GRID_M = 2;
const SAMPLE_M = 0.25;
const DIRECTIONS = [[GRID_M, 0], [-GRID_M, 0], [0, GRID_M], [0, -GRID_M]];
const roundDown = (value) => Math.floor(value / GRID_M) * GRID_M;
const roundUp = (value) => Math.ceil(value / GRID_M) * GRID_M;

export function walkableComponent({ controller, waterAt, bounds, start }) {
  const minx = roundUp(bounds.minx), minz = roundUp(bounds.minz);
  const maxx = roundDown(bounds.maxx), maxz = roundDown(bounds.maxz);
  const width = (maxx - minx) / GRID_M + 1;
  const levels = new Float64Array(width * ((maxz - minz) / GRID_M + 1)).fill(NaN);
  const extraLevels = new Map();
  const key = (x, z) => ((z - minz) * width + x - minx) / GRID_M;
  const at = (x, z) => x >= minx && x <= maxx && z >= minz && z <= maxz;
  const { col } = controller;
  const { heightAt } = controller.ctx;

  function walk(from, x, z) {
    const dx = x - from.x, dz = z - from.z;
    const samples = Math.max(1, Math.ceil(Math.hypot(dx, dz) / SAMPLE_M));
    let y = from.y;
    for (let i = 1; i <= samples; i++) {
      const px = i === samples ? x : from.x + dx * i / samples;
      const pz = i === samples ? z : from.z + dz * i / samples;
      if (waterAt(px, pz) || col.resolve(px, pz, RADIUS, y + STEP, y + HEIGHT).hit) return null;
      const floor = controller.ground(px, pz, y);
      if (Math.abs(floor - y) > STEP) return null;
      if (floor !== y && col.resolve(px, pz, RADIUS, floor + STEP, floor + HEIGHT).hit) return null;
      y = floor;
    }
    return y;
  }

  // Every edge works in both directions so any two points in this component
  // can be visited in sequence, including the First Year checklist targets.
  function join(from, x, z, expectedY) {
    const y = walk(from, x, z);
    if (y === null || (expectedY !== undefined && y !== expectedY)) return null;
    return walk({ x, y, z }, from.x, from.z) === from.y ? y : null;
  }

  // Keep floors separate where a bridge or concourse lies above another path.
  function* heightsAt(x, z) {
    const index = key(x, z);
    if (Number.isNaN(levels[index])) return;
    yield levels[index];
    yield* extraLevels.get(index) || [];
  }

  let frontier = [];
  function visit(from, x, z) {
    if (!at(x, z)) return;
    const index = key(x, z);
    const knownFloor = levels[index];
    // At ground-only cells, an existing visit already covers the only floor.
    if (knownFloor === heightAt(x, z) && col.topUnder(x, z, Infinity) <= knownFloor) return;
    const y = walk(from, x, z);
    if (y === null) return;
    if (knownFloor === y || extraLevels.get(index)?.has(y)) return;
    const point = { x, y, z };
    if (walk(point, from.x, from.z) !== from.y) return;
    if (Number.isNaN(knownFloor)) levels[index] = y;
    else {
      if (!extraLevels.has(index)) extraLevels.set(index, new Set());
      extraLevels.get(index).add(y);
    }
    frontier.push(point);
  }

  if (!waterAt(start.x, start.z) && !col.resolve(start.x, start.z, RADIUS, start.y + STEP, start.y + HEIGHT).hit) {
    for (let x = roundDown(start.x); x <= roundUp(start.x); x += GRID_M) {
      for (let z = roundDown(start.z); z <= roundUp(start.z); z += GRID_M) visit(start, x, z);
    }
  }
  while (frontier.length) {
    const layer = frontier;
    frontier = [];
    for (const point of layer) {
      for (const [dx, dz] of DIRECTIONS) visit(point, point.x + dx, point.z + dz);
    }
  }

  return {
    connects(point) {
      const { x, z, y } = point;
      return this.find({ minx: x - 2 * GRID_M, maxx: x + 2 * GRID_M, minz: z - 2 * GRID_M, maxz: z + 2 * GRID_M },
        (px, py, pz) => join({ x: px, y: py, z: pz }, x, z, y) !== null);
    },
    find(box, accepts) {
      for (let z = Math.max(minz, roundUp(box.minz)); z <= Math.min(maxz, box.maxz); z += GRID_M) {
        for (let x = Math.max(minx, roundUp(box.minx)); x <= Math.min(maxx, box.maxx); x += GRID_M) {
          for (const y of heightsAt(x, z)) {
            if (accepts(x, y, z)) return { x, y, z };
          }
        }
      }
      return null;
    },
  };
}
