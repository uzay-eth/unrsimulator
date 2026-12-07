// What one person's animation update costs on the CPU (node, no GPU): mean microseconds per Person.update, standing
// and at the player's two speeds, as an avatar (feet held) and as a far crowd person (not held).
//   node src/real/people/tools/update-cost.mjs [personId=m04]
import { loadAsset, makePerson } from './node-rig.mjs';
const asset = await loadAsset(process.argv[2] || 'm04');
const out = {};
for (const [name, v, far] of [['standing', 0, false], ['walk key 3.6 m/s', 3.6, false], ['run key 7.2 m/s', 7.2, false], ['far crowd person 1.3 m/s', 1.3, true]]) {
  const p = makePerson(asset);
  if (far) { p.footLockAlways = false; p.setLOD(1); }
  let x = 0;
  const run = (n) => { for (let i = 0; i < n; i++) { x += v / 60; p.object.position.set(0, 0, -x); p.update(1 / 60, { speed: v, grounded: true, turnRate: 0 }); } };
  run(600); // warm up (JIT)
  const best = [];
  for (let k = 0; k < 5; k++) { const t0 = process.hrtime.bigint(); run(2000); best.push(Number(process.hrtime.bigint() - t0) / 2000 / 1000); }
  out[name] = +Math.min(...best).toFixed(1);
  p.dispose();
}
console.log(JSON.stringify(out));
