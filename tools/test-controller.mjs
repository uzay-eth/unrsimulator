// Deterministic controller/collision test on the real world data (node, no browser).
// usage: node tools/test-controller.mjs
import fs from 'node:fs';
import { Grid, makeHeightAt } from '../src/world/data.js';
import { Collision } from '../src/engine/collision.js';
import { Controller } from '../src/player/controller.js';
import { Autopilot } from '../src/engine/autopilot.js';

const D = new URL('../public/data/', import.meta.url);
const world = JSON.parse(fs.readFileSync(new URL('world.json', D)));
const ab = (f) => { const b = fs.readFileSync(new URL(f, D)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const terrain = new Grid(world.meta.terrain, ab('terrain.bin'));
const far = new Grid(world.meta.far, ab('far.bin'));
const heightAt = makeHeightAt(terrain, far);
const col = new Collision();
for (const b of world.buildings) col.add({ type: 'poly', pts: b.fp, y0: b.base - 2, y1: b.eave, id: b.id });
const ctx = { world, heightAt, events: new EventTarget() };
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };

function mkInput(keys) {
  return { keys: new Set(keys), jump: false, bike: false,
    move() { let y = 0, x = 0; if (this.keys.has('W')) y = 1; if (this.keys.has('D')) x = 1; return { x, y, analog: Math.hypot(x, y) > 0 ? 1 : 0 }; },
    running() { return this.keys.has('Shift'); }, consumeJump() { const j = this.jump; this.jump = false; return j; },
    consumeBike() { const b = this.bike; this.bike = false; return b; } };
}
const quad = world.places.find((p) => p.name === 'The Quad');
// 1. walk south across the Quad toward Morrill Hall (camera yaw -PI/2 = facing south)
let c = new Controller(ctx, col); c.place(quad.x, quad.z, -Math.PI / 2);
let inp = mkInput(['W']);
const z0 = c.z; let minGap = Infinity, insideBuilding = 0;
const morrill = world.buildings.find((b) => b.name === 'Morrill Hall');
for (let i = 0; i < 60 * 30; i++) {
  c.update(1 / 60, inp, -Math.PI / 2);
  minGap = Math.min(minGap, c.y - heightAt(c.x, c.z));
  if (Collision.inside(morrill.fp, c.x, c.z)) insideBuilding++;
}
check(c.z - z0 > 60, `walked south ${(c.z - z0).toFixed(1)} m in 30 s`);
check(minGap > -0.6, `never sank below ground (min gap ${minGap.toFixed(2)} m)`);
check(insideBuilding === 0, `never entered Morrill Hall footprint (${insideBuilding} frames)`);
// 2. walking speed and running speed on the flat-ish Quad
c.place(quad.x, quad.z - 40, -Math.PI / 2); inp = mkInput(['W']);
for (let i = 0; i < 120; i++) c.update(1 / 60, inp, -Math.PI / 2);
const walk = c.speed;
inp.keys.add('Shift'); for (let i = 0; i < 120; i++) c.update(1 / 60, inp, -Math.PI / 2);
check(walk > 2.5 && walk < 4.5, `walk speed ${walk.toFixed(2)} m/s`);
check(c.speed > walk * 1.5, `run speed ${c.speed.toFixed(2)} m/s`);
// 3. jump goes up and lands
c.place(quad.x, quad.z, 0); inp = mkInput([]); inp.jump = true;
let maxUp = 0; const g0 = c.y;
for (let i = 0; i < 120; i++) { c.update(1 / 60, inp, 0); maxUp = Math.max(maxUp, c.y - g0); }
check(maxUp > 0.8 && maxUp < 2, `jump height ${maxUp.toFixed(2)} m`);
check(c.grounded, 'landed after jump');
// 4. the bike and the horse are gone: setMode and the B / R key presses do nothing, the player keeps walking
c.place(quad.x, quad.z - 60, -Math.PI / 2); inp = mkInput(['W']);
inp.horse = false; inp.consumeHorse = function () { const h = this.horse; this.horse = false; return h; };
c.setMode('bike'); c.setMode('horse'); c.setMode('nonsense');
check(c.mode === 'walk', `setMode('bike' | 'horse' | junk) leaves the mode on walk (mode ${c.mode})`);
inp.bike = true; inp.horse = true;
for (let i = 0; i < 240; i++) c.update(1 / 60, inp, -Math.PI / 2);
check(c.mode === 'walk' && c.speed < 4.5 && !inp.bike && !inp.horse, `B and R presses are drained and do nothing: still walking at ${c.speed.toFixed(2)} m/s (mode ${c.mode})`);
check(!('bikeSpeed' in c), 'the controller carries no bike speed any more');
// 4a. a jump on foot is the walking jump (7.4 m/s up) in every case
c.place(quad.x, quad.z, 0); inp = mkInput([]); inp.jump = true; c.update(1 / 60, inp, 0);
check(Math.abs(c.vy - 7.4) < 0.5, `jump launches at the walking speed (${c.vy.toFixed(2)} m/s up)`);
// 4c. lidar trees are not inside building footprints or water (review finding)
{
  const tb = ab('trees.bin'); const dv = new DataView(tb); let inB = 0; const n = tb.byteLength / 8;
  const near = new Collision(); for (const b of world.buildings) if (!b.holes) near.add({ type: 'poly', pts: b.fp, y0: -1e4, y1: 1e4 }); // courtyard buildings skipped (holes)
  for (const a of world.areas) if (a.kind === 'water') near.add({ type: 'poly', pts: a.ring, y0: -1e4, y1: 1e4 });
  for (let i = 0; i < n; i++) if (near.solidAt(dv.getInt16(i * 8, true) / 10, 0, dv.getInt16(i * 8 + 2, true) / 10)) inB++;
  check(inB <= n * 0.002, `trees inside buildings or water: ${inB} of ${n}`);
}
// 4e. click-to-move: a path from the Quad to the far side of Morrill Hall goes around it, and walking it arrives
{
  const scene = { add() {} };
  const water = world.areas.filter((a) => a.kind === 'water');
  const actx = { ...ctx, scene, waterAt: (x, z) => water.some((a) => Collision.inside(a.ring, x, z)) };
  const ap = new Autopilot(actx, col);
  c.place(quad.x, quad.z + 40, -Math.PI / 2); c.setMode('walk');
  const goal = [morrill.fp[0][0] + 0, Math.max(...morrill.fp.map((q) => q[1])) + 15];
  const t0 = performance.now();
  const ok = ap.moveTo(goal[0], goal[1], c);
  const planMs = performance.now() - t0;
  let inside = 0, steps = 0;
  const idle = mkInput([]);
  while (ap.active && steps++ < 60 * 90) {
    const proxy = ap.input(1 / 60, idle, c, -Math.PI / 2, null);
    c.update(1 / 60, proxy || idle, -Math.PI / 2);
    if (Collision.inside(morrill.fp, c.x, c.z)) inside++;
  }
  const dist = Math.hypot(c.x - ap.goal?.[0] ?? goal[0], c.z - (ap.goal?.[1] ?? goal[1]));
  check(ok && !ap.active && inside === 0 && Math.hypot(c.x - goal[0], c.z - goal[1]) < 8, `autopilot: planned in ${planMs.toFixed(0)} ms, arrived ${Math.hypot(c.x - goal[0], c.z - goal[1]).toFixed(1)} m from the goal in ${(steps / 60).toFixed(1)} s, ${inside} frames inside Morrill Hall`);
  void dist;
}
// 5. slope: campus terrain is not flat
const hs = world.places.filter((p) => p.kind === 'building').map((p) => heightAt(p.x, p.z));
check(Math.max(...hs) - Math.min(...hs) > 40, `campus relief ${(Math.max(...hs) - Math.min(...hs)).toFixed(0)} m between named buildings`);
// 6. every building collider pushes the player out from its centre
let stuck = 0, tested = 0;
for (const b of world.buildings.filter((b) => b.campus).slice(0, 80)) {
  const p = b.fp.reduce((a, q) => [a[0] + q[0] / b.fp.length, a[1] + q[1] / b.fp.length], [0, 0]);
  c.place(p[0], p[1]); tested++;
  if (Collision.inside(b.fp, c.x, c.z) && c.y < b.eave - 0.1) stuck++;
}
check(stuck === 0, `spawn search never leaves the player inside a building (${tested} tested, ${stuck} stuck)`);
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
