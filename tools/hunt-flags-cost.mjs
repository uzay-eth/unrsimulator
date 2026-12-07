// fix/hunt-flags: what the flag policy costs against main, on the honest suites (server/hunt/honest-suites.mjs).
//   node tools/hunt-flags-cost.mjs --main /path/to/a/checkout/of/main [--rounds 5]
// For every trace: main's guard (its vertical.js) handled as main's server does (index.js before this branch: a foul
// or an air landing anchors the guard again), against this branch's guard with verdictAction(v, false) and the same
// anchoring (index.js applyVerdict). Prints the time per accepted state (median of the rounds, both run in turn),
// whether the two guards gave the same verdict sequence, and the stored pickup path's size (path.js snap(), JSON
// bytes) on each side.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const MAIN = path.resolve(arg('--main', ''));
const ROUNDS = Number(arg('--rounds', 5));
if (!arg('--main', '')) { console.error('--main <checkout of main> is required'); process.exit(2); }
const { honestTraces, startGuard, geo } = await import(R + '/server/hunt/honest-suites.mjs');
const B = { V: await import(R + '/server/hunt/vertical.js'), P: await import(R + '/server/hunt/path.js'), I: await import(R + '/server/hunt/index.js') };
const M = { V: await import(MAIN + '/server/hunt/vertical.js'), P: await import(MAIN + '/server/hunt/path.js') };
const AIR_M = B.V.AIR_M;
const traces = honestTraces();

function runMain(tr, keep) {
  const g = new M.V.VerticalGuard(geo), lp = new M.P.PathLog(0);
  startGuard(g, tr);
  const [t0, x0, y0, z0] = tr.states[0];
  let prev = { x: x0, y: y0, z: z0 }, airFoul = false;
  lp.jump(t0, prev, 'spawn');
  for (const [t, x, y, z] of tr.states.slice(1)) {
    const p = { x, y, z }, v = g.step(t, p);
    lp.step(t, p, Math.hypot(x - prev.x, z - prev.z), { mode: 1, above: v.above, dy: y - prev.y, v });
    if (keep) keep.push(v.foul || (v.airFoul ? 'air' : ''));
    if (v.foul) { g.anchor(t, p); lp.jump(t, p, 'foul', { foul: v.foul }); airFoul = false; }
    else if (v.airFoul) { airFoul = true; if (v.above <= AIR_M) { g.anchor(t, p); lp.jump(t, p, 'air'); airFoul = false; } }
    prev = p;
  }
  return lp.snap(tr.states.at(-1)[0], prev);
}
function runBranch(tr, keep) {
  const g = new B.V.VerticalGuard(geo), lp = new B.P.PathLog(0);
  startGuard(g, tr);
  const [t0, x0, y0, z0] = tr.states[0];
  let prev = { x: x0, y: y0, z: z0 }, airFlag = false;
  lp.jump(t0, prev, 'spawn');
  for (const [t, x, y, z] of tr.states.slice(1)) {
    const p = { x, y, z }, v = g.step(t, p);
    lp.step(t, p, Math.hypot(x - prev.x, z - prev.z), { mode: 1, above: v.above, dy: y - prev.y, v });
    if (keep) keep.push(v.foul || (v.airFoul ? 'air' : ''));
    const a = B.I.verdictAction(v, false);
    if (a?.act === 'jump') { g.anchor(t, p); lp.jump(t, p, 'foul', { foul: v.foul }); airFlag = false; }
    else if (a?.kind === 'air') { if (!airFlag) { airFlag = true; lp.flag(t, p, 'air', v); } if (v.above <= AIR_M) { g.anchor(t, p); airFlag = false; } }
    else if (a) { g.anchor(t, p); airFlag = false; lp.flag(t, p, a.kind, v); }
    prev = p;
  }
  return lp.snap(tr.states.at(-1)[0], prev);
}

// the same verdicts, state by state
let same = 0, differ = 0;
const bytes = { main: [], branch: [] };
for (const tr of traces) {
  const a = [], b = [];
  bytes.main.push(JSON.stringify(runMain(tr, a)).length);
  bytes.branch.push(JSON.stringify(runBranch(tr, b)).length);
  if (a.join() === b.join()) same++; else differ++;
}
const states = traces.reduce((n, tr) => n + tr.states.length - 1, 0);
const time = { main: [], branch: [] };
for (let r = 0; r < ROUNDS; r++) for (const [k, f] of [['main', runMain], ['branch', runBranch]]) {
  const t0 = process.hrtime.bigint();
  for (const tr of traces) f(tr, null);
  time[k].push(Number(process.hrtime.bigint() - t0) / 1e3 / states);
}
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const stat = (a) => { const s = [...a].sort((x, y) => x - y); return { mean: Math.round(a.reduce((x, y) => x + y, 0) / a.length), p50: s[Math.floor(s.length / 2)], max: s.at(-1) }; };
console.log(JSON.stringify({
  traces: traces.length, states, sameVerdicts: same, differentVerdicts: differ,
  usPerState: { main: +med(time.main).toFixed(2), branch: +med(time.branch).toFixed(2), rounds: ROUNDS },
  pathJsonBytes: { main: stat(bytes.main), branch: stat(bytes.branch) },
}, null, 1));
